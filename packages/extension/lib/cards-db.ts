/**
 * Flashcard storage, in the learner's IndexedDB database:
 *
 * - `cards`: one record per card, keyed by id, indexed by [lang, status, due];
 * - `media`: one video frame per scene, keyed by scene id;
 * - `reviews`: every answer, in order, with the card's state before it.
 */
import type { CardMemory, Rating } from '@mitaii/engine';
import { cardId, hasScene, type Card, type MineRequest, type ReviewLogEntry, type Scene } from './cards.ts';
import { done, main, result } from './db.ts';
import { frameDataUrl, frameFields, hasStoredFrame, type FrameFields } from './frames.ts';
import { withNewScene } from './review/leech.ts';
import { loadBookmarks, noteCardMade } from './bookmarks.ts'; // W51 (SUB-78)
import { momentId } from './capture/moments.ts';
import type { SceneMedia } from './capture/store.ts';
import { trimClause } from './mining/trim.ts'; // W51 (MINE-20)

export async function getCard(id: string): Promise<Card | undefined> {
  const db = await main();
  return result(db.transaction('cards').objectStore('cards').get(id) as IDBRequest<Card | undefined>);
}

/**
 * Save what was mined: a new card, or one more scene on the word's existing
 * card. Mining the same word in the same sentence twice saves nothing.
 */
export async function addMined(request: MineRequest, entry: Card['entry'], at: number, extra: Partial<Card> = {}): Promise<{ outcome: 'created' | 'sceneAdded' | 'duplicate'; card: Card; sceneId?: string }> {
  // The frame is stored as a file (MINE-25); made before the transaction, which cannot wait for it.
  const frame = request.frame ? await frameFields(request.frame) : undefined;
  // W51 (SUB-78): a card from a saved line takes the line's stored moment, or the media of the first card
  // made from that line; read before the transaction, which cannot wait for extension storage.
  const fromLine = request.savedLine && !request.frame ? await savedLineMedia(request.savedLine) : [];
  // W51 (MINE-20): the clause around the word, unless the caller (with the engine's tokens) chose it.
  const clause = request.scene.clause ?? (request.kind === 'word' ? trimClause(request.scene.sentence, request.scene.marks, request.lang) : undefined);
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const store = tx.objectStore('cards');
  const { id, existing } = await cardOf(store, request); // W60
  if (existing && hasScene(existing, request.scene.sentence)) {
    await done(tx);
    return { outcome: 'duplicate', card: existing };
  }
  const scene: Scene = { ...request.scene, ...(clause && { clause }), id: `${id}#${at.toString(36)}`, hasFrame: Boolean(request.frame), at };
  let taken: SceneMedia | undefined;
  for (const mediaId of fromLine) {
    const row = await result(tx.objectStore('media').get(mediaId) as IDBRequest<SceneMedia | undefined>);
    if (!row || !(hasStoredFrame(row) || row.audio)) continue;
    const { frame: f, frameHash, data, frameSource, audio } = row;
    taken = { id: scene.id, cardId: id, ...(f && { frame: f, frameHash }), ...(data && { data }), ...(frameSource && { frameSource }), ...(audio && { audio }) };
    scene.hasFrame = hasStoredFrame(taken);
    if (audio) scene.hasAudio = true;
    // The saved line's own moment moves to the card; a copy from an earlier card stays there too.
    if (mediaId === momentId(request.savedLine!.id)) tx.objectStore('media').delete(mediaId);
    break;
  }
  const card: Card = existing
    ? withNewScene({ ...existing, scenes: [...existing.scenes, scene] }, scene.id)
    : {
        id,
        lang: request.lang,
        kind: request.kind,
        itemKey: request.itemKey,
        headword: request.headword,
        reading: request.reading,
        pos: request.pos,
        gloss: request.gloss,
        entry,
        ...extra,
        scenes: [scene],
        created: at,
        status: 'new',
        due: at,
      };
  store.put(card);
  // A frame that is not a readable data URL is kept as it came, as before MINE-25.
  if (request.frame) tx.objectStore('media').put({ id: scene.id, cardId: id, ...(frame ?? { data: request.frame }) } satisfies FrameFields);
  else if (taken) tx.objectStore('media').put(taken);
  await done(tx);
  if (request.savedLine) void noteCardMade(request.savedLine.lang, request.savedLine.id, { cardId: id, sceneId: scene.id, headword: request.headword }).catch(() => false);
  return { outcome: existing ? 'sceneAdded' : 'created', card, sceneId: scene.id };
}

