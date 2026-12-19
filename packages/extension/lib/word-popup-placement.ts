/**
 * Where the word popup goes (UX-07): rectangles in, a position out, no DOM, so every edge case is
 * unit-tested (test/word-popup-placement.test.ts).
 *
 * - It never covers the subtitle line being read: above the line when the line sits low in the
 *   picture, below it when the line sits high, on the other side only when that has more room.
 * - Over a video it keeps out of the middle-upper "face area" where it can, by sliding sideways.
 * - It stays fully inside what can be seen: the part of its container inside the window, so a
 *   video scrolled half out of view, fullscreen and small iframes all keep it on screen. When it is
 *   taller or wider than the room, it is given a maximum size and scrolls.
 *
 * All rectangles are in viewport (client) coordinates; the answer is relative to `bounds`, the
 * element the popup is positioned in.
 */

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PlacementInput {
  /** The element the popup is absolutely positioned in (the overlay's host, the page lookup's). */
  bounds: Rect;
  /** What the window shows: `0, 0, innerWidth, innerHeight`. */
  viewport: Rect;
  /** The word. */
  anchor: Rect;
  /** The line being read (the subtitle stack); the anchor when there is none. */
  line?: Rect;
  /** The popup's natural size, before any maximum is applied. */
  size: { width: number; height: number };
  /** An area to keep clear where possible (the face area of a video), or none. */
  avoid?: Rect | null;
  /** Space kept free at the edges of the visible area. */
  margin?: number;
  /** Space between the line and the popup. */
  gap?: number;
}

export interface Placement {
  side: 'above' | 'below';
  /** Relative to `bounds`. */
  left: number;
  /** Distance from the top of `bounds` (popup below the line). */
  top?: number;
  /** Distance from the bottom of `bounds` (popup above the line: it grows upwards). */
  bottom?: number;
  maxHeight: number;
  maxWidth: number;
}

/** Below this much room on both sides, the popup may cover the line rather than be unreadable. */
const MIN_ROOM = 56;

/** The middle-upper part of a picture where faces usually are. */
export function faceArea(video: Rect): Rect {
  const w = video.right - video.left;
  const h = video.bottom - video.top;
  return { left: video.left + w * 0.3, right: video.left + w * 0.7, top: video.top + h * 0.08, bottom: video.top + h * 0.55 };
}

export function intersect(a: Rect, b: Rect): Rect | null {
  const r = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return r.right > r.left && r.bottom > r.top ? r : null;
}

