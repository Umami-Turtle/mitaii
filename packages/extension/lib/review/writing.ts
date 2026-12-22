/**
 * SRS-34 (W73): a character written from memory as a review card, pure. Writing and reading a character are
 * separate skills, so it is a card of its own with its own schedule, asked for one character at a time by
 * the learner (the character page); nothing about it touches what is known of any word.
 */
import type { Rating } from '@mitaii/engine';
import type { Card, Scene } from '../cards.ts';
import type { WritingResult } from '../lang-details/writing.ts';

export const WRITING_LANGS = ['ja', 'zh'];
/** Scenes a writing card takes from the learner's word cards. */
export const MAX_WRITING_SCENES = 5;

export const writingCardId = (lang: string, char: string): string => `c:${lang}:${char}`;

/**
 * What one go suggests; the learner can always choose otherwise. Every stroke by oneself, with a slip allowed
 * for every six strokes: Good. Up to half of the strokes in trouble (a stroke that had to be shown counts
 * twice): Hard. More: Again. Easy is never suggested: only the learner knows it was. **Assumed**, not
 * fitted to anyone's reviews.
 */
export function writingRating({ strokes, misses, shown }: WritingResult): Rating {
  if (!shown && misses <= Math.floor(strokes / 6)) return 'good';
  return misses + 2 * shown <= Math.max(1, strokes / 2) ? 'hard' : 'again';
}

/** Where the character stands in a line. */
export function marksOf(line: string, char: string): [number, number][] {
  const out: [number, number][] = [];
  for (let at = line.indexOf(char); at >= 0; at = line.indexOf(char, at + char.length)) out.push([at, at + char.length]);
  return out;
}

/** The learner's own lines with a word written with the character, newest first, one of each line. */
export function writingScenes(cards: readonly Pick<Card, 'kind' | 'headword' | 'scenes'>[], char: string): Scene[] {
  const lines = new Set<string>();
  return cards
    .filter((c) => c.kind === 'word' && c.headword.includes(char))
    .flatMap((c) => c.scenes)
    .sort((a, b) => b.at - a.at)
    .flatMap((scene) => {
      const marks = marksOf(scene.sentence, char);
      if (!marks.length || lines.has(scene.sentence)) return [];
      lines.add(scene.sentence);
      return [{ ...scene, marks }];
    })
    .slice(0, MAX_WRITING_SCENES);
}
