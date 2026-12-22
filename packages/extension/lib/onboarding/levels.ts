/**
 * ONB-11: level presets, a quick alternative to the vocabulary check. A level stands for a number of
 * words, and the most common words up to a share of that number are taken as known, through the
 * same seeding as the check (seed.ts) but with its own reason, so it can be undone.
 *
 * No level's own word list is used: JLPT has published no official list since 2010, the HSK and
 * Goethe-Institut lists carry no open licence we could rely on, and community lists differ. Levels are
 * matched to frequency bands by their usual size instead, and the page says "about": a rough guide.
 *
 * Sizes (cumulative words): JLPT N5–N1 as commonly cited (about 800, 1,500, 3,750, 6,000, 10,000;
 * **Assumed**); HSK 3.0 levels 1–6 from the 2021 standard (500, 1,272, 2,245, 3,245, 4,316, 5,456)
 * and levels 7–9, one band of 11,092 there, spread across 7,000, 9,000 and 11,000 (**Assumed**);
 * CEFR A1–C2 for German after the Goethe-Institut's A1–B1 lists (about 650, 1,300, 2,400) and
 * rough steps above (4,000, 6,500, 9,000; **Assumed**). Everything is capped at the 10,000 words the
 * check covers.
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
      { name: 'N5', words: 800 },
      { name: 'N4', words: 1500 },
      { name: 'N3', words: 3750 },
      { name: 'N2', words: 6000 },
      { name: 'N1', words: 10000 },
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
      { name: 'HSK 7', words: 7000 },
      { name: 'HSK 8', words: 9000 },
      { name: 'HSK 9', words: 11000 },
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
for (const lang of ['es', 'fr', 'it', 'pt', 'ru', 'uk', 'pl', 'el', 'tr', 'ar', 'he', 'fa', 'nl', 'sv', 'th']) LEVELS[lang] = { scale: 'cefr', levels: CEFR_ROUGH };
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

/** How many of the most common words a level seeds. */
export function levelSeedRank(level: Level): number {
  return Math.min(TOP_WORDS, Math.round(Math.min(level.words, TOP_WORDS) * LEVEL_SHARE));
}
