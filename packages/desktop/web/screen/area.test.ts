import { describe, expect, it } from 'vitest';
import type { MangaBlock } from '../../../extension/lib/manga/types.ts';
import { around, between, joined, placed } from './area.ts';

type Quad = MangaBlock['linesCoords'][number];
const quad = (x1: number, y1: number, x2: number, y2: number): Quad => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
const block = (...lines: [string, Quad][]): MangaBlock => {
  const xs = lines.flatMap(([, q]) => q.map((p) => p[0]));
  const ys = lines.flatMap(([, q]) => q.map((p) => p[1]));
  return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], vertical: false, fontSize: 20, lines: lines.map(([t]) => t), linesCoords: lines.map(([, q]) => q) };
};
const picture = { width: 1280, height: 900 };

describe('the part of the screen that is read (OCR-07)', () => {
  it('stays inside the picture, also at its edges and in a small one', () => {
    expect(around(640, 450, 1280, 900)).toEqual([190, 280, 1090, 620]);
    expect(around(2, 899, 1280, 900)).toEqual([0, 560, 900, 900]);
    expect(around(50, 50, 300, 200)).toEqual([0, 0, 300, 200]);
  });

  it('is the same frame whichever way it is drawn', () => {
    expect(between([400, 300], [100.4, 50], 1280, 900)).toEqual([100, 50, 400, 300]);
    expect(between([1200, 800], [1400, -5], 1280, 900)).toEqual([1200, 0, 1280, 800]);
  });
});

describe('what was read, in the whole picture', () => {
  it('moves lines to where they are and drops what is no text', () => {
    const [found] = placed([block(['Guten Tag', quad(10, 20, 110, 40)]), block(['—', quad(200, 20, 260, 30)])], [100, 200, 500, 400], picture, true);
    expect(found!.box).toEqual([110, 220, 210, 240]);
    expect(found!.linesCoords[0]![0]).toEqual([110, 220]);
    expect(placed([block(['—', quad(200, 20, 260, 30)])], [100, 200, 500, 400], picture, true)).toEqual([]);
  });

  it('leaves out lines the edge runs through, unless the learner drew it', () => {
    const lines = block(['ganz', quad(50, 20, 110, 40)], ['zerschnit', quad(50, 50, 399, 70)]);
    expect(placed([lines], [100, 200, 500, 400], picture, true)[0]!.lines).toEqual(['ganz']);
    expect(placed([lines], [100, 200, 500, 400], picture, false)[0]!.lines).toEqual(['ganz', 'zerschnit']);
    // The picture's own edge cuts nothing off.
    expect(placed([lines], [880, 200, 1280, 400], picture, true)[0]!.lines).toHaveLength(2);
  });

  it('keeps earlier text beside new text, and reads a place again', () => {
    const a = block(['oben', quad(10, 10, 90, 30)]);
    const b = block(['unten', quad(10, 110, 90, 130)]);
    const c = block(['unten!', quad(12, 108, 95, 131)]);
    expect(joined([a, b], [c]).map((x) => x.lines[0])).toEqual(['oben', 'unten!']);
  });
});
