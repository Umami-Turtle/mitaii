/**
 * W65 (OCR-08, READ-24): the layout of pictures that are not comics: a game's dialogue box, a chat, a
 * sign, a scanned page of a book. The detector's regions become whole lines, the lines paragraphs, the
 * paragraphs an order of reading (a title, then columns one after the other; a chat's messages from
 * the top down). Horizontal unless the page itself is set in columns (a Japanese or Chinese book).
 *
 * Nothing here looks for dark ink on white paper, as the comic layout does: a screenshot's text may be
 * white on a dark box or on a picture. Only a region that holds several lines is cut by its own
 * contrast. Plain geometry, no model, no browser. A page set in columns is turned by a quarter first
 * (right to left becomes top to bottom), so there is one set of rules.
 */
import type { RgbaImage } from '../types.ts';
import { hasFurigana, rubyValley, verticalByDefault, type Box, type LayoutBlock, type LayoutLine, type Region } from './layout.ts';

export interface TextLayoutOptions {
  lang: string;
}

/** The smallest text read, in pixels. */
const MIN_SIZE = 7;

const width = (b: Box) => b.x1 - b.x0;
const height = (b: Box) => b.y1 - b.y0;
const middle = (b: Box) => (b.y0 + b.y1) / 2;
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
const union = (boxes: readonly Box[]): Box => ({ x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)), x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)) });
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[(values.length - 1) >> 1] ?? 0;

/** Whether the page is set in vertical columns: most of its text area stands upright, in a language set so. */
export function isVerticalPage(regions: readonly Box[], lang: string): boolean {
  if (!verticalByDefault(lang) && !/^zh/i.test(lang)) return false;
  let upright = 0;
  let flat = 0;
  for (const r of regions) {
    const area = width(r) * height(r);
    if (height(r) >= 1.6 * width(r)) upright += area;
    else if (width(r) >= 1.6 * height(r)) flat += area;
  }
  return upright > 1.5 * flat;
}

/** A page turned a quarter to the left: a column right of another becomes a line above it. */
const turn = <T extends Box>(b: T, pageWidth: number): T => ({ ...b, x0: b.y0, x1: b.y1, y0: pageWidth - b.x1, y1: pageWidth - b.x0 });
const turnBack = <T extends Box>(b: T, pageWidth: number): T => ({ ...b, x0: pageWidth - b.y1, x1: pageWidth - b.y0, y0: b.x0, y1: b.x1 });

/**
 * A region much taller than the page's lines holds several of them (close-set lines run together):
 * cut where the rows between them hold no contrast. `value` gives a pixel's brightness.
 */
export function cutLines<T extends Box>(region: T, size: number, value: (x: number, y: number) => number): T[] {
  if (height(region) < 1.7 * size || width(region) < 1.2 * size) return [region];
  const x0 = Math.floor(region.x0);
  const x1 = Math.ceil(region.x1);
  const y0 = Math.floor(region.y0);
  const y1 = Math.ceil(region.y1);
  const sample: number[] = [];
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 3) sample.push(value(x, y));
  const paper = median(sample);
  const rows: number[] = [];
  for (let y = y0; y < y1; y++) {
    let n = 0;
    for (let x = x0; x < x1; x++) if (Math.abs(value(x, y) - paper) > 60) n++;
    rows.push(n);
  }
  const low = Math.max(...rows) * 0.06;
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= rows.length; i++) {
    const on = i < rows.length && rows[i]! > low;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      const last = out.at(-1);
      // a dot of an i, an umlaut or a part of a character goes with what it is close to
      if (last && (start - last[1] < size * 0.12 || i - start < size * 0.3 || last[1] - last[0] < size * 0.3)) last[1] = i;
      else out.push([start, i]);
      start = -1;
    }
  }
  const lines = out.filter(([a, b]) => b - a >= size * 0.4);
  if (lines.length < 2) return [region];
  return lines.map(([a, b]) => ({ ...region, y0: Math.max(region.y0, y0 + a - 1), y1: Math.min(region.y1, y0 + b + 1) }));
}

/**
 * A line of Japanese the detector found together with the furigana over it, cut in two: the line, and
 * each run of furigana. The rows between them hold little ink, and the furigana cover only some of the
 * line, so its rows hold much less than the line's own (`rubyValley`, made for bubbles, decides).
 */
