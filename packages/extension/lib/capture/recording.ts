/**
 * Cutting a line's recording out of the audio buffer, given when (wall clock) each part of it was
 * heard. Shared by the page (video element sound) and the offscreen document (tab sound).
 */
import { joinPieces, type AudioClip, type Recording } from './clip.ts';
import type { SampleRing } from './ring.ts';
import type { PlayedPiece } from './timeline.ts';

/** Position in the joined recording (ms) of media time `t`. */
export function recordingPosition(pieces: PlayedPiece[], t: number): number {
  let at = 0;
  for (const p of pieces) {
    // Wall time per media millisecond: 1 / rate, give or take the clock drift joined pieces absorb.
    const scale = p.mediaTo > p.mediaFrom ? (p.wallTo - p.wallFrom) / (p.mediaTo - p.mediaFrom) : 1 / p.rate;
    if (t <= p.mediaFrom) return at;
    if (t < p.mediaTo) return at + (t - p.mediaFrom) * scale;
    at += p.wallTo - p.wallFrom;
  }
  return at;
}

/**
 * The buffered sound of `pieces`, joined, with where the line falls in it. `covered` is the share
 * of the pieces the buffer still held (0..1). `latencyMs` is how much later than the video's
 * reported position the tapped sound reaches the buffer; reads move that much later.
 */
export function cutRecording(
  ring: SampleRing,
  pieces: PlayedPiece[],
  line: { startMs: number; endMs: number },
  origin: AudioClip['origin'],
  latencyMs = 0,
): { recording?: Recording; covered: number } {
  if (!pieces.length) return { covered: 0 };
  const parts: Float32Array[] = [];
  let covered = 0;
  let total = 0;
  for (const p of pieces) {
    const read = ring.read(p.wallFrom + latencyMs, p.wallTo + latencyMs);
    parts.push(read.samples);
    covered += read.covered * read.samples.length;
    total += read.samples.length;
  }
  const share = total ? covered / total : 0;
  return {
    covered: share,
    recording: {
      samples: joinPieces(parts, ring.sampleRate),
      sampleRate: ring.sampleRate,
      lineStartMs: recordingPosition(pieces, line.startMs),
      lineEndMs: recordingPosition(pieces, line.endMs),
      playbackRate: pieces[0]!.rate,
      origin,
    },
  };
}
