/**
 * W53 (SUB-72): the track's lines as written, behind the lines shown. The session shows lines through the
 * clean-up and tidy-up options (lib/session.ts `cleanView`); it notes here which written lines a shown
 * list came from, so the overlay's transcript can show the notes the line leaves out ("[Musik]", names),
 * and skipping silences can tell a sung line by its ♪ even after the clean-up took them off.
 */
import type { Cue } from '@mitaii/engine/view';

const written = new WeakMap<readonly Cue[], readonly Cue[]>();

/** `shown` was made from `source` by cleaning it up. */
export function noteSource(shown: readonly Cue[], source: readonly Cue[]): void {
  if (shown !== source) written.set(shown, source);
}

/** The lines as written behind `shown`, when cleaning changed them. */
export function sourceOf(shown: readonly Cue[]): readonly Cue[] | undefined {
  return written.get(shown);
}
