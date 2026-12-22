/**
 * SRS-33 (W64): dictation as a review question. The line heard is typed and compared word by word
 * (`compareDictation`, the comparison of the library's drills, as forgiving as typed answers). The
 * suggested answer follows the card's own word, since that is what the card is about: a sentence card
 * follows the whole line. The line's other words feed the by-ear record once, when the card is answered.
 */
import type { Rating } from '@mitaii/engine';
import type { Card, Scene } from '../cards.ts';
import type { Dictation } from '../library/dictation.ts';

/** The answer a dictation suggests; the learner can pick another. */
export function dictationRating(card: Pick<Card, 'kind'>, scene: Pick<Scene, 'marks'>, result: Dictation): Rating {
  const line: Rating = result.verdict === 'right' ? 'good' : result.verdict === 'close' ? 'hard' : 'again';
  if (card.kind !== 'word') return line;
  const own = result.words.filter((w) => scene.marks.some(([start, end]) => w.start < end && start < w.end));
  if (!own.length) return line;
  if (own.some((w) => w.verdict === 'missed')) return 'again';
  if (own.some((w) => w.verdict === 'close') || result.verdict === 'wrong') return 'hard';
  return 'good';
}

/** The other words of the line, caught and missed; the card's own word is counted by its answer. */
export function heardAndMissed(card: Pick<Card, 'itemKey'>, result: Dictation): { caught: string[]; missed: string[] } {
  const missed = new Set<string>();
  const caught = new Set<string>();
  for (const w of result.words) {
    if (!w.key || w.key === card.itemKey) continue;
    (w.verdict === 'missed' ? missed : caught).add(w.key);
  }
  // A word said twice and caught once was heard.
  for (const key of caught) missed.delete(key);
  return { caught: [...caught], missed: [...missed] };
}
