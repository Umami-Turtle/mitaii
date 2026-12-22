/**
 * W73 (DISC-12): the monthly listening check: ten lines the learner has heard, played once a month without
 * their text; for each, tick which of four meanings were in it. The same lines each time, so the months can
 * be compared. Pure logic and the stored results; benchmark-service.ts chooses the lines.
 *
 * - Two of the four meanings are in the line and two are not, so the score of a line is
 *   (right ticks − wrong ticks) / 2: ticking at random or everything comes to nothing on average, and so
 *   does ticking nothing.
 * - Nothing about single lines is shown afterwards: what the learner is told, they would remember next month.
 * - The answers never change what mitaii takes the learner to know: a measure that teaches measures itself.
 *
 * Ten lines are few: one check can be off by about 15 points either way (**Assumed**, from 20 yes-or-no
 * answers of this kind); the page says to look at several months. The results are in `storage.local`
 * (`listeningChecks`) and in backups; the lines with their sound are in the library's database and are not:
 * after a restore a new set starts.
 */
import { browser } from 'wxt/browser';
import type { AudioClip } from '../capture/clip.ts';

export const BENCH_LINES = 10;
/** With fewer lines than this there is no check. **Assumed.** */
export const MIN_BENCH_LINES = 6;
export const BENCH_EVERY = 28 * 86_400_000;
/** From here there is little left to measure on these lines. */
export const TOO_EASY = 0.95;
export const BENCH_KEY = 'listeningChecks';
const MAX_RESULTS = 120;

export interface BenchLine {
  text: string;
  /** Where it is from. */
  title: string;
  /** Its sound as kept with a card or a saved line; without it a computer voice reads the line. */
  clip?: AudioClip;
  options: { text: string; there: boolean }[];
  /** The line's words, names and numbers left out, to say how many of them are known. */
  keys: string[];
}

export interface BenchSet {
  /** The language: one set at a time. */
  id: string;
  made: number;
  lines: BenchLine[];
}

export interface BenchResult {
  at: number;
  /** When the set of lines was made: only results of one set are compared. */
  set: number;
  /** 0–1. */
  score: number;
  /** The share of the lines' running words known on that day, 0–1. */
  known: number;
  lines: number;
}

export interface BenchView {
  /** Enough lines for a check. */
  enough: boolean;
  /** When the set in use was made; missing before the first check. */
  set?: number;
  /** Results of the set in use, oldest first. */
  results: BenchResult[];
  /** Checks with earlier lines. */
  earlier: number;
  /** When the next check is due; missing when it can be done now. */
  due?: number;
}

/** What a page needs of a line: never which meanings are right. */
export interface BenchQuestion {
  text: string;
  clip?: AudioClip;
  options: string[];
}

/** The score of the ticks, 0–1: right ones minus wrong ones, of the right ones there were. */
export function scoreOf(lines: readonly Pick<BenchLine, 'options'>[], ticks: readonly (readonly number[])[]): number {
  let points = 0;
  let there = 0;
  lines.forEach((line, i) => {
    const ticked = new Set(ticks[i] ?? []);
    line.options.forEach((o, j) => {
      if (o.there) there++;
      if (ticked.has(j)) points += o.there ? 1 : -1;
    });
  });
  return there ? Math.min(1, Math.max(0, points / there)) : 0;
}

export function viewOf(results: readonly BenchResult[], set: number | undefined, enough: boolean, now = Date.now()): BenchView {
  const current = set === undefined ? [] : results.filter((r) => r.set === set).sort((a, b) => a.at - b.at);
  const last = current.at(-1);
  const due = last && last.at + BENCH_EVERY;
  return { enough, ...(set !== undefined && { set }), results: current, earlier: results.length - current.length, ...(due && due > now && { due }) };
}

const share = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : undefined);

export function cleanResults(value: unknown): Record<string, BenchResult[]> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([lang, list]) => {
      if (!Array.isArray(list) || !/^[a-z]{2,3}$/.test(lang)) return [];
      const clean = (list as Partial<BenchResult>[]).flatMap((r) => {
        const score = share(r?.score);
        const known = share(r?.known);
        if (score === undefined || known === undefined || !Number.isFinite(r.at) || !Number.isFinite(r.set)) return [];
        return [{ at: r.at!, set: r.set!, score, known, lines: Number.isInteger(r.lines) ? r.lines! : BENCH_LINES }];
      });
      return clean.length ? [[lang, clean.slice(-MAX_RESULTS)]] : [];
    }),
  );
}

export async function loadResults(lang: string): Promise<BenchResult[]> {
  return cleanResults((await browser.storage.local.get(BENCH_KEY))[BENCH_KEY])[lang] ?? [];
}

export async function addResult(lang: string, result: BenchResult): Promise<void> {
  const all = cleanResults((await browser.storage.local.get(BENCH_KEY))[BENCH_KEY]);
  await browser.storage.local.set({ [BENCH_KEY]: { ...all, [lang]: [...(all[lang] ?? []), result].slice(-MAX_RESULTS) } });
}
