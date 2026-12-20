/**
 * W53 (ACQ-08): lines a machine made, not a person: speech recognition (YouTube's automatic captions,
 * track kind `auto`) and text read from the picture (origin `picture`). They are marked in the line and
 * in the subtitle manager, so the learner does not learn a misheard word as a real one; where the
 * recogniser said how sure it was of each word (YouTube's json3 `acAsrConf`, kept by the parser as
 * `conf`, 0–1), the words it was unsure of are shaded. A card mined from such a line says so in its
 * scene data (`machine`, and `doubtful` when a word of it was).
 *
 * Pure: which tracks, which words.
 */
import type { Cue, Token } from '@mitaii/engine/view';

export type MachineKind = 'speech' | 'picture';

/** What made a track's lines, when a machine did. */
export function machineKind(info: { kind?: string; origin?: string } | undefined): MachineKind | undefined {
  if (!info) return undefined;
  if (info.origin === 'picture') return 'picture';
  if (info.kind === 'auto') return 'speech';
  return undefined;
}

/** Below this the recogniser was unsure of a word. */
export const DOUBT_BELOW = 0.5;

/**
 * Whether the track's word confidences say anything: enough words carry one, and they differ (a track
 * whose every word says 0, as some recognisers write, would otherwise shade everything).
 */
export function confidenceUseful(cues: readonly Cue[]): boolean {
  let n = 0;
  let low = 0;
  const seen = new Set<number>();
  for (const c of cues)
    for (const w of c.words ?? []) {
      if (w.conf === undefined) continue;
      n++;
      if (w.conf < DOUBT_BELOW) low++;
      if (seen.size < 3) seen.add(Math.round(w.conf * 100));
    }
  return n >= 10 && seen.size >= 2 && low / n < 0.6;
}

/**
 * Indices of the tokens of `cue` that hold a word the recogniser was unsure of: each timed word found in
 * the line's text in order, and the tokens it overlaps. Words the cleanup changed are skipped.
 */
export function doubtfulTokens(cue: Pick<Cue, 'text' | 'words'>, tokens: readonly Pick<Token, 'start' | 'end' | 'isWord'>[]): Set<number> {
  const out = new Set<number>();
  const words = cue.words;
  if (!words?.length) return out;
  let from = 0;
  for (const w of words) {
    const text = w.text.trim();
    if (!text) continue;
    const at = cue.text.indexOf(text, from);
    if (at < 0) continue;
    from = at + text.length;
    if (w.conf === undefined || w.conf >= DOUBT_BELOW) continue;
    tokens.forEach((t, i) => {
      if (t.isWord && t.start < at + text.length && t.end > at) out.add(i);
    });
  }
  return out;
}
