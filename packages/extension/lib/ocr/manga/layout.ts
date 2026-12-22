/**
 * Where the text of a manga page is, from the detector's regions and the page's ink (MANGA-02,
 * MANGA-04): regions are grouped into blocks (a bubble, a caption, a sound effect), each block gets a
 * direction (vertical columns or horizontal lines), split regions are joined into whole columns or
 * lines, each line is cut to its own width so the furigana beside it stays out, and the furigana is
 * found in the strip next to each column (right of a vertical column, above a horizontal line).
 *
 * Everything here is geometry on plain arrays: no model, no browser. Coordinates are page pixels.
 */
import type { RgbaImage } from '../types.ts';

/** `[x0, y0, x1, y1)`: left, top, right, bottom. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A region the text detector found (its box grown back to the text's size), with its mean probability. */
export interface Region extends Box {
  score: number;
}

/** The page's ink: 1 where a pixel is dark. */
export interface InkMap {
  width: number;
  height: number;
  dark: Uint8Array;
}

/** One column (vertical) or line (horizontal) to read, or one run of furigana. */
export interface LayoutLine extends Box {
  /** For furigana: the index of the line it sits beside, in its block's `lines`. */
  of?: number;
}

export interface LayoutBlock extends Box {
  vertical: boolean;
  /** The size of one character (a column's width, a line's height), in pixels. */
  em: number;
  /** In reading order: columns right to left, lines top to bottom. */
  lines: LayoutLine[];
  /** Furigana runs found beside the lines (`of` says which), not yet read. */
  ruby: LayoutLine[];
}

export interface LayoutOptions {
  /** The learned language: picks the direction of undecided blocks and whether furigana is looked for. */
  lang: string;
  /** Pages read left to right (comics in Latin script, most manhua): blocks ordered left to right. */
  leftToRight?: boolean;
  /**
   * W59 (READ-24): the longest line kept, in characters (default `MAX_LINE_EMS`). A scanned book's
   * lines are longer than any bubble's.
   */
  maxLineEms?: number;
}

export const width = (b: Box): number => b.x1 - b.x0;
export const height = (b: Box): number => b.y1 - b.y0;
const union = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const median = (values: readonly number[]): number => {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[(s.length - 1) >> 1]!;
};

/** The value at half the total weight of `[value, weight]` pairs. */
export function weightedMedian(pairs: readonly (readonly [number, number])[]): number {
  if (!pairs.length) return 0;
  const sorted = [...pairs].sort((a, b) => a[0] - b[0]);
  const half = sorted.reduce((n, p) => n + p[1], 0) / 2;
  let sum = 0;
  for (const [value, weight] of sorted) if ((sum += weight) >= half) return value;
  return sorted.at(-1)![0];
}

/** Languages whose manga is set in vertical columns unless the page shows otherwise. */
export function verticalByDefault(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === 'ja' || l.startsWith('ja-') || l === 'zh-hant' || l.startsWith('zh-hant') || l === 'zh-tw' || l === 'zh-hk';
}

/** Whether furigana is looked for: Japanese only. */
export function hasFurigana(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === 'ja' || l.startsWith('ja-');
}

/** Dark pixels (brightness under `threshold`, 0–255). */
export function inkMap(img: RgbaImage, threshold = 170): InkMap {
  const n = img.width * img.height;
  const dark = new Uint8Array(n);
  const d = img.data;
  for (let i = 0, p = 0; i < n; i++, p += 4) dark[i] = (d[p]! * 77 + d[p + 1]! * 150 + d[p + 2]! * 29) >> 8 < threshold ? 1 : 0;
  return { width: img.width, height: img.height, dark };
}

/** Ink pixels inside a box (clamped to the page). */
export function inkIn(ink: InkMap, b: Box): number {
  const x0 = Math.max(0, Math.floor(b.x0));
  const x1 = Math.min(ink.width, Math.ceil(b.x1));
  const y0 = Math.max(0, Math.floor(b.y0));
  const y1 = Math.min(ink.height, Math.ceil(b.y1));
  let n = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * ink.width;
    for (let x = x0; x < x1; x++) n += ink.dark[row + x]!;
  }
  return n;
}

/**
 * The extent of the ink inside a box along one axis: `[first, last + 1)` of the rows (axis 'y') or
 * columns ('x') holding at least `min` dark pixels, or undefined when there are none.
 */
export function inkSpan(ink: InkMap, b: Box, axis: 'x' | 'y', min = 1): [number, number] | undefined {
  const x0 = Math.max(0, Math.floor(b.x0));
  const x1 = Math.min(ink.width, Math.ceil(b.x1));
  const y0 = Math.max(0, Math.floor(b.y0));
  const y1 = Math.min(ink.height, Math.ceil(b.y1));
  let first = -1;
  let last = -1;
  if (axis === 'y') {
    for (let y = y0; y < y1; y++) {
      let n = 0;
      const row = y * ink.width;
      for (let x = x0; x < x1; x++) n += ink.dark[row + x]!;
      if (n >= min) {
        if (first < 0) first = y;
        last = y;
      }
    }
  } else {
    for (let x = x0; x < x1; x++) {
      let n = 0;
      for (let y = y0; y < y1; y++) n += ink.dark[y * ink.width + x]!;
      if (n >= min) {
        if (first < 0) first = x;
        last = x;
      }
    }
  }
  return first < 0 ? undefined : [first, last + 1];
}

