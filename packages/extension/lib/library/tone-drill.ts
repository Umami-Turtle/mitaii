/**
 * Hearing tones and pitch (LANG-58, LISTEN-06): the questions, what comes next, and how it is going.
 *
 * Chinese: which tone, or which pair of tones, a word was said with. Japanese: where a word's pitch falls.
 * Many speakers, because hearing one voice's tones does not carry over to others. Patterns mixed up often
 * come more often. Pure functions; the page is `entrypoints/library/ToneDrill.tsx`.
 */
import { commonsFileUrl, commonsPageUrl } from '../dictionaries/audio-commons.ts';
import { PITCH_WORDS, SPEAKERS, TONE_WORDS } from './tone-words.ts';

export type DrillKind = 'tone' | 'pair' | 'pitch';

export interface ToneItem {
  word: string;
  /** Numbered pinyin, or kana. */
  reading: string;
  /**
   * What is asked. Chinese: the tones as digits ("4", "24", "15": 5 is the neutral tone). Japanese: the
   * number of morae and the one the pitch falls after ("3:1"; "3:0" does not fall within the word).
   */
  pattern: string;
  speaker: string;
  license: string;
  /** The recording and its page on Wikimedia Commons. */
  url: string;
  page: string;
}

const SMALL = /[ゃゅょぁぃぅぇぉャュョァィゥェォ]/u;
/** The morae of a reading in kana: きょう is きょ, う. */
export function moraeOf(kana: string): string[] {
  const out: string[] = [];
  for (const c of kana) {
    if (out.length && SMALL.test(c)) out[out.length - 1] += c;
    else out.push(c);
  }
  return out;
}

function item(word: string, reading: string, pattern: string, speaker: number, code: string): ToneItem {
  const [name = '', license = ''] = SPEAKERS[speaker] ?? [];
  const file = `LL-${code}-${name}-${word}.wav`;
  return { word, reading, pattern, speaker: name, license, url: commonsFileUrl(file), page: commonsPageUrl(file) };
}

const rows = (text: string) => text.trim().split('\n').map((line) => line.split('|'));

export const kindsOf = (lang: string): DrillKind[] => (lang === 'zh' ? ['tone', 'pair'] : lang === 'ja' ? ['pitch'] : []);

/** Every word of a drill. */
export function drillItems(kind: DrillKind): ToneItem[] {
  if (kind === 'pitch') return rows(PITCH_WORDS).map(([w, r, a, s]) => item(w!, r!, `${moraeOf(r!).length}:${a}`, Number(s), 'Q5287 (jpn)'));
  return rows(TONE_WORDS)
    .map(([w, p, s]) => item(w!, p!, p!.replace(/[^1-5]/g, ''), Number(s), 'Q9192 (cmn)'))
    .filter((i) => i.pattern.length === (kind === 'tone' ? 1 : 2));
}

/** How often each pattern was heard right and wrong. */
export type DrillStats = Record<string, [right: number, wrong: number]>;

/** Counts one answer. Old answers fade, so a pattern learned since stops coming up. */
export function count(stats: DrillStats, pattern: string, right: boolean): DrillStats {
  const [r, w] = stats[pattern] ?? [0, 0];
  const fade = r + w >= 20 ? 0.8 : 1;
  return { ...stats, [pattern]: [r * fade + (right ? 1 : 0), w * fade + (right ? 0 : 1)] };
}

/** The share of a pattern's answers that were wrong, starting from an even guess. */
const missShare = ([r, w]: [number, number] = [0, 0]) => (w + 1) / (r + w + 2);

/**
 * The next question: a pattern drawn by how often it is missed, then a word of it, not one of the last
 * few. `random` gives numbers from 0 to 1.
 */
export function nextItem(items: readonly ToneItem[], stats: DrillStats, recent: readonly string[], random: () => number = Math.random): ToneItem | undefined {
  const fresh = items.filter((i) => !recent.includes(i.word));
  const pool = fresh.length ? fresh : items;
  const patterns = [...new Set(pool.map((i) => i.pattern))];
  const weights = patterns.map((p) => 0.15 + missShare(stats[p]) ** 2);
  let at = random() * weights.reduce((a, b) => a + b, 0);
  const pattern = patterns[weights.findIndex((w) => (at -= w) < 0)] ?? patterns.at(-1);
  const words = pool.filter((i) => i.pattern === pattern);
  return words[Math.min(words.length - 1, Math.floor(random() * words.length))];
}

/** Another word with the pattern the learner took this one for, by the same voice when there is one. */
export function contrast(items: readonly ToneItem[], chosen: string, than: ToneItem): ToneItem | undefined {
  const same = items.filter((i) => i.pattern === chosen);
  return same.find((i) => i.speaker === than.speaker) ?? same[0];
}

/** The patterns missed most, for "hardest for you": those with at least two misses and more than a quarter wrong. */
export function hardest(stats: DrillStats, limit = 3): string[] {
  return Object.entries(stats)
    .filter(([, s]) => s[1] >= 2 && s[1] / (s[0] + s[1]) > 0.25)
    .sort((a, b) => missShare(b[1]) - missShare(a[1]))
    .slice(0, limit)
    .map(([p]) => p);
}

/** Where the pitch can fall in a word of so many morae: after none, or after each but the last. */
export const pitchChoices = (morae: number): string[] => Array.from({ length: morae }, (_, i) => `${morae}:${i}`);

/** High or low for each mora of a pattern: "3:2" is low, high, low. */
export function pitchShape(pattern: string): boolean[] {
  const [morae = 0, fall = 0] = pattern.split(':').map(Number);
  return Array.from({ length: morae }, (_, i) => (fall === 1 ? i === 0 : i > 0 && (fall === 0 || i < fall)));
}

export { TONE_STATS_KEY as statsKey } from './tone-stats.ts';
