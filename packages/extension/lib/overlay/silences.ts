/**
 * W53 (SUB-24): skipping silences when rewatching. A gap between spoken lines longer than a few seconds
 * is jumped (or played fast), so a rewatch is the dialogue only. Lines that are only a sound
 * ("[Musik]") and sung lines (♪) count as gaps. Never on the first watch unless the learner turned it on
 * for the video with its key; never while a line loops or plays slowly, never right after the learner
 * moved the playhead, and never past the last line (the credits stay for the end card).
 *
 * Pure: times in, a decision out.
 */
import type { Cue } from '@mitaii/engine/view';
import { soundOnly } from './lines.ts';

/** The gap is left this long after the last line ends… */
export const LEAD_OUT_MS = 600;
/** …and playback lands this long before the next line starts. */
export const LEAD_IN_MS = 700;
/** After the learner moved the playhead, nothing is skipped for this long. */
export const AFTER_SEEK_MS = 2000;
/** Fast mode plays gaps at this speed. */
export const FAST_RATE = 2.5;

const MUSIC = /[♪♫♬♩]/;

/** A line that is no speech for skipping: a sound only, or sung (its text, or its text before the cleanup took ♪ off). */
export function gapLine(cue: Pick<Cue, 'text' | 'style' | 'role'>, rawText?: string): boolean {
  return cue.role === 'song' || soundOnly(cue.text) || MUSIC.test(cue.text) || (rawText !== undefined && MUSIC.test(rawText)) || /^(song|op|ed|lyrics?|karaoke)\b/i.test(cue.style ?? '');
}

export interface Gap {
  /** The end of the last spoken line before now, and the start of the next one (subtitle clock). */
  fromMs: number;
  toMs: number;
}

/**
 * The gap the playhead is in, if it is long enough to skip: between two spoken lines at least
 * `minGapMs` apart, with enough of it left. Before the first line counts; after the last does not.
 */
export function gapAt(cues: readonly Cue[], nowMs: number, minGapMs: number, isGap: (index: number) => boolean = (i) => gapLine(cues[i]!)): Gap | undefined {
  let prevEnd = 0;
  let next: number | undefined;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i]!;
    if (isGap(i)) continue;
    if (c.startMs <= nowMs && nowMs < c.endMs) return undefined; // a spoken line is playing
    if (c.endMs <= nowMs) prevEnd = Math.max(prevEnd, c.endMs);
    else if (c.startMs > nowMs) {
      next = c.startMs;
      break;
    }
  }
  if (next === undefined || next - prevEnd < minGapMs) return undefined;
  if (nowMs < prevEnd + LEAD_OUT_MS || next - nowMs <= LEAD_IN_MS + 800) return undefined;
  return { fromMs: prevEnd, toMs: next };
}

/** Where to land after skipping `gap`: a moment before its next line. */
export const landing = (gap: Gap) => gap.toMs - LEAD_IN_MS;

/** Whether skipping is on for this video: turned on for it with the key, or by the setting for a title seen before. */
export function silencesOn(when: 'off' | 'rewatch' | 'always', seenBefore: boolean, forThisVideo: boolean | undefined): boolean {
  if (forThisVideo !== undefined) return forThisVideo;
  return when === 'always' || (when === 'rewatch' && seenBefore);
}
