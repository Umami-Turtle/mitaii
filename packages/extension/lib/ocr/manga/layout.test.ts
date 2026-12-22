import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../types.ts';
import { extendAlong, walledOff, hasFurigana, inkMap, layoutPage, MAX_LINE_EMS, onOwnPaper, orderBlocks, rubyRuns, rubyValley, splitLines, valleys, verticalByDefault, weightedMedian, withoutOutline, type Box, type Region } from './layout.ts';

/** A white page with black rectangles (glyphs drawn as blocks of ink). */
function page(width: number, height: number, rects: Box[]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const r of rects)
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) {
        const p = (y * width + x) * 4;
        data[p] = data[p + 1] = data[p + 2] = 0;
      }
  return { width, height, data };
}

/** `n` glyphs of `size` down a column whose left edge is `x`, from `y`, one every `size + gap`. */
const column = (x: number, y: number, n: number, size = 18, gap = 4): Box[] => Array.from({ length: n }, (_, i) => ({ x0: x, y0: y + i * (size + gap), x1: x + size, y1: y + i * (size + gap) + size }));
/** `n` glyphs along a line whose top is `y`. */
const row = (x: number, y: number, n: number, size = 18, gap = 4): Box[] => Array.from({ length: n }, (_, i) => ({ x0: x + i * (size + gap), y0: y, x1: x + i * (size + gap) + size, y1: y + size }));
const region = (b: Box, pad = 2): Region => ({ x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad, score: 0.9 });
const around = (rects: Box[]): Box => rects.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));
const middle = (b: Box) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });

describe('directions by language', () => {
  it('reads Japanese and traditional Chinese vertically by default, the rest horizontally', () => {
    expect(verticalByDefault('ja')).toBe(true);
    expect(verticalByDefault('ja-JP')).toBe(true);
    expect(verticalByDefault('zh-Hant')).toBe(true);
    expect(verticalByDefault('zh-TW')).toBe(true);
    expect(verticalByDefault('zh-Hans')).toBe(false);
    expect(verticalByDefault('zh')).toBe(false);
    expect(verticalByDefault('de')).toBe(false);
  });

  it('looks for furigana in Japanese only', () => {
    expect(hasFurigana('ja')).toBe(true);
    expect(hasFurigana('zh-Hant')).toBe(false);
    expect(hasFurigana('de')).toBe(false);
  });
});

describe('a bubble of vertical columns', () => {
  // two columns of five glyphs, right one first; furigana over the first two glyphs of the right column
  const right = column(200, 100, 5);
  const left = column(170, 100, 4);
  const ruby = column(221, 101, 2, 9, 2);
  const img = page(400, 300, [...right, ...left, ...ruby]);
  const ink = inkMap(img);

  it('orders the columns right to left and keeps the furigana out of them', () => {
    const blocks = layoutPage([region(around(right)), region(around(left))], ink, { lang: 'ja' });
    expect(blocks).toHaveLength(1);
    const [block] = blocks;
    expect(block!.vertical).toBe(true);
    expect(block!.lines).toHaveLength(2);
    // the right column first, cut to its own width (the furigana beside it left out)
    expect(middle(block!.lines[0]!).x).toBeCloseTo(209, -1);
    expect(block!.lines[0]!.x1).toBeLessThanOrEqual(221);
    expect(block!.lines[1]!.x1).toBeLessThan(block!.lines[0]!.x0);
    // along the column: from the first glyph to the last
    expect(block!.lines[0]!.y0).toBeLessThanOrEqual(100);
    expect(block!.lines[0]!.y1).toBeGreaterThanOrEqual(100 + 4 * 22 + 18 - 1);
    expect(block!.em).toBeGreaterThan(16);
    expect(block!.em).toBeLessThan(24);
  });

  it('finds the furigana beside the right column, as a run of its own', () => {
    const [block] = layoutPage([region(around([...right, ...ruby])), region(around(left))], ink, { lang: 'ja' });
    expect(block!.lines).toHaveLength(2);
    expect(block!.ruby).toHaveLength(1);
    const run = block!.ruby[0]!;
    expect(run.of).toBe(0);
    expect(run.x0).toBeGreaterThanOrEqual(219);
    expect(run.y0).toBeLessThanOrEqual(102);
    expect(run.y1).toBeGreaterThanOrEqual(119);
    expect(run.y1).toBeLessThan(130);
  });

  it('joins a column the detector split in two', () => {
    const top = right.slice(0, 2);
    const bottom = right.slice(2);
    const [block] = layoutPage([region(around(top)), region(around(bottom)), region(around(left))], ink, { lang: 'ja' });
    expect(block!.lines).toHaveLength(2);
    expect(block!.lines[0]!.y0).toBeLessThanOrEqual(100);
    expect(block!.lines[0]!.y1).toBeGreaterThanOrEqual(206);
  });

  it('does not look for furigana in Chinese: the thin run beside the column is not read as furigana', () => {
    const [block] = layoutPage([region(around(right)), region(around(left))], ink, { lang: 'zh-Hant' });
    expect(block!.ruby).toHaveLength(0);
  });
});

