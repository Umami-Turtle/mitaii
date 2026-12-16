/**
 * Where the subtitle's lines are, from the text mask alone (W38): the recogniser can then read them
 * straight away, without running the text detector first (about a third of a band's time).
 *
 * Rows of the mask holding text pixels form line bands (a two-line subtitle gives two). In each, the
 * columns with text pixels form clusters (words, a logo at the side); the clusters near the middle of
 * the picture make the line, padded by part of its height, since the mask marks the inside of the
 * letters' outline. Boxes are in mask pixels; `scaleRect` moves them to the frame read.
 *
 * When this finds nothing, or the recogniser is unsure of what it read here, the host falls back to
 * the detector (host.ts `OcrRuntime.read`), which also finds the band in the first place (band.ts).
 */
import { maskCount, type TextMask } from './change.ts';
import type { Rect } from './types.ts';

export interface LayoutOptions {
  /** A row is a text row when it holds this share of the mask's width in text pixels (at least 2). */
  rowShare?: number;
  /** Lines lower than this (mask pixels) are specks. */
  minHeight?: number;
  /** Clusters whose middle is further than this share of the width from the middle are not the subtitle. */
  centred?: number;
  /** Clusters with fewer pixels than this share of the biggest one are left out. */
  minShare?: number;
  /** Padding around a line: above and below, and to the sides, as shares of its height. */
  padY?: number;
  padX?: number;
  /**
   * W38: once a line's columns are known, its top and bottom are found again from those columns
   * alone, keeping rows with at least this share of the densest row's pixels (0: off). Scenery
   * beside the line (an arm, a glass, a logo) no longer makes it taller.
   */
  trim?: number;
}

const DEFAULTS: Required<LayoutOptions> = { rowShare: 0.003, minHeight: 5, centred: 0.3, minShare: 0.15, padY: 0.3, padX: 0.6, trim: 0.12 };

interface Run {
  from: number;
  to: number; // inclusive
}

/** Runs of `true` in `hit`, joining runs closer than `gap`. */
function runs(hit: (i: number) => boolean, length: number, gap: number): Run[] {
  const out: Run[] = [];
  for (let i = 0; i < length; i++) {
    if (!hit(i)) continue;
    const last = out[out.length - 1];
    if (last && i - last.to <= gap + 1) last.to = i;
    else out.push({ from: i, to: i });
  }
  return out;
}