/**
 * Profile of the ink along one axis inside a box: for axis 'x', the dark pixels of each column of
 * pixels from `b.x0`; for 'y', of each row from `b.y0`.
 */
export function inkProfile(ink: InkMap, b: Box, axis: 'x' | 'y'): number[] {
  const x0 = Math.max(0, Math.floor(b.x0));
  const x1 = Math.min(ink.width, Math.ceil(b.x1));
  const y0 = Math.max(0, Math.floor(b.y0));
  const y1 = Math.min(ink.height, Math.ceil(b.y1));
  const out = new Array<number>(Math.max(0, axis === 'x' ? x1 - x0 : y1 - y0)).fill(0);
  for (let y = y0; y < y1; y++) {
    const row = y * ink.width;
    for (let x = x0; x < x1; x++) if (ink.dark[row + x]) out[axis === 'x' ? x - x0 : y - y0]!++;
  }
  return out;
}

/** Runs of a profile at or above `min`, with gaps of up to `gap` below it bridged: `[start, end)` offsets. */
export function runs(profile: readonly number[], min = 1, gap = 0): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  let lastOn = -1;
  for (let i = 0; i < profile.length; i++) {
    if (profile[i]! >= min) {
      if (start < 0) start = i;
      else if (i - lastOn - 1 > gap) {
        out.push([start, lastOn + 1]);
        start = i;
      }
      lastOn = i;
    }
  }
  if (start >= 0) out.push([start, lastOn + 1]);
  return out;
}

type Orientation = 'v' | 'h' | 'sq';

interface Piece extends Region {
  o: Orientation;
  /** Its character size: width of a column, height of a line, the shorter side of a square. */
  em: number;
}

function orient(r: Region): Piece {
  const w = width(r);
  const h = height(r);
  const o: Orientation = h >= 1.3 * w ? 'v' : w >= 1.3 * h ? 'h' : 'sq';
  return { ...r, o, em: o === 'v' ? w : o === 'h' ? h : Math.min(w, h) };
}

/** Union-find over indices. */
function groups(n: number, joined: (a: number, b: number) => boolean): number[][] {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (find(a) !== find(b) && joined(a, b)) parent[find(a)] = find(b);
  const out = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const g = out.get(r);
    if (g) g.push(i);
    else out.set(r, [i]);
  }
  return [...out.values()];
}

/** Whether two regions belong to one block: close to each other and of about the same character size. */
function neighbours(a: Piece, b: Piece, maxRatio: number): boolean {
  const ratio = Math.max(a.em, b.em) / Math.max(1, Math.min(a.em, b.em));
  if (ratio > maxRatio) return false;
  const em = Math.max(a.em, b.em);
  // A vertical pair: beside each other (columns); a horizontal pair: above each other (lines).
  const vertical = a.o !== 'h' && b.o !== 'h';
  const horizontal = a.o !== 'v' && b.o !== 'v';
  const gapX = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
  const gapY = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
  if (vertical && gapX <= 0.75 * em && gapY <= 0.6 * em) return true;
  if (horizontal) {
    if (gapY <= 0.85 * em && gapX <= 0.6 * em) return true;
    // words of one line
    if (overlap(a.y0, a.y1, b.y0, b.y1) >= 0.5 * Math.min(height(a), height(b)) && gapX <= 1.6 * em) return true;
  }
  // a one-character column or line next to a longer one
  return (a.o === 'sq' || b.o === 'sq') && gapX <= 0.6 * em && gapY <= 0.6 * em;
}

/**
 * W59: whether a line of ink runs across the gap between two pieces, along most of what they share:
 * the outlines of two bubbles drawn close together, or the art between them (Pepper&Carrot, German,
 * episode 4, first page: two bubbles 0.6 em apart were read as one). Lines inside one bubble have
 * only paper between them.
 */
export function walledOff(ink: InkMap, a: Box, b: Box): boolean {
  const gapX = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
  const gapY = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
  const stacked = gapY >= 2 && gapX < 0;
  if (!stacked && !(gapX >= 2 && gapY < 0)) return false;
  const gap: Box = stacked
    ? { x0: Math.max(a.x0, b.x0), x1: Math.min(a.x1, b.x1), y0: Math.min(a.y1, b.y1), y1: Math.max(a.y0, b.y0) }
    : { y0: Math.max(a.y0, b.y0), y1: Math.min(a.y1, b.y1), x0: Math.min(a.x1, b.x1), x1: Math.max(a.x0, b.x0) };
  const across = stacked ? width(gap) : height(gap);
  if (across < 8) return false;
  return inkProfile(ink, gap, stacked ? 'y' : 'x').some((n) => n >= 0.6 * across) || !paperAcross(ink, gap, stacked);
}

/**
 * W65: whether paper alone leads across a gap from one side to the other. A curved or slanted outline
 * between two bubbles (or a bubble and a sound effect) fills no straight line, but nothing gets past it.
 */
