/**
 * MINE-13 and MINE-14 (W51): which words of an episode are worth learning, and their best scene. `(bet)`
 *
 * Every unknown word gets a value score from 0 to 100:
 *
 *     value = 100 × common × recurs × learnable
 *
 * - `common` (how common the word is in the language), from its frequency rank r (1 = most common):
 *   `clamp(1.15 − 0.2 × log10 r, 0.1, 1)`: each tenfold rarer costs 0.2 (rank 100 → 0.75, 1,000 → 0.55,
 *   10,000 → 0.35); a word with no rank counts as 0.1.
 * - `recurs` (how often it comes back), from its count here (e), in the other kept episodes of the same
 *   series (s), in what the learner watched before (w, exposures from the knowledge model, at most 30) and,
 *   W73 (MINE-27), in what they plan to watch or read (p, at most 10 per title):
 *   `1 − exp(−(e + 0.5 s + 0.3 p + 0.1 w) / 3)`: once → 0.28, twice → 0.49, five times → 0.81.
 * - `learnable` (how ready the learner is for it): 0.7 for a word met for the first time, 0.9 for a word
 *   met or looked up before; +0.1 when it was looked up this episode (the learner wanted it); × 0.85 for
 *   a long word (over 12 letters, or 4 characters in Japanese and Chinese), × 0.9 when its best scene is
 *   mostly unknown words. W60 (KNOW-21): +0.15 for a clear relative of an English word (*Wasser*, *Haus*).
 *
 * Known and ignored words, and words that already have a card, are left out. A word met once here, never
 * elsewhere in the series, and rare in the language (no rank, or past 20,000) is "fine to skip".
 *
 * The weights are our own guess (`(bet)` in FEATURES.md): measure before trusting them.
 */
import type { KnowledgeState, Token } from '@mitaii/engine/view';

export interface WordFacts {
  /** Frequency rank in the language (1 = most common), when the pack has one. */
  rank?: number;
  /** Exposures before this episode, from the knowledge model. */
  watched?: number;
  /** Looked up before this episode. */
  lookedUpBefore?: boolean;
  /** The word has a card already. */
  hasCard?: boolean;
  /** W60 (KNOW-21): recognisably the same word as in English. */
  cognate?: boolean;
}

export interface Suggestion {
  key: string;
  /** Dictionary form, as a card's headword. */
  headword: string;
  reading?: string;
  gloss?: string;
  entryId?: number;
  pos?: string;
  /** Times in this episode, in other kept episodes of the series. */
  count: number;
  seriesCount: number;
  /** W73 (MINE-27): times in what the learner plans to watch or read. */
  plannedCount?: number;
  rank?: number;
  score: number;
  parts: { common: number; recurs: number; learnable: number };
  /** Line index of its best scene, and the token there. */
  bestLine: number;
  bestToken: number;
  /** Lines it appears in. */
  lines: number[];
  lookedUp: boolean;
  skip: boolean;
}

export const SKIP_RANK = 20_000;
const HIDDEN: ReadonlySet<KnowledgeState> = new Set(['known', 'ignored']);
const UNSPACED = new Set(['ja', 'zh', 'yue']);
const round = (n: number) => Math.round(n * 1000) / 1000;

export function commonOf(rank: number | undefined): number {
  if (rank == null || !Number.isFinite(rank) || rank < 1) return 0.1;
  return round(Math.min(1, Math.max(0.1, 1.15 - 0.2 * Math.log10(rank))));
}

export function recursOf(here: number, series: number, watched: number, planned = 0): number {
  return round(1 - Math.exp(-(here + 0.5 * series + 0.3 * planned + 0.1 * Math.min(30, Math.max(0, watched))) / 3));
}

export function learnableOf(options: { metBefore: boolean; lookedUp: boolean; long: boolean; hardScene: boolean; cognate?: boolean }): number {
  let value = (options.metBefore ? 0.9 : 0.7) + (options.lookedUp ? 0.1 : 0) + (options.cognate ? 0.15 : 0);
  if (options.long) value *= 0.85;
  if (options.hardScene) value *= 0.9;
  return round(Math.min(1, value));
}

export function valueScore(parts: { common: number; recurs: number; learnable: number }): number {
  return Math.round(100 * parts.common * parts.recurs * parts.learnable);
}

export function isLong(word: string, lang: string): boolean {
  const n = [...word].length;
  return UNSPACED.has(lang.split('-')[0]!) ? n > 4 : n > 12;
}

/** A word can be learned: it is a word with an item key that is not a name or a number. */
function learnableToken(token: Token): boolean {
  return Boolean(token.isWord && token.itemKey && !/^\p{N}+$/u.test(token.text) && !/name|proper|人名|地名/i.test(token.pos ?? ''));
}

