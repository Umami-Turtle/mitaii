/**
 * Where on the frame the subtitles are. Burned-in subtitles sit in a horizontal band, nearly always at
 * the bottom; some videos put a second language or signs at the top. The default band is the bottom
 * third. `findBand` narrows it from a handful of sampled frames: rows whose text pixels (change.ts)
 * show up again and again across frames are subtitle rows, while the picture behind keeps moving.
 */
import { textMask, type MaskOptions } from './change.ts';
import { crop } from './image.ts';
import type { Rect, RgbaImage } from './types.ts';

/** The bottom part of the frame where subtitles are looked for first (share of the height). */
export const DEFAULT_BAND = { top: 0.66, bottom: 0.99 };

export function defaultBand(width: number, height: number): Rect {
  const y = Math.round(height * DEFAULT_BAND.top);
  return { x: 0, y, width, height: Math.round(height * DEFAULT_BAND.bottom) - y };
}

export interface BandOptions {
  /** The region searched (default: the bottom third). */
  region?: Rect;
  /** A row is a text row when it holds text pixels in at least this share of the frames. */
  minShare?: number;
  /** Rows with fewer text pixels than this share of the width do not count for that frame. */
  rowCoverage?: number;
  /** Margin added above and below the found rows, as a share of their height. */
  margin?: number;
  mask?: MaskOptions;
}

export interface LineBandOptions {
  /** Lines whose centre is further from the frame's centre than this share of the width are not subtitles (signs, logos). */
  centred?: number;
  /** Lines the recogniser is less sure of are ignored. */
  minScore?: number;
  /** A row belongs to the band when this share of the subtitle lines cover it. */
  minShare?: number;
  margin?: number;
}

/**
 * The band from what the recogniser found on a few sampled frames (more robust than `findBand` on busy
 * pictures, at the cost of a recogniser run per frame: done once per video). `lines` holds, per frame,
 * the lines read in `region` (box coordinates relative to the region). Falls back to the region when
 * no centred, confident line was found.
 */
export function bandFromLines(lines: readonly (readonly { box: Rect; score: number; text: string }[])[], region: Rect, frameWidth: number, options: LineBandOptions = {}): Rect {
  const centred = options.centred ?? 0.2;
  const minScore = options.minScore ?? 0.8;
  const minShare = options.minShare ?? 0.2;
  const margin = options.margin ?? 0.5;
  const boxes = lines.flat().filter((l) => {
    const cx = region.x + l.box.x + l.box.width / 2;
    return l.score >= minScore && l.text.trim().length > 0 && Math.abs(cx - frameWidth / 2) <= centred * frameWidth;
  });
  if (!boxes.length) return region;
  // Keep the lines near the most common position: a stray caption or sign elsewhere is not the band.
  const centres = boxes.map((b) => b.box.y + b.box.height / 2).sort((a, b) => a - b);
  const median = centres[Math.floor(centres.length / 2)]!;
  const heights = boxes.map((b) => b.box.height).sort((a, b) => a - b);
  const lineHeight = heights[Math.floor(heights.length / 2)]!;
  const near = boxes.filter((b) => Math.abs(b.box.y + b.box.height / 2 - median) <= 3 * lineHeight);
  const kept = near.length >= minShare * boxes.length ? near : boxes;
  const top = Math.min(...kept.map((b) => b.box.y));
  const bottom = Math.max(...kept.map((b) => b.box.y + b.box.height));
  // Subtitles are anchored at the bottom and grow upwards when a cue has two lines: leave room above.
  const y = Math.max(region.y, region.y + top - Math.max(4, lineHeight * (margin + 0.7)));
  const end = Math.min(region.y + region.height, region.y + bottom + Math.max(4, lineHeight * margin));
  return { x: region.x, y: Math.round(y), width: region.width, height: Math.round(end - y) };
}

/**
 * The band holding subtitles, from frames sampled across the video (a dozen spread over the first
 * minutes is plenty). Falls back to the search region when no rows stand out (no subtitles yet).
 */
export function findBand(frames: readonly RgbaImage[], options: BandOptions = {}): Rect {
  const first = frames[0];
  if (!first) throw new Error('findBand needs at least one frame');
  const region = options.region ?? defaultBand(first.width, first.height);
  const minShare = options.minShare ?? 0.25;
  const rowCoverage = options.rowCoverage ?? 0.01;
  const margin = options.margin ?? 0.35;
  let hits: Float32Array | undefined;
  let maskHeight = 0;
  for (const frame of frames) {
    const mask = textMask(crop(frame, region), options.mask);
    maskHeight = mask.height;
    hits ??= new Float32Array(mask.height);
    for (let row = 0; row < mask.height; row++) {
      let n = 0;
      for (let x = 0; x < mask.width; x++) n += mask.bits[row * mask.width + x]!;
      if (n >= rowCoverage * mask.width) hits[row]! += 1;
    }
  }
  if (!hits) return region;
  const need = Math.max(1, minShare * frames.length);
  // Longest run of text rows, allowing short gaps (the space between two subtitle lines).
  const gapAllowed = Math.max(2, Math.round(maskHeight * 0.06));
  let best: [number, number] | undefined;
  let runStart = -1;
  let lastHit = -1;
  for (let row = 0; row <= maskHeight; row++) {
    const isHit = row < maskHeight && hits[row]! >= need;
    if (isHit) {
      if (runStart < 0 || row - lastHit > gapAllowed) runStart = row;
      lastHit = row;
      if (!best || lastHit - runStart > best[1] - best[0]) best = [runStart, lastHit];
    }
  }
  if (!best) return region;
  const scale = region.height / maskHeight;
  const top = best[0] * scale;
  const height = (best[1] - best[0] + 1) * scale;
  const pad = Math.max(4, height * margin);
  const y = Math.max(region.y, region.y + top - pad);
  const bottom = Math.min(region.y + region.height, region.y + top + height + pad);
  return { x: region.x, y: Math.round(y), width: region.width, height: Math.round(bottom - y) };
}