export function cutFurigana(line: Box, value: (x: number, y: number) => number): { line: Box; ruby: Box[] } {
  const x0 = Math.floor(line.x0);
  const x1 = Math.ceil(line.x1);
  const y0 = Math.floor(line.y0);
  const y1 = Math.ceil(line.y1);
  const none: { line: Box; ruby: Box[] } = { line, ruby: [] };
  if (y1 - y0 < 6) return none;
  const sample: number[] = [];
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 3) sample.push(value(x, y));
  const paper = median(sample);
  const inked = (x: number, y: number) => Math.abs(value(x, y) - paper) > 60;
  const rows: number[] = [];
  for (let y = y0; y < y1; y++) {
    let n = 0;
    for (let x = x0; x < x1; x++) if (inked(x, y)) n++;
    rows.push(n);
  }
  const first = rows.findIndex((n) => n > 0);
  const last = rows.findLastIndex((n) => n > 0);
  if (first < 0) return none;
  const cut = y1 - y0 >= 18 && x1 - x0 >= (y1 - y0) * 0.8 ? rubyValley(rows, first, last + 1, false) : undefined;
  // (without furigana: the line's own height, as the lines with furigana have it)
  if (!cut) return { line: { ...line, y0: Math.max(line.y0, y0 + first - 1), y1: Math.min(line.y1, y0 + last + 2) }, ruby: [] };
  const [[over0, over1], [main0, main1]] = cut as [[number, number], [number, number]];
  const size = over1 - over0;
  const ruby: Box[] = [];
  let start = -1;
  let end = -1;
  const close = () => {
    if (start >= 0 && end - start >= size * 0.4) ruby.push({ x0: start, y0: y0 + over0, x1: end, y1: y0 + over1 });
    start = -1;
  };
  for (let x = x0; x < x1; x++) {
    let on = false;
    for (let y = y0 + over0; y < y0 + over1 && !on; y++) on = inked(x, y);
    if (!on) continue;
    if (start >= 0 && x - end > size * 0.7) close();
    if (start < 0) start = x;
    end = x + 1;
  }
  close();
  return ruby.length ? { line: { ...line, y0: y0 + main0 - 1, y1: Math.min(line.y1, y0 + main1 + 2) }, ruby } : none;
}

/**
 * A long column cut into parts of at most `max` pixels between characters: turned sideways, the
 * recogniser loses commas and small kana in a book's columns of 30 and more characters, not in short
 * ones. A cut falls on the row with the least contrast near the limit.
 */
export function cutColumn(column: Box, max: number, value: (x: number, y: number) => number): Box[] {
  const out: Box[] = [];
  let top = column.y0;
  while (column.y1 - top > max * 1.25) {
    let best = { y: top + max, ink: Infinity };
    for (let y = Math.floor(top + max); y > top + max * 0.7; y--) {
      let lo = 255;
      let hi = 0;
      let sum = 0;
      for (let x = Math.floor(column.x0); x < column.x1; x++) {
        const v = value(x, y);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
        sum += v;
      }
      const ink = hi - lo + Math.abs(sum) * 1e-9;
      if (ink < best.ink - 12) best = { y, ink };
    }
    out.push({ ...column, y0: top, y1: best.y });
    top = best.y;
  }
  out.push({ ...column, y0: top });
  return out;
}

/** Pieces of one line (words, or a line the detector broke) joined: level with each other and close. */
export function joinLine<T extends Box>(pieces: readonly T[]): Box[] {
  const lines: Box[] = [];
  for (const p of [...pieces].sort((a, b) => a.x0 - b.x0)) {
    const size = height(p);
    const home = lines
      .filter((l) => {
        const h = Math.min(size, height(l));
        return overlap(p.y0, p.y1, l.y0, l.y1) >= 0.55 * h && Math.max(size, height(l)) <= 1.7 * h && p.x0 - l.x1 <= 1.3 * Math.max(size, height(l)) && p.x0 - l.x1 > -0.5 * size;
      })
      .sort((a, b) => p.x0 - a.x1 - (p.x0 - b.x1))[0];
    if (home) Object.assign(home, union([home, p]));
    else lines.push({ x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1 });
  }
  return lines;
}

