/**
 * W70 (SUB-19, SUB-09): how fast each line is said, and what follows from it.
 *
 * - Slowing (off by default): a line full of new words, or said much faster than the rest, plays 10–15 %
 *   slower, and only that line. It is a comfort: studies find no gain in understanding from slower speech.
 * - Hiding (an experiment, off by default): a line stays hidden when the learner knows every word of it, is
 *   likely to catch each of them by ear, and it is not said fast.
 */
import type { Cue } from '@mitaii/engine/view';

/** A fast or a dense line; both at once. */
export const SLOWER = 0.88;
export const SLOWEST = 0.85;
/** This much faster than the middle line of the video is fast. */
const FAST_BY = 1.3;
/** Letters a second below which nothing is called fast (subtitles are read at about 15–17). */
const FAST_FLOOR = 17;
/** Lines shorter than this are exclamations: slowing them would only be heard as a hiccup. */
const MIN_MS = 900;
/** How likely each word must be caught by ear before its line is hidden. */
export const EAR_ENOUGH = 0.75;

/** Letters a second. A Chinese or Japanese character, or a Korean syllable, says as much as two or three letters. */
export function talkRate(cue: Pick<Cue, 'text' | 'startMs' | 'endMs'>): number {
  const ms = cue.endMs - cue.startMs;
  if (!(ms > 0)) return 0;
  let letters = 0;
  for (const c of cue.text) {
    if (/[\p{Script=Han}\p{Script=Hangul}]/u.test(c)) letters += 2.6;
    else if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(c)) letters += 1.7;
    else if (/[\p{L}\p{N}]/u.test(c)) letters += 1;
  }
  return letters / (ms / 1000);
}

/** The lines said clearly faster than most of this video. */
export function fastLines(cues: readonly Cue[]): Set<number> {
  const rates = cues.map(talkRate);
  const spoken = rates.filter((r) => r > 0).sort((a, b) => a - b);
  const middle = spoken[Math.floor(spoken.length / 2)] ?? 0;
  const limit = Math.max(FAST_FLOOR, middle * FAST_BY);
  return new Set(rates.flatMap((r, i) => (r > limit ? [i] : [])));
}

/** How much slower a line should play; 1 for as it is. */
export function slowdown(cue: Pick<Cue, 'startMs' | 'endMs'>, dense: boolean, fast: boolean): number {
  if (cue.endMs - cue.startMs < MIN_MS) return 1;
  return dense && fast ? SLOWEST : dense || fast ? SLOWER : 1;
}

/** Turns the player's speed down for a line and back up after it, and lets go when the learner changes it. */
export class Pace {
  private slowed: { base: number; rate: number; line: number } | null = null;
  /** The line the learner changed the speed on: left alone. */
  private hands = -1;

  constructor(private readonly video: HTMLVideoElement) {}

  /** The line playing (-1: none) and how much slower it should be; `true` when one was just slowed. */
  at(line: number, factor: number): boolean {
    const s = this.slowed;
    if (s && Math.abs(this.video.playbackRate - s.rate) > 0.001) {
      // The learner (or the site) chose another speed meanwhile: that one counts.
      this.slowed = null;
      this.hands = s.line;
    }
    if (this.slowed && (line !== this.slowed.line || factor === 1)) this.end();
    if (line < 0 || factor === 1 || this.slowed || line === this.hands) return false;
    const base = this.video.playbackRate;
    // Already slow by choice: slower still would drag.
    if (base < 0.9) return false;
    const rate = Math.round(base * factor * 100) / 100;
    this.video.playbackRate = rate;
    this.slowed = { base, rate, line };
    return true;
  }

  /** Back to the learner's speed. */
  end(): void {
    const s = this.slowed;
    this.slowed = null;
    if (s && Math.abs(this.video.playbackRate - s.rate) <= 0.001) this.video.playbackRate = s.base;
  }
}
