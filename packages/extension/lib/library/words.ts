/**
 * W55: what a series' (or book's, or volume's) word counts mean for this learner.
 *
 * - DISC-02: the share of running words known (the engine's KNOW-18 rule on counts: ignored words, and
 *   names, numbers and the like the learner has not marked, are left out; only `known` counts as known).
 * - DISC-05: "the 50 words that make up most of what you don't know here": the words not known yet,
 *   ranked by how much of the unknown running text each covers. A word that is already being learnt
 *   with a card counts as not known in the share (it is not known yet) but is not offered again.
 * - DISC-10: "you now understand X % of this show" over time: the same share with each word's state as
 *   it was at the end of each week, from the change that put it in its state now (one step of history,
 *   as the toolbar popup's "since you started watching" does: a word changed twice in a week counts in
 *   its state before the last change; **Assumed** rare enough not to matter).
 */
import type { KnowledgeRecord, KnowledgeState } from '@mitaii/engine/view';
import type { Coverage } from './difficulty.ts';

/** What the share needs of each word's record. */
export type RecordOf = (key: string) => Pick<KnowledgeRecord, 'state' | 'change'> | undefined;

const marked = (r: Pick<KnowledgeRecord, 'change'> | undefined) => r?.change?.cause === 'mark';

/** Left out of the share: ignored, or a name or number the learner did not mark. */
export function leftOut(key: string, auto: ReadonlySet<string>, record: ReturnType<RecordOf>): boolean {
  if (record?.state === 'ignored') return true;
  return auto.has(key) && !marked(record);
}

/**
 * The share of running words known, as running words counted and known. `rest` (W73): running words a public
 * count leaves out at its rare end; they are taken as known as often as the rarest tenth that is listed.
 */
export function coverageOf(counts: ReadonlyMap<string, number>, auto: ReadonlySet<string>, recordOf: RecordOf, rest = 0): Coverage {
  let total = 0;
  let known = 0;
  const listed: [n: number, known: boolean][] = [];
  for (const [key, n] of counts) {
    const record = recordOf(key);
    if (leftOut(key, auto, record)) continue;
    const knows = record?.state === 'known';
    total += n;
    if (knows) known += n;
    if (rest) listed.push([n, knows]);
  }
  if (!rest || !total) return { total, known };
  listed.sort((a, b) => a[0] - b[0]);
  let seen = 0;
  let right = 0;
  for (const [n, knows] of listed) {
    if (seen >= total / 10) break;
    seen += n;
    if (knows) right += n;
  }
  return { total: total + rest, known: known + Math.round((rest * right) / seen) };
}

/** A record's state as it was at a time: before its last change, if that change came later. */
export function stateAt(record: Pick<KnowledgeRecord, 'state' | 'change'> | undefined, at: number): KnowledgeState | undefined {
  if (!record) return undefined;
  if (record.change && record.change.at > at) return record.change.from;
  return record.state;
}

/** The share known at each of the given times (each a week's end), oldest first. */
export function coverageOver(counts: ReadonlyMap<string, number>, auto: ReadonlySet<string>, recordOf: RecordOf, times: readonly number[]): Coverage[] {
  return times.map((at) =>
    coverageOf(counts, auto, (key) => {
      const r = recordOf(key);
      if (!r) return undefined;
      const state = stateAt(r, at);
      return state === undefined ? undefined : { state, change: r.change && r.change.at <= at ? r.change : undefined };
    }),
  );
}

export interface UnknownWord {
  key: string;
  /** Running words it makes up here. */
  count: number;
  /** Of the unknown running words here, 0–1. */
  share: number;
  /** This word and every word before it in the list, 0–1. */
  cumulative: number;
  state?: KnowledgeState;
}

export interface UnknownList {
  /** Running words counted, and those not known. */
  total: number;
  unknown: number;
  /** Different words not known. */
  distinct: number;
  words: UnknownWord[];
  /** What the listed words make up of the unknown running words, 0–1. */
  covered: number;
}

/** Not offered again: known, ignored, being learnt with a card, or left out. */
const OFFERED: ReadonlySet<KnowledgeState | undefined> = new Set([undefined, 'new', 'seen', 'lookedUp']);

/** DISC-05: the words not known yet that make up most of the unknown running words, biggest first. */
export function unknownWords(counts: ReadonlyMap<string, number>, auto: ReadonlySet<string>, recordOf: RecordOf, limit = 50): UnknownList {
  let total = 0;
  let unknown = 0;
  let distinct = 0;
  const offered: { key: string; count: number; state?: KnowledgeState }[] = [];
  for (const [key, n] of counts) {
    const record = recordOf(key);
    if (leftOut(key, auto, record)) continue;
    total += n;
    if (record?.state === 'known') continue;
    unknown += n;
    distinct++;
    if (OFFERED.has(record?.state)) offered.push({ key, count: n, state: record?.state });
  }
  offered.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  let running = 0;
  const words = offered.slice(0, limit).map((w) => {
    running += w.count;
    return { ...w, share: unknown ? w.count / unknown : 0, cumulative: unknown ? running / unknown : 0 };
  });
  return { total, unknown, distinct, words, covered: unknown ? running / unknown : 0 };
}
