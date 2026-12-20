import { describe, expect, it } from 'vitest';
import type { MangaBlock } from '../../manga/types.ts';
import type { OrtLike, OrtSession } from '../paddle.ts';
import type { RgbaImage } from '../types.ts';
import { inkMap, type Box } from './layout.ts';
import { MANGA_ENGINE, MangaPageReader, markSideText, pageDetSize, quad, rotateLeft, SIDE_TEXT_CONFIDENCE, stackUpright } from './reader.ts';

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
const column = (x: number, y: number, n: number, size = 18, gap = 4): Box[] => Array.from({ length: n }, (_, i) => ({ x0: x, y0: y + i * (size + gap), x1: x + size, y1: y + i * (size + gap) + size }));
const around = (rects: Box[]): Box => rects.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));

describe('rotateLeft', () => {
  it('turns a column a quarter to the left: its top ends up on the left', () => {
    // 2 wide, 3 tall; pixel values 0..5 in the red channel, row by row
    const data = new Uint8ClampedArray(2 * 3 * 4);
    for (let i = 0; i < 6; i++) data[i * 4] = i;
    const out = rotateLeft({ width: 2, height: 3, data });
    expect([out.width, out.height]).toEqual([3, 2]);
    const red = Array.from({ length: 6 }, (_, i) => out.data[i * 4]);
    // top row of the result: the right column of the input, top to bottom
    expect(red).toEqual([1, 3, 5, 0, 2, 4]);
  });
});

describe('stackUpright', () => {
  const dark = (img: RgbaImage, x: number, y: number) => img.data[(y * img.width + x) * 4]! < 128;
  it('sets the glyphs of a vertical run side by side, upright', () => {
    // a run 10 wide: a glyph at rows 0–8, one at rows 12–20 drawn as two strokes (like こ), one at 24–31
    const col = page(10, 32, [
      { x0: 1, y0: 0, x1: 9, y1: 9 },
      { x0: 1, y0: 12, x1: 9, y1: 14 },
      { x0: 1, y0: 19, x1: 9, y1: 21 },
      { x0: 2, y0: 24, x1: 8, y1: 32 },
    ]);
    const out = stackUpright(col);
    const pad = 2;
    // three cells, each the run's width, with a gap
    expect(out.width).toBe(3 * (10 + pad) + pad);
    expect(out.height).toBeGreaterThanOrEqual(10 + 2 * pad);
    const inkedColumns = Array.from({ length: out.width }, (_, x) => Array.from({ length: out.height }, (_, y) => dark(out, x, y)).some(Boolean));
    const cells: number[] = [];
    inkedColumns.forEach((on, x) => on && !inkedColumns[x - 1] && cells.push(x));
    expect(cells).toHaveLength(3);
  });

  it('keeps a dakuten with the kana below it, not the one above', () => {
    // a kana at rows 0–8, a dakuten (small, at the right) at rows 11–13, its kana at rows 14–22
    const col = page(10, 23, [
      { x0: 1, y0: 0, x1: 9, y1: 9 },
      { x0: 7, y0: 11, x1: 9, y1: 13 },
      { x0: 1, y0: 14, x1: 7, y1: 23 },
    ]);
    const out = stackUpright(col);
    expect(out.width).toBe(2 * (10 + 2) + 2);
    // the second cell holds the dakuten: ink in its top right corner
    const second = 2 + 12;
    const top = Array.from({ length: out.height }, (_, y) => y).find((y) => dark(out, second + 7, y) || dark(out, second + 8, y));
    const body = Array.from({ length: out.height }, (_, y) => y).find((y) => dark(out, second + 1, y));
    expect(top).toBeLessThan(body!);
  });

  it('leaves a run without ink as it is', () => {
    const blank = page(10, 20, []);
    expect(stackUpright(blank)).toBe(blank);
  });
});

describe('pageDetSize', () => {
  it('scales the longer side into 1280–2048 in steps of 32', () => {
    expect(pageDetSize(400, 300)).toEqual({ width: 1280, height: 960 });
    expect(pageDetSize(1200, 1660)).toEqual({ width: 1216, height: 1664 });
    expect(pageDetSize(3000, 4000)).toEqual({ width: 1536, height: 2048 });
  });
});

