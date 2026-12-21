/**
 * Due words in the wild (SRS-15, SRS-16, SRS-17; W54), in the background.
 *
 * - **Marked (SRS-15).** The analysis of a line reports which of its words have a card due on this
 *   review day (`dueKeysIn`), and the overlay, reader and manga page draw a small dot over them.
 * - **In-the-wild review (SRS-16, a bet, off by default).** While a due word is on screen, the "got
 *   it" key (Y) answers its card "good"; looking the word up answers it "again". Both are ordinary
 *   answers with `source: 'wild'` on their review-log entry, so they show in the card's history and
 *   the usual undo takes them back.
 * - **Exposure nudge (SRS-17, a bet, off by default: `exposureNudge` in the review settings).** A word
 *   met without a lookup pushes its card's next review a little later: 5 % of the current interval,
 *   at most a day, once a review day per card, and never more than 20 % of the interval in all
 *   before the card is reviewed again. Never for new cards, cards still in their first steps
 *   (shorter than a day) or cards already due.
 */
import type { Card, ReviewLogEntry } from '../cards.ts';
import { cardsOf, dueCards, putCards } from '../cards-db.ts';
import { done, main, result } from '../db.ts';
import { answer } from '../reviews.ts';
import { cardsChanged } from '../review/changes.ts';
import { currentDay, dueToday } from '../review/day.ts';
import { loadReviewSettings } from '../review/settings.ts';
import { loadKnowingSettings } from './settings.ts';

const DAY_MS = 86_400_000;
/** SRS-17 (**Assumed**): the share of the interval one nudge adds, its most, and the most in all. */
export const NUDGE_SHARE = 0.05;
export const NUDGE_MAX_MS = DAY_MS;
export const NUDGE_TOTAL_SHARE = 0.2;

/** A card's nudges since its last review (SRS-17). */
export interface Nudged {
  /** The review they follow (`memory.lastReview`). */
  since: number;
  /** Milliseconds added in all, and the review day of the last nudge. */
  total: number;
  day: number;
}

/** Cards of a language due on this review day, by item key. */
async function dueByKey(lang: string, now = Date.now()): Promise<Map<string, Card[]>> {
  const day = await currentDay(now);
  const out = new Map<string, Card[]>();
  for (const card of await dueCards(lang, day.end)) {
    if (!card.itemKey || card.status === 'suspended' || (card.buriedUntil ?? 0) > now || !dueToday(card, day, now)) continue;
    out.set(card.itemKey, [...(out.get(card.itemKey) ?? []), card]);
  }
  return out;
}

/** Of these item keys, those whose card is due today (SRS-15). Empty when the dots are turned off. */
export async function dueKeysIn(lang: string, keys: Iterable<string>, now = Date.now()): Promise<string[]> {
  if (!(await loadKnowingSettings()).dueDots) return [];
  const due = await dueByKey(lang, now);
  if (!due.size) return [];
  return [...new Set(keys)].filter((k) => due.has(k));
}

export interface WildAnswer {
  cardId: string;
  logId: number;
  rating: 'good' | 'again';
}

/**
 * Answers the due card of a word met in the wild (SRS-16): "good" for the got-it key, "again" for a
 * lookup. Nothing when the setting is off or the word has no card due today.
 */
export async function wildAnswer(lang: string, key: string, passed: boolean, now = Date.now()): Promise<WildAnswer | null> {
  if (!(await loadKnowingSettings()).wildReview) return null;
  const card = (await dueByKey(lang, now)).get(key)?.[0];
  if (!card) return null;
  const rating = passed ? 'good' : 'again';
  const saved = await answer(card.id, rating, undefined, { wild: true });
  await tagWild(saved.logId);
  return { cardId: card.id, logId: saved.logId, rating };
}

/** Marks a review-log entry as answered in the wild, for the card's history. */
async function tagWild(logId: number): Promise<void> {
  const db = await main();
  const tx = db.transaction('reviews', 'readwrite');
  const log = tx.objectStore('reviews');
  const entry = await result(log.get(logId) as IDBRequest<ReviewLogEntry | undefined>);
  if (entry) log.put({ ...entry, source: 'wild' }, logId);
  await done(tx);
}

/** The nudge for one card met in the wild (SRS-17), or undefined for none. Pure, for tests. */
export function nudgeOf(card: Pick<Card, 'status' | 'due' | 'memory'> & { nudged?: Nudged }, now: number, day: number): { due: number; nudged: Nudged } | undefined {
  const m = card.memory;
  if (card.status !== 'review' || !m || card.due <= now) return undefined;
  const interval = card.due - m.lastReview;
  if (interval < DAY_MS) return undefined;
  const prior = card.nudged && card.nudged.since === m.lastReview ? card.nudged : { since: m.lastReview, total: 0, day: -1 };
  if (prior.day === day) return undefined;
  // The interval as scheduled, without the nudges already added.
  const base = interval - prior.total;
  const add = Math.min(base * NUDGE_SHARE, NUDGE_MAX_MS, base * NUDGE_TOTAL_SHARE - prior.total);
  if (!(add >= 60_000)) return undefined;
  return { due: Math.round(card.due + add), nudged: { since: m.lastReview, total: Math.round(prior.total + add), day } };
}

/** Words met without a lookup (exposures): nudges their cards' reviews a little later when SRS-17 is on. */
export async function nudgeForExposure(lang: string, keys: readonly string[], now = Date.now()): Promise<number> {
  if (!keys.length || !(await loadReviewSettings()).exposureNudge) return 0;
  const wanted = new Set(keys);
  const day = (await currentDay(now)).day;
  const changed: Card[] = [];
  for (const card of await cardsOf(lang)) {
    if (!card.itemKey || !wanted.has(card.itemKey)) continue;
    const n = nudgeOf(card as Card & { nudged?: Nudged }, now, day);
    if (!n) continue;
    const next = { ...card, due: n.due, nudged: n.nudged } as Card & { nudged: Nudged };
    if (next.memory) next.memory = { ...next.memory, due: n.due };
    changed.push(next);
  }
  if (changed.length) {
    await putCards(changed);
    cardsChanged(lang);
  }
  return changed.length;
}
