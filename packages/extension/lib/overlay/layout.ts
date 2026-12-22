/**
 * W70: where the overlay's panels and messages go, as plain geometry (tested in test/w70-layout.test.ts).
 *
 * - `dockAt`: the pinned word panel sits beside the picture when there is room, else inside it at the
 *   right; a picture too small for that (a phone, a small player, 200 % zoom) gives it a sheet of its own
 *   over the page, away from the picture.
 * - `placeNotes`: messages ("card added", the first tips) go where no open panel, no popup and no line is:
 *   the top middle when it is free, else the nearest free place.
 */
import { intersect, type Rect } from '../word-popup-placement.ts';

export type Dock = 'outside' | 'inside' | 'sheet-bottom' | 'sheet-top' | 'sheet-left' | 'sheet-right';

/** A picture at least this large holds the panel and still shows the line and most of itself. */
export const INSIDE_MIN = { width: 640, height: 300 };
/** Windows narrower than this give the sheet their whole width. */
export const NARROW = 700;

export function dockAt(input: { frame: Rect; viewport: { width: number; height: number }; roomOutside: boolean }): { dock: Dock; maxHeight?: number } {
  const { frame, viewport } = input;
  if (input.roomOutside) return { dock: 'outside' };
  const width = frame.right - frame.left;
  const height = frame.bottom - frame.top;
  if (width >= INSIDE_MIN.width && height >= INSIDE_MIN.height) return { dock: 'inside' };
  if (viewport.width < NARROW) {
    // Below the picture, or above it when it sits low; as tall as the room there, never less than half the window.
    const below = viewport.height - frame.bottom;
    const above = frame.top;
    const room = Math.max(below, above) - 8;
    return { dock: below >= above ? 'sheet-bottom' : 'sheet-top', maxHeight: Math.round(Math.max(room, viewport.height * 0.5)) };
  }
  return { dock: (frame.left + frame.right) / 2 <= viewport.width / 2 ? 'sheet-right' : 'sheet-left', maxHeight: viewport.height - 24 };
}

const area = (r: Rect | null) => (r ? (r.right - r.left) * (r.bottom - r.top) : 0);

export interface NotesInput {
  /** The picture, and what is open on it, in the same coordinates. */
  frame: Rect;
  taken: readonly Rect[];
  /** The messages' height when given this width. */
  heightAt(width: number): number;
  /** The width they would like. */
  width: number;
  margin?: number;
  gap?: number;
}

/** The place of the messages, relative to the frame. */
export function placeNotes(input: NotesInput): { left: number; top: number; width: number; free: boolean } {
  const { frame, taken } = input;
  const margin = input.margin ?? 12;
  const gap = input.gap ?? 8;
  const inner = { left: frame.left + margin, right: frame.right - margin, top: frame.top + margin, bottom: frame.bottom - margin };
  const centre = (frame.left + frame.right) / 2;
  const most = Math.max(0, inner.right - inner.left);
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  let best: { left: number; top: number; width: number; covered: number; cost: number } | undefined;
  const widths = [...new Set([input.width, 340, 260, 200].map((w) => Math.min(w, input.width, most)))];
  for (const width of widths) {
    const height = input.heightAt(width);
    const xs = [centre - width / 2, inner.left, inner.right - width, ...taken.flatMap((t) => [t.right + gap, t.left - gap - width, (t.right + gap + inner.right - width) / 2, (inner.left + t.left - gap - width) / 2])].map((x) => clamp(x, inner.left, inner.right - width));
    const ys = [inner.top, inner.bottom - height, ...taken.flatMap((t) => [t.bottom + gap, t.top - gap - height])].map((y) => clamp(y, inner.top, inner.bottom - height));
    for (const top of ys) {
      for (const left of xs) {
        const box = { left, top, right: left + width, bottom: top + height };
        const covered = taken.reduce((sum, t) => sum + area(intersect(box, t)), 0);
        // Near the top first, then near the middle of what is free; narrower only when it must be.
        const cost = (top - inner.top) * 2 + Math.abs(left + width / 2 - centre) * 0.25 + (input.width - width) * 0.5;
        if (!best || covered < best.covered - 0.5 || (covered <= best.covered + 0.5 && cost < best.cost)) best = { left, top, width, covered, cost };
      }
    }
  }
  const b = best!;
  return { left: b.left - frame.left, top: b.top - frame.top, width: b.width, free: b.covered < 1 };
}