export interface SuggestInput {
  lang: string;
  /** Tokens of each line of the episode (undefined for a line not analysed). */
  tokens: (Token[] | undefined)[];
  states: Record<string, KnowledgeState>;
  facts: Record<string, WordFacts>;
  /** Times each word appears in the other kept episodes of the same series. */
  seriesCounts?: Record<string, number>;
  /** W73 (MINE-27): times each word comes up in what the learner plans to watch or read. */
  plannedCounts?: Record<string, number>;
  /** Words looked up this episode, and in which lines. */
  lookups?: { line: number; key: string }[];
  /** Lines whose moment is stored (a saved line with its picture and sound): preferred as scenes. */
  withMoment?: ReadonlySet<number>;
}

/** How easy a line is: the share of its other words that are known (or learning). */
function lineEase(tokens: Token[], states: Record<string, KnowledgeState>, except: string): { ease: number; words: number } {
  let words = 0;
  let easy = 0;
  for (const t of tokens) {
    if (!t.isWord || !t.itemKey || t.itemKey === except) continue;
    words++;
    const state = states[t.itemKey];
    if (state === 'known' || state === 'ignored' || state === 'learning') easy++;
  }
  return { ease: words ? easy / words : 1, words: words + 1 };
}

/** Every unknown word of the episode with its value, best first; "fine to skip" words last. */
export function suggestWords(input: SuggestInput): Suggestion[] {
  const found = new Map<string, { token: Token; lines: { line: number; token: number }[] }>();
  input.tokens.forEach((tokens, line) => {
    tokens?.forEach((token, index) => {
      if (!learnableToken(token)) return;
      const key = token.itemKey!;
      const state = input.states[key];
      if (state && HIDDEN.has(state)) return;
      if (input.facts[key]?.hasCard) return;
      const entry = found.get(key) ?? { token, lines: [] };
      entry.lines.push({ line, token: index });
      found.set(key, entry);
    });
  });
  const looked = new Map<string, Set<number>>();
  for (const l of input.lookups ?? []) looked.set(l.key, (looked.get(l.key) ?? new Set()).add(l.line));
  const out: Suggestion[] = [];
  for (const [key, { token, lines }] of found) {
    const facts = input.facts[key] ?? {};
    const count = lines.length;
    const seriesCount = input.seriesCounts?.[key] ?? 0;
    const plannedCount = input.plannedCounts?.[key] ?? 0;
    const lookedLines = looked.get(key);
    // Best scene: the easiest line of a good length, a stored moment first, then where it was looked up.
    let best = lines[0]!;
    let bestScore = -Infinity;
    let bestEase = 1;
    for (const at of lines) {
      const tokens = input.tokens[at.line] ?? [];
      const { ease, words } = lineEase(tokens, input.states, key);
      const lengthFit = words >= 3 && words <= 14 ? 0.2 : words < 3 ? 0 : 0.05;
      const score = ease + lengthFit + (input.withMoment?.has(at.line) ? 0.3 : 0) + (lookedLines?.has(at.line) ? 0.1 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = at;
        bestEase = ease;
      }
    }
    const state = input.states[key];
    const metBefore = Boolean(facts.lookedUpBefore || (facts.watched ?? 0) > count || (state && state !== 'new'));
    const headword = token.lemma || token.text;
    const parts = {
      common: commonOf(facts.rank),
      recurs: recursOf(count, seriesCount, Math.max(0, (facts.watched ?? 0) - count), plannedCount),
      learnable: learnableOf({ metBefore, lookedUp: Boolean(lookedLines), long: isLong(headword, input.lang), hardScene: bestEase < 0.5, cognate: facts.cognate }),
    };
    const skip = count === 1 && seriesCount === 0 && plannedCount === 0 && (facts.rank == null || facts.rank > SKIP_RANK) && !lookedLines;
    out.push({
      key,
      headword,
      reading: token.reading,
      gloss: token.gloss,
      entryId: token.entryIds?.[0],
      pos: token.pos,
      count,
      seriesCount,
      ...(plannedCount > 0 && { plannedCount }),
      rank: facts.rank,
      score: valueScore(parts),
      parts,
      bestLine: best.line,
      bestToken: best.token,
      lines: [...new Set(lines.map((l) => l.line))],
      lookedUp: Boolean(lookedLines),
      skip,
    });
  }
  return out.sort((a, b) => Number(a.skip) - Number(b.skip) || b.score - a.score || a.bestLine - b.bestLine);
}

/** How often each word appears in some lines (for the series counts). */
export function countWords(tokens: (Token[] | undefined)[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of tokens) for (const t of line ?? []) if (t.isWord && t.itemKey) out[t.itemKey] = (out[t.itemKey] ?? 0) + 1;
  return out;
}
