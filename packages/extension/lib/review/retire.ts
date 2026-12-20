/**
 * SRS-22: retiring very mature cards. A card remembered for months whose word keeps being met in
 * the wild without being looked up (from the knowledge model: exposures since the last lookup, over
 * several sessions) teaches little more; reviewing it is time taken from words still being learnt.
 * Such cards are suggested in a short list the learner confirms or ignores; nothing is retired
 * silently. A retired card is put aside (suspended, marked `retired`) with its whole history and can
 * be brought back at any time; an ignored suggestion is not made again for `IGNORE_DAYS`.
 *
 * Pure functions, so they are tested without storage. Thresholds are **Assumed**.
 */
import type { KnowledgeRecord } from '@mitaii/engine';
import { DAY_MS, type Card } from '../cards.ts';

/** Stability (days) from which a card counts as very mature: it would be remembered for half a year. */
export const RETIRE_DAYS = 180;
/** Times the word was met since it was last looked up. */
export const RETIRE_EXPOSURES = 12;
/** In at least this many viewing or reading sessions. */
export const RETIRE_SESSIONS = 3;
/** An ignored suggestion comes back after this long, if it still holds. */
export const IGNORE_DAYS = 90;
/** At most this many suggestions at a time. */
export const MAX_SUGGESTIONS = 20;

export interface RetireSuggestion {
  id: string;
  headword: string;
  reading?: string;
  gloss?: string;
  /** Days the card would be remembered for. */
  stability: number;
  /** Times met since the last lookup, and in how many sessions. */
  exposures: number;
  sessions: number;
}

/** Cards worth retiring, most mature first. `records` are the knowledge records of their words. */
export function retireSuggestions(cards: readonly Card[], records: ReadonlyMap<string, KnowledgeRecord>, now: number): RetireSuggestion[] {
  const out: RetireSuggestion[] = [];
  for (const card of cards) {
    if (card.kind !== 'word' || card.status !== 'review' || card.retired || !card.memory || !card.itemKey) continue;
    if (card.memory.stability < RETIRE_DAYS) continue;
    if (card.retireIgnored && now - card.retireIgnored < IGNORE_DAYS * DAY_MS) continue;
    const record = records.get(card.itemKey);
    if (!record) continue;
    const exposures = record.streak ?? 0;
    const sessions = record.streakSessions ?? 0;
    // Met in the wild since the card was last answered, and never looked up in that run.
    if (exposures < RETIRE_EXPOSURES || sessions < RETIRE_SESSIONS || record.lastSeen <= card.memory.lastReview) continue;
    out.push({ id: card.id, headword: card.headword, reading: card.reading, gloss: card.gloss, stability: card.memory.stability, exposures, sessions });
  }
  return out.sort((a, b) => b.stability - a.stability || b.exposures - a.exposures).slice(0, MAX_SUGGESTIONS);
}

/** The card retired: put aside with its history. */
export function retired(card: Card, now: number): Card {
  const next: Card = { ...card, status: 'suspended', retired: now };
  delete next.retireIgnored;
  return next;
}

/** The card brought back from retirement: due now, so the next session checks it; not suggested again for a while. */
export function unretired(card: Card, now: number): Card {
  if (!card.retired) return card;
  const next: Card = { ...card, status: card.memory ? 'review' : 'new', due: card.memory ? Math.min(card.due, now) : card.due, retireIgnored: now };
  delete next.retired;
  return next;
}