function paperAcross(ink: InkMap, gap: Box, down: boolean): boolean {
  const x0 = Math.max(0, Math.floor(gap.x0));
  const y0 = Math.max(0, Math.floor(gap.y0));
  const w = Math.min(ink.width, Math.ceil(gap.x1)) - x0;
  const h = Math.min(ink.height, Math.ceil(gap.y1)) - y0;
  if (w <= 0 || h <= 0) return true;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const visit = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = y * w + x;
    if (seen[i] || ink.dark[(y0 + y) * ink.width + x0 + x]) return;
    seen[i] = 1;
    stack.push(i);
  };
  for (let i = 0; i < (down ? w : h); i++) visit(down ? i : 0, down ? 0 : i);
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i / w) | 0;
    if (down ? y === h - 1 : x === w - 1) return true;
    // (four neighbours: a line drawn at an angle holds)
    visit(x + 1, y);
    visit(x - 1, y);
    visit(x, y + 1);
    visit(x, y - 1);
  }
  return false;
}

/** Two columns beside each other (or two lines above each other), overlapping along most of the shorter. */
function sideBySide(p: Piece, r: Piece): boolean {
  const em = Math.max(p.em, r.em);
  if (p.o === 'v') return overlap(p.y0, p.y1, r.y0, r.y1) >= 0.5 * Math.min(height(p), height(r)) && Math.max(p.x0, r.x0) - Math.min(p.x1, r.x1) <= 0.75 * em;
  return overlap(p.x0, p.x1, r.x0, r.x1) >= 0.5 * Math.min(width(p), width(r)) && Math.max(p.y0, r.y0) - Math.min(p.y1, r.y1) <= 0.85 * em;
}

/** Whether a thin piece (furigana) lies right beside a bigger one: within its own size, alongside it. */
function besideThin(p: Piece, q: Piece): boolean {
  const gapX = Math.max(p.x0, q.x0) - Math.min(p.x1, q.x1);
  const gapY = Math.max(p.y0, q.y0) - Math.min(p.y1, q.y1);
  if (p.o === 'v' || (p.o === 'sq' && q.o === 'v')) return gapX <= 0.8 * p.em && overlap(p.y0, p.y1, q.y0, q.y1) >= 0.5 * height(p);
  return gapY <= 0.8 * p.em && overlap(p.x0, p.x1, q.x0, q.x1) >= 0.5 * width(p);
}

/** A connected patch of ink (8 neighbours), with its bounds and size. */
export interface Blob extends Box {
  pixels: number;
}

/** The ink's connected patches inside a window of the page (patches cut by the window's edge end there). */
export function blobs(ink: InkMap, window: Box): Blob[] {
  const x0 = Math.max(0, Math.floor(window.x0));
  const y0 = Math.max(0, Math.floor(window.y0));
  const x1 = Math.min(ink.width, Math.ceil(window.x1));
  const y1 = Math.min(ink.height, Math.ceil(window.y1));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return [];
  const seen = new Uint8Array(w * h);
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !ink.dark[(y0 + ((start / w) | 0)) * ink.width + x0 + (start % w)]) continue;
    const b: Blob = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, pixels: 0 };
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i / w) | 0;
      b.x0 = Math.min(b.x0, x0 + x);
      b.x1 = Math.max(b.x1, x0 + x + 1);
      b.y0 = Math.min(b.y0, y0 + y);
      b.y1 = Math.max(b.y1, y0 + y + 1);
      b.pixels++;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (!seen[j] && ink.dark[(y0 + yy) * ink.width + x0 + xx]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    out.push(b);
  }
  return out;
}

/**
 * The ink of a window kept to glyph-sized patches: patches larger than `maxSize` across (a bubble's
 * outline, a panel border, lines of the art) or cut by the window's edge are left out. The result is
 * a page-sized map holding only the window's kept patches.
 */
export function glyphInk(ink: InkMap, window: Box, maxSize: number): InkMap {
  const x0 = Math.max(0, Math.floor(window.x0));
  const y0 = Math.max(0, Math.floor(window.y0));
  const x1 = Math.min(ink.width, Math.ceil(window.x1));
  const y1 = Math.min(ink.height, Math.ceil(window.y1));
  const dark = new Uint8Array(ink.width * ink.height);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return { width: ink.width, height: ink.height, dark };
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const patch: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !ink.dark[(y0 + ((start / w) | 0)) * ink.width + x0 + (start % w)]) continue;
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    patch.length = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      patch.push(i);
      const x = i % w;
      const y = (i / w) | 0;
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      if (y > by1) by1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (!seen[j] && ink.dark[(y0 + yy) * ink.width + x0 + xx]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    const edge = bx0 === 0 || by0 === 0 || bx1 === w - 1 || by1 === h - 1;
    if (edge || bx1 - bx0 + 1 > maxSize || by1 - by0 + 1 > maxSize) continue;
    for (const i of patch) dark[(y0 + ((i / w) | 0)) * ink.width + x0 + (i % w)] = 1;
  }
  return { width: ink.width, height: ink.height, dark };
}

/**
 * W65 (MANGA-22): the glyph-sized ink of a block that lies on the block's own paper. Screentone just
 * outside a bubble's outline is glyph-sized too, and it widened the furigana next to the outline into
 * a column of their own. Each detected region's paper is the connected white area it holds most of (an
 * outline, even one that runs out of the window, ends it); ink that touches none of these is left out.
 */