/** W60 (KNOW-15): the ids a word's card may have once cards have moved between words written alike (see `cardOf`). */
export const movedCardIds = (id: string): string[] => [id, `${id}|`, id.replace(/^([^|]*\|[^|]*)\|.*$/, '$1')];

/**
 * W60 (KNOW-15): the card a request belongs to, and its id. A word's card is found by its key; a card that moved
 * to another of two words written alike (`lib/knowledge/homographs.ts`) keeps its old id, so it is found by its
 * item, and the word that still has the old key gets an id of its own.
 */
async function cardOf(store: IDBObjectStore, request: MineRequest): Promise<{ id: string; existing?: Card }> {
  const get = (id: string) => result(store.get(id) as IDBRequest<Card | undefined>);
  const id = cardId(request);
  const existing = await get(id);
  if (request.kind !== 'word' || !request.itemKey || request.lang !== 'de') return { id, existing };
  if (existing) return existing.itemKey === undefined || existing.itemKey === request.itemKey ? { id, existing } : { id: `${id}|`, existing: await get(`${id}|`) };
  if (request.itemKey.split('|').length < 3) return { id };
  const plain = await get(cardId({ ...request, itemKey: request.itemKey.split('|').slice(0, 2).join('|') }));
  return plain?.itemKey === request.itemKey ? { id: plain.id, existing: plain } : { id };
}

/** Take a mined scene back; a card left with no scene and never reviewed goes with it. */
export async function removeScene(id: string, sceneId: string): Promise<{ removedCard: boolean; card?: Card }> {
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const store = tx.objectStore('cards');
  const card = await result(store.get(id) as IDBRequest<Card | undefined>);
  let removedCard = false;
  if (card) {
    const scenes = card.scenes.filter((s) => s.id !== sceneId);
    // W74: the last line of a card already reviewed stays, and its picture with it.
    if (scenes.length || !card.memory) tx.objectStore('media').delete(sceneId);
    if (!scenes.length && !card.memory) {
      store.delete(id);
      removedCard = true;
    } else if (scenes.length) {
      store.put({ ...card, scenes });
    }
  } else tx.objectStore('media').delete(sceneId);
  await done(tx);
  return { removedCard, card: removedCard ? undefined : card };
}

export async function framesFor(card: Card): Promise<Record<string, string>> {
  const db = await main();
  const store = db.transaction('media').objectStore('media');
  const out: Record<string, string> = {};
  await Promise.all(
    card.scenes.filter((s) => s.hasFrame).map(async (s) => {
      const url = await frameDataUrl(await result(store.get(s.id) as IDBRequest<FrameFields | undefined>));
      if (url) out[s.id] = url;
    }),
  );
  return out;
}

function queueRange(lang: string, status: Card['status'], upTo = Number.MAX_SAFE_INTEGER): IDBKeyRange {
  return IDBKeyRange.bound([lang, status, 0], [lang, status, upTo]);
}

/** Cards with a review due by `now`, earliest first. */
export async function dueCards(lang: string, now: number): Promise<Card[]> {
  const db = await main();
  return result(db.transaction('cards').objectStore('cards').index('queue').getAll(queueRange(lang, 'review', now)) as IDBRequest<Card[]>);
}

/** Cards never answered, oldest first. */
export async function newCards(lang: string): Promise<Card[]> {
  const db = await main();
  return result(db.transaction('cards').objectStore('cards').index('queue').getAll(queueRange(lang, 'new')) as IDBRequest<Card[]>);
}

/** The earliest future review, if any. */
export async function nextDue(lang: string, now: number): Promise<number | undefined> {
  const db = await main();
  const range = IDBKeyRange.bound([lang, 'review', now], [lang, 'review', Number.MAX_SAFE_INTEGER], true);
  const cursor = await result(db.transaction('cards').objectStore('cards').index('queue').openCursor(range));
  return (cursor?.value as Card | undefined)?.due;
}

