/**
 * ONB-11, ONB-12: level presets, a quick alternative to the vocabulary check. Choosing a level takes its
 * words as known, through the same seeding as the check (seed.ts) but with its own reason, so it can be undone.
 *
 * **Which words.** Japanese and Chinese use the level's own list (level-lists.ts; W73). The Japan Foundation has
 * published no JLPT list since 2010, so the JLPT ones are a teacher's reconstruction from older exams. Every
 * other language takes the most common words up to a share of the level's size: the Goethe-Institut's lists
 * carry no open licence, EFLLex and its family are non-commercial.
 *
 * **Sizes** (cumulative words), checked 22 December 2026:
 * - HSK: **Documented**, the standard GF 0025-2021 itself: 500, 1,272, 2,245, 3,245, 4,316, 5,456, and 11,092
 *   for levels 7–9, which it does not divide. Our list has 30 words fewer (not in the dictionary).
 * - JLPT: the lists' own sizes, as found in our dictionary: 684, 1,322, 3,067, 4,869, 8,261. **Documented**
 *   check: the last official specification (2004) had 728, 1,409, 5,035 and 8,009 words for the old levels 4,
 *   3, 2 and 1, which became N5, N4, N2 and N1; N3 was new in 2010 and lies between. (The often cited 800,
 *   1,500, 3,750, 6,000, 10,000 are estimates; they stood here until W73.)
 * - CEFR: the Goethe-Institut's lists state about 650 (A1) and 1,300 (A2) entries, **Documented**; 2,400 for
 *   B1 is a Goethe-Institut blog's lower figure; 4,000, 6,500, 9,000 above are **Assumed**.
 * Everything ranked by frequency is capped at the 10,000 words the check covers.
 */
import { TOP_WORDS } from './vocab-test.ts';

export type LevelScale = 'jlpt' | 'hsk' | 'cefr' | 'topik';

export interface Level {
  /** Shown as is: "N3", "HSK 4", "B1". */
  name: string;
  /** About how many words the level means, cumulative. */
  words: number;
}

export const LEVELS: Record<string, { scale: LevelScale; levels: readonly Level[] }> = {
  ja: {
    scale: 'jlpt',
    levels: [
      { name: 'N5', words: 700 },
      { name: 'N4', words: 1300 },
      { name: 'N3', words: 3050 },
      { name: 'N2', words: 4850 },
      { name: 'N1', words: 8200 },
    ],
  },
  zh: {
    scale: 'hsk',
    levels: [
      { name: 'HSK 1', words: 500 },
      { name: 'HSK 2', words: 1272 },
      { name: 'HSK 3', words: 2245 },
      { name: 'HSK 4', words: 3245 },
      { name: 'HSK 5', words: 4316 },
      { name: 'HSK 6', words: 5456 },
      { name: 'HSK 7–9', words: 11092 },
    ],
  },
  de: {
    scale: 'cefr',
    levels: [
      { name: 'A1', words: 650 },
      { name: 'A2', words: 1300 },
      { name: 'B1', words: 2400 },
      { name: 'B2', words: 4000 },
      { name: 'C1', words: 6500 },
      { name: 'C2', words: 9000 },
    ],
  },
};

/**
 * W56: the languages with a pack built from Wiktionary that ranks words by frequency take the CEFR
 * levels, at the German sizes (**Assumed**: the CEFR does not count words, and these are rough for
 * every language); Korean takes TOPIK 1–6 at its commonly cited sizes (about 800, 1,500, 3,000, 4,500,
 * 6,500, 9,000 words; **Assumed**). Thai (W62) takes the CEFR steps too, over the ranks from the Thai
 * National Corpus. Languages without a pack have no levels, and the level choice is not shown for them.
 */
const CEFR_ROUGH = LEVELS.de!.levels;
for (const lang of ['es', 'fr', 'it', 'pt', 'ru', 'uk', 'pl', 'el', 'tr', 'ar', 'he', 'fa', 'nl', 'sv', 'th', 'vi', 'hi', 'id', 'ur']) LEVELS[lang] = { scale: 'cefr', levels: CEFR_ROUGH };
LEVELS.ko = {
  scale: 'topik',
  levels: [
    { name: 'TOPIK 1', words: 800 },
    { name: 'TOPIK 2', words: 1500 },
    { name: 'TOPIK 3', words: 3000 },
    { name: 'TOPIK 4', words: 4500 },
    { name: 'TOPIK 5', words: 6500 },
    { name: 'TOPIK 6', words: 9000 },
  ],
};

/**
 * The share of a level's size taken as known. A level's words are not exactly the most common
 * ones, so the last stretch before the level's size stays underlined: an underline on a word the
 * learner knows costs a glance, a missing one on a word they don't costs the chance to learn it.
 */
export const LEVEL_SHARE = 0.8;
/** The estimate stored with each word seeded from a level (the check stores its own per band). */
export const LEVEL_P_KNOWN = 0.8;

export function levelsFor(lang: string): readonly Level[] {
  return LEVELS[lang]?.levels ?? [];
}

export function findLevel(lang: string, name: string): Level | undefined {
  return levelsFor(lang).find((l) => l.name === name);
}

/** How many of the most common words a level without a list of its own seeds. */
export function levelSeedRank(level: Level): number {
  return Math.min(TOP_WORDS, Math.round(Math.min(level.words, TOP_WORDS) * LEVEL_SHARE));
}