export function onOwnPaper(glyphs: InkMap, page: InkMap, window: Box, regions: readonly Box[]): InkMap {
  const w0 = clampBox(window, page);
  const x0 = Math.floor(w0.x0);
  const y0 = Math.floor(w0.y0);
  const w = Math.ceil(w0.x1) - x0;
  const h = Math.ceil(w0.y1) - y0;
  if (w <= 0 || h <= 0) return glyphs;
  const paper = new Int32Array(w * h);
  const dark = (i: number) => page.dark[(y0 + ((i / w) | 0)) * page.width + x0 + (i % w)] === 1;
  let count = 0;
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (paper[start] || dark(start)) continue;
    paper[start] = ++count;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= w * h || paper[j] || dark(j)) continue;
        paper[j] = count;
        stack.push(j);
      }
    }
  }
  const own = new Set<number>();
  for (const region of regions) {
    const sizes = new Map<number, number>();
    for (let y = Math.max(0, Math.floor(region.y0) - y0); y < Math.min(h, Math.ceil(region.y1) - y0); y++)
      for (let x = Math.max(0, Math.floor(region.x0) - x0); x < Math.min(w, Math.ceil(region.x1) - x0); x++) {
        const id = paper[y * w + x]!;
        if (id) sizes.set(id, (sizes.get(id) ?? 0) + 1);
      }
    let best = 0;
    for (const [id, n] of sizes) if (n > (sizes.get(best) ?? 0)) best = id;
    if (best) own.add(best);
  }
  if (!own.size) return glyphs;
  const out = new Uint8Array(glyphs.dark.length);
  const seen = new Uint8Array(w * h);
  const patch: number[] = [];
  const ink = (i: number) => glyphs.dark[(y0 + ((i / w) | 0)) * glyphs.width + x0 + (i % w)] === 1;
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !ink(start)) continue;
    patch.length = 0;
    seen[start] = 1;
    stack.push(start);
    let touches = false;
    while (stack.length) {
      const i = stack.pop()!;
      patch.push(i);
      const x = i % w;
      const y = (i / w) | 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++)
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const j = yy * w + xx;
          if (own.has(paper[j]!)) touches = true;
          else if (!seen[j] && ink(j)) {
            seen[j] = 1;
            stack.push(j);
          }
        }
    }
    if (touches) for (const i of patch) out[(y0 + ((i / w) | 0)) * glyphs.width + x0 + (i % w)] = 1;
  }
  return { width: glyphs.width, height: glyphs.height, dark: out };
}

const inside = (b: Box, outer: Box, slack = 0) => b.x0 >= outer.x0 - slack && b.y0 >= outer.y0 - slack && b.x1 <= outer.x1 + slack && b.y1 <= outer.y1 + slack;

/**
 * Grows a column (vertical) or line (horizontal) along its axis over the glyphs that follow it: the
 * detector often stops short of a last `！`, `。` or `…`. Only patches of ink lying wholly within the
 * line's width and within a character of its end count; a bubble's outline or the art, which runs on
 * beyond that, does not.
 */
export function extendAlong(ink: InkMap, line: Box, vertical: boolean, em: number, steps = 3): Box {
  const out = { ...line };
  for (const dir of [-1, 1] as const) {
    for (let k = 0; k < steps; k++) {
      const reach = em * 1.05;
      const probe: Box = vertical
        ? { x0: out.x0 - em * 0.12, x1: out.x1 + em * 0.12, y0: dir < 0 ? out.y0 - reach : out.y1 - 1, y1: dir < 0 ? out.y0 + 1 : out.y1 + reach }
        : { y0: out.y0 - em * 0.12, y1: out.y1 + em * 0.12, x0: dir < 0 ? out.x0 - reach : out.x1 - 1, x1: dir < 0 ? out.x0 + 1 : out.x1 + reach };
      const window: Box = { x0: probe.x0 - em * 0.6, y0: probe.y0 - em * 0.6, x1: probe.x1 + em * 0.6, y1: probe.y1 + em * 0.6 };
      const end = vertical ? (dir > 0 ? out.y1 : out.y0) : dir > 0 ? out.x1 : out.x0;
      const lane: Box = vertical ? { ...probe, x0: out.x0, x1: out.x1 } : { ...probe, y0: out.y0, y1: out.y1 };
      // how far from the end a patch starts (negative: it reaches back into the line)
      const distance = (b: Box) => (dir > 0 ? (vertical ? b.y0 : b.x0) - end : end - (vertical ? b.y1 : b.x1));
      const beyond = (b: Box) => (dir > 0 ? (vertical ? b.y1 : b.x1) > end + 1 : (vertical ? b.y0 : b.x0) < end - 1);
      const near = blobs(ink, window).filter((b) => beyond(b) && overlap(b.x0, b.x1, lane.x0, lane.x1) > 0 && overlap(b.y0, b.y1, lane.y0, lane.y1) > 0);
      // something that runs on beyond the probe (a bubble's outline, the art) blocks what lies behind it
      const wall = Math.min(Infinity, ...near.filter((b) => !inside(b, probe, 1)).map(distance));
      const found = near.filter((b) => inside(b, probe, 1) && Math.max(width(b), height(b)) >= em * 0.2 && distance(b) < em * 0.6 && distance(b) < wall);
      if (!found.length) break;
      let moved = false;
      for (const b of found) {
        if (vertical) {
          if (dir > 0 && b.y1 > out.y1) (out.y1 = b.y1), (moved = true);
          if (dir < 0 && b.y0 < out.y0) (out.y0 = b.y0), (moved = true);
        } else {
          if (dir > 0 && b.x1 > out.x1) (out.x1 = b.x1), (moved = true);
          if (dir < 0 && b.x0 < out.x0) (out.x0 = b.x0), (moved = true);
        }
      }
      if (!moved) break;
    }
  }
  return out;
}

