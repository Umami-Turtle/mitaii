/**
 * Cheap change detection for the subtitle band, so the recogniser runs only when the text changes.
 *
 * A plain pixel difference fires on every camera move. Instead each band is reduced to a "text mask":
 * pixels that are bright and sit right next to something much darker. Burned-in subtitles are drawn
 * exactly so (white or yellow letters with a black outline, a shadow or a box), while most of the
 * picture behind them is not. Two masks are compared with a one-pixel tolerance, which absorbs
 * compression noise; the text changed when enough mask pixels have no partner in the other mask.
 */
import { luma, resize } from './image.ts';
import type { Rect, RgbaImage } from './types.ts';

export interface TextMask {
  width: number;
  height: number;
  /** 1 where a text pixel is. */
  bits: Uint8Array;
  count: number;
}

export interface MaskOptions {
  /** The band is scaled to this width first (keeps the cost fixed: about 0.2 ms at 480). */
  width?: number;
  /** Minimum brightness of a letter pixel (yellow is about 226, white 255). */
  bright?: number;
  /** How much darker the darkest neighbour must be. */
  contrast?: number;
  /** Neighbourhood radius, in scaled pixels, searched for that darker pixel. */
  radius?: number;
}

const MASK_DEFAULTS: Required<MaskOptions> = { width: 480, bright: 170, contrast: 90, radius: 2 };

export function textMask(band: RgbaImage, options: MaskOptions = {}): TextMask {
  const o = { ...MASK_DEFAULTS, ...options };
  const scale = Math.min(1, o.width / band.width);
  const small = scale < 1 ? resize(band, band.width * scale, band.height * scale) : band;
  const { width, height } = small;
  if (o.radius === 2 && width >= 5 && height >= 5) return textMaskR2(small, o.bright, o.contrast);
  const y = luma(small);
  // Darkest value in each row window, then in each column window of that: a separable minimum filter.
  const r = o.radius;
  const rowMin = new Uint8Array(y.length);
  for (let row = 0; row < height; row++) {
    const base = row * width;
    for (let x = 0; x < width; x++) {
      let m = 255;
      for (let k = Math.max(0, x - r); k <= Math.min(width - 1, x + r); k++) m = Math.min(m, y[base + k]!);
      rowMin[base + x] = m;
    }
  }
  const bits = new Uint8Array(y.length);
  let count = 0;
  for (let row = 0; row < height; row++) {
    for (let x = 0; x < width; x++) {
      const i = row * width + x;
      const v = y[i]!;
      if (v < o.bright) continue;
      let m = 255;
      for (let k = Math.max(0, row - r); k <= Math.min(height - 1, row + r); k++) m = Math.min(m, rowMin[k * width + x]!);
      if (v - m >= o.contrast) {
        bits[i] = 1;
        count++;
      }
    }
  }
  return { width, height, bits, count };
}

/**
 * W38: `textMask` with the default 2-pixel radius, the same result about three times faster: it runs
 * on every frame the video presents. Rows are scanned once for the 5-wide minimum, and the 5-high
 * minimum is taken only under bright pixels.
 */
function textMaskR2(img: RgbaImage, bright: number, contrast: number): TextMask {
  const { width, height, data } = img;
  const n = width * height;
  const y = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) y[i] = (data[p]! * 77 + data[p + 1]! * 150 + data[p + 2]! * 29) >> 8;
  const rowMin = new Uint8Array(n);
  for (let row = 0; row < height; row++) {
    const b = row * width;
    for (let x = 0; x < width; x++) {
      let m = y[b + x]!;
      if (x >= 1) { const v = y[b + x - 1]!; if (v < m) m = v; }
      if (x >= 2) { const v = y[b + x - 2]!; if (v < m) m = v; }
      if (x + 1 < width) { const v = y[b + x + 1]!; if (v < m) m = v; }
      if (x + 2 < width) { const v = y[b + x + 2]!; if (v < m) m = v; }
      rowMin[b + x] = m;
    }
  }
  const bits = new Uint8Array(n);
  let count = 0;
  for (let row = 0; row < height; row++) {
    const r0 = Math.max(0, row - 2) * width;
    const r1 = Math.min(height - 1, row + 2) * width;
    const b = row * width;
    for (let x = 0; x < width; x++) {
      const v = y[b + x]!;
      if (v < bright) continue;
      let m = 255;
      for (let k = r0 + x; k <= r1 + x; k += width) { const w = rowMin[k]!; if (w < m) m = w; }
      if (v - m >= contrast) {
        bits[b + x] = 1;
        count++;
      }
    }
  }
  return { width, height, bits, count };
}