function overlapArea(a: Rect, b: Rect): number {
  const r = intersect(a, b);
  return r ? (r.right - r.left) * (r.bottom - r.top) : 0;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export function placePopup(input: PlacementInput): Placement {
  const margin = input.margin ?? 8;
  const gap = input.gap ?? 8;
  const { bounds, anchor } = input;
  const seen = intersect(bounds, input.viewport) ?? input.viewport;
  const area = { left: seen.left + margin, top: seen.top + margin, right: seen.right - margin, bottom: seen.bottom - margin };
  if (area.right <= area.left) [area.left, area.right] = [seen.left, seen.right];
  if (area.bottom <= area.top) [area.top, area.bottom] = [seen.top, seen.bottom];
  const areaW = area.right - area.left;
  const areaH = area.bottom - area.top;

  // The line includes the word, even if the caller's line box is stale.
  const given = input.line ?? anchor;
  const line = { left: Math.min(given.left, anchor.left), top: Math.min(given.top, anchor.top), right: Math.max(given.right, anchor.right), bottom: Math.max(given.bottom, anchor.bottom) };

  const roomAbove = Math.max(0, Math.min(line.top - gap, area.bottom) - area.top);
  const roomBelow = Math.max(0, area.bottom - Math.max(line.bottom + gap, area.top));
  const height = input.size.height;
  const lineLow = (line.top + line.bottom) / 2 >= (area.top + area.bottom) / 2;
  let side: Placement['side'] = lineLow ? 'above' : 'below';
  const room = (s: Placement['side']) => (s === 'above' ? roomAbove : roomBelow);
  const other = (s: Placement['side']) => (s === 'above' ? 'below' : 'above');
  if (height > room(side) && room(other(side)) > room(side)) side = other(side);

  const width = Math.min(input.size.width, areaW);
  let maxHeight = room(side);
  let top: number; // viewport coordinates of the popup's top edge
  let bottomEdge: number;
  if (maxHeight < MIN_ROOM && Math.max(roomAbove, roomBelow) < MIN_ROOM) {
    // No room either side (a tiny frame): cover the line rather than be cut off.
    maxHeight = areaH;
    const h = Math.min(height, areaH);
    top = side === 'above' ? Math.max(area.top, Math.min(line.top - gap, area.bottom) - h) : clamp(line.bottom + gap, area.top, area.bottom - h);
    bottomEdge = top + h;
  } else if (side === 'above') {
    bottomEdge = Math.min(line.top - gap, area.bottom);
    top = bottomEdge - Math.min(height, maxHeight);
  } else {
    top = Math.max(line.bottom + gap, area.top);
    bottomEdge = top + Math.min(height, maxHeight);
  }

  // Horizontally: centred on the word, then slid out of the face area if that helps.
  const centre = (anchor.left + anchor.right) / 2 - width / 2;
  const fit = (x: number) => clamp(x, area.left, area.right - width);
  let left = fit(centre);
  const avoid = input.avoid;
  if (avoid) {
    const box = (x: number) => ({ left: x, right: x + width, top, bottom: bottomEdge });
    const covered = overlapArea(box(left), avoid);
    if (covered > 0) {
      const options = [fit(avoid.left - width), fit(avoid.right)]
        .map((x) => ({ x, covered: overlapArea(box(x), avoid), distance: Math.abs(x - left) }))
        .filter((o) => o.covered < covered)
        .sort((a, b) => a.covered - b.covered || a.distance - b.distance);
      if (options[0]) left = options[0].x;
    }
  }

  const placement: Placement = { side, left: left - bounds.left, maxHeight: Math.max(0, maxHeight), maxWidth: areaW };
  if (side === 'above') placement.bottom = bounds.bottom - bottomEdge;
  else placement.top = top - bounds.top;
  return placement;
}

/**
 * W46 (READ-05): beside a word set in vertical columns (Japanese and Chinese books), so the popup covers
 * neither the word nor the rest of its column. To the right first (the columns already read), else to
 * the left, else on the side with more room, narrowed to fit; level with the word, kept on screen.
 */
export function placeBeside(input: PlacementInput): Placement {
  const margin = input.margin ?? 8;
  const gap = input.gap ?? 8;
  const { bounds, anchor, size } = input;
  const seen = intersect(bounds, input.viewport) ?? input.viewport;
  const area = { left: seen.left + margin, right: seen.right - margin, top: seen.top + margin, bottom: seen.bottom - margin };
  const column = input.line ?? anchor;
  const rightRoom = area.right - (column.right + gap);
  const leftRoom = column.left - gap - area.left;
  const width = size.width;
  let left: number;
  let maxWidth: number;
  if (rightRoom >= width) {
    left = column.right + gap;
    maxWidth = rightRoom;
  } else if (leftRoom >= width) {
    left = column.left - gap - width;
    maxWidth = leftRoom;
  } else if (rightRoom >= leftRoom) {
    left = column.right + gap;
    maxWidth = Math.max(0, rightRoom);
  } else {
    maxWidth = Math.max(0, leftRoom);
    left = column.left - gap - Math.min(width, maxWidth);
  }
  const maxHeight = Math.max(0, area.bottom - area.top);
  const top = clamp(anchor.top, area.top, area.bottom - Math.min(size.height, maxHeight));
  return { side: 'below', left: left - bounds.left, top: top - bounds.top, maxHeight, maxWidth };
}
