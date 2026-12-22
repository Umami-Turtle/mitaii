/**
 * ONB-10 (W74): the cards mitaii sent to Anki, kept in step both ways, when the learner turned it on for a
 * language. Background only; one run at a time (handler.ts).
 *
 * Answers. An answer given in Anki is an answer to the card here, at the time it was given, and moves its next
 * review; an answer given here is given in Anki too (`answerCards`), one for each sitting, since Anki dates it to
 * the moment it hears of it. Each side's answers are taken once: Anki's by their id (the time in ms), kept as
 * `anki.seen`; ours up to `anki.told`. An answer about to be given to Anki is noted first (`anki.sending`), so one
 * whose reply was lost is found in Anki's history and neither given twice nor taken back as an answer of Anki's.
 *
 * Fields. Each field is compared with how both sides had it last (`anki.base`): changed here only, it goes to the
 * note; changed in Anki only, the learner's notes and the meaning come here and other fields stay as they are
 * there; changed on both sides, nothing is overwritten. A note first seen only gets its base.
 *
 * Nothing is deleted in Anki, and nothing here because a note is gone there. Not carried over: suspending,
 * burying, deleting, taking an answer back, tags, decks, pictures and sounds.
 *
 * Actions used (Documented: AnkiConnect's API_LEGACY.md): `notesInfo` (`{}` for a note that is gone),
 * `getReviewsOfCards`, `cardsInfo`, `answerCards` (one boolean each), `updateNoteFields`.
 */
import { RATINGS, type CardMemory, type Rating, type Scheduler } from '@mitaii/engine';
import type { Card, ReviewLogEntry } from '../cards.ts';
import { cardRecords, cardsOf, updateCard } from '../cards-db.ts';
import { done, main, result } from '../db.ts';
import { decodeEntities, fieldText } from '../portability/anki-text.ts';
import { hashText } from '../sync/format.ts';
import { AnkiError, invoke, type AnkiCardInfo, type AnkiClientOptions } from './client.ts';
import { noteFields, type FieldMapping, type FieldSource } from './mapping.ts';
import type { AnkiSendTarget } from './settings.ts';

export interface TwoWayResult {
  /** Answers taken from Anki. */
  in: number;
  /** Answers given to Anki. */
  out: number;
  /** Notes changed there, and cards here changed from a note. */
  notes: number;
  cards: number;
  /** Cards whose note is gone in Anki. */
  gone: number;
}

export interface TwoWayParts {
  scheduler: Scheduler;
  /** After answers of Anki's were recorded for a card. */
  answered(card: Card, last: { at: number; rating: Rating }): Promise<unknown>;
}

interface NoteInfo {
  noteId?: number;
  modelName?: string;
  fields?: Record<string, { value: string; order: number }>;
  cards?: number[];
}
interface AnkiReview {
  /** When it was answered, in ms: also its id. */
  id: number;
  ease: number;
  /** How long the learner took, in ms. */
  time: number;
  /** 0 learning, 1 review, 2 relearning, 3 filtered deck, 4 set by hand, 5 rescheduled. */
  type: number;
}
type Link = NonNullable<Card['anki']>;

/** An answer here waits this long, so one taken back at once never reaches Anki. */
export const SETTLE_MS = 120_000;
/** Answers closer together than this are one sitting: Anki is given its first, the one that tells what was known. */
const SITTING_MS = 12 * 3_600_000;
/** At most so many answers in one run; the rest go with the next. */
const MAX_ANSWERS = 300;
const CHUNK = 100;
const PLAIN: ReadonlySet<FieldSource> = new Set(['sentence', 'word', 'reading', 'meaning', 'source', 'translation', 'notes', 'answer']);

const isAnswer = (r: AnkiReview) => r.ease >= 1 && r.ease <= 4 && r.type <= 3;
const same = (text: string) => hashText(text.normalize('NFC').replace(/&nbsp;| /g, ' ').trim());

