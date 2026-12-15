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
