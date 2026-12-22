import { describe, expect, it } from 'vitest';
import { dockAt, placeNotes } from '../lib/overlay/layout.ts';
import { intersect, type Rect } from '../lib/word-popup-placement.ts';

const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, right: left + width, bottom: top + height });

describe('where the word panel goes', () => {
  it('sits beside the picture when there is room, else inside a picture large enough', () => {
    expect(dockAt({ frame: rect(0, 0, 900, 506), viewport: { width: 1280, height: 800 }, roomOutside: true }).dock).toBe('outside');
    expect(dockAt({ frame: rect(0, 0, 1280, 720), viewport: { width: 1280, height: 800 }, roomOutside: false }).dock).toBe('inside');
  });
  it('is a sheet away from a picture too small to hold it', () => {
    // A phone upright, the video at the top: under it, as tall as the room there.
    expect(dockAt({ frame: rect(0, 50, 360, 202), viewport: { width: 360, height: 740 }, roomOutside: false })).toEqual({ dock: 'sheet-bottom', maxHeight: 480 });
    // The video scrolled to the bottom: above it.
    expect(dockAt({ frame: rect(0, 500, 360, 202), viewport: { width: 360, height: 740 }, roomOutside: false }).dock).toBe('sheet-top');
    // A small player in a wide window: at the side away from it.
    expect(dockAt({ frame: rect(700, 50, 480, 270), viewport: { width: 1280, height: 800 }, roomOutside: false }).dock).toBe('sheet-left');
    expect(dockAt({ frame: rect(20, 50, 480, 270), viewport: { width: 1280, height: 800 }, roomOutside: false }).dock).toBe('sheet-right');
  });
  it('never gives a sheet less than half a small window', () => {
    // A phone on its side, not fullscreen.
    expect(dockAt({ frame: rect(0, 0, 620, 340), viewport: { width: 640, height: 360 }, roomOutside: false })).toMatchObject({ maxHeight: 180 });
  });
});

describe('where messages go', () => {
  const frame = rect(100, 50, 960, 540);
  const place = (taken: Rect[], heightAt: (w: number) => number = (w) => (w > 300 ? 50 : 90), f = frame) => {
    const p = placeNotes({ frame: f, taken, heightAt, width: 520 });
    return { ...p, box: rect(f.left + p.left, f.top + p.top, p.width, heightAt(p.width)) };
  };
  const clear = (box: Rect, taken: Rect[]) => taken.every((t) => !intersect(box, t));

  it('is the top middle of a free picture', () => {
    expect(place([])).toMatchObject({ left: 220, top: 12, width: 520, free: true });
  });
  it('keeps clear of the docked word panel, the transcript, both, and a popup floating over the line', () => {
    const drawer = rect(720, 66, 326, 508);
    const transcript = rect(114, 66, 307, 508);
    const line = rect(420, 480, 300, 50);
    const popup = rect(380, 80, 420, 390);
    for (const taken of [[drawer, line], [transcript, line], [drawer, transcript, line], [popup, line], [rect(300, 60, 560, 330), line]]) {
      const p = place(taken);
      expect(p.free).toBe(true);
      expect(clear(p.box, taken)).toBe(true);
      expect(p.box.left).toBeGreaterThanOrEqual(frame.left);
      expect(p.box.right).toBeLessThanOrEqual(frame.right);
      expect(p.box.bottom).toBeLessThanOrEqual(frame.bottom);
    }
  });
  it('gets narrower rather than cover a panel, and stays in a phone’s picture', () => {
    const phone = rect(0, 50, 360, 202);
    const p = place([rect(40, 190, 280, 50)], () => 60, phone);
    expect(p.width).toBeLessThanOrEqual(336);
    expect(p.free).toBe(true);
  });
  it('takes the least covered place when nothing is free', () => {
    expect(place([frame])).toMatchObject({ free: false });
  });
});
