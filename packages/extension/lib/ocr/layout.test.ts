import { describe, expect, it } from 'vitest';
import { textMask, type TextMask } from './change.ts';
import { dropFaint, focusOf, linesFromMask, tooTall, scaleRect, unionRect } from './layout.ts';
import { background } from './synthetic.ts';
import type { RgbaImage } from './types.ts';

/**
 * Draws `n` letters as solid white blocks with a black outline (rows of real lettering have no empty
 * row across a whole line; synthetic.ts's grid glyphs do).
 */
function drawText(img: RgbaImage, text: string, x: number, y: number, size: number): RgbaImage {
  const fill = (x0: number, y0: number, w: number, h: number, v: number) => {
    for (let py = Math.max(0, y0); py < Math.min(img.height, y0 + h); py++) {
      for (let px = Math.max(0, x0); px < Math.min(img.width, x0 + w); px++) {
        const p = (py * img.width + px) * 4;
        img.data[p] = img.data[p + 1] = img.data[p + 2] = v;
      }
    }
  };
  [...text].forEach((_, i) => {
    const cx = x + i * size;
    fill(cx - 1, y - 2, size - 2, size + 4, 0);
    // A letter: two strokes, so it has dark inside.
    fill(cx + 1, y, 3, size, 255);
    fill(cx + size - 8, y, 3, size, 255);
    fill(cx + 1, y + Math.floor(size / 2), size - 6, 3, 255);
  });
  return img;
}

const W = 640;
const H = 150;

describe('line boxes from the text mask', () => {
  it('finds one centred line, padded around its letters', () => {
    const img = drawText(background(W, H, 0), '你今天怎么来得这么早', 200, 90, 24);
    const lines = linesFromMask(textMask(img, { width: W }));
    expect(lines).toHaveLength(1);
    const [l] = lines;
    expect(l!.x).toBeLessThan(200);
    expect(l!.x + l!.width).toBeGreaterThan(200 + 10 * 24 - 8);
    expect(l!.y).toBeLessThan(90);
    expect(l!.y + l!.height).toBeGreaterThan(90 + 24 - 3);
  });

  it('keeps two lines apart even when they nearly touch', () => {
    const img = background(W, H, 0);
    drawText(img, '他做事总是马马虎虎的', 200, 60, 24);
    drawText(img, '我今天不想去上班', 220, 90, 24);
    const lines = linesFromMask(textMask(img, { width: W }));
    expect(lines).toHaveLength(2);
    expect(lines[0]!.y + lines[0]!.height / 2).toBeLessThan(lines[1]!.y + lines[1]!.height / 2);
  });

  it('leaves out a logo at the side and specks', () => {
    const img = drawText(background(W, H, 0), '别担心一切都会好起来', 200, 90, 24);
    drawText(img, 'TV', 580, 95, 24); // a channel mark, far from the middle
    const lines = linesFromMask(textMask(img, { width: W }));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.x + lines[0]!.width).toBeLessThan(540);
    expect(linesFromMask(textMask(background(W, H, 0), { width: W }))).toEqual([]);
  });

  it('finds a line of one character', () => {
    const lines = linesFromMask(textMask(drawText(background(W, H, 0), '好', 310, 90, 24), { width: W }));
    expect(lines).toHaveLength(1);
  });

  it('leaves out sparse boxes of scenery but keeps a short dense line', () => {
    const mask: TextMask = { width: 100, height: 40, bits: new Uint8Array(100 * 40), count: 0 };
    const fill = (x0: number, y0: number, w: number, h: number, every: number) => {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x += every) { mask.bits[y * 100 + x] = 1; mask.count++; }
    };
    fill(10, 2, 60, 10, 2); // a line: 300 pixels, half lit
    fill(40, 14, 6, 10, 2); // one character: 30 pixels (10 %), half lit
    fill(0, 26, 100, 12, 40); // scenery: 36 pixels over 1200
    const line = { x: 10, y: 2, width: 60, height: 10 };
    const one = { x: 40, y: 14, width: 6, height: 10 };
    const scenery = { x: 0, y: 26, width: 100, height: 12 };
    expect(dropFaint([line, one, scenery], mask)).toEqual([line, one]);
    expect(dropFaint([scenery], mask)).toEqual([scenery]);
  });

  it('tells boxes that cannot be lines (a drawn picture filling the band)', () => {
    expect(tooTall([{ x: 200, y: 100, width: 200, height: 22 }], { width: 640, height: 144 })).toBe(false);
    expect(tooTall([{ x: 200, y: 100, width: 200, height: 22 }, { x: 90, y: 0, width: 544, height: 144 }], { width: 640, height: 144 })).toBe(true);
    expect(tooTall([], { width: 640, height: 144 })).toBe(false);
    // A band narrowed to the subtitles (44 rows): a line is under half of it, a drawing fills it.
    expect(tooTall([{ x: 200, y: 12, width: 170, height: 20 }], { width: 640, height: 44 })).toBe(false);
    expect(tooTall([{ x: 5, y: 0, width: 635, height: 44 }], { width: 640, height: 44 })).toBe(true);
  });

  it('scales, joins and widens boxes', () => {
    expect(scaleRect({ x: 10, y: 5, width: 20, height: 10 }, 2, 3, 1, 1)).toEqual({ x: 21, y: 16, width: 40, height: 30 });
    expect(unionRect([{ x: 10, y: 10, width: 10, height: 10 }, { x: 40, y: 12, width: 10, height: 10 }], 5, { x: 0, y: 0, width: 48, height: 100 })).toEqual({ x: 5, y: 5, width: 43, height: 22 });
    expect(unionRect([], 5, { x: 0, y: 0, width: 1, height: 1 })).toBeUndefined();
    expect(focusOf([{ x: 100, y: 10, width: 50, height: 10 }], { width: 640, height: 100 })).toEqual({ x: 80, y: 0, width: 368, height: 100 });
    // A stray mark at the side: the middle, where the next line comes, stays in view.
    expect(focusOf([{ x: 600, y: 10, width: 10, height: 10 }], { width: 640, height: 100 })).toEqual({ x: 192, y: 0, width: 438, height: 100 });
    expect(focusOf([{ x: 100, y: 10, width: 440, height: 30 }], { width: 640, height: 100 })).toEqual({ x: 40, y: 0, width: 560, height: 100 });
    expect(focusOf([], { width: 640, height: 100 })).toBeUndefined();
  });
});