/**
 * Furigana in a strip beside a line: small patches of ink lying wholly inside the strip, grouped into
 * runs along the axis (a gap of a third of a character or more starts a new run).
 */
export function rubyRuns(ink: InkMap, strip: Box, vertical: boolean, em: number): Box[] {
  // Cut at the line's side: furigana set tight against its column often touches a glyph's stroke.
  const window: Box = vertical
    ? { x0: strip.x0, y0: strip.y0 - em * 0.4, x1: strip.x1 + em * 0.4, y1: strip.y1 + em * 0.4 }
    : { x0: strip.x0 - em * 0.4, y0: strip.y0 - em * 0.4, x1: strip.x1 + em * 0.4, y1: strip.y1 };
  const all = blobs(ink, window).filter((b) => inside(b, strip, 1) && width(b) <= em * 0.7 && height(b) <= em * 0.7);
  // strokes of small kana, not screentone dots or specks; dakuten and other small marks join later
  const parts = all.filter((b) => Math.max(width(b), height(b)) >= em * 0.2).sort((a, b) => (vertical ? a.y0 - b.y0 : a.x0 - b.x0));
  const out: Box[] = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (last && (vertical ? p.y0 - last.y1 : p.x0 - last.x1) < em * 0.3) Object.assign(last, union(last, p));
    else out.push({ x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1 });
  }
  for (const r of out) for (const b of all) if (inside(b, r, em * 0.1)) Object.assign(r, union(r, b));
  // furigana: small glyphs, at least about one of them long, with some ink, standing apart from the
  // line (a dakuten or a bold glyph's edge sits right at the line's side)
  const side = vertical ? strip.x0 : strip.y1;
  return out.filter((r) => {
    const thick = vertical ? width(r) : height(r);
    const long = vertical ? height(r) : width(r);
    const apart = vertical ? (r.x0 + r.x1) / 2 - side : side - (r.y0 + r.y1) / 2;
    return thick >= em * 0.25 && thick <= em * 0.72 && long >= em * 0.3 && apart >= em * 0.1 && inkIn(ink, r) >= em * em * 0.02;
  });
}

/**
 * W65 (MANGA-22): the ink of the strip beside a line with a bubble's outline or a caption's border cut
 * away. Furigana set close to it touches it, so its glyphs belong to one large patch with the outline
 * and `glyphInk` leaves them out. The outline is found as a smooth curve along the strip: at each step
 * along the line, where the large patch's outermost stroke begins; the curve (a parabola) that most
 * steps agree on is the outline's inner side, the steps where a glyph touches it being the exceptions.
 * What lies on the line's side of the curve is kept. Undefined when no such curve runs along the strip.
 */
export function withoutOutline(ink: InkMap, strip: Box, vertical: boolean, em: number): InkMap | undefined {
  const reach = em * 0.6;
  // the strip and what is just outside it, `u` along the line, `v` away from it
  const u0 = Math.floor(vertical ? strip.y0 : strip.x0);
  const u1 = Math.ceil(vertical ? strip.y1 : strip.x1);
  const depth = Math.ceil((vertical ? width(strip) : height(strip)) + reach);
  const at = (u: number, v: number): boolean => {
    const x = vertical ? Math.floor(strip.x0) + v : u;
    const y = vertical ? u : Math.ceil(strip.y1) - 1 - v;
    return x >= 0 && y >= 0 && x < ink.width && y < ink.height && ink.dark[y * ink.width + x] === 1;
  };
  const window: Box = vertical ? { x0: strip.x0, x1: strip.x0 + depth, y0: u0 - em, y1: u1 + em } : { y1: strip.y1, y0: strip.y1 - depth, x0: u0 - em, x1: u1 + em };
  const long = blobs(ink, clampBox(window, ink)).filter((b) => (vertical ? height(b) : width(b)) >= em * 1.6);
  if (!long.length) return undefined;
  // where each step's strokes begin, those no thicker than an outline is drawn
  const thickest = Math.max(4, em * 0.3);
  const starts: { u: number; vs: number[] }[] = [];
  for (let u = u0; u < u1; u++) {
    const vs: number[] = [];
    for (let v = 0; v < depth; v++) {
      if (!at(u, v) || (v > 0 && at(u, v - 1))) continue;
      let end = v;
      while (end < depth && at(u, end)) end++;
      if (end - v <= thickest || end === depth) vs.push(v);
    }
    if (vs.length) starts.push({ u, vs });
  }
  const steps = u1 - u0;
  if (starts.length < steps * 0.6) return undefined;
  // the parabola through three steps that most steps agree with (within a pixel and a half)
  let best: { fits: number; v: (u: number) => number } | undefined;
  const third = Math.max(1, Math.floor(starts.length / 3));
  const pick = (from: number, k: number) => starts[Math.min(starts.length - 1, from + Math.floor(((k + 0.5) * third) / 6))]!;
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 6; j++)
      for (let k = 0; k < 6; k++) {
        const [a, b, c] = [pick(0, i), pick(third, j), pick(2 * third, k)];
        if (a.u === b.u || b.u === c.u || a.u === c.u) continue;
        for (const va of a.vs.slice(-2))
          for (const vb of b.vs.slice(-2))
            for (const vc of c.vs.slice(-2)) {
              const v = (u: number) => (va * (u - b.u) * (u - c.u)) / ((a.u - b.u) * (a.u - c.u)) + (vb * (u - a.u) * (u - c.u)) / ((b.u - a.u) * (b.u - c.u)) + (vc * (u - a.u) * (u - b.u)) / ((c.u - a.u) * (c.u - b.u));
              let fits = 0;
              for (const s of starts) if (s.vs.some((x) => Math.abs(x - v(s.u)) <= 1.5)) fits++;
              if (!best || fits > best.fits) best = { fits, v };
            }
      }
  // most of the strip, and far enough from the line to leave room for furigana
  if (!best || best.fits < steps * 0.55) return undefined;
  const middle = best.v((u0 + u1) / 2);
  if (middle < em * 0.25) return undefined;
  const dark = new Uint8Array(ink.width * ink.height);
  for (let u = u0; u < u1; u++) {
    const edge = Math.min(depth, best.v(u) - 1);
    for (let v = 0; v < edge; v++) {
      if (!at(u, v)) continue;
      const x = vertical ? Math.floor(strip.x0) + v : u;
      const y = vertical ? u : Math.ceil(strip.y1) - 1 - v;
      dark[y * ink.width + x] = 1;
    }
  }
  return { width: ink.width, height: ink.height, dark };
}