describe('quad', () => {
  it('gives the corners clockwise from the top left', () => {
    expect(quad({ x0: 1, y0: 2, x1: 3, y1: 4 })).toEqual([
      [1, 2],
      [3, 2],
      [3, 4],
      [1, 4],
    ]);
  });
});

describe('markSideText', () => {
  const block = (em: number, chars: number, box: Box, ruby = false) => ({
    block: { box: [box.x0, box.y0, box.x1, box.y1], vertical: true, fontSize: em, lines: ['x'.repeat(chars)], linesCoords: [], confidence: 0.9, ...(ruby && { ruby: [{ line: 0, start: 0, end: 1, reading: 'あ' }] }) } as MangaBlock,
    em,
    chars,
    layout: box,
  });

  it('marks lettering far larger than the dialogue as a sound effect, with a low confidence', () => {
    const ink = inkMap(page(400, 400, []));
    const out = markSideText([block(20, 30, { x0: 300, y0: 0, x1: 340, y1: 200 }), block(20, 12, { x0: 200, y0: 0, x1: 240, y1: 200 }), block(50, 3, { x0: 0, y0: 0, x1: 60, y1: 160 })], ink);
    expect(out.map((b) => b.side)).toEqual([false, false, true]);
    expect(out[2]!.block.confidence).toBe(SIDE_TEXT_CONFIDENCE);
    expect(out[0]!.block.confidence).toBe(0.9);
  });

  it('marks small text over the art (drawing around it), not small text in a white bubble', () => {
    const art = [{ x0: 20, y0: 260, x1: 120, y1: 380 }];
    const ink = inkMap(page(400, 400, art));
    const small = { x0: 50, y0: 290, x1: 62, y1: 350 };
    const inBubble = { x0: 250, y0: 290, x1: 262, y1: 350 };
    const out = markSideText([block(20, 30, { x0: 300, y0: 0, x1: 340, y1: 200 }), block(12, 4, small), block(12, 4, inBubble)], ink);
    expect(out.map((b) => b.side)).toEqual([false, true, false]);
  });

  it('leaves a page of one block alone', () => {
    const ink = inkMap(page(100, 100, []));
    expect(markSideText([block(60, 2, { x0: 0, y0: 0, x1: 60, y1: 100 })], ink)[0]!.side).toBe(false);
  });
});

/**
 * A stand-in for ONNX Runtime: the detector marks the given text areas; the recogniser "reads" the
 * next scripted text, placing its characters on the dark runs of the line it is given (as the real
 * one places them on the glyphs).
 */
function fakeOrt(areas: Box[], pageSize: { width: number; height: number }, texts: string[], dict: string[]) {
  class Tensor {
    constructor(
      readonly type: string,
      readonly data: Float32Array,
      readonly dims: readonly number[],
    ) {}
  }
  const calls: string[] = [];
  const det: OrtSession = {
    inputNames: ['x'],
    outputNames: ['y'],
    async run(feeds) {
      const [, , h, w] = (feeds.x as Tensor).dims as number[];
      const map = new Float32Array(w! * h!);
      const sx = w! / pageSize.width;
      const sy = h! / pageSize.height;
      for (const a of areas) for (let y = Math.round(a.y0 * sy); y < Math.round(a.y1 * sy); y++) for (let x = Math.round(a.x0 * sx); x < Math.round(a.x1 * sx); x++) map[y * w! + x] = 0.95;
      return { y: { data: map, dims: [1, 1, h!, w!] } };
    },
  };
  const rec: OrtSession = {
    inputNames: ['x'],
    outputNames: ['y'],
    async run(feeds) {
      const input = feeds.x as Tensor;
      const [, , h, w] = input.dims as number[];
      const text = [...(texts[calls.length] ?? '')];
      calls.push(text.join(''));
      // dark runs along the middle row of the first channel
      const mid = Math.floor(h! / 2) * w!;
      const dark: [number, number][] = [];
      for (let x = 0; x < w!; x++) {
        if (input.data[mid + x]! < -0.2) {
          const last = dark.at(-1);
          if (last && last[1] === x) last[1] = x + 1;
          else dark.push([x, x + 1]);
        }
      }
      let filled = w!;
      while (filled > 1 && input.data[mid + filled - 1] === 0) filled--;
      const steps = w! / 8;
      const classes = dict.length + 2;
      const probs = new Float32Array(steps * classes);
      for (let t = 0; t < steps; t++) probs[t * classes] = 1;
      text.forEach((char, i) => {
        const centre = dark.length === text.length ? (dark[i]![0] + dark[i]![1]) / 2 : ((i + 0.5) * filled) / text.length;
        const t = Math.min(steps - 1, Math.floor(centre / 8));
        probs[t * classes] = 0;
        probs[t * classes + dict.indexOf(char) + 1] = 0.95;
      });
      return { y: { data: probs, dims: [1, steps, classes] } };
    },
  };
  const ort: OrtLike = {
    InferenceSession: { create: async () => det },
    Tensor: Tensor as unknown as OrtLike['Tensor'],
  };
  return { ort, det, rec, calls };
}