describe('horizontal lines', () => {
  it('orders lines top to bottom and finds Japanese furigana above a line', () => {
    const first = row(100, 100, 6);
    const second = row(100, 130, 5);
    const ruby = row(101, 89, 2, 9, 2);
    const ink = inkMap(page(400, 300, [...first, ...second, ...ruby]));
    const [block] = layoutPage([region(around(first)), region(around(second))], ink, { lang: 'ja' });
    expect(block!.vertical).toBe(false);
    expect(block!.lines.map((l) => Math.round(middle(l).y))).toEqual([109, 139]);
    expect(block!.ruby).toHaveLength(1);
    expect(block!.ruby[0]!.of).toBe(0);
    expect(block!.ruby[0]!.y1).toBeLessThanOrEqual(100);
  });

  it('reads German lines left to right, blocks left to right', () => {
    const a = row(40, 50, 8, 16, 3);
    const b = row(260, 60, 5, 16, 3);
    const ink = inkMap(page(400, 200, [...a, ...b]));
    const blocks = layoutPage([region(around(a)), region(around(b))], ink, { lang: 'de' });
    expect(blocks).toHaveLength(2);
    expect(blocks.map((x) => x.vertical)).toEqual([false, false]);
    expect(blocks[0]!.x0).toBeLessThan(blocks[1]!.x0);
  });
});

describe('grouping', () => {
  it('keeps a sound effect next to a bubble apart from it', () => {
    // beside the bubble's column, outside its margin
    const bubble = column(200, 100, 5);
    const sfx = column(120, 90, 3, 48, 6);
    const ink = inkMap(page(400, 400, [...bubble, ...sfx]));
    const blocks = layoutPage([region(around(bubble)), region(around(sfx))], ink, { lang: 'ja' });
    expect(blocks).toHaveLength(2);
    expect(blocks.map((b) => Math.round(b.em / 10))).toEqual([2, 5]);
  });

  it('orders blocks in rows: top row first, right to left in Japanese', () => {
    const a = column(300, 40, 3);
    const b = column(100, 50, 3);
    const c = column(220, 200, 3);
    const ink = inkMap(page(400, 300, [...a, ...b, ...c]));
    const blocks = layoutPage([a, b, c].map((x) => region(around(x))), ink, { lang: 'ja' });
    expect(blocks.map((x) => Math.round(middle(x).x))).toEqual([309, 109, 229]);
  });
});

describe('orderBlocks', () => {
  const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
  it('puts a block in the row when its top is above the middle of the row’s first block', () => {
    const blocks = [box(0, 0, 50, 100), box(100, 40, 150, 90), box(60, 120, 90, 160)];
    expect(orderBlocks(blocks, false)).toEqual([blocks[1], blocks[0], blocks[2]]);
    expect(orderBlocks(blocks, true)).toEqual([blocks[0], blocks[1], blocks[2]]);
  });
});

describe('splitLines', () => {
  it('joins the halves of a glyph split by a gap into one column', () => {
    // each glyph: a stroke 7 px wide, a 3 px gap, a stroke 8 px wide
    const glyphs = column(100, 50, 4).flatMap((g) => [
      { ...g, x1: g.x0 + 7 },
      { ...g, x0: g.x0 + 10 },
    ]);
    const ink = inkMap(page(300, 200, glyphs));
    const lines = splitLines(ink, { x0: 96, y0: 46, x1: 122, y1: 140 }, true, 19.5, true);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.x0).toBeLessThanOrEqual(100);
    expect(lines[0]!.x1).toBeGreaterThanOrEqual(118);
  });

  it('splits two columns inside one detector box', () => {
    const ink = inkMap(page(300, 200, [...column(100, 50, 4), ...column(126, 50, 4)]));
    const lines = splitLines(ink, { x0: 96, y0: 46, x1: 148, y1: 140 }, true, 19.5, true);
    expect(lines).toHaveLength(2);
  });
});

