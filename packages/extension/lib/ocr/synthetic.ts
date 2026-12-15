/** Synthetic frames for the OCR tests: a noisy, moving background with outlined "letters" drawn on it. */
import type { RgbaImage } from './types.ts';

/** Deterministic pseudo-random numbers (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A smooth background with a gradient that slides with `phase` (a camera move) plus pixel noise. */
export function background(width: number, height: number, phase: number, seed = 1, brightness = 110): RgbaImage {
  const rnd = random(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wave = Math.sin((x + phase * 40) / 37) * 40 + Math.cos((y + phase * 13) / 23) * 30;
      const v = brightness + wave + (rnd() - 0.5) * 24;
      const p = (y * width + x) * 4;
      data[p] = v;
      data[p + 1] = v * 0.9;
      data[p + 2] = v * 0.8;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

/**
 * Draws a line of blocky "glyphs" (white bars with a 2-pixel black outline), one glyph per character
 * code, so different strings give different shapes. Returns the image for chaining.
 */
export function drawText(img: RgbaImage, text: string, x: number, y: number, size = 24, color: readonly [number, number, number] = [255, 255, 255]): RgbaImage {
  const set = (px: number, py: number, rgb: readonly [number, number, number]) => {
    if (px < 0 || py < 0 || px >= img.width || py >= img.height) return;
    const p = (py * img.width + px) * 4;
    img.data[p] = rgb[0];
    img.data[p + 1] = rgb[1];
    img.data[p + 2] = rgb[2];
  };
  let cx = x;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    // A 3x3 grid of strokes; the code's bits choose which cells are filled.
    const cells: [number, number][] = [];
    for (let k = 0; k < 9; k++) if ((code >> k) & 1 || k === 4) cells.push([k % 3, Math.floor(k / 3)]);
    const cell = Math.floor(size / 3);
    for (const [gx, gy] of cells) {
      const x0 = cx + gx * cell;
      const y0 = y + gy * cell;
      for (let py = y0 - 2; py < y0 + cell - 1 + 2; py++) for (let px = x0 - 2; px < x0 + cell - 1 + 2; px++) set(px, py, [0, 0, 0]);
    }
    for (const [gx, gy] of cells) {
      const x0 = cx + gx * cell;
      const y0 = y + gy * cell;
      for (let py = y0; py < y0 + cell - 1; py++) for (let px = x0; px < x0 + cell - 1; px++) set(px, py, color);
    }
    cx += size + 4;
  }
  return img;
}
