/**
 * The picture of a card mined from manga (MINE-17): the panel around the bubble, not the whole page.
 * Panels are not detected; the crop is the bubble with a margin of about one and a half bubbles each
 * way, at least a quarter of the page's shorter side, kept inside the page and within a sensible
 * shape (not thinner than 1:2), so the speaker and the scene around the bubble come with it.
 */
import type { Rect } from './text.ts';

export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The share of the bubble's size added on each side. */
const MARGIN = 1.5;
/** The crop is at least this share of the page's shorter side, each way. */
const MIN_SHARE = 0.25;
/** The longer side of the crop is at most this many times its shorter side. */
const MAX_RATIO = 2;

const clampSpan = (start: number, length: number, limit: number): [number, number] => {
  const l = Math.min(length, limit);
  const s = Math.min(Math.max(0, start), limit - l);
  return [s, l];
};

/** The part of a `page` (width × height) to show for a bubble at `box`. */
export function cropAround(box: Rect, page: { width: number; height: number }): Crop {
  const bw = Math.max(1, box.x2 - box.x1);
  const bh = Math.max(1, box.y2 - box.y1);
  const least = MIN_SHARE * Math.min(page.width, page.height);
  let w = Math.max(bw * (1 + 2 * MARGIN), least);
  let h = Math.max(bh * (1 + 2 * MARGIN), least);
  // Keep a sensible shape: widen the narrow side rather than cut the bubble.
  if (w > h * MAX_RATIO) h = w / MAX_RATIO;
  if (h > w * MAX_RATIO) w = h / MAX_RATIO;
  const cx = (box.x1 + box.x2) / 2;
  const cy = (box.y1 + box.y2) / 2;
  const [x, width] = clampSpan(cx - w / 2, w, page.width);
  const [y, height] = clampSpan(cy - h / 2, h, page.height);
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

/** The size a crop is drawn at on the card: at most `max` pixels on its longer side, never enlarged. */
export function cardSize(crop: Crop, max = 720): { width: number; height: number; scale: number } {
  const scale = Math.min(1, max / Math.max(crop.width, crop.height));
  return { width: Math.max(1, Math.round(crop.width * scale)), height: Math.max(1, Math.round(crop.height * scale)), scale };
}