/**
 * Records answers of Anki's in one step: those not yet here go into the history; one later than the card's
 * last answer moves its schedule, an earlier one does not. The same answer twice changes nothing.
 */
export async function takeAnswers(id: string, answers: AnkiReview[], scheduler: Scheduler, link: Partial<Link>): Promise<{ card?: Card; added: number; last?: { at: number; rating: Rating } }> {
  const db = await main();
  const tx = db.transaction(['cards', 'reviews'], 'readwrite');
  const cards = tx.objectStore('cards');
  const log = tx.objectStore('reviews');
  const stored = await result(cards.get(id) as IDBRequest<Card | undefined>);
  if (!stored?.anki) {
    await done(tx);
    return { added: 0 };
  }
  let card = stored;
  const known = ((await result(log.index('card').getAll(id))) as ReviewLogEntry[]).sort((a, b) => a.at - b.at);
  let added = 0;
  let last: { at: number; rating: Rating } | undefined;
  for (const review of [...answers].sort((a, b) => a.id - b.id)) {
    const at = review.id;
    if (known.some((r) => r.at === at)) continue;
    const rating = RATINGS[review.ease - 1]!;
    const newest = at > (card.memory?.lastReview ?? 0);
    const earlier = known.filter((r) => r.at < at).at(-1);
    const memory: CardMemory | undefined = newest ? card.memory : (earlier?.after ?? known[0]?.before.memory);
    const after = scheduler.review(memory, rating, at);
    const entry: ReviewLogEntry = {
      cardId: id,
      lang: card.lang,
      at,
      rating,
      before: { status: memory ? 'review' : 'new', due: memory?.due ?? card.created, memory, introduced: newest ? card.introduced : earlier && card.introduced },
      after,
      from: 'anki',
      ...(review.time > 0 && { ms: review.time }),
    };
    log.add(entry);
    known.push(entry);
    known.sort((a, b) => a.at - b.at);
    added++;
    if (newest) {
      // A suspended card stays so: the learner put it away here.
      card = { ...card, status: card.status === 'suspended' ? 'suspended' : 'review', due: after.due, memory: after, introduced: card.introduced ?? at };
      last = { at, rating };
    }
  }
  const next: Card = { ...card, anki: { ...stored.anki, ...link } };
  if (!link.sending) delete next.anki!.sending;
  if (JSON.stringify(next) !== JSON.stringify(stored)) cards.put(next);
  await done(tx);
  return { card: next, added, last };
}

/** The answer to give Anki for what was answered here since it last heard, if any. */
export function answerToGive(log: ReviewLogEntry[], told: number, now: number): { rating: Rating; upTo: number } | undefined {
  const all = [...log].sort((a, b) => a.at - b.at);
  const fresh = all.filter((r) => r.at > told && r.at <= now - SETTLE_MS && r.from !== 'anki');
  const latest = fresh.at(-1);
  // Something newer was answered in Anki: that is where the card stands there.
  if (!latest || all.some((r) => r.from === 'anki' && r.at > latest.at)) return undefined;
  let first = latest;
  for (const r of [...fresh].reverse()) if (latest.at - r.at < SITTING_MS) first = r;
  return { rating: first.rating, upTo: latest.at };
}

/** A field's text, with its line breaks. */
const linesOf = (html: string) =>
  html
    .split(/<br\s*\/?>|<\/(?:div|p|li)>|\n/i)
    .map((line) => fieldText(line).text.trim())
    .join('\n')
    .trim();

/** What the note's fields should hold now; its picture and sound are the ones already in it. */
function wanted(card: Card, mapping: FieldMapping, current: Record<string, string>): Record<string, string> {
  const sent = card.anki!.sentAt;
  const scene = card.scenes.find((s) => s.id === card.anki!.scene) ?? card.scenes.filter((s) => s.at <= sent).at(-1) ?? card.scenes.at(-1);
  if (!scene) return {};
  const out: Record<string, string> = {};
  for (const [field, source] of Object.entries(mapping)) {
    if (!PLAIN.has(source) || current[field] === undefined) continue;
    const picture = /<img[^>]*src="(mitaii-[^"]+)"/.exec(current[field])?.[1];
    const sound = /\[sound:(mitaii-[^\]]+)\]/.exec(current[field])?.[1];
    out[field] = noteFields(card, scene, { [field]: source }, { ...(picture && { picture: decodeEntities(picture) }), ...(sound && { sound: decodeEntities(sound) }) })[field] ?? '';
  }
  return out;
}