/** Line boxes (mask pixels) in the mask, top to bottom. */
export function linesFromMask(mask: TextMask, options: LayoutOptions = {}): Rect[] {
  const o = { ...DEFAULTS, ...options };
  const { width, height, bits } = mask;
  const rowCounts = new Uint32Array(height);
  for (let y = 0; y < height; y++) {
    let n = 0;
    for (let x = 0, i = y * width; x < width; x++, i++) n += bits[i]!;
    rowCounts[y] = n;
  }
  const rowMin = Math.max(2, o.rowShare * width);
  // Two lines of a subtitle can be as little as two pixels apart: rows are split at any empty row,
  // then a sliver next to a line (a dot, the tail of a stroke) is joined back to it.
  const split = runs((y) => rowCounts[y]! >= rowMin, height, 0);
  for (let i = 0; i + 1 < split.length; ) {
    const a = split[i]!;
    const b = split[i + 1]!;
    const ha = a.to - a.from + 1;
    const hb = b.to - b.from + 1;
    if (b.from - a.to - 1 <= 3 && Math.min(ha, hb) < 0.4 * Math.max(ha, hb)) {
      a.to = b.to;
      split.splice(i + 1, 1);
    } else i++;
  }
  const bands = split.filter((r) => r.to - r.from + 1 >= o.minHeight);
  const lines: Rect[] = [];
  // The columns of a line between rows `top` and `bottom`: words of one line are closer than two
  // line heights; a logo at the side is further away. Undefined when nothing centred is there.
  const columns = (top: number, bottom: number): { from: number; to: number } | undefined => {
    const h = bottom - top + 1;
    const colCounts = new Uint32Array(width);
    for (let y = top; y <= bottom; y++) for (let x = 0, i = y * width; x < width; x++, i++) colCounts[x]! += bits[i]!;
    const clusters = runs((x) => colCounts[x]! > 0, width, Math.round(2 * h)).map((r) => {
      let n = 0;
      for (let x = r.from; x <= r.to; x++) n += colCounts[x]!;
      return { ...r, n };
    });
    const biggest = Math.max(0, ...clusters.map((c) => c.n));
    const kept = clusters.filter((c) => c.n >= o.minShare * biggest && Math.abs((c.from + c.to) / 2 - width / 2) <= o.centred * width);
    if (!kept.length) return undefined;
    return { from: Math.min(...kept.map((c) => c.from)), to: Math.max(...kept.map((c) => c.to)) };
  };
  for (const band of bands) {
    const first = columns(band.from, band.to);
    if (!first) continue;
    let { from, to } = first;
    // The line's own rows: counted in its columns only, around its densest row.
    let top = band.from;
    let bottom = band.to;
    if (o.trim > 0) {
      const counts: number[] = [];
      for (let y = band.from; y <= band.to; y++) {
        let n = 0;
        for (let x = from, i = y * width + from; x <= to; x++, i++) n += bits[i]!;
        counts.push(n);
      }
      const peak = Math.max(...counts);
      const floor = Math.max(1, o.trim * peak);
      const at = counts.indexOf(peak);
      // Out from the densest row while rows hold text; a gap of up to two rows (between strokes) is crossed.
      const reach = (step: number) => {
        let edge = at;
        for (let i = at + step, gap = 0; i >= 0 && i < counts.length; i += step) {
          if (counts[i]! >= floor) {
            edge = i;
            gap = 0;
          } else if (++gap > 2) break;
        }
        return edge;
      };
      top = band.from + reach(-1);
      bottom = band.from + reach(1);
      // With the line's own rows, its columns again: scenery that only shared the taller rows goes.
      const again = bottom > top ? columns(top, bottom) : undefined;
      if (again) ({ from, to } = again);
    }
    const lh = bottom - top + 1;
    if (lh < o.minHeight) continue;
    // A line narrower than tall is a speck or a single stroke of noise, unless it is one character.
    if (to - from + 1 < 0.6 * lh) continue;
    const py = Math.max(1, o.padY * lh);
    const px = Math.max(2, o.padX * lh);
    const x0 = Math.max(0, from - px);
    const y0 = Math.max(0, top - py);
    const x1 = Math.min(width, to + 1 + px);
    const y1 = Math.min(height, bottom + 1 + py);
    lines.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  return lines;
}

/**
 * Leaves out boxes of scenery: a box with less than `share` of the fullest box's mask pixels that is
 * also sparse (under `density` of its area lit). On the owner's test video, such boxes read as nothing
 * or as noise on 142 of 142 frames and were a quarter of the recogniser's work (W38); a real short line
 * (one character under a long one) is small but dense, and stays.
 */
export function dropFaint(boxes: readonly Rect[], mask: TextMask, share = 0.15, density = 0.05): Rect[] {
  if (boxes.length < 2) return [...boxes];
  const counts = boxes.map((b) => maskCount(mask, b));
  const top = Math.max(...counts);
  return boxes.filter((b, i) => counts[i]! >= share * top || counts[i]! >= density * b.width * b.height);
}

/**
 * Whether the mask's boxes cannot be lines: one is taller than `share` of the band's width (the bound
 * W40's `cleanLines` drops as huge), or fills more than `fill` of the band's height (a band narrowed
 * to the subtitles, band.ts, is at least about 2.2 line heights: one line is under half of it).
 * Drawn pictures with white areas edged in black (an animated episode on Bilibili) fill the mask:
 * the "line" is the whole band. Then the detector must find the lines. On the owner's YouTube video
 * no frame with a subtitle had such a box; on Bilibili ep32374, 77 of 117 before the band narrowed
 * (W38, offline on the benchmark's reference photos), and the rest of the episode's drawn scenes after.
 */
export function tooTall(boxes: readonly Rect[], mask: { width: number; height: number }, share = 0.12, fill = 0.7): boolean {
  return boxes.some((b) => b.height > share * mask.width || b.height > fill * mask.height);
}

/** A rectangle scaled by `sx`, `sy` and moved by `dx`, `dy` (mask pixels to the frame read). */
export function scaleRect(r: Rect, sx: number, sy: number, dx = 0, dy = 0): Rect {
  return { x: r.x * sx + dx, y: r.y * sy + dy, width: r.width * sx, height: r.height * sy };
}

/** The smallest rectangle holding all of them, grown by `pad` and kept inside `bounds`. */
export function unionRect(rects: readonly Rect[], pad: number, bounds: Rect): Rect | undefined {
  if (!rects.length) return undefined;
  const x0 = Math.max(bounds.x, Math.min(...rects.map((r) => r.x)) - pad);
  const y0 = Math.max(bounds.y, Math.min(...rects.map((r) => r.y)) - pad);
  const x1 = Math.min(bounds.x + bounds.width, Math.max(...rects.map((r) => r.x + r.width)) + pad);
  const y1 = Math.min(bounds.y + bounds.height, Math.max(...rects.map((r) => r.y + r.height)) + pad);
  return { x: Math.floor(x0), y: Math.floor(y0), width: Math.ceil(x1 - x0), height: Math.ceil(y1 - y0) };
}

/**
 * The part of the mask to compare from now on: around these lines, widened by two line heights each
 * side, full height, and always the middle 40 % of the band, where the next subtitle appears. (On the
 * owner's test video a stray digit at the side was all that settled between two lines; comparing
 * only around it, the 0.6 s line that followed in the middle was never seen.)
 */
export function focusOf(lines: readonly Rect[], mask: { width: number; height: number }): Rect | undefined {
  if (!lines.length) return undefined;
  const h = Math.max(...lines.map((l) => l.height));
  const x0 = Math.max(0, Math.min(Math.min(...lines.map((l) => l.x)) - 2 * h, Math.floor(0.3 * mask.width)));
  const x1 = Math.min(mask.width, Math.max(Math.max(...lines.map((l) => l.x + l.width)) + 2 * h, Math.ceil(0.7 * mask.width)));
  return { x: x0, y: 0, width: x1 - x0, height: mask.height };
}