/** The smallest character size read, in pixels. */
export const MIN_EM = 7;
/** The longest line read, in characters (its length over its character size). */
export const MAX_LINE_EMS = 32;

/**
 * The page's text blocks from the detector's regions: grouped, directed, joined, trimmed, with
 * furigana found beside them, in reading order (rows of blocks top to bottom; right to left within a
 * row unless `leftToRight`).
 */
export function layoutPage(regions: readonly Region[], ink: InkMap, options: LayoutOptions): LayoutBlock[] {
  const pieces = regions.map(orient).filter((p) => p.em >= 6);
  // First regions of about one size (so a sound effect next to a bubble stays apart), then the
  // thin ones (furigana the detector found on its own) to the block they touch.
  const main: number[] = [];
  const thin: number[] = [];
  for (const [i, p] of pieces.entries()) {
    const big = pieces.some((q) => q !== p && q.em >= p.em * 1.7 && besideThin(p, q));
    // W59: a column (or line) of its own size beside it makes it text, not furigana: a bubble's
    // column next to a big sound effect was read as the effect's furigana (synthetic page ja-v-00)
    const twin = big && pieces.some((r) => r !== p && r.o === p.o && Math.max(r.em, p.em) < 1.4 * Math.min(r.em, p.em) && sideBySide(p, r));
    (big && !twin && p.o !== 'sq' ? thin : main).push(i);
  }
  const grouped = groups(main.length, (a, b) => neighbours(pieces[main[a]!]!, pieces[main[b]!]!, 1.8) && !walledOff(ink, pieces[main[a]!]!, pieces[main[b]!]!)).map((g) => g.map((i) => pieces[main[i]!]!));
  for (const i of thin) {
    const p = pieces[i]!;
    const home = grouped.find((g) => g.some((q) => q.em >= p.em * 1.4 && besideThin(p, q)));
    if (home) home.push(p);
    else grouped.push([p]);
  }
  const blocks: LayoutBlock[] = [];
  for (const members of grouped) {
    const block = buildBlock(members, ink, options);
    if (block) blocks.push(block);
  }
  return orderBlocks(blocks, options.leftToRight ?? !verticalByDefault(options.lang));
}