/** How a note and a card changed since they last agreed (see the top of this file). */
export function compareFields(card: Card, mapping: FieldMapping, current: Record<string, string>): { send: Record<string, string>; take: Partial<Pick<Card, 'notes' | 'gloss'>>; base: Record<string, string> } {
  const send: Record<string, string> = {};
  const take: Partial<Pick<Card, 'notes' | 'gloss'>> = {};
  const base: Record<string, string> = {};
  for (const [field, value] of Object.entries(wanted(card, mapping, current))) {
    const [mine, theirs] = [same(value), same(current[field]!)];
    const before = card.anki?.base?.[field];
    base[field] = `${mine}.${theirs}`;
    if (!before) continue;
    const [mineBefore, theirsBefore] = before.split('.');
    const [here, there] = [mine !== mineBefore, theirs !== theirsBefore];
    if (mine === theirs || (!here && !there)) continue;
    if (here && !there && mineBefore === theirsBefore) {
      send[field] = value;
      base[field] = `${mine}.${mine}`;
    } else if (there && !here && (mapping[field] === 'notes' || mapping[field] === 'meaning')) {
      const text = linesOf(current[field]!);
      if (mapping[field] === 'notes') take.notes = text;
      // A meaning emptied in Anki is no meaning to take.
      else if (text) take.gloss = text;
    }
  }
  return { send, take, base };
}

/** One card's answer to Anki. Noted before it is sent, and settled from Anki's own history. */
async function give(card: Card, ankiCard: number, answer: { rating: Rating; upTo: number }, client: AnkiClientOptions, now: () => number): Promise<boolean> {
  const ease = RATINGS.indexOf(answer.rating) + 1;
  await updateCard(card.id, (c) => (c.anki ? { ...c, anki: { ...c.anki, sending: { at: now(), upTo: answer.upTo, ease } } } : undefined));
  const [given] = await invoke<boolean[]>('answerCards', { answers: [{ cardId: ankiCard, ease }] }, client);
  if (!given) {
    await updateCard(card.id, (c) => (c.anki ? { ...c, anki: { ...c.anki, sending: undefined } } : undefined));
    return false;
  }
  const history = (await invoke<Record<string, AnkiReview[]>>('getReviewsOfCards', { cards: [String(ankiCard)] }, client))[String(ankiCard)] ?? [];
  const newest = Math.max(card.anki?.seen ?? 0, ...history.map((r) => r.id));
  await updateCard(card.id, (c) => (c.anki ? { ...c, anki: { ...c.anki, sending: undefined, seen: newest, told: answer.upTo } } : undefined));
  return true;
}

