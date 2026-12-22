import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../types.ts';
import type { Box, Region } from './layout.ts';
import { cutLines, isVerticalPage, joinLine, layoutText, paragraphs, readingOrderOf } from './text-layout.ts';

const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
const regions = (boxes: Box[]): Region[] => boxes.map((b) => ({ ...b, score: 0.9 }));
const blank = (width: number, height: number, value = 255): RgbaImage => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(value) });
/** Lines of `size` px, one under the other, each as wide as given. */
const lines = (x: number, y: number, widths: number[], size = 20, step = 30): Box[] => widths.map((w, i) => box(x, y + i * step, x + w, y + i * step + size));
const tops = (blocks: { y0: number }[]) => blocks.map((b) => Math.round(b.y0));

describe('paragraphs of a page (OCR-08)', () => {
  it('gathers close lines of one size, and starts anew after a gap', () => {
    const page = [...lines(40, 40, [400, 390, 200]), ...lines(40, 150, [400, 380])];
    expect(paragraphs(page).map((p) => p.length)).toEqual([3, 2]);
  });

  it('starts a paragraph where a line is set in, and after a line that ended early', () => {
    const set = [...lines(40, 40, [400, 390]), box(80, 100, 440, 120), ...lines(40, 130, [400])];
    expect(paragraphs(set).map((p) => p.length)).toEqual([2, 2]);
    const early = lines(40, 40, [400, 390, 120, 400, 380]);
    expect(paragraphs(early).map((p) => p.length)).toEqual([3, 2]);
  });

  it('keeps a speaker’s name apart from what they say, and a title apart from the text', () => {
    expect(paragraphs(lines(40, 40, [90, 600, 500])).map((p) => p.length)).toEqual([1, 2]);
    expect(paragraphs([box(40, 20, 400, 60), ...lines(40, 70, [400, 380])]).map((p) => p.length)).toEqual([1, 2]);
  });

  it('keeps the lines of a sign together when they are centred', () => {
    expect(paragraphs([box(100, 40, 500, 80), box(240, 95, 360, 135), box(60, 150, 540, 190)])).toHaveLength(1);
  });
});

describe('lines', () => {
  it('joins the words of a line, not those of the next column', () => {
    const joined = joinLine([box(40, 40, 100, 60), box(108, 41, 200, 61), box(400, 40, 500, 60)]);
    expect(joined).toHaveLength(2);
    expect(joined[0]).toMatchObject({ x0: 40, x1: 200 });
  });

  it('cuts a region holding several lines, light on dark as well as dark on light', () => {
    for (const [paper, ink] of [[255, 0], [20, 240]] as const) {
      const value = (_x: number, y: number) => ((y >= 10 && y < 30) || (y >= 40 && y < 60) || (y >= 70 && y < 90) ? (_x % 3 ? ink : paper) : paper);
      const cut = cutLines(box(0, 0, 200, 100), 22, value);
      expect(cut.map((c) => [c.y0, c.y1])).toEqual([[9, 31], [39, 61], [69, 91]]);
    }
    expect(cutLines(box(0, 0, 200, 24), 22, () => 255)).toHaveLength(1);
  });
});

describe('order of reading', () => {
  it('reads a title, then the columns one after the other', () => {
    const title = box(200, 20, 600, 60);
    const left = [box(40, 100, 380, 300), box(40, 320, 380, 600)];
    const right = [box(420, 100, 760, 280), box(420, 310, 760, 600)];
    const order = readingOrderOf([right[1]!, title, left[0]!, right[0]!, left[1]!], () => 5);
    expect(order).toEqual([title, left[0], left[1], right[0], right[1]]);
  });

  it('reads a chat from the top down, though its messages sit left and right', () => {
    const chat = [box(20, 20, 200, 50), box(300, 80, 500, 110), box(20, 140, 240, 170), box(320, 200, 500, 230)];
    expect(readingOrderOf([chat[3]!, chat[1]!, chat[0]!, chat[2]!])).toEqual(chat);
  });
});

describe('a whole picture', () => {
  it('reads horizontal text in every language unless the page is set in columns', () => {
    const flat = lines(40, 40, [400, 390]);
    const upright = [box(300, 40, 330, 600), box(250, 40, 280, 580)];
    expect(isVerticalPage(flat, 'ja')).toBe(false);
    expect(isVerticalPage(upright, 'ja')).toBe(true);
    expect(isVerticalPage(upright, 'de')).toBe(false);
  });

  it('reads the columns of a vertical page from right to left, one paragraph', () => {
    const page = layoutText(regions([box(300, 40, 330, 600), box(200, 40, 230, 400), box(250, 40, 280, 600)]), blank(400, 700), { lang: 'ja' });
    expect(page).toHaveLength(1);
    expect(page[0]!.vertical).toBe(true);
    expect(page[0]!.lines.map((l) => l.x0)).toEqual([300, 250, 200]);
  });

  it('takes small lines over bigger ones for furigana in Japanese, and only there', () => {
    const found = regions([box(40, 40, 440, 70), box(60, 28, 100, 40), box(40, 100, 420, 130), box(200, 88, 260, 100)]);
    const [ja] = layoutText(found, blank(500, 200), { lang: 'ja' });
    expect(ja!.lines).toHaveLength(2);
    expect(ja!.ruby.map((r) => r.of)).toEqual([0, 1]);
    expect(layoutText(found, blank(500, 200), { lang: 'zh-Hans' }).flatMap((b) => b.ruby)).toEqual([]);
  });

  it('orders the messages of a chat and leaves an empty picture empty', () => {
    const found = regions([box(320, 200, 500, 220), box(20, 20, 200, 40), box(300, 80, 500, 100), box(20, 140, 240, 160)]);
    expect(tops(layoutText(found, blank(520, 260, 20), { lang: 'de' }))).toEqual([20, 80, 140, 200]);
    expect(layoutText([], blank(10, 10), { lang: 'de' })).toEqual([]);
  });
});