/** Share of the band covered by text pixels. */
export function maskCoverage(mask: TextMask): number {
  return mask.count / Math.max(1, mask.width * mask.height);
}

/** The part of a mask inside `area` (mask pixels), as a mask of its own. */
export function maskArea(mask: TextMask, area: Rect): TextMask {
  const x0 = Math.max(0, Math.floor(area.x));
  const y0 = Math.max(0, Math.floor(area.y));
  const x1 = Math.min(mask.width, Math.ceil(area.x + area.width));
  const y1 = Math.min(mask.height, Math.ceil(area.y + area.height));
  const width = Math.max(0, x1 - x0);
  const height = Math.max(0, y1 - y0);
  const bits = new Uint8Array(width * height);
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = mask.bits[(y0 + y) * mask.width + x0 + x]!;
      bits[y * width + x] = v;
      count += v;
    }
  }
  return { width, height, bits, count };
}

/**
 * How different two masks are, 0 (same text) to 1 (nothing in common): mask pixels with no mask
 * pixel within one pixel in the other mask, over all mask pixels.
 */
export function maskDistance(a: TextMask, b: TextMask): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  const total = a.count + b.count;
  if (total === 0) return 0;
  return (unmatched(a, b) + unmatched(b, a)) / total;
}

function unmatched(a: TextMask, b: TextMask): number {
  const { width, height } = a;
  let missing = 0;
  for (let row = 0; row < height; row++) {
    for (let x = 0; x < width; x++) {
      const i = row * width + x;
      if (!a.bits[i] || b.bits[i]) continue;
      let found = false;
      for (let dy = -1; dy <= 1 && !found; dy++) {
        const yy = row + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < width && b.bits[yy * width + xx]) {
            found = true;
            break;
          }
        }
      }
      if (!found) missing++;
    }
  }
  return missing;
}

export interface ChangeOptions {
  /** Masks further apart than this are different text. */
  threshold?: number;
  /** Below this coverage the band holds no subtitle. */
  emptyCoverage?: number;
}

export const CHANGE_DEFAULTS: Required<ChangeOptions> = { threshold: 0.35, emptyCoverage: 0.002 };

export type BandState = 'empty' | 'same' | 'changed';

/**
 * Compares the band with the last one the recogniser saw. `focus` (mask pixels) limits the comparison
 * to where the text is (around the lines last read), so a busy picture elsewhere in the band does not
 * count as a change; emptiness is judged on the whole band.
 */
export function compareMasks(previous: TextMask | undefined, next: TextMask, options: ChangeOptions = {}, focus?: Rect): BandState {
  const o = { ...CHANGE_DEFAULTS, ...options };
  const empty = maskCoverage(next) < o.emptyCoverage;
  if (!previous) return empty ? 'empty' : 'changed';
  const wasEmpty = maskCoverage(previous) < o.emptyCoverage;
  if (empty) return 'empty';
  if (wasEmpty) return 'changed';
  const [a, b] = focus ? [maskArea(previous, focus), maskArea(next, focus)] : [previous, next];
  return maskDistance(a, b) > o.threshold ? 'changed' : 'same';
}

// ---------------------------------------------------------------- W38: change detection at frame rate