describe('MangaPageReader', () => {
  // a bubble of two columns with furigana over its first two kanji, and a sound effect to its left
  const right = column(200, 100, 5);
  const left = column(170, 100, 4);
  const ruby = column(221, 104, 3, 9, 4);
  const sfx = column(40, 40, 3, 48, 6);
  const size = { width: 400, height: 300 };
  const img = page(size.width, size.height, [...right, ...left, ...ruby, ...sfx]);
  const dict = [...'今日は楽しかったねきょうドン'];
  const texts = ['今日は楽し', 'かったね', 'きょう', 'ドドン'];

  function reader() {
    const fake = fakeOrt([around(right), around(left), around(sfx)], size, texts, dict);
    return { reader: new MangaPageReader(fake.ort, fake.det, fake.rec, dict), calls: fake.calls };
  }

  it('reads the columns right to left, with the furigana kept apart and given to its kanji', async () => {
    const { reader: r, calls } = reader();
    const text = await r.read(img, { lang: 'ja' });
    expect(calls).toEqual(texts);
    expect(text).toMatchObject({ width: 400, height: 300, source: 'ocr', engine: MANGA_ENGINE });
    // the sound effect is left out by default
    expect(text.blocks).toHaveLength(1);
    const [block] = text.blocks;
    expect(block!.vertical).toBe(true);
    expect(block!.lines).toEqual(['今日は楽し', 'かったね']);
    expect(block!.ruby).toEqual([{ line: 0, start: 0, end: 2, reading: 'きょう' }]);
    expect(block!.confidence).toBeCloseTo(0.95, 2);
    // each column's corners, clockwise from the top left, around its glyphs
    const [tl, , br] = block!.linesCoords[0]!;
    expect(tl[0]).toBeLessThanOrEqual(200);
    expect(br[0]).toBeGreaterThanOrEqual(218);
    expect(br[0]).toBeLessThan(221);
    expect(tl[1]).toBeLessThanOrEqual(100);
    expect(br[1]).toBeGreaterThanOrEqual(206);
    expect(block!.fontSize).toBeGreaterThanOrEqual(17);
  });

  it('returns the sound effect, marked unsure, when side text is asked for', async () => {
    const { reader: r } = reader();
    const text = await r.read(img, { lang: 'ja', sideText: true });
    expect(text.blocks.map((b) => b.lines.join(''))).toEqual(['今日は楽しかったね', 'ドドン']);
    expect(text.blocks[1]!.confidence).toBe(SIDE_TEXT_CONFIDENCE);
  });

  it('stops when the signal is aborted', async () => {
    const { reader: r } = reader();
    const controller = new AbortController();
    controller.abort();
    await expect(r.read(img, { lang: 'ja', signal: controller.signal })).rejects.toThrow();
  });

  it('drops lines the recogniser is unsure of, and blocks of punctuation alone', async () => {
    const fake = fakeOrt([around(right)], size, ['！！'], [...'！']);
    const r = new MangaPageReader(fake.ort, fake.det, fake.rec, [...'！']);
    const text = await r.read(page(400, 300, right), { lang: 'ja' });
    expect(text.blocks).toEqual([]);
  });
});
