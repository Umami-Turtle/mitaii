/**
 * W64, from the word counts and places in the corpus index. Pure.
 *
 * - DISC-15: how many more words the learner needs before a title they have not started is ready for
 *   them, counting the words that occur most in it first. "Ready" is 95 % of the running words, where it
 *   gets easier (`EASIER_AT` in difficulty.ts, Hu & Nation 2000; Webb & Rodgers 2009 for television).
 * - DISC-11: lines of a video watched again that are all known words now and were not the first time.
 */
import { EASIER_AT, MIN_WORDS } from './difficulty.ts';
import type { SourceIndex } from './corpus.ts';
import { coverageOf, leftOut, stateAt, type RecordOf } from './words.ts';

/** Words still needed until `target` of the running words are known; undefined when there is too little text. */
export function wordsToReady(counts: ReadonlyMap<string, number>, auto: ReadonlySet<string>, recordOf: RecordOf, target = EASIER_AT, rest = 0): number | undefined {
  const all = rest ? coverageOf(counts, auto, recordOf, rest) : undefined;
  let total = 0;
  let known = 0;
  const unknown: number[] = [];
  for (const [key, n] of counts) {
    const record = recordOf(key);
    if (leftOut(key, auto, record)) continue;
    total += n;
    if (record?.state === 'known') known += n;
    else unknown.push(n);
  }
  if (total < MIN_WORDS) return undefined;
  if (all) ({ total, known } = all);
  unknown.sort((a, b) => b - a);
  let words = 0;
  while (known < target * total && words < unknown.length) known += unknown[words++]!;
  // Words a public count leaves out may be needed too: then no number is given.
  return known < target * total ? undefined : words;
}

/** A line needs this many different words to count as understood. **Assumed**: "Ja, genau." proves little. */
export const MIN_LINE_WORDS = 2;
/** The second watching starts at least this long after the first one. **Assumed**: a break is not a second watching. */
export const AGAIN_AFTER_MS = 20 * 3600_000;
/** And the time spent adds up to more than one watching. **Assumed.** */
export const AGAIN_SHARE = 1.2;

export interface Watching {
  startedAt: number;
  watchedMs: number;
}

/** When a video watched twice was first watched; undefined when it was only watched once (or in parts). */
export function firstWatching(sessions: readonly Watching[], durationMs: number | undefined): number | undefined {
  if (sessions.length < 2 || !durationMs) return undefined;
  const starts = sessions.map((s) => s.startedAt);
  const first = Math.min(...starts);
  if (Math.max(...starts) - first < AGAIN_AFTER_MS) return undefined;
  return sessions.reduce((n, s) => n + s.watchedMs, 0) >= durationMs * AGAIN_SHARE ? first : undefined;
}

/**
 * Indexes of the units whose words are all known now, with at least one that was not at `firstAt`.
 * The index keeps the first places of very common words only; a word not known that occurs more often
 * than that could be in any later line, so lines after its last kept place are not claimed.
 */
export function understoodSince(index: Pick<SourceIndex, 'counts' | 'places' | 'auto' | 'units'>, recordOf: RecordOf, firstAt: number): number[] {
  const auto = new Set(index.auto);
  const words = new Map<number, { count: number; gained: boolean; unknown: boolean }>();
  let sureUntil = Infinity;
  for (const [key, places] of Object.entries(index.places)) {
    const record = recordOf(key);
    if (leftOut(key, auto, record)) continue;
    const known = record?.state === 'known';
    const before = known && stateAt(record, firstAt) === 'known';
    if (!known && (index.counts[key] ?? 0) > places.length) sureUntil = Math.min(sureUntil, places.at(-1) ?? 0);
    for (const at of new Set(places)) {
      const line = words.get(at) ?? { count: 0, gained: false, unknown: false };
      line.count++;
      line.unknown ||= !known;
      line.gained ||= known && !before;
      words.set(at, line);
    }
  }
  return [...words]
    .filter(([at, w]) => at <= sureUntil && !w.unknown && w.gained && w.count >= MIN_LINE_WORDS)
    .map(([at]) => at)
    .sort((a, b) => a - b);
}
