/**
 * W64: listening in the library (KNOW-27, LISTEN-02). Pure.
 *
 * - The share of a title's running words the learner probably catches by ear, from the word counts in
 *   the corpus index: the rule of the engine's `title_scores` on counts. A word counts with its by-ear
 *   estimate when it is known, and not at all when it is not. It is an estimate and is shown as one.
 * - The lines to practise for words often missed by ear: lines whose sound is kept come first, then
 *   other lines of the learner's library, which a computer voice reads.
 */
import type { SourceIndex, SourceKind } from './corpus.ts';
import { leftOut, type RecordOf } from './words.ts';

/** The by-ear estimate of a word, 0–1 (undefined: no record). */
export type EarOf = (key: string) => number | undefined;

/** The share of running words probably caught by ear, 0–1; undefined when nothing counts. */
export function earShare(counts: ReadonlyMap<string, number>, auto: ReadonlySet<string>, recordOf: RecordOf, earOf: EarOf): number | undefined {
  let total = 0;
  let caught = 0;
  for (const [key, n] of counts) {
    const record = recordOf(key);
    if (leftOut(key, auto, record)) continue;
    total += n;
    if (record?.state === 'known') caught += n * (earOf(key) ?? 0);
  }
  return total ? caught / total : undefined;
}

/** Lines practised in one go, and at most this many for one word. **Assumed.** */
export const MISSED_LINES = 40;
export const LINES_PER_WORD = 3;

/**
 * One line of each word in turn, most missed word first, then a second of each, so one word never
 * fills a round. A line is used once, for the most missed of its words.
 */
export function inTurn<T extends { id: string; text: string }>(words: readonly string[], linesOf: (key: string) => readonly T[], limit = MISSED_LINES, perWord = LINES_PER_WORD): (T & { focus: string })[] {
  const out: (T & { focus: string })[] = [];
  const used = new Set<string>();
  const queues = words.map((key) => ({ key, lines: [...linesOf(key)], taken: 0 }));
  for (let turn = 0; turn < perWord && out.length < limit; turn++) {
    for (const q of queues) {
      if (out.length >= limit) break;
      let line: T | undefined;
      while ((line = q.lines.shift()) && used.has(line.text.trim()));
      if (!line) continue;
      used.add(line.text.trim());
      out.push({ ...line, focus: q.key });
    }
  }
  return out;
}

/** What was heard comes before what was read. */
const KIND_ORDER: Record<SourceKind, number> = { episode: 0, subtitles: 1, book: 2, manga: 3 };
/** A line to listen to: long enough to have something around the word, short enough to hold in mind. */
const MIN_CHARS = 6;
const MAX_CHARS = 120;

/** Places in the library with a word: heard lines first, then newest, and short lines before long ones. */
export function placesToHear(indexes: readonly SourceIndex[], key: string, limit = LINES_PER_WORD): { index: SourceIndex; unit: number }[] {
  const found: { index: SourceIndex; unit: number; chars: number }[] = [];
  for (const index of indexes) {
    if (index.upcoming) continue;
    for (const unit of index.places[key] ?? []) {
      const chars = [...(index.units[unit]?.text.trim() ?? '')].length;
      if (chars >= MIN_CHARS && chars <= MAX_CHARS) found.push({ index, unit, chars });
    }
  }
  found.sort((a, b) => KIND_ORDER[a.index.kind] - KIND_ORDER[b.index.kind] || b.index.at - a.index.at || a.chars - b.chars);
  return found.slice(0, limit).map(({ index, unit }) => ({ index, unit }));
}
