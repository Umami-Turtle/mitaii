/**
 * Readings to cues: a reading is what the recogniser saw at one sampled moment ('' = no subtitle).
 * Consecutive readings of the same text (allowing for small misreadings) become one cue; a cue's
 * edges fall halfway between the last sample without it and the first sample with it. Short
 * misreadings inside a cue (a fade, a passing bright object) are bridged, and one-sample blips are
 * dropped as flicker.
 */
import type { Cue } from '@mitaii/engine';
import type { OcrCue, Reading } from './types.ts';

export interface CueOptions {
  /** Seconds between samples; a cue seen once lasts about this long. */
  interval: number;
  /** Readings at least this similar (0–1) are the same line. */
  similarity?: number;
  /** A different or empty stretch this short (seconds) between two readings of the same line is bridged. */
  bridge?: number;
  /** Cues seen in fewer samples than this are dropped, unless the recogniser was sure (`sureScore`). */
  minSamples?: number;
  sureScore?: number;
}

const DEFAULTS = { similarity: 0.7, bridge: 0.6, minSamples: 2, sureScore: 0.9 };

/** Text as compared: Unicode-normalised, without spaces and line breaks. */
export function normaliseText(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, '');
}

/** Levenshtein distance over code points. */
export function editDistance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  if (!x.length) return y.length;
  if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length]!;
}

/** 1 for the same text, 0 for nothing alike. */
export function textSimilarity(a: string, b: string): number {
  const x = normaliseText(a);
  const y = normaliseText(b);
  if (x === y) return 1;
  const longest = Math.max([...x].length, [...y].length);
  return longest ? 1 - editDistance(x, y) / longest : 1;
}

interface Group {
  first: number;
  last: number;
  /** Time of the sample before the first one (the cue started after it). */
  before: number;
  /** Time of the sample after the last one, once known. */
  after?: number;
  readings: Reading[];
}

/** The reading the group's text comes from: the most frequent text, then the most confident. */
function bestText(readings: Reading[]): { text: string; score: number } {
  const tally = new Map<string, { text: string; n: number; score: number }>();
  for (const r of readings) {
    const key = normaliseText(r.text);
    const t = tally.get(key) ?? { text: r.text, n: 0, score: 0 };
    t.n++;
    t.score += r.score;
    if (r.score > t.score / t.n) t.text = r.text;
    tally.set(key, t);
  }
  let best = { text: '', n: 0, score: 0 };
  for (const t of tally.values()) if (t.n > best.n || (t.n === best.n && t.score > best.score)) best = t;
  const mean = readings.reduce((s, r) => s + r.score, 0) / readings.length;
  return { text: best.text, score: mean };
}

/** Turns readings (in time order) into cues. Pure: the streaming `CueTracker` calls it on its tail. */
export function readingsToCues(readings: readonly Reading[], options: CueOptions): OcrCue[] {
  const o = { ...DEFAULTS, ...options };
  const groups: Group[] = [];
  let open: Group | undefined;
  let previousTime = readings.length ? readings[0]!.time - o.interval : 0;
  for (const r of readings) {
    const text = r.text.trim();
    if (open && text && textSimilarity(text, bestText(open.readings).text) >= o.similarity) {
      open.last = r.time;
      open.readings.push(r);
    } else {
      if (open) {
        open.after = r.time;
        groups.push(open);
        open = undefined;
      }
      if (text) open = { first: r.time, last: r.time, before: previousTime, readings: [r] };
    }
    previousTime = r.time;
  }
  if (open) groups.push(open);

  // Bridge: a group followed, within `bridge` seconds, by a group of the same text is one cue whose
  // middle was misread. Whatever lay between them (short groups of other text) is dropped.
  const merged: Group[] = [];
  for (const g of groups) {
    let joined = false;
    for (let k = merged.length - 1; k >= 0; k--) {
      const m = merged[k]!;
      if (g.first - m.last > o.bridge + 1e-9) break;
      if (textSimilarity(bestText(m.readings).text, bestText(g.readings).text) >= o.similarity) {
        const between = merged.slice(k + 1);
        if (between.every((b) => b.readings.length <= Math.max(1, m.readings.length, g.readings.length))) {
          merged.splice(k + 1);
          m.last = g.last;
          m.after = g.after;
          m.readings.push(...g.readings);
          joined = true;
        }
        break;
      }
    }
    if (!joined) merged.push({ ...g, readings: [...g.readings] });
  }

  const cues: OcrCue[] = [];
  for (const g of merged) {
    const { text, score } = bestText(g.readings);
    const sure = g.readings.some((r) => r.score >= o.sureScore);
    if (g.readings.length < o.minSamples && !sure) continue;
    const start = (g.before + g.first) / 2;
    const end = g.after !== undefined ? (g.last + g.after) / 2 : g.last + o.interval / 2;
    cues.push({ start: Math.max(0, start), end, text, score });
  }
  return cues;
}

/**
 * Streaming version for reading ahead of playback: add readings as they come, take the cues that
 * can no longer change. Only the tail since the last finished cue is kept and re-examined.
 */
export class CueTracker {
  private readonly options: CueOptions;
  private tail: Reading[] = [];
  private done: OcrCue[] = [];

  constructor(options: CueOptions) {
    this.options = options;
  }

  add(reading: Reading): void {
    this.tail.push(reading);
    const last = reading.time;
    const settle = (this.options.bridge ?? DEFAULTS.bridge) + this.options.interval * 2;
    const cues = readingsToCues(this.tail, this.options);
    // A cue is final once nothing that comes later could extend or bridge it.
    let cut = -1;
    for (let i = 0; i < cues.length; i++) if (cues[i]!.end < last - settle) cut = i;
    if (cut < 0) return;
    const final = cues.slice(0, cut + 1);
    this.done.push(...final);
    const boundary = final[final.length - 1]!.end;
    this.tail = this.tail.filter((r) => r.time > boundary);
  }

  /** Cues that will not change any more. */
  finished(): OcrCue[] {
    return [...this.done];
  }

  /** Every cue so far, the last ones still provisional. */
  all(): OcrCue[] {
    return [...this.done, ...readingsToCues(this.tail, this.options)];
  }
}

/** Into the engine's cue shape (milliseconds), as subtitle files give it. */
export function toEngineCues(cues: readonly OcrCue[]): Cue[] {
  return cues.map((c) => ({ startMs: Math.round(c.start * 1000), endMs: Math.round(c.end * 1000), text: c.text }));
}