/** Brings the cards of a language and their notes in step. Throws an `AnkiError` when Anki stops answering. */
export async function syncAnki(lang: string, target: AnkiSendTarget, client: AnkiClientOptions, parts: TwoWayParts, now: () => number = Date.now): Promise<TwoWayResult> {
  const out: TwoWayResult = { in: 0, out: 0, notes: 0, cards: 0, gone: 0 };
  const linked = (await cardsOf(lang)).filter((c) => c.anki?.noteId);
  let answers = 0;
  for (let i = 0; i < linked.length; i += CHUNK) {
    const chunk = linked.slice(i, i + CHUNK);
    const infos = await invoke<NoteInfo[]>('notesInfo', { notes: chunk.map((c) => c.anki!.noteId) }, client);
    const notes = new Map(infos.flatMap((n) => (n?.noteId ? [[n.noteId, n] as const] : [])));
    // The note's first card stands for it: a second one asks the same another way.
    const first = new Map(chunk.flatMap((c) => {
      const cards = notes.get(c.anki!.noteId)?.cards;
      return cards?.length ? [[c.id, Math.min(...cards)] as const] : [];
    }));
    out.gone += chunk.filter((c) => !notes.has(c.anki!.noteId)).length;
    if (!first.size) continue;
    const [histories, states] = await Promise.all([
      invoke<Record<string, AnkiReview[]>>('getReviewsOfCards', { cards: [...first.values()].map(String) }, client),
      invoke<AnkiCardInfo[]>('cardsInfo', { cards: [...first.values()] }, client),
    ]);
    const suspended = new Set(states.filter((s) => s?.queue === -1).map((s) => s.cardId));

    for (const { id } of chunk) {
      const ankiCard = first.get(id);
      const records = ankiCard === undefined ? undefined : await cardRecords([id]);
      let card = records?.cards[0];
      if (!card?.anki || ankiCard === undefined) continue;

      // ---- Anki's answers
      const history = (histories[String(ankiCard)] ?? []).filter(isAnswer).sort((a, b) => a.id - b.id);
      const link: Partial<Link> = {};
      let mine: number | undefined;
      if (card.anki.sending) {
        // The reply was lost: the first answer in Anki after that moment is the one given for it.
        const { at, upTo, ease } = card.anki.sending;
        mine = history.find((r) => r.ease === ease && r.id >= at - 1000 && r.id > (card!.anki!.seen ?? 0))?.id;
        if (mine !== undefined) link.told = upTo;
      }
      const seen = card.anki.seen ?? card.anki.sentAt;
      const fresh = history.filter((r) => r.id > seen && r.id !== mine);
      link.seen = Math.max(seen, ...history.map((r) => r.id));
      const took = await takeAnswers(id, fresh, parts.scheduler, link);
      if (!took.card) continue;
      card = took.card;
      out.in += took.added;
      if (took.added && took.last) await parts.answered(card, took.last);

      // ---- answers given here
      const log = took.added ? (await cardRecords([id])).reviews : records!.reviews;
      const answer = answerToGive(log.map((r) => r.value), card.anki!.told ?? card.anki!.sentAt, now());
      if (answer && !suspended.has(ankiCard) && answers < MAX_ANSWERS) {
        answers++;
        try {
          if (await give(card, ankiCard, answer, client, now)) out.out++;
        } catch (error) {
          // Anki refuses while the learner has this very card open there: `sending` settles it next time.
          if (!(error instanceof AnkiError && error.kind === 'anki')) throw error;
        }
      }

      // ---- fields
      const note = notes.get(card.anki!.noteId);
      if (!note?.fields || note.modelName !== target.model) continue;
      const current = Object.fromEntries(Object.entries(note.fields).map(([name, f]) => [name, f.value]));
      const { send, take, base } = compareFields(card, target.fields, current);
      if (Object.keys(send).length) {
        try {
          await invoke('updateNoteFields', { note: { id: card.anki!.noteId, fields: send } }, client);
          out.notes++;
        } catch (error) {
          if (!(error instanceof AnkiError && error.kind === 'anki')) throw error;
          continue; // open in Anki's editor: next time, against the same base
        }
      }
      const took2 = Object.keys(take).length > 0;
      if (!took2 && JSON.stringify(base) === JSON.stringify(card.anki!.base ?? {})) continue;
      if (took2) out.cards++;
      const before = card;
      await updateCard(id, (c) => {
        if (!c.anki) return undefined;
        // Changed here in this very moment: compared again next time.
        if (took2 && (c.notes !== before.notes || c.gloss !== before.gloss)) return undefined;
        const next: Card = { ...c, ...take };
        if (take.gloss !== undefined) next.senseConfirmed = true;
        const values = took2 ? compareFields({ ...next, anki: { ...c.anki, base: undefined } }, target.fields, current).base : base;
        return { ...next, anki: { ...c.anki, base: values } };
      });
    }
  }
  return out;
}