describe('valleys', () => {
  it('cuts a wide run of ink where it falls under a fifth of its peak', () => {
    const profile = [9, 9, 9, 9, 9, 9, 9, 9, 1, 0, 1, 9, 9, 9, 9, 9, 9, 9, 9, 9];
    expect(valleys(profile, 0, profile.length, 10)).toEqual([
      [0, 9],
      [11, 20],
    ]);
  });

  it('leaves a run within a character alone', () => {
    expect(valleys([5, 5, 0, 5, 5], 0, 5, 10)).toEqual([[0, 5]]);
  });
});

describe('extendAlong', () => {
  it('grows a column cut short to the glyph just past its end, but not across an outline', () => {
    const glyphs = column(100, 50, 5);
    const outline = { x0: 60, y0: 170, x1: 160, y1: 172 };
    const ink = inkMap(page(300, 260, [...glyphs, outline]));
    const short = { x0: 99, y0: 50, x1: 119, y1: 138 };
    const grown = extendAlong(ink, short, true, 19.5);
    expect(grown.y1).toBeGreaterThanOrEqual(156);
    expect(grown.y1).toBeLessThan(170);
  });
});

describe('weightedMedian', () => {
  it('takes the value at half the weight: the main text’s width, not the furigana’s', () => {
    expect(weightedMedian([[10, 50], [25, 400], [14, 80]])).toBe(25);
    expect(weightedMedian([[1, 1], [2, 1], [3, 1]])).toBe(2);
    expect(weightedMedian([])).toBe(0);
  });
});

describe('limits', () => {
  it('reads no block of characters under 7 px (screentone, hatching)', () => {
    const dots = Array.from({ length: 12 }, (_, r) => row(50, 50 + r * 8, 30, 4, 3)).flat();
    const ink = inkMap(page(400, 200, dots));
    const regions = Array.from({ length: 12 }, (_, r) => region(around(row(50, 50 + r * 8, 30, 4, 3)), 1));
    expect(layoutPage(regions, ink, { lang: 'zh-Hant' })).toEqual([]);
  });

  it('reads no line longer than 32 characters (a speed line, a row of dots)', () => {
    const long = row(10, 50, MAX_LINE_EMS + 6, 10, 2);
    const ink = inkMap(page(600, 120, long));
    expect(layoutPage([region(around(long))], ink, { lang: 'de' })).toEqual([]);
  });
});

describe('rubyRuns', () => {
  it('finds furigana set tight against its column, even touching a glyph', () => {
    const col = column(100, 50, 4);
    // two kana right of the column, the first touching its first glyph
    const kana = [
      { x0: 118, y0: 52, x1: 127, y1: 61 },
      { x0: 119, y0: 63, x1: 127, y1: 72 },
    ];
    const ink = inkMap(page(300, 200, [...col, ...kana]));
    const runs = rubyRuns(ink, { x0: 119, y0: 44, x1: 133, y1: 142 }, true, 19.5);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.y0).toBeLessThanOrEqual(52);
    expect(runs[0]!.y1).toBeGreaterThanOrEqual(71);
  });

  it('does not take a dakuten at the column’s edge for furigana', () => {
    const col = column(100, 50, 4);
    const dakuten = [
      { x0: 119, y0: 52, x1: 121, y1: 56 },
      { x0: 122, y0: 52, x1: 124, y1: 56 },
    ];
    const ink = inkMap(page(300, 200, [...col, ...dakuten]));
    expect(rubyRuns(ink, { x0: 119, y0: 44, x1: 133, y1: 142 }, true, 19.5)).toEqual([]);
  });
});