/** Mask pixels inside `area` (mask pixels; the whole mask without one). */
export function maskCount(mask: TextMask, area?: Rect): number {
  if (!area) return mask.count;
  const x0 = Math.max(0, Math.floor(area.x));
  const y0 = Math.max(0, Math.floor(area.y));
  const x1 = Math.min(mask.width, Math.ceil(area.x + area.width));
  const y1 = Math.min(mask.height, Math.ceil(area.y + area.height));
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0, i = y * mask.width + x0; x < x1; x++, i++) n += mask.bits[i]!;
  return n;
}

/** Pixels of `a` (inside `area`) with no pixel of `b` within one pixel. */
function unmatchedIn(a: TextMask, b: TextMask, area: Rect | undefined): number {
  const { width, height } = a;
  const x0 = area ? Math.max(0, Math.floor(area.x)) : 0;
  const y0 = area ? Math.max(0, Math.floor(area.y)) : 0;
  const x1 = area ? Math.min(width, Math.ceil(area.x + area.width)) : width;
  const y1 = area ? Math.min(height, Math.ceil(area.y + area.height)) : height;
  let missing = 0;
  for (let row = y0; row < y1; row++) {
    for (let x = x0; x < x1; x++) {
      const i = row * width + x;
      if (!a.bits[i] || b.bits[i]) continue;
      let found = false;
      for (let dy = -1; dy <= 1 && !found; dy++) {
        const yy = row + dy;
        if (yy < 0 || yy >= height) continue;
        const base = yy * width;
        if ((x > 0 && b.bits[base + x - 1]) || b.bits[base + x] || (x + 1 < width && b.bits[base + x + 1])) found = true;
      }
      if (!found) missing++;
    }
  }
  return missing;
}

/**
 * The text pixels two masks share (W38). Burned-in text holds still from frame to frame while the
 * picture behind it moves: what both of two consecutive frames have is the text, with most of the
 * scenery's edges gone.
 */
export function maskAnd(a: TextMask, b: TextMask): TextMask {
  if (a.width !== b.width || a.height !== b.height) return a;
  const bits = new Uint8Array(a.bits.length);
  let count = 0;
  for (let i = 0; i < bits.length; i++) count += bits[i] = a.bits[i]! & b.bits[i]!;
  return { width: a.width, height: a.height, bits, count };
}

/** Pixels of `a` (inside `area`) that `b` does not have at the same place. */
function missingIn(a: TextMask, b: TextMask, area: Rect | undefined): number {
  const { width, height } = a;
  const x0 = area ? Math.max(0, Math.floor(area.x)) : 0;
  const y0 = area ? Math.max(0, Math.floor(area.y)) : 0;
  const x1 = area ? Math.min(width, Math.ceil(area.x + area.width)) : width;
  const y1 = area ? Math.min(height, Math.ceil(area.y + area.height)) : height;
  let missing = 0;
  for (let row = y0; row < y1; row++) for (let x = x0, i = row * width + x0; x < x1; x++, i++) missing += a.bits[i]! & (b.bits[i]! ^ 1);
  return missing;
}

/**
 * How much the text changed from `a` to `b`, 0–1: the larger of the share of `a`'s text pixels that
 * are gone and the share of `b`'s that are new, inside `area`. Unlike `maskDistance`, a line that
 * grows by a few words counts as changed: its new pixels are a large share of the new mask even when
 * the old ones are all still there.
 *
 * `tolerance` 1 counts a pixel as kept when the other mask has one within a pixel; 0 compares pixel
 * by pixel. Burned-in text does not move, so 0 tells lines apart far better (W38, measured on the
 * benchmark fixture: frames of one line differ by at most 0.06, two lines of about the same length
 * by at least 0.70; with tolerance 1, 0.02 and 0.28: dense Chinese strokes match by chance).
 */
export function maskChange(a: TextMask, b: TextMask, area?: Rect, tolerance: 0 | 1 = 1): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  const na = maskCount(a, area);
  const nb = maskCount(b, area);
  if (!na && !nb) return 0;
  if (!na || !nb) return 1;
  const gone = tolerance ? unmatchedIn(a, b, area) : missingIn(a, b, area);
  const added = tolerance ? unmatchedIn(b, a, area) : missingIn(b, a, area);
  return Math.max(gone / na, added / nb);
}