export async function cardCount(lang: string): Promise<number> {
  const db = await main();
  return result(db.transaction('cards').objectStore('cards').index('queue').count(IDBKeyRange.bound([lang, ''], [lang, '￿'])));
}

/** Answers given since `since`, and how many of them were a card's first. */
export async function reviewsSince(lang: string, since: number): Promise<{ total: number; introduced: number }> {
  const db = await main();
  const rows = await result(db.transaction('reviews').objectStore('reviews').index('at').getAll(IDBKeyRange.bound([lang, since], [lang, Number.MAX_SAFE_INTEGER])) as IDBRequest<ReviewLogEntry[]>);
  return { total: rows.length, introduced: rows.filter((r) => !r.before.memory).length };
}

/** Store the result of an answer and log it. */
export async function saveAnswer(card: Card, rating: Rating, after: CardMemory, at: number, ms?: number): Promise<{ card: Card; logId: number }> {
  const db = await main();
  const tx = db.transaction(['cards', 'reviews'], 'readwrite');
  const next: Card = { ...card, status: 'review', due: after.due, memory: after, introduced: card.introduced ?? at };
  tx.objectStore('cards').put(next);
  const entry: ReviewLogEntry = { cardId: card.id, lang: card.lang, at, rating, before: { status: card.status, due: card.due, memory: card.memory, introduced: card.introduced }, after };
  if (ms != null && Number.isFinite(ms) && ms > 0) entry.ms = Math.round(ms);
  const logId = (await result(tx.objectStore('reviews').add(entry))) as number;
  await done(tx);
  return { card: next, logId };
}

/** Take back an answer: the card returns to how it was and the log entry goes. */
export async function undoAnswer(logId: number): Promise<Card> {
  const db = await main();
  const tx = db.transaction(['cards', 'reviews'], 'readwrite');
  const log = tx.objectStore('reviews');
  const entry = await result(log.get(logId) as IDBRequest<ReviewLogEntry | undefined>);
  if (!entry) throw new Error('that answer can no longer be undone');
  const cards = tx.objectStore('cards');
  const card = await result(cards.get(entry.cardId) as IDBRequest<Card | undefined>);
  if (!card) throw new Error('the card no longer exists');
  const restored: Card = { ...card, ...entry.before };
  if (!entry.before.memory) delete restored.memory;
  if (entry.before.introduced == null) delete restored.introduced;
  cards.put(restored);
  log.delete(logId);
  await done(tx);
  return restored;
}

/** Suspended cards stay stored but are never shown. */
export async function setSuspended(id: string, suspended: boolean): Promise<Card> {
  const db = await main();
  const tx = db.transaction('cards', 'readwrite');
  const store = tx.objectStore('cards');
  const card = await result(store.get(id) as IDBRequest<Card | undefined>);
  if (!card) throw new Error('the card no longer exists');
  const next: Card = { ...card, status: suspended ? 'suspended' : card.memory ? 'review' : 'new' };
  store.put(next);
  await done(tx);
  return next;
}

/** Every card of a language, in no particular order. */
export async function cardsOf(lang: string): Promise<Card[]> {
  const db = await main();
  return result(db.transaction('cards').objectStore('cards').index('queue').getAll(IDBKeyRange.bound([lang, ''], [lang, '\uffff'])) as IDBRequest<Card[]>);
}

/** Suspended cards of a language. */
export async function suspendedCards(lang: string): Promise<Card[]> {
  const db = await main();
  return result(db.transaction('cards').objectStore('cards').index('queue').getAll(queueRange(lang, 'suspended')) as IDBRequest<Card[]>);
}

/** Answers given since `since`, oldest first. */
export async function answersSince(lang: string, since: number): Promise<ReviewLogEntry[]> {
  const db = await main();
  return result(db.transaction('reviews').objectStore('reviews').index('at').getAll(IDBKeyRange.bound([lang, since], [lang, Number.MAX_SAFE_INTEGER])) as IDBRequest<ReviewLogEntry[]>);
}

/**
 * Change a card in one step: `change` gets the stored card and returns the new one, or undefined
 * to leave it as it is. Throws when the card no longer exists.
 */