function buildBlock(members: Piece[], pageInk: InkMap, options: LayoutOptions): LayoutBlock | undefined {
  let ink = pageInk;
  let v = 0;
  let h = 0;
  for (const p of members) {
    const area = width(p) * height(p);
    if (p.o === 'v') v += area;
    else if (p.o === 'h') h += area;
  }
  const vertical = v > h ? true : h > v ? false : verticalByDefault(options.lang);
  // The block's character size, from its longer pieces (furigana and single characters left out).
  const sizeOf = (p: Box) => (vertical ? width(p) : height(p));
  const lengthOf = (p: Box) => (vertical ? height(p) : width(p));
  const long = members.filter((p) => lengthOf(p) >= 1.5 * sizeOf(p));
  const guess = Math.max(6, median((long.length ? long : members).map(sizeOf)));
  const ruby = hasFurigana(options.lang);
  let em = guess;
  // The columns or lines are found in the ink across the whole block: the detector's regions often
  // hold two columns at once, or a column with its furigana, or half a column.
  const boxes = [members.reduce<Box>((a, b) => union(a, b), members[0]!)];
  const page = ink;
  const around: Box = { x0: boxes[0]!.x0 - 2 * guess, y0: boxes[0]!.y0 - 2 * guess, x1: boxes[0]!.x1 + 2 * guess, y1: boxes[0]!.y1 + 2 * guess };
  ink = onOwnPaper(glyphInk(page, around, guess * 1.8), page, around, members);
  // The character size from the ink: the widths of the dense runs of ink across the lines (glyphs
  // fill about 92 % of a character), not the detector's boxes, which furigana beside a line or two
  // columns read as one widen.
  // Weighted by their ink, so the furigana's thin runs do not pull it down.
  const widths = boxes.flatMap((b) => profileRuns(ink, b, vertical, guess, ruby).filter((r) => r.e - r.s >= 4 && r.mass >= 0.06 * (r.e - r.s) * (vertical ? height(b) : width(b))));
  if (widths.length) em = Math.max(6, guess * 0.6, Math.min(guess * 1.25, weightedMedian(widths.map((r) => [r.e - r.s, r.mass])) / 0.92));
  let lines: Box[] = boxes.flatMap((box) => splitLines(ink, box, vertical, em, ruby));
  // growing along the axis looks at the page's own ink: an outline there must stop it
  lines = lines.map((l) => extendAlong(page, l, vertical, em));
  // Characters under 7 px are not read (screentone and hatching come out as rows of them), nor a
  // line longer than 32 characters (a row of dots, a speed line): no bubble holds one.
  if (em < MIN_EM) return undefined;
  lines = lines.filter((l) => (vertical ? height(l) : width(l)) <= (options.maxLineEms ?? MAX_LINE_EMS) * em);
  lines = vertical ? lines.sort((a, b) => b.x0 + b.x1 - (a.x0 + a.x1)) : lines.sort((a, b) => a.y0 + a.y1 - (b.y0 + b.y1));
  if (!lines.length) return undefined;
  const found: LayoutLine[] = [];
  if (ruby) {
    for (const [i, line] of lines.entries()) {
      // Furigana sits right of a vertical column (before the next column to the right), above a
      // horizontal line (below the previous line).
      const next = lines[i - 1];
      const strip: Box = vertical
        ? { x0: line.x1 + 1, x1: Math.min(line.x1 + em * 0.75, next ? next.x0 - 1 : Infinity), y0: line.y0 - em * 0.3, y1: line.y1 + em * 0.3 }
        : { y1: line.y0 - 1, y0: Math.max(line.y0 - em * 0.75, next ? next.y1 + 1 : -Infinity), x0: line.x0 - em * 0.3, x1: line.x1 + em * 0.3 };
      if ((vertical ? width(strip) : height(strip)) < em * 0.2) continue;
      let beside = rubyRuns(ink, clampBox(strip, ink), vertical, em);
      // W65: with an outline close by, its furigana may touch it: look again with the outline cut away
      if (!next || (vertical ? next.x0 - line.x1 : line.y0 - next.y1) > em * 0.75) {
        const cut = withoutOutline(page, clampBox(strip, page), vertical, em);
        const again = cut ? rubyRuns(cut, clampBox(strip, page), vertical, em) : [];
        const along = (list: Box[]) => list.reduce((n, r) => n + (vertical ? height(r) : width(r)), 0);
        if (along(again) > along(beside)) beside = again;
      }
      for (const r of beside) found.push({ ...r, of: i });
    }
  }
  const box = [...lines, ...found].reduce<Box>((a, b) => union(a, b), lines[0]!);
  return { ...box, vertical, em, lines, ruby: found };
}

interface Run {
  s: number;
  e: number;
  mass: number;
  /** Cut by the edge of the window: it goes on beyond. */
  cut: boolean;
}

/** Runs of ink across a line's axis (x for a column, y for a line) inside its box, a little widened. */
export function profileRuns(ink: InkMap, box: Box, vertical: boolean, em: number, ruby = false): Run[] {
  const window: Box = vertical ? { ...box, x0: box.x0 - em * 0.15, x1: box.x1 + em * 0.15 } : { ...box, y0: box.y0 - em * 0.15, y1: box.y1 + em * 0.15 };
  const clamped = clampBox(window, ink);
  const profile = inkProfile(ink, clamped, vertical ? 'x' : 'y');
  const start = vertical ? clamped.x0 : clamped.y0;
  const length = vertical ? height(box) : width(box);
  const out: Run[] = [];
  for (const [s, e] of runs(profile, Math.max(1, Math.round(length * 0.01)), 0)) for (const [a, b] of (ruby && rubyValley(profile, s, e, vertical)) || valleys(profile, s, e, em)) out.push({ s: start + a, e: start + b, mass: profile.slice(a, b).reduce((x, y) => x + y, 0), cut: a === 0 || b === profile.length });
  return out;
}

/**
 * A run of ink wider than a character (a column touching its furigana, or a bubble's outline) cut at
 * its valleys: places where the ink across falls under a fifth of the run's peak.
 */
export function valleys(profile: readonly number[], s: number, e: number, em: number): [number, number][] {
  if (e - s <= em * 1.2) return [[s, e]];
  const peak = Math.max(...profile.slice(s, e));
  const low = peak * 0.2;
  const out: [number, number][] = [];
  let from = s;
  for (let i = s + 2; i < e - 2; i++) {
    const v = profile[i]!;
    if (v <= low && v <= profile[i - 1]! && v <= profile[i + 1]! && i - from >= em * 0.2 && e - i >= em * 0.2) {
      out.push([from, i]);
      // skip the rest of the valley
      while (i + 1 < e - 2 && profile[i + 1]! <= low) i++;
      from = i + 1;
    }
  }
  out.push([from, e]);
  return out;
}