/** Whether `next` goes on with the paragraph that ends in `last`. */
function continues(paragraph: readonly Box[], next: Box, pitch: number): boolean {
  const last = paragraph.at(-1)!;
  const size = median(paragraph.map(height));
  if (Math.max(size, height(next)) > 1.35 * Math.min(size, height(next))) return false;
  const step = middle(next) - middle(last);
  if (step < 0.6 * size || step > Math.min(2.6 * size, Math.max(1.45 * size, pitch * 1.25))) return false;
  if (overlap(last.x0, last.x1, next.x0, next.x1) <= 0) return false;
  const box = union(paragraph);
  const left = Math.abs(next.x0 - box.x0);
  const centred = Math.abs((next.x0 + next.x1) / 2 - (last.x0 + last.x1) / 2) <= 0.8 * size;
  // set to one edge, or centred (a sign, a title); the first line may be set in
  const first = paragraph.length === 1 && last.x0 - next.x0 > 0 && last.x0 - next.x0 <= 3 * size;
  if (left > 0.7 * size && !centred && !first && Math.abs(next.x1 - box.x1) > 0.7 * size) return false;
  // a line set in starts a new paragraph; so does whatever follows a line that ended early
  if (paragraph.length >= 2 && next.x0 - box.x0 > 0.7 * size && next.x0 - box.x0 <= 3 * size && !centred) return false;
  if (paragraph.length >= 2 && !centred && box.x1 - last.x1 > Math.max(4 * size, 0.3 * width(box)) && next.x1 - last.x1 > 2 * size) return false;
  // (a speaker's name over what they say: its next word would have fitted beside it)
  if (paragraph.length === 1 && !centred && !first && next.x1 - last.x1 > Math.max(6 * size, 0.5 * width(next))) return false;
  return true;
}

/** Lines gathered into paragraphs, from the top down. */
export function paragraphs(lines: readonly Box[]): Box[][] {
  const sorted = [...lines].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  // the page's own line spacing: from a line to the nearest one below, of the same size and overlapping
  const steps = sorted.flatMap((l) => {
    const below = sorted.filter((o) => o !== l && o.y0 > l.y0 + 0.5 * height(l) && overlap(l.x0, l.x1, o.x0, o.x1) > 0.3 * Math.min(width(l), width(o)) && Math.max(height(l), height(o)) <= 1.35 * Math.min(height(l), height(o)));
    const near = below.length ? Math.min(...below.map((o) => middle(o) - middle(l))) : Infinity;
    return near <= 2.6 * height(l) ? [near / height(l)] : [];
  });
  const usual = steps.length ? median(steps) : 1.5;
  const out: Box[][] = [];
  for (const line of sorted) {
    const home = out
      .filter((p) => continues(p, line, usual * height(line)))
      .sort((a, b) => overlap(b.at(-1)!.x0, b.at(-1)!.x1, line.x0, line.x1) - overlap(a.at(-1)!.x0, a.at(-1)!.x1, line.x0, line.x1))[0];
    if (home) home.push(line);
    else out.push([line]);
  }
  return out;
}

/**
 * The order of reading: the page is cut again and again along its clear bands. Two or more tall parts
 * side by side are columns, read one after the other; otherwise what is higher comes first.
 */