export async function updateCard(id: string, change: (card: Card) => Card | undefined): Promise<Card> {
  const db = await main();
  const tx = db.transaction('cards', 'readwrite');
  const store = tx.objectStore('cards');
  const card = await result(store.get(id) as IDBRequest<Card | undefined>);
  if (!card) {
    await done(tx);
    throw new Error('the card no longer exists');
  }
  const next = change(card);
  if (next && next !== card) store.put(next);
  await done(tx);
  return next ?? card;
}

/** Store several changed cards at once. */
export async function putCards(cards: Card[]): Promise<void> {
  if (!cards.length) return;
  const db = await main();
  const tx = db.transaction('cards', 'readwrite');
  const store = tx.objectStore('cards');
  for (const card of cards) store.put(card);
  await done(tx);
}

/** Change several cards in one step; `change` returns undefined to leave a card as it is. Returns the changed cards. */
export async function changeCards(ids: string[], change: (card: Card) => Card | undefined): Promise<Card[]> {
  if (!ids.length) return [];
  const db = await main();
  const tx = db.transaction('cards', 'readwrite');
  const store = tx.objectStore('cards');
  const changed: Card[] = [];
  for (const id of new Set(ids)) {
    const card = await result(store.get(id) as IDBRequest<Card | undefined>);
    if (!card) continue;
    const next = change(card);
    if (next && next !== card) {
      store.put(next);
      changed.push(next);
    }
  }
  await done(tx);
  return changed;
}

/** Everything stored for some cards: the cards, their media records and their review log (with its keys). */
export interface CardRecords {
  cards: Card[];
  media: unknown[];
  reviews: { key: IDBValidKey; value: ReviewLogEntry }[];
}

/** Read everything stored for these cards, to keep a copy before deleting them. */
export async function cardRecords(ids: string[]): Promise<CardRecords> {
  const db = await main();
  const tx = db.transaction(['cards', 'media', 'reviews']);
  const out: CardRecords = { cards: [], media: [], reviews: [] };
  for (const id of new Set(ids)) {
    const card = await result(tx.objectStore('cards').get(id) as IDBRequest<Card | undefined>);
    if (!card) continue;
    out.cards.push(card);
    out.media.push(...(await result(tx.objectStore('media').index('card').getAll(id))));
    const index = tx.objectStore('reviews').index('card');
    const [keys, values] = await Promise.all([result(index.getAllKeys(id)), result(index.getAll(id) as IDBRequest<ReviewLogEntry[]>)]);
    keys.forEach((key, i) => out.reviews.push({ key, value: values[i]! }));
  }
  await done(tx);
  return out;
}

/** Delete what `cardRecords` read. */
export async function deleteRecords(records: CardRecords): Promise<void> {
  const db = await main();
  const tx = db.transaction(['cards', 'media', 'reviews'], 'readwrite');
  for (const card of records.cards) tx.objectStore('cards').delete(card.id);
  for (const row of records.media as { id: string }[]) tx.objectStore('media').delete(row.id);
  for (const { key } of records.reviews) tx.objectStore('reviews').delete(key);
  await done(tx);
}

/** Put back what `cardRecords` read, under the same keys. */
export async function putRecords(records: CardRecords): Promise<void> {
  const db = await main();
  const tx = db.transaction(['cards', 'media', 'reviews'], 'readwrite');
  for (const card of records.cards) tx.objectStore('cards').put(card);
  for (const row of records.media) tx.objectStore('media').put(row);
  for (const { key, value } of records.reviews) tx.objectStore('reviews').put(value, key);
  await done(tx);
}

/** The cards with these ids that exist, in one read. */
export async function cardsById(ids: string[]): Promise<Card[]> {
  const db = await main();
  const store = db.transaction('cards').objectStore('cards');
  const found = await Promise.all([...new Set(ids)].map((id) => result(store.get(id) as IDBRequest<Card | undefined>)));
  return found.filter((c): c is Card => Boolean(c));
}

/** W51 (SUB-78): where a card from a saved line can take its picture and sound from, in order. */
async function savedLineMedia(line: { lang: string; id: string }): Promise<string[]> {
  const saved = (await loadBookmarks(line.lang).catch(() => [])).find((b) => b.id === line.id);
  return [momentId(line.id), ...(saved?.cards ?? []).map((c) => c.sceneId)];
}
