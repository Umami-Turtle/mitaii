/**
 * MINE-08 (W51): the lines before and after a mined line, kept on the card as text (always) and, when
 * the learner turned it on, as sound (one recording from the start of the line before to the end of
 * the line after; see LineCapture). Framework-free: the overlay calls `aroundOf` while mining.
 */
import type { AroundLines } from '../cards.ts';
import { trimClause, type TrimToken } from './trim.ts';

/** A line further away than this from the mined one is another moment, not its context. */
export const AROUND_GAP_MS = 8000;
/** At most this much sound is kept for the lines around (the ring buffer holds about 40 s). */
export const AROUND_MAX_MS = 25_000;

interface CueLike {
  text: string;
  startMs: number;
  endMs: number;
}

/** Sound descriptions ("[Musik]", "♪ …", "(lacht)") are not lines anyone says. */
function spoken(text: string): boolean {
  const bare = text.replace(/\[[^\]]*\]|\([^)]*\)|（[^）]*）|［[^］]*］|♪|♫|♬/g, '').trim();
  return /[\p{L}\p{N}]/u.test(bare);
}

const flat = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();

/**
 * The spoken lines just before and after `index` (times as the cues have them), skipping sound
 * descriptions and repeats of the same text (roll-up captions), within `AROUND_GAP_MS`.
 */
export function aroundOf(cues: readonly CueLike[], index: number): { lines: AroundLines; range?: { startMs: number; endMs: number } } {
  const cue = cues[index];
  if (!cue) return { lines: {} };
  const text = flat(cue.text);
  let before: CueLike | undefined;
  for (let i = index - 1; i >= 0; i--) {
    const c = cues[i]!;
    if (cue.startMs - c.endMs > AROUND_GAP_MS) break;
    if (!spoken(c.text) || flat(c.text) === text) continue;
    before = c;
    break;
  }
  let after: CueLike | undefined;
  for (let i = index + 1; i < cues.length; i++) {
    const c = cues[i]!;
    if (c.startMs - cue.endMs > AROUND_GAP_MS) break;
    if (!spoken(c.text) || flat(c.text) === text) continue;
    after = c;
    break;
  }
  const lines: AroundLines = {};
  if (before) lines.before = flat(before.text);
  if (after) lines.after = flat(after.text);
  if (!before && !after) return { lines };
  let startMs = Math.min(cue.startMs, before?.startMs ?? cue.startMs);
  let endMs = Math.max(cue.endMs, after?.endMs ?? cue.endMs);
  // Too long to keep: keep the side nearer the line.
  if (endMs - startMs > AROUND_MAX_MS) {
    startMs = Math.max(startMs, cue.startMs - AROUND_MAX_MS / 2);
    endMs = Math.min(endMs, cue.endMs + AROUND_MAX_MS / 2);
  }
  return { lines, range: { startMs, endMs } };
}

/**
 * What the overlay adds to a mined scene (W51): the lines around (MINE-08) and the clause around the word
 * (MINE-20, with the line's tokens), plus the stretch to record for the lines' sound, on the video's clock.
 */
export function sceneExtras(
  cues: readonly CueLike[],
  index: number,
  lang: string,
  sentence: string,
  marks: [number, number][],
  tokens: readonly TrimToken[] | undefined,
  toVideo: (ms: number) => number,
): { scene: { around?: AroundLines; clause?: [number, number] }; around?: { startMs: number; endMs: number } } {
  const { lines, range } = aroundOf(cues, index);
  const clause = marks.length ? trimClause(sentence, marks, lang, tokens) : undefined;
  return {
    scene: { ...((lines.before || lines.after) && { around: lines }), ...(clause && { clause }) },
    around: range && { startMs: Math.round(toVideo(range.startMs)), endMs: Math.round(toVideo(range.endMs)) },
  };
}
