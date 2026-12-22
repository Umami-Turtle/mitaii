/**
 * LISTEN-07 (W64): how fast a title's lines are spoken, from its subtitles: words a minute, or characters
 * a minute where words are not written apart (Japanese, Chinese, Thai). Pure.
 *
 * Subtitle times include short pauses and subtitles shorten what is said, so the figure is lower than a
 * phonetician's and is shown as "about". That is why a title is only called fast or slow against the
 * learner's own other titles in the language, which are measured the same way: no table of "normal"
 * rates is used, because the published ones are measured on speech without pauses, differ by language,
 * and would call every title slow.
 *
 * Fast speech is harder to follow at the same share of known words (Griffiths 1990, 1992 for learners of
 * English), so a title that is comfortable by its words but fast is labelled a stretch. Nothing is
 * moved further than that, and never down to easier: slow speech does not make unknown words known.
 */
import type { DifficultyLabel } from './difficulty.ts';
import type { Unit } from './corpus.ts';

export type Pace = 'fast' | 'slow';

export interface Rate {
  /** Words or characters a minute, rounded to the nearest 5. */
  perMinute: number;
  unit: 'words' | 'characters';
}

const UNSPACED = new Set(['ja', 'zh', 'yue', 'th', 'lo', 'km', 'my']);
/** Shorter lines say little about speed. **Assumed.** */
export const MIN_LINE_MS = 1000;
const MIN_WORDS = 3;
const MIN_CHARS = 5;
/** Fewer measured lines than this: no figure for a title. **Assumed.** */
export const MIN_LINES = 20;
/** A title is fast (or slow) this far from the middle of the learner's others. **Assumed.** */
export const PACE_STEP = 0.15;
/** Other titles needed to compare with. **Assumed.** */
export const MIN_OTHERS = 3;

const primary = (lang: string) => lang.toLowerCase().split(/[-_]/)[0]!;
export const rateUnit = (lang: string): Rate['unit'] => (UNSPACED.has(primary(lang)) ? 'characters' : 'words');

/** What is said in a line: sound notes in brackets and speaker names are not. */
function said(text: string, lang: string): number {
  const spoken = text.replace(/[([（【〔<♪][^)\]）】〕>♪]*[)\]）】〕>♪]/g, ' ').replace(/^\s*[-–—]?\s*\p{Lu}[\p{Lu}\s.]+:/u, ' ');
  if (rateUnit(lang) === 'words') return (spoken.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) ?? []).length;
  return (spoken.match(/[\p{L}\p{N}]/gu) ?? []).length;
}

/** Words (or characters) a minute of one line; undefined when it is too short to tell. */
export function lineRate(line: Pick<Unit, 'text' | 'startMs' | 'endMs'>, lang: string): number | undefined {
  if (line.startMs == null || line.endMs == null) return undefined;
  const ms = line.endMs - line.startMs;
  const n = said(line.text, lang);
  if (ms < MIN_LINE_MS || n < (rateUnit(lang) === 'words' ? MIN_WORDS : MIN_CHARS)) return undefined;
  return (n * 60_000) / ms;
}

const median = (values: number[]) => {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
};
const near5 = (n: number) => Math.round(n / 5) * 5;

/** The middle rate of a title's lines; undefined with too few lines to tell. */
export function titleRate(units: readonly Pick<Unit, 'text' | 'startMs' | 'endMs'>[], lang: string): Rate | undefined {
  const rates = units.map((u) => lineRate(u, lang)).filter((r): r is number => r !== undefined);
  return rates.length >= MIN_LINES ? { perMinute: near5(median(rates)), unit: rateUnit(lang) } : undefined;
}

/** Fast or slow against the learner's other titles in the language; undefined near the middle or with too few. */
export function paceOf(rate: number, others: readonly number[]): Pace | undefined {
  if (others.length < MIN_OTHERS) return undefined;
  const usual = median([...others]);
  if (rate >= usual * (1 + PACE_STEP)) return 'fast';
  if (rate <= usual * (1 - PACE_STEP)) return 'slow';
  return undefined;
}

/** The difficulty label with the speech counted in: comfortable by its words but fast is a stretch. */
export const labelAtPace = (label: DifficultyLabel | undefined, pace: Pace | undefined): DifficultyLabel | undefined => (label === 'comfortable' && pace === 'fast' ? 'stretch' : label);
