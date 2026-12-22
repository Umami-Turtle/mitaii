/**
 * W60: what the German pack knows about how words are used, beside the dictionary itself (`depth.json`,
 * written by `crates/mitaii-pack/src/german_depth.rs`). Data only: usable in pages and in the background.
 */
export interface DepthFile {
  v: 1;
  /** DICT-22: words often said with a word, `[as said, sentences counted, kind]`: `v` a verb, `a` an adjective, `p` a preposition. */
  together?: Record<string, [said: string, count: number, kind: string][]>;
  /** KNOW-21: the English word a word is recognisably the same as. */
  cognates?: Record<string, string>;
  /** KNOW-21: the English word it looks like, and what that one is in German. */
  false_friends?: Record<string, [english: string, german: string]>;
  /** DICT-23: item keys of words learners mix up, and the difference in English and in German ('' when none is written). */
  confused?: [keys: string[], noteEn: string, noteDe: string][];
}

export interface ConfusedWord {
  key: string;
  headword: string;
  gender?: string;
  gloss: string;
}

/** The facts about one word, ready for the panel. */
export interface GermanFacts {
  together: string[];
  cognate?: string;
  falseFriend?: { english: string; german: string };
  confused: { words: ConfusedWord[]; noteEn: string; noteDe: string }[];
}

/** Phrases shown for a word: few enough to read at a glance. */
export const MAX_TOGETHER = 4;

/** Verbs first, and one adjective or preposition with them when there is one. */
function chosen(all: readonly [said: string, count: number, kind: string][]): string[] {
  const verbs = all.filter(([, , kind]) => kind === 'v');
  const others = all.filter(([, , kind]) => kind !== 'v');
  const first = verbs.slice(0, others.length ? MAX_TOGETHER - 1 : MAX_TOGETHER);
  return [...first, ...others.slice(0, MAX_TOGETHER - first.length)].map(([said]) => said);
}

export function factsOf(file: DepthFile | undefined, key: string): GermanFacts & { groups: DepthFile['confused'] } {
  const friend = file?.false_friends?.[key];
  const cognate = file?.cognates?.[key];
  return {
    together: chosen(file?.together?.[key] ?? []),
    ...(cognate && { cognate }),
    ...(friend && { falseFriend: { english: friend[0], german: friend[1] } }),
    confused: [],
    groups: (file?.confused ?? []).filter(([keys]) => keys.includes(key)),
  };
}