export function readingOrderOf<T extends Box>(blocks: readonly T[], linesOf: (block: T) => number = () => 1): T[] {
  if (blocks.length < 2) return [...blocks];
  const cut = (from: (b: Box) => number, to: (b: Box) => number): T[][] => {
    const parts: T[][] = [];
    let end = -Infinity;
    for (const b of [...blocks].sort((a, c) => from(a) - from(c))) {
      if (from(b) >= end - 1) parts.push([b]);
      else parts.at(-1)!.push(b);
      end = Math.max(end, to(b));
    }
    return parts;
  };
  const columns = cut((b) => b.x0, (b) => b.x1);
  const all = union(blocks);
  const isColumn = (part: T[]) => part.reduce((n, b) => n + linesOf(b), 0) >= 3 && height(union(part)) >= 0.5 * height(all);
  if (columns.length > 1 && columns.every(isColumn)) return columns.flatMap((c) => readingOrderOf(c, linesOf));
  const rows = cut((b) => b.y0, (b) => b.y1);
  if (rows.length > 1) {
    // Bands that belong to the same columns are kept together: only a band of another shape (a title
    // across the page) is cut off, else gaps that happen to be level would mix the columns.
    const shape = (part: T[]) => part.length > 1 && part.some((a) => part.some((b) => a !== b && overlap(a.y0, a.y1, b.y0, b.y1) > 0 && overlap(a.x0, a.x1, b.x0, b.x1) <= 0));
    const groups: T[][] = [];
    let split = false;
    for (const row of rows) {
      const last = groups.at(-1);
      if (last && split && shape(row) && sideBySide(last, row)) last.push(...row);
      else groups.push([...row]);
      split = shape(row);
    }
    if (groups.length > 1) return groups.flatMap((g) => readingOrderOf(g, linesOf));
  }
  if (columns.length > 1) return columns.flatMap((c) => readingOrderOf(c, linesOf));
  return [...blocks].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

/** Whether two bands leave the same clear strip between their columns. */
function sideBySide(a: readonly Box[], b: readonly Box[]): boolean {
  const strips = (list: readonly Box[]) => {
    const out: [number, number][] = [];
    let end = -Infinity;
    for (const x of [...list].sort((p, q) => p.x0 - q.x0)) {
      if (end > -Infinity && x.x0 > end) out.push([end, x.x0]);
      end = Math.max(end, x.x1);
    }
    return out;
  };
  const other = strips(b);
  return strips(a).some(([s, e]) => other.some(([s2, e2]) => Math.min(e, e2) - Math.max(s, s2) > 0));
}

/** The blocks of a picture of text: paragraphs in reading order, each with its lines. */
export function layoutText(found: readonly Region[], page: RgbaImage, options: TextLayoutOptions): LayoutBlock[] {
  const vertical = isVerticalPage(found, options.lang);
  const value = (x: number, y: number) => {
    const [px, py] = vertical ? [page.width - 1 - y, x] : [x, y];
    if (px < 0 || py < 0 || px >= page.width || py >= page.height) return 255;
    const p = (py * page.width + px) * 4;
    return (page.data[p]! * 77 + page.data[p + 1]! * 150 + page.data[p + 2]! * 29) >> 8;
  };
  const regions = (vertical ? found.map((r) => turn(r, page.width)) : [...found]).filter((r) => height(r) >= MIN_SIZE && width(r) >= MIN_SIZE * 0.6);
  if (!regions.length) return [];
  // the usual size of a line, from the regions that are clearly lines
  const long = regions.filter((r) => width(r) >= 2.5 * height(r));
  const usual = median((long.length ? long : regions).map(height));
  // (a big sign beside small text is one line of its own size: it is cut only where rows are clear)
  const kana = hasFurigana(options.lang);
  // (furigana found once on their own and once with their line: the line's are taken)
  const within = (r: Box, o: Box) => o !== r && height(r) <= 0.65 * height(o) && overlap(r.y0, r.y1, o.y0, o.y1) >= 0.6 * height(r) && overlap(r.x0, r.x1, o.x0, o.x1) >= 0.8 * width(r);
  const own = kana ? regions.filter((r) => !regions.some((o) => within(r, o))) : regions;
  const cutOff: Box[] = [];
  const pieces = own
    .flatMap((r) => cutLines(r, Math.min(usual, height(r)), value))
    .map((r) => {
      if (!kana) return r;
      const { line, ruby } = cutFurigana(r, value);
      cutOff.push(...ruby);
      return { ...r, ...line };
    });
  let lines = joinLine(pieces);
  // furigana: small lines right above a bigger one, within its width
  const ruby: (LayoutLine & { above: Box })[] = [];
  if (kana) {
    const below = (r: Box) => lines.filter((l) => overlap(r.x0, r.x1, l.x0, l.x1) > 0.5 * width(r) && l.y0 >= r.y1 - 0.3 * height(r) && l.y0 - r.y1 <= height(r)).sort((a, b) => a.y0 - b.y0)[0];
    for (const r of cutOff) {
      const above = below(r);
      if (above) ruby.push({ ...r, above });
    }
    const small = lines.flatMap((l) => {
      const above = lines
        .filter((o) => o !== l && height(l) <= 0.7 * height(o) && l.x0 >= o.x0 - 0.5 * height(o) && l.x1 <= o.x1 + 0.5 * height(o) && o.y0 - l.y1 <= 0.5 * height(o) && o.y0 - l.y1 >= -0.7 * height(l))
        .sort((a, b) => a.y0 - b.y0)[0];
      return above ? [{ ...l, above }] : [];
    });
    // (furigana found both ways are one reading)
    ruby.push(...small.filter((s) => !ruby.some((r) => overlap(s.x0, s.x1, r.x0, r.x1) > 0.5 * Math.min(width(s), width(r)) && overlap(s.y0, s.y1, r.y0, r.y1) > 0)));
    const set = new Set(small.map((s) => `${s.x0},${s.y0},${s.x1},${s.y1}`));
    lines = lines.filter((l) => !set.has(`${l.x0},${l.y0},${l.x1},${l.y1}`));
  }
  const back = <T extends Box>(b: T): T => (vertical ? turnBack(b, page.width) : b);
  const blocks = paragraphs(lines).map((p) => ({ ...union(p), own: p }));
  return readingOrderOf(blocks, (b) => b.own.length).map(({ own, ...box }) => {
    const readings = ruby.flatMap(({ above, ...r }) => (own.includes(above) ? [{ ...r, of: own.indexOf(above) }] : []));
    return { ...back(union([box, ...readings])), vertical, em: median(own.map(height)), lines: own.map(back), ruby: readings.map(back) };
  });
}
