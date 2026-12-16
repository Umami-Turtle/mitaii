import { describe, expect, it } from 'vitest';
import { compareMasks, maskCoverage, maskDistance, textMask } from './change.ts';
import { findBand, defaultBand } from './band.ts';
import { crop, resize, solid } from './image.ts';
import { background, drawText } from './synthetic.ts';

const W = 640;
const H = 120;

describe('text mask', () => {
  it('finds outlined letters and ignores a plain moving background', () => {
    const empty = textMask(background(W, H, 0));
    expect(maskCoverage(empty)).toBeLessThan(0.002);
    const text = textMask(drawText(background(W, H, 0), '你今天怎么来得这么早', 120, 40));
    expect(maskCoverage(text)).toBeGreaterThan(0.02);
  });

  it('finds yellow letters', () => {
    const mask = textMask(drawText(background(W, H, 0), 'yellow', 120, 40, 24, [255, 230, 0]));
    expect(maskCoverage(mask)).toBeGreaterThan(0.01);
  });

  it('ignores a bright area without an outline (sky)', () => {
    const sky = solid(W, H, [235, 240, 250]);
    expect(maskCoverage(textMask(sky))).toBe(0);
  });
});

describe('change detection', () => {
  it('calls the same line on a moving background the same', () => {
    const a = textMask(drawText(background(W, H, 0, 1), '别担心一切都会好起来的', 100, 40));
    const b = textMask(drawText(background(W, H, 3, 2), '别担心一切都会好起来的', 100, 40));
    expect(maskDistance(a, b)).toBeLessThan(0.2);
    expect(compareMasks(a, b)).toBe('same');
  });

  it('notices a new line, even one of the same length in the same place', () => {
    const a = textMask(drawText(background(W, H, 0), '别担心一切都会好起来的', 100, 40));
    const b = textMask(drawText(background(W, H, 1), '这个计划从一开始就有问', 100, 40));
    expect(compareMasks(a, b)).toBe('changed');
  });

  it('reports text appearing and disappearing', () => {
    const none = textMask(background(W, H, 0));
    const some = textMask(drawText(background(W, H, 1), '快走他们马上就要到了', 100, 40));
    expect(compareMasks(undefined, none)).toBe('empty');
    expect(compareMasks(none, some)).toBe('changed');
    expect(compareMasks(some, textMask(background(W, H, 2)))).toBe('empty');
  });

  it('tolerates compression-like blur', () => {
    const sharp = drawText(background(W, H, 0), '我已经等了你整整三年', 100, 40);
    const soft = resize(resize(sharp, W / 2, H / 2), W, H);
    expect(compareMasks(textMask(sharp), textMask(soft))).toBe('same');
  });
});

describe('band', () => {
  it('defaults to the bottom third', () => {
    expect(defaultBand(1280, 720)).toEqual({ x: 0, y: 475, width: 1280, height: 238 });
  });

  it('narrows to the rows where text keeps appearing', () => {
    const lines = ['所有人都在找那个女孩', '数据已经全部上传完毕', '明天早上八点在桥头见', '我们必须重新开始'];
    const frames = lines.map((line, i) => drawText(background(1280, 720, i, i + 1), line, 400, 640, 30));
    const band = findBand(frames);
    // Text occupies rows 638–670 (with its outline); the band holds it with a margin and no more.
    expect(band.y).toBeLessThanOrEqual(638);
    expect(band.y + band.height).toBeGreaterThanOrEqual(670);
    expect(band.height).toBeLessThan(110);
    const cut = crop(frames[0]!, band);
    expect(maskCoverage(textMask(cut))).toBeGreaterThan(0.02);
  });

  it('falls back to the search region when there is no text', () => {
    const frames = [0, 1, 2].map((i) => background(1280, 720, i, i + 7));
    expect(findBand(frames)).toEqual(defaultBand(1280, 720));
  });
});

describe('W38: change at frame rate', () => {
  it('the fast mask is the same as the general one', async () => {
    const { random } = await import('./synthetic.ts');
    const rnd = random(5);
    const img = drawText(background(200, 60, 0.3), '一二三', 40, 20);
    for (let i = 0; i < img.data.length; i += 4) if (rnd() < 0.02) img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    const fast = textMask(img, { width: 200, bright: 140, contrast: 80 });
    // The definition, written out: bright, and a pixel at least `contrast` darker within 2 px (a square).
    const lum = (x: number, y: number) => { const p = (y * 200 + x) * 4; return (img.data[p]! * 77 + img.data[p + 1]! * 150 + img.data[p + 2]! * 29) >> 8; };
    const general = { bits: new Uint8Array(200 * 60) };
    for (let y = 0; y < 60; y++) for (let x = 0; x < 200; x++) {
      const v = lum(x, y);
      if (v < 140) continue;
      let m = 255;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && x + dx < 200 && y + dy >= 0 && y + dy < 60) m = Math.min(m, lum(x + dx, y + dy));
      if (v - m >= 80) general.bits[y * 200 + x] = 1;
    }
    expect(fast.count).toBeGreaterThan(0);
    expect([...fast.bits]).toEqual([...general.bits]);
  });

  it('counts a line that grows as changed, noise as not', async () => {
    const { maskChange } = await import('./change.ts');
    const short = textMask(drawText(background(W, H, 0, 1), '我们明天', 100, 40));
    const long = textMask(drawText(background(W, H, 0, 1), '我们明天一起去', 100, 40));
    const again = textMask(drawText(background(W, H, 0.2, 2), '我们明天', 100, 40));
    expect(maskDistance(short, long)).toBeLessThan(0.35); // the old measure misses it
    expect(maskChange(short, long)).toBeGreaterThan(0.3);
    expect(maskChange(short, again)).toBeLessThan(0.15);
    expect(maskChange(short, textMask(background(W, H, 0)))).toBe(1);
  });

  it('compares pixel by pixel without tolerance: a line moved by a pixel is another picture', async () => {
    const { maskChange } = await import('./change.ts');
    const here = textMask(drawText(background(W, H, 0, 1), '我们明天', 100, 40));
    const moved = textMask(drawText(background(W, H, 0, 1), '我们明天', 101, 40));
    const again = textMask(drawText(background(W, H, 0.2, 2), '我们明天', 100, 40));
    expect(maskChange(here, moved, undefined, 1)).toBeLessThan(0.15);
    expect(maskChange(here, moved, undefined, 0)).toBeGreaterThan(maskChange(here, moved, undefined, 1));
    expect(maskChange(here, again, undefined, 0)).toBeLessThan(0.15);
  });
  it('keeps what two frames share: still text stays, moving scenery goes', async () => {
    const { maskAnd } = await import('./change.ts');
    const a = textMask(drawText(drawText(background(W, H, 0, 1), '我们明天', 100, 40), '山', 10, 10));
    const b = textMask(drawText(drawText(background(W, H, 0.2, 2), '我们明天', 100, 40), '山', 30, 10));
    const text = textMask(drawText(background(W, H, 0, 1), '我们明天', 100, 40));
    const both = maskAnd(a, b);
    expect(both.count).toBeLessThan(a.count);
    let kept = 0;
    for (let i = 0; i < text.bits.length; i++) kept += text.bits[i]! & both.bits[i]!;
    expect(kept / text.count).toBeGreaterThan(0.9);
  });
});