/**
 * W65 (MANGA-22): a run of ink that is a line together with its furigana, without a clear gap between
 * them, cut in two: a deep valley with a part of about half the other's width and much less ink on the
 * furigana side (right of a column, above a line). Without the cut the character size came out about
 * one and a half times too big where every line has furigana.
 */
export function rubyValley(profile: readonly number[], s: number, e: number, vertical: boolean): [number, number][] | undefined {
  const size = e - s;
  if (size < 12) return undefined;
  const peak = Math.max(...profile.slice(s, e));
  const mass = (a: number, b: number) => profile.slice(a, b).reduce((x, y) => x + y, 0);
  let best: { at: number; ink: number } | undefined;
  // the line's share of the whole: 1 of 1.4 to 1.7
  const [lo, hi] = vertical ? [s + size * 0.56, s + size * 0.74] : [s + size * 0.26, s + size * 0.44];
  for (let i = Math.ceil(lo); i <= hi; i++) if (!best || profile[i]! < best.ink) best = { at: i, ink: profile[i]! };
  if (!best || best.ink > peak * 0.12) return undefined;
  const [line, over]: [[number, number], [number, number]] = vertical ? [[s, best.at], [best.at + 1, e]] : [[best.at + 1, e], [s, best.at]];
  if (mass(...over) > mass(...line) * 0.45 || mass(...over) < mass(...line) * 0.03) return undefined;
  return vertical ? [line, over] : [over, line];
}

/**
 * The columns (or lines) inside one detector box, from the runs of ink across it: the run holding most
 * ink is joined with the runs beside it while together they stay within a character and a bit, then
 * the next unused run, and so on. Thin runs on the furigana side (right of a column, above a line)
 * and runs cut by the box's edge are not joined; thin runs are not lines of their own in Japanese
 * (`ruby`): the furigana search finds them. Each line's extent along the axis comes from its own ink.
 */
export function splitLines(ink: InkMap, box: Box, vertical: boolean, em: number, ruby: boolean): Box[] {
  const parts = profileRuns(ink, box, vertical, em);
  const used = new Set<number>();
  const out: Box[] = [];
  const thin = (p: Run) => p.e - p.s <= em * 0.62;
  const rubySide = (side: 'before' | 'after') => ruby && (vertical ? side === 'after' : side === 'before');
  for (;;) {
    let core = -1;
    for (const [i, p] of parts.entries()) if (!used.has(i) && (core < 0 || p.mass > parts[core]!.mass)) core = i;
    if (core < 0) break;
    let lo = core;
    let hi = core;
    used.add(core);
    for (;;) {
      const before = parts[lo - 1];
      const after = parts[hi + 1];
      const ok = (p: Run | undefined, i: number, side: 'before' | 'after') =>
        p && !used.has(i) && !p.cut && (side === 'before' ? parts[lo]!.s - p.e : p.s - parts[hi]!.e) <= em * 0.22 && (side === 'before' ? parts[hi]!.e - p.s : p.e - parts[lo]!.s) <= em * (ruby && thin(p) ? 1.05 : 1.15) && !(thin(p) && rubySide(side));
      const canBefore = ok(before, lo - 1, 'before');
      const canAfter = ok(after, hi + 1, 'after');
      if (canBefore && (!canAfter || before!.mass >= after!.mass)) used.add(--lo);
      else if (canAfter) used.add(++hi);
      else break;
    }
    const s = parts[lo]!.s;
    const e = parts[hi]!.e;
    const mass = parts.slice(lo, hi + 1).reduce((a, p) => a + p.mass, 0);
    const length = vertical ? height(box) : width(box);
    // too little ink to be a line (a speck), or a thin run that is furigana in Japanese
    if (mass < em * em * 0.05 || (e - s < em * 0.3 && mass < 0.1 * length * em)) continue;
    if (ruby && e - s <= em * 0.8 && out.length) {
      // thin and on the furigana side of a full line already found (right of a column, above a
      // line): furigana, which the strip search reads
      if (out.some((o) => (vertical ? s - o.x1 >= -2 && s - o.x1 < em * 0.4 : o.y0 - e >= -2 && o.y0 - e < em * 0.4))) continue;
    }
    const cross: Box = vertical ? { ...box, x0: s - 1, x1: e + 1 } : { ...box, y0: s - 1, y1: e + 1 };
    const along = inkSpan(ink, cross, vertical ? 'y' : 'x', 1);
    if (!along) continue;
    out.push(vertical ? { ...cross, y0: along[0], y1: along[1] } : { ...cross, x0: along[0], x1: along[1] });
  }
  return out;
}

function clampBox(b: Box, ink: InkMap): Box {
  return { x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(ink.width, b.x1), y1: Math.min(ink.height, b.y1) };
}

/**
 * Reading order of the blocks: rows top to bottom (a block joins a row when its top is above the
 * middle of the row's first block), right to left within a row, or left to right.
 */
export function orderBlocks<T extends Box>(blocks: readonly T[], leftToRight: boolean): T[] {
  const byTop = [...blocks].sort((a, b) => a.y0 - b.y0);
  const rows: T[][] = [];
  for (const b of byTop) {
    const row = rows.at(-1);
    const first = row?.[0];
    if (row && first && b.y0 < (first.y0 + first.y1) / 2) row.push(b);
    else rows.push([b]);
  }
  return rows.flatMap((row) => row.sort((a, b) => (leftToRight ? a.x0 - b.x0 : b.x1 - a.x1)));
}
