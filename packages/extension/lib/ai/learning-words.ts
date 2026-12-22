/**
 * W72 (AI-11, OUT-02): the words of a language in learning, from the cards: word cards not suspended,
 * answered at least once, whose memory is not firm yet or whose review is due. The soonest due first.
 */
import type { Card } from '../cards.ts';
import { cardsOf } from '../cards-db.ts';
import type { OfferedWord } from './writing.ts';

/** From this many days between reviews a word counts as learned (as "mature" does on the review page; **Assumed**). */
export const LEARNED_DAYS = 21;
const DAY_MS = 86_400_000;

export function inLearning(card: Pick<Card, 'kind' | 'itemKey' | 'status' | 'due' | 'memory'>, now: number): boolean {
  if (card.kind !== 'word' || !card.itemKey || card.status !== 'review' || !card.memory) return false;
  return card.due <= now || card.due - card.memory.lastReview < LEARNED_DAYS * DAY_MS;
}

export async function learningWords(lang: string, now = Date.now()): Promise<OfferedWord[]> {
  const seen = new Set<string>();
  return (await cardsOf(lang))
    .filter((c) => inLearning(c, now))
    .sort((a, b) => a.due - b.due)
    .filter((c) => !seen.has(c.itemKey!) && Boolean(seen.add(c.itemKey!)))
    .map((c) => ({ key: c.itemKey!, headword: c.headword, ...(c.gloss && { gloss: c.gloss }) }));
}
