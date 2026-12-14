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

interface Frame {
  id: string;
  cardId: string;
  data: string;
}

export async function getCard(id: string): Promise<Card | undefined> {
  const db = await main();
  return result(db.transaction('cards').objectStore('cards').get(id) as IDBRequest<Card | undefined>);
}

/**
 * Save what was mined: a new card, or one more scene on the word's existing
 * card. Mining the same word in the same sentence twice saves nothing.
 */
export async function addMined(request: MineRequest, entry: Card['entry'], at: number, extra: Partial<Card> = {}): Promise<{ outcome: 'created' | 'sceneAdded' | 'duplicate'; card: Card; sceneId?: string }> {
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const store = tx.objectStore('cards');
  const id = cardId(request);
  const existing = await result(store.get(id) as IDBRequest<Card | undefined>);
  if (existing && hasScene(existing, request.scene.sentence)) {
    await done(tx);
    return { outcome: 'duplicate', card: existing };
  }
  const scene: Scene = { ...request.scene, id: `${id}#${at.toString(36)}`, hasFrame: Boolean(request.frame), at };
  const card: Card = existing
    ? { ...existing, scenes: [...existing.scenes, scene] }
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
  if (request.frame) tx.objectStore('media').put({ id: scene.id, cardId: id, data: request.frame } satisfies Frame);
  await done(tx);
  return { outcome: existing ? 'sceneAdded' : 'created', card, sceneId: scene.id };
}

/** Take a mined scene back; a card left with no scene and never reviewed goes with it. */
export async function removeScene(id: string, sceneId: string): Promise<{ removedCard: boolean; card?: Card }> {
  const db = await main();
  const tx = db.transaction(['cards', 'media'], 'readwrite');
  const store = tx.objectStore('cards');
  const card = await result(store.get(id) as IDBRequest<Card | undefined>);
  tx.objectStore('media').delete(sceneId);
  let removedCard = false;
  if (card) {
    const scenes = card.scenes.filter((s) => s.id !== sceneId);
    if (!scenes.length && !card.memory) {
      store.delete(id);
      removedCard = true;
    } else if (scenes.length) {
      store.put({ ...card, scenes });
    }
  }
  await done(tx);
  return { removedCard, card: removedCard ? undefined : card };
}

export async function framesFor(card: Card): Promise<Record<string, string>> {
  const db = await main();
  const store = db.transaction('media').objectStore('media');
  const out: Record<string, string> = {};
  await Promise.all(
    card.scenes.filter((s) => s.hasFrame).map(async (s) => {
      const frame = await result(store.get(s.id) as IDBRequest<Frame | undefined>);
      if (frame) out[s.id] = frame.data;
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