describe('two bubbles close together (W59)', () => {
  // two lines of German-sized words, 12 px apart: within the distance that joins the lines of a block
  const upper = row(20, 20, 8);
  const lower = row(20, 50, 8);
  const regions = [region(around(upper)), region(around(lower))];

  it('stay one block when only paper lies between their lines', () => {
    const blocks = layoutPage(regions, inkMap(page(240, 120, [...upper, ...lower])), { lang: 'de' });
    expect(blocks).toHaveLength(1);
  });

  it('are two blocks when an outline runs between them', () => {
    const outline: Box = { x0: 10, y0: 43, x1: 200, y1: 45 };
    const blocks = layoutPage(regions, inkMap(page(240, 120, [...upper, ...lower, outline])), { lang: 'de' });
    expect(blocks).toHaveLength(2);
    expect(walledOff(inkMap(page(240, 120, [outline])), around(upper), around(lower))).toBe(true);
    expect(walledOff(inkMap(page(240, 120, [])), around(upper), around(lower))).toBe(false);
  });
});

describe('furigana next to an outline (MANGA-22)', () => {
  /** A stroke along a parabola: `x = at + bow·((y − mid)/half)²`, 3 px thick. */
  const curve = (at: number, bow: number, y0: number, y1: number): Box[] => Array.from({ length: y1 - y0 }, (_, i) => {
    const t = (i / (y1 - y0)) * 2 - 1;
    const x = Math.round(at - bow * t * t);
    return { x0: x, y0: y0 + i, x1: x + 3, y1: y0 + i + 1 };
  });
  const col = column(100, 50, 6);
  // three kana right of the column, their right edges on the outline
  const kana = column(120, 72, 3, 9, 2);

  it('is found though its glyphs touch the outline', () => {
    const outline = curve(128, 8, 40, 190);
    const ink = inkMap(page(300, 240, [...col, ...kana, ...outline]));
    const strip = { x0: 119, y0: 44, x1: 133, y1: 186 };
    const cut = withoutOutline(ink, strip, true, 19.5)!;
    expect(cut).toBeDefined();
    const runs = rubyRuns(cut, strip, true, 19.5);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.y0).toBeGreaterThan(66);
    expect(runs[0]!.y1).toBeLessThan(110);
    const [block] = layoutPage([region(around(col))], ink, { lang: 'ja' });
    expect(block!.ruby).toHaveLength(1);
  });

  it('is not made up where only the outline runs beside the column', () => {
    const ink = inkMap(page(300, 240, [...col, ...curve(130, 8, 40, 190)]));
    const [block] = layoutPage([region(around(col))], ink, { lang: 'ja' });
    expect(block!.ruby).toEqual([]);
    expect(withoutOutline(inkMap(page(300, 240, [...col, ...kana])), { x0: 119, y0: 44, x1: 133, y1: 186 }, true, 19.5)).toBeUndefined();
  });

  it('is not widened by screentone outside the bubble', () => {
    const wall: Box = { x0: 134, y0: 0, x1: 137, y1: 240 };
    const tone = Array.from({ length: 20 }, (_, i) => ({ x0: 142, y0: 40 + i * 8, x1: 146, y1: 44 + i * 8 }));
    const whole = inkMap(page(300, 240, [...col, ...kana, wall, ...tone]));
    const glyphs = inkMap(page(300, 240, [...col, ...kana, ...tone]));
    const own = onOwnPaper(glyphs, whole, { x0: 60, y0: 0, x1: 200, y1: 240 }, [region(around(col))]);
    expect(own.dark[80 * 300 + 124]).toBe(1);
    expect(own.dark[42 * 300 + 143]).toBe(0);
  });

  it('is cut from its column where they run together, for the size of the characters', () => {
    const profile = [...Array(20).fill(100), 4, ...Array(9).fill(25)] as number[];
    expect(rubyValley(profile, 0, 30, true)).toEqual([[0, 20], [21, 30]]);
    // two columns of the same width are not a column and its furigana
    expect(rubyValley([...Array(14).fill(100), 4, ...Array(15).fill(100)] as number[], 0, 30, true)).toBeUndefined();
  });

  it('keeps two bubbles apart when a slanted outline lies between them', () => {
    const slant = Array.from({ length: 160 }, (_, i) => ({ x0: 20 + i, y0: 80 + Math.floor(i / 6), x1: 21 + i, y1: 84 + Math.floor(i / 6) }));
    const ink = inkMap(page(240, 200, slant));
    expect(walledOff(ink, { x0: 40, y0: 40, x1: 160, y1: 76 }, { x0: 40, y0: 116, x1: 160, y1: 150 })).toBe(true);
  });
});
