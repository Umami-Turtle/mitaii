/**
 * LISTEN-04 (W64): condensed audio: only the spoken lines of a video, without the silences between them,
 * for listening again to something already understood. Pure: which parts of the sound to keep, and where
 * each line is in the result.
 *
 * It is offered for attentive listening again. Speech playing in the background has no evidence behind it,
 * and the page says so.
 */
import type { Cue } from '@mitaii/engine/view';

/** Kept before and after a line: subtitles start a little late and end a little early as often as not. **Assumed.** */
export const PAD_BEFORE_MS = 200;
export const PAD_AFTER_MS = 300;
/** Lines closer than this stay together with the sound between them. **Assumed.** */
export const JOIN_GAP_MS = 800;
/** Silence put where something was left out, so two scenes do not run into each other. **Assumed.** */
export const PAUSE_MS = 400;

export interface Piece {
  fromMs: number;
  toMs: number;
}

export interface CondensedLine {
  text: string;
  /** Where it is in the new file. */
  startMs: number;
  endMs: number;
  /** Where it was in the video. */
  videoMs: number;
}

export interface Condensed {
  pieces: Piece[];
  lines: CondensedLine[];
  durationMs: number;
}

/** Only a sound note ("[Musik]", "♪"), nothing said. */
const silentLine = (text: string) => !/\p{L}/u.test(text.replace(/[([（【][^)\]）】]*[)\]）】]/g, '').replace(/♪[^♪]*♪?/g, ''));

/** What to keep of the sound for lines on the video's clock, up to `untilMs`. */
export function condense(cues: readonly Pick<Cue, 'text' | 'startMs' | 'endMs' | 'role'>[], untilMs: number): Condensed {
  const said = cues
    .filter((c) => c.role !== 'sign' && c.endMs > c.startMs && c.startMs >= 0 && c.startMs < untilMs && !silentLine(c.text))
    .sort((a, b) => a.startMs - b.startMs);
  const pieces: Piece[] = [];
  const lines: CondensedLine[] = [];
  let before = 0; // Length of the pieces before the current one, with their pauses.
  for (const cue of said) {
    const fromMs = Math.max(0, cue.startMs - PAD_BEFORE_MS);
    const toMs = Math.min(untilMs, cue.endMs + PAD_AFTER_MS);
    const last = pieces.at(-1);
    if (last && fromMs - last.toMs <= JOIN_GAP_MS) last.toMs = Math.max(last.toMs, toMs);
    else {
      if (last) before += last.toMs - last.fromMs + PAUSE_MS;
      pieces.push({ fromMs, toMs });
    }
    const start = pieces.at(-1)!.fromMs;
    const at = (ms: number) => Math.round(before + Math.min(ms, untilMs) - start);
    lines.push({ text: cue.text.replace(/\s*\n\s*/g, ' ').trim(), startMs: at(cue.startMs), endMs: at(cue.endMs), videoMs: Math.round(cue.startMs) });
  }
  const last = pieces.at(-1);
  return { pieces, lines, durationMs: last ? Math.round(before + last.toMs - last.fromMs) : 0 };
}

const stamp = (ms: number) => {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(Math.round(ms) % 1000, 3)}`;
};

/** The lines as an SRT file that fits the condensed sound. */
export function condensedSrt(lines: readonly CondensedLine[]): string {
  return lines.map((l, i) => `${i + 1}\n${stamp(l.startMs)} --> ${stamp(l.endMs)}\n${l.text}\n`).join('\n');
}
