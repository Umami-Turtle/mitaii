import { describe, expect, it } from 'vitest';
import { faceArea, placePopup, type PlacementInput, type Rect } from '../lib/word-popup-placement.ts';

const rect = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom });
/** A 1280×720 video filling a 1280×720 window. */
const VIDEO = rect(0, 0, 1280, 720);
const base = (over: Partial<PlacementInput> = {}): PlacementInput => ({
  bounds: VIDEO,
  viewport: VIDEO,
  anchor: rect(620, 620, 660, 650),
  line: rect(400, 615, 880, 690),
  size: { width: 300, height: 120 },
  avoid: null,
  ...over,
});

/** The popup's box in viewport coordinates, from a placement. */
function box(input: PlacementInput, p: ReturnType<typeof placePopup>): Rect {
  const height = Math.min(input.size.height, p.maxHeight);
  const width = Math.min(input.size.width, p.maxWidth);
  const left = input.bounds.left + p.left;
  const top = p.top !== undefined ? input.bounds.top + p.top : input.bounds.bottom - p.bottom! - height;
  return rect(left, top, left + width, top + height);
}
const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const inside = (a: Rect, b: Rect) => a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;

describe('word popup placement (UX-07)', () => {
  it('goes above a line low in the picture, growing upwards from just above it', () => {
    const input = base();
    const p = placePopup(input);
    expect(p.side).toBe('above');
    expect(p.top).toBeUndefined();
    expect(p.bottom).toBe(720 - (615 - 8));
    expect(p.left).toBe(640 - 150);
    expect(overlaps(box(input, p), input.line!)).toBe(false);
  });

  it('goes below a line high in the picture', () => {
    const input = base({ anchor: rect(620, 60, 660, 90), line: rect(400, 55, 880, 95) });
    const p = placePopup(input);
    expect(p.side).toBe('below');
    expect(p.top).toBe(95 + 8);
    expect(overlaps(box(input, p), input.line!)).toBe(false);
  });

  it('takes the other side when the popup does not fit and the other side has more room', () => {
    const input = base({ anchor: rect(620, 300, 660, 330), line: rect(400, 300, 880, 330), size: { width: 300, height: 380 } });
    const p = placePopup(input);
    // The line is above the middle, so "below" is preferred, and below has 720-8-338 = 374 px.
    expect(p.side).toBe('below');
    const low = placePopup({ ...input, anchor: rect(620, 420, 660, 450), line: rect(400, 420, 880, 450) });
    // Low line: above has 420-8-8 = 404 px, enough for 380.
    expect(low.side).toBe('above');
    const cramped = placePopup({ ...input, anchor: rect(620, 380, 660, 400), line: rect(400, 340, 880, 400), size: { width: 300, height: 400 } });
    // Line centre 370 > 360: above (324 px) is preferred but too small; below has 312 px, less: stays above and scrolls.
    expect(cramped.side).toBe('above');
    expect(cramped.maxHeight).toBe(340 - 8 - 8);
  });

  it('scrolls rather than covering the line when the room is short', () => {
    const input = base({ size: { width: 300, height: 2000 } });
    const p = placePopup(input);
    expect(p.maxHeight).toBe(615 - 8 - 8);
    const b = box(input, p);
    expect(overlaps(b, input.line!)).toBe(false);
    expect(inside(b, rect(8, 8, 1272, 712))).toBe(true);
  });

  it('stays on screen at the left and right edges', () => {
    const left = base({ anchor: rect(0, 620, 30, 650) });
    expect(placePopup(left).left).toBe(8);
    const right = base({ anchor: rect(1260, 620, 1280, 650) });
    expect(placePopup(right).left).toBe(1280 - 8 - 300);
  });

  it('keeps out of the face area by sliding sideways when the popup is tall', () => {
    const avoid = faceArea(VIDEO);
    expect([avoid.left, avoid.right, avoid.top, avoid.bottom].map(Math.round)).toEqual([384, 896, 58, 396]);
    const input = base({ size: { width: 300, height: 400 }, avoid });
    const p = placePopup(input);
    const b = box(input, p);
    expect(overlaps(b, avoid)).toBe(false);
    // Slid to the nearer side: the word is at 640, both sides are as far, the left one wins the tie.
    expect(b.right).toBeLessThanOrEqual(avoid.left);
    // A word right of centre slides right.
    const right = placePopup({ ...input, anchor: rect(760, 620, 800, 650) });
    expect(box(input, right).left).toBeGreaterThanOrEqual(avoid.right);
  });

  it('does not move a small popup that is clear of the face area', () => {
    const avoid = faceArea(VIDEO);
    const p = placePopup(base({ avoid }));
    expect(p.left).toBe(490);
  });

  it('moves out of the face area only when that helps', () => {
    // A popup as wide as the window cannot avoid it: it stays centred (clamped).
    const avoid = faceArea(VIDEO);
    const p = placePopup(base({ size: { width: 1264, height: 400 }, avoid }));
    expect(p.left).toBe(8);
  });

  it('stays inside the visible part of a video scrolled half out of the window', () => {
    // The video's top half is above the window.
    const bounds = rect(0, -360, 1280, 360);
    const input = base({ bounds, viewport: rect(0, 0, 1280, 800), anchor: rect(620, 260, 660, 290), line: rect(400, 255, 880, 330), size: { width: 300, height: 400 } });
    const p = placePopup(input);
    const b = box(input, p);
    expect(b.top).toBeGreaterThanOrEqual(8);
    expect(p.side).toBe('above');
    expect(p.maxHeight).toBe(255 - 8 - 8);
    expect(p.bottom).toBe(360 - (255 - 8));
  });

  it('fits a small iframe: narrower and shorter than the popup', () => {
    const frame = rect(0, 0, 320, 180);
    const input = base({ bounds: frame, viewport: frame, anchor: rect(140, 140, 180, 160), line: rect(40, 138, 280, 165), size: { width: 440, height: 300 } });
    const p = placePopup(input);
    expect(p.side).toBe('above');
    expect(p.maxWidth).toBe(304);
    expect(p.left).toBe(8);
    expect(p.maxHeight).toBe(138 - 8 - 8);
    const b = box(input, p);
    expect(inside(b, rect(8, 8, 312, 172))).toBe(true);
    expect(overlaps(b, input.line!)).toBe(false);
  });

  it('covers the line only when there is no room on either side', () => {
    const frame = rect(0, 0, 300, 90);
    const input = base({ bounds: frame, viewport: frame, anchor: rect(130, 30, 170, 60), line: rect(20, 25, 280, 65), size: { width: 200, height: 150 } });
    const p = placePopup(input);
    expect(p.maxHeight).toBe(74);
    expect(inside(box(input, p), rect(8, 8, 292, 82))).toBe(true);
  });

  it('works in fullscreen, with the bounds offset inside a larger page', () => {
    // An overlay host at (100, 50) in the page; positions come back relative to it.
    const bounds = rect(100, 50, 900, 500);
    const input = base({ bounds, viewport: rect(0, 0, 1000, 600), anchor: rect(480, 440, 520, 460), line: rect(300, 435, 700, 480), size: { width: 200, height: 100 } });
    const p = placePopup(input);
    expect(p.side).toBe('above');
    expect(p.left).toBe(500 - 100 - 100);
    expect(p.bottom).toBe(500 - (435 - 8));
  });

  it('places next to the word when there is no line box (page lookup)', () => {
    const page = rect(0, 0, 1200, 800);
    const p = placePopup({ bounds: page, viewport: page, anchor: rect(100, 100, 140, 120), size: { width: 300, height: 200 } });
    expect(p.side).toBe('below');
    expect(p.top).toBe(128);
    expect(p.left).toBe(8);
  });
});
