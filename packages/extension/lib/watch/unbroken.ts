/**
 * W63 (ACQ-23): the timeline (`lib/capture/timeline.ts`) starts a new piece whenever the video's reported
 * position strays from where it should be. Some browsers report it unevenly (Firefox, more so at double
 * speed), and a few seconds heard without a break then come in bits too short to find speech in. Here such
 * bits become one piece again: next to each other in the sound, and where the first one says they should be.
 * A real jump in the video stays a break.
 */
import type { PlayedPiece } from '../capture/timeline.ts';

/** How far the reported position may stray, on the video's clock, and the longest gap in the sound. */
const STRAY_MS = 300;
const GAP_MS = 500;

export function unbroken(pieces: readonly PlayedPiece[]): PlayedPiece[] {
  const out: PlayedPiece[] = [];
  for (const piece of pieces) {
    const last = out[out.length - 1];
    if (last && last.rate === piece.rate && Math.abs(piece.wallFrom - last.wallTo) <= GAP_MS) {
      const expected = last.mediaFrom + (piece.wallFrom - last.wallFrom) * last.rate;
      if (Math.abs(piece.mediaFrom - expected) <= STRAY_MS) {
        last.mediaTo = piece.mediaTo;
        last.wallTo = Math.max(last.wallTo, piece.wallTo);
        continue;
      }
    }
    out.push({ ...piece });
  }
  return out;
}
