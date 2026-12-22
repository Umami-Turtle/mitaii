/**
 * The manga page reader (MANGA-02, MANGA-04, MANGA-12, MANGA-13): PaddleOCR's text detector finds
 * where text is on the whole page, `layoutPage` turns its regions into blocks of columns or lines with
 * their furigana, and PaddleOCR's recogniser reads each column (turned a quarter to the left, as
 * PaddleOCR reads vertical text) and each furigana run. The result is a `MangaPageText` in Mokuro's
 * shape. Measured choice and numbers: docs/manga-ocr.md.
 *
 * ONNX Runtime is injected (`OrtLike`), so this runs in the manga page's worker and in Node.
 */
import type { MangaBlock, MangaPageText, MangaQuad, MangaRuby } from '../../manga/types.ts';
import { clampRect, crop, resize } from '../image.ts';
import { boxesFromMap, detTensorData, recTensor, REC_HEIGHT, type OrtLike, type OrtSession } from '../paddle.ts';
import type { RgbaImage } from '../types.ts';
import { charCentres, ctcChars, type CtcRead } from './ctc.ts';
import { hasFurigana, height, inkIn, inkMap, layoutPage, width, type Box, type InkMap, type LayoutBlock, type Region } from './layout.ts';
import { mocrLimit, splitIntoLines, useMocrText, type MangaOcrRecogniser } from './mocr.ts';
import { addRuby, glyphCells, holes, isReading, LOST_MARKS, rubySpan, SMALL_KANA, smallKana, type PlacedChar } from './ruby.ts';

import { cutColumn, layoutText } from './text-layout.ts';
import { MANGA_ENGINE, MANGA_ENGINE_MOCR } from './engine.ts';

export { MANGA_ENGINE, MANGA_ENGINE_MOCR };

export interface MangaModels {
  det: Uint8Array;
  rec: Uint8Array;
  /** The recogniser's alphabet (`parseCharacterDict` of its inference.yml). */
  dict: readonly string[];
}

export interface MangaReadOptions {
  lang: string;
  signal?: AbortSignal;
  /**
   * MANGA-12: also return sound effects and small handwritten side text (marked with a low
   * `confidence`). Off by default: they are left out.
   */
  sideText?: boolean;
  /** Blocks ordered left to right (comics in Latin script); default from the language. */
  leftToRight?: boolean;
  /**
   * W59 (READ-24), W65 (OCR-08): a page of text rather than a comic (a scanned book, a screenshot, a
   * sign): read with the layout of `text-layout.ts`, lines and paragraphs; nothing is taken for a sound
   * effect, and manga-ocr (made for bubbles) is not used.
   */
  document?: boolean;
}

/** manga-ocr reads one block at 224 × 224: blocks longer than this (in characters) keep PaddleOCR's reading. */
export const MOCR_MAX_CHARS = 90;

/** Detection settings measured on the benchmark (docs/manga-ocr.md). */
export const MANGA_DET = { thresh: 0.2, boxThresh: 0.45, unclipRatio: 1.5 } as const;

/** The detector sees the page with its longer side between these (pixels, multiples of 32). */
const DET_MIN_SIDE = 1280;
const DET_MAX_SIDE = 2048;
/** Lines the recogniser is less sure of are dropped (art read as text). */
const MIN_LINE_SCORE = 0.5;
/** Confidence given to sound effects and side text (MANGA-12). */
export const SIDE_TEXT_CONFIDENCE = 0.2;

/** The size the detector is given: the page scaled so its longer side is within 1280–2048, sides multiples of 32. */
export function pageDetSize(w: number, h: number): { width: number; height: number } {
  const long = Math.max(w, h);
  const scale = long < DET_MIN_SIDE ? DET_MIN_SIDE / long : long > DET_MAX_SIDE ? DET_MAX_SIDE / long : 1;
  const round = (v: number) => Math.max(32, Math.round((v * scale) / 32) * 32);
  return { width: round(w), height: round(h) };
}

/** A quarter turn to the left: the top of a vertical column ends up on the left, as PaddleOCR reads vertical text. */
export function rotateLeft(img: RgbaImage): RgbaImage {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      // (x, y) → (y, w − 1 − x) in an image h wide
      const d = ((w - 1 - x) * h + y) * 4;
      out[d] = data[s]!;
      out[d + 1] = data[s + 1]!;
      out[d + 2] = data[s + 2]!;
      out[d + 3] = data[s + 3]!;
    }
  }
  return { width: h, height: w, data: out };
}

/**
 * A vertical run of small glyphs set upright side by side (MANGA-04): furigana of a kana or two,
 * turned sideways, is hard to read; upright, one after the other, it is plain horizontal text. The run
 * is cut where rows hold no ink, and pieces are joined back while they fit in about one square glyph
 * (こ, ニ and ミ have gaps between their strokes).
 */
export function stackUpright(img: RgbaImage, threshold = 170): RgbaImage {
  const { width: w, height: h, data } = img;
  const inked = (y: number) => {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if ((data[p]! * 77 + data[p + 1]! * 150 + data[p + 2]! * 29) >> 8 < threshold) return true;
    }
    return false;
  };
  const pieces: [number, number][] = [];
  for (let y = 0; y < h; y++) {
    if (!inked(y)) continue;
    const last = pieces.at(-1);
    if (last && last[1] === y) last[1] = y + 1;
    else pieces.push([y, y + 1]);
  }
  const across = (a: number, b: number) => {
    let lo = w;
    let hi = -1;
    for (let y = a; y < b; y++)
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        if ((data[p]! * 77 + data[p + 1]! * 150 + data[p + 2]! * 29) >> 8 < threshold) {
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
      }
    return hi - lo + 1;
  };
  // a small mark (a dakuten above its kana's body, not a stroke across like those of こ) goes with
  // the nearer neighbour
  for (let i = 0; i < pieces.length; i++) {
    const [a, b] = pieces[i]!;
    if (b - a >= w * 0.35 || across(a, b) >= w * 0.5 || pieces.length < 2) continue;
    const before = i > 0 ? a - pieces[i - 1]![1] : Infinity;
    const after = i < pieces.length - 1 ? pieces[i + 1]![0] - b : Infinity;
    if (after < before) pieces[i + 1]![0] = a;
    else pieces[i - 1]![1] = b;
    pieces.splice(i--, 1);
  }
  const cells: [number, number][] = [];
  for (const piece of pieces) {
    const last = cells.at(-1);
    if (last && piece[1] - last[0] <= w * 1.15) last[1] = piece[1];
    else cells.push([...piece]);
  }
  if (cells.length < 1) return img;
  const pad = Math.max(2, Math.round(w * 0.15));
  const cellHeight = Math.max(w, ...cells.map(([a, b]) => b - a));
  const outW = cells.length * (w + pad) + pad;
  const outH = cellHeight + 2 * pad;
  const out = new Uint8ClampedArray(outW * outH * 4).fill(255);
  cells.forEach(([a, b], i) => {
    const left = pad + i * (w + pad);
    const top = pad + Math.floor((cellHeight - (b - a)) / 2);
    for (let y = a; y < b; y++) out.set(data.subarray((y * w) * 4, (y * w + w) * 4), ((top + y - a) * outW + left) * 4);
  });
  return { width: outW, height: outH, data: out };
}

/** W65 (MANGA-22): a small glyph three times in a row, for `readLoneKana`. */
export function threeTimes(img: RgbaImage): RgbaImage {
  const pad = Math.max(3, Math.round(img.width * 0.3));
  const w = 3 * (img.width + pad) + pad;
  const h = img.height + 2 * pad;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let n = 0; n < 3; n++) for (let y = 0; y < img.height; y++) data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((pad + y) * w + pad + n * (img.width + pad)) * 4);
  return { width: w, height: h, data };
}

/** Whether a small mark is a ring (。): light in the middle, with ink on either side of it. */
function lightInside(img: RgbaImage, ink: { from: number; to: number; x0: number; x1: number }, mid: readonly [number, number]): boolean {
  const y = Math.round((ink.from + ink.to) / 2);
  const at = (x: number) => {
    const p = (y * img.width + x) * 4;
    return (img.data[p]! * 77 + img.data[p + 1]! * 150 + img.data[p + 2]! * 29) >> 8;
  };
  if (mid[1] - mid[0] < 4) return false;
  let light = 0;
  for (let x = mid[0] + 1; x < mid[1]; x++) light = Math.max(light, at(x));
  return light - Math.max(at(mid[0]), at(mid[1])) > 60 && light > 150;
}

/** For `glyphCells`: the ink's extent across a crop at each position along it (rows of a column, columns of a line). */
export function inkAcross(img: RgbaImage, vertical: boolean, threshold = 170): (i: number) => [number, number] | undefined {
  const { width: w, height: h, data } = img;
  const dark = (x: number, y: number) => {
    const p = (y * w + x) * 4;
    return (data[p]! * 77 + data[p + 1]! * 150 + data[p + 2]! * 29) >> 8 < threshold;
  };
  return (i) => {
    let lo = -1;
    let hi = -1;
    const across = vertical ? w : h;
    for (let k = 0; k < across; k++) {
      if (vertical ? dark(k, i) : dark(i, k)) {
        if (lo < 0) lo = k;
        hi = k;
      }
    }
    return lo < 0 ? undefined : [lo, hi];
  };
}

/**
 * W59 (MANGA-18): a block as manga-ocr is given it: cut out with a margin around its columns (which
 * may reach past the block's box, grown over a last `！`), and everything but its columns painted
 * white: the neighbouring bubble's last character, the furigana beside the columns and screentone in
 * the margin were read into the text otherwise (`いい。あ`, `笑顔…えがお`, `......`).
 */
export function mocrCrop(page: RgbaImage, block: LayoutBlock, em: number): RgbaImage {
  const lines = block.lines.length ? block.lines : [block];
  const all = lines.reduce<Box>((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }), block);
  const m = Math.max(4, em * 0.3);
  const rect = clampRect({ x: all.x0 - m, y: all.y0 - m, width: width(all) + 2 * m, height: height(all) + 2 * m }, page.width, page.height);
  const cut = crop(page, rect);
  // each column (line) and a little around it, in the crop's pixels
  const across = em * 0.12;
  const along = em * 0.25;
  const keep = lines.map((l) => ({
    x0: Math.floor(l.x0 - rect.x - (block.vertical ? across : along)),
    x1: Math.ceil(l.x1 - rect.x + (block.vertical ? across : along)),
    y0: Math.floor(l.y0 - rect.y - (block.vertical ? along : across)),
    y1: Math.ceil(l.y1 - rect.y + (block.vertical ? along : across)),
  }));
  const { width: w, height: h, data } = cut;
  const kept = (x: number, y: number) => keep.some((k) => x >= k.x0 && x < k.x1 && y >= k.y0 && y < k.y1);
  // When much of the block's ink lies outside its lines, the layout missed columns (or lines): then
  // the whole box is read, as the mask would erase them. Furigana and specks are little ink.
  let ink = 0;
  let outside = 0;
  const bx0 = Math.max(0, Math.floor(block.x0 - rect.x));
  const bx1 = Math.min(w, Math.ceil(block.x1 - rect.x));
  const by0 = Math.max(0, Math.floor(block.y0 - rect.y));
  const by1 = Math.min(h, Math.ceil(block.y1 - rect.y));
  for (let y = by0; y < by1; y++) {
    for (let x = bx0; x < bx1; x++) {
      const p = (y * w + x) * 4;
      if (data[p]! + data[p + 1]! + data[p + 2]! >= 384) continue;
      ink++;
      if (!kept(x, y)) outside++;
    }
  }
  if (ink > 0 && outside > MOCR_MASK_MAX_OUTSIDE * ink) return cut;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (kept(x, y)) continue;
      const p = (y * w + x) * 4;
      data[p] = data[p + 1] = data[p + 2] = 255;
    }
  }
  return cut;
}

/** Share of a block's ink outside its lines past which `mocrCrop` does not mask (columns were missed). */
export const MOCR_MASK_MAX_OUTSIDE = 0.25;

export const quad = (b: Box): MangaQuad => [
  [b.x0, b.y0],
  [b.x1, b.y0],
  [b.x1, b.y1],
  [b.x0, b.y1],
];

const round1 = (v: number) => Math.round(v * 10) / 10;
const roundBox = (b: Box): Box => ({ x0: round1(b.x0), y0: round1(b.y0), x1: round1(b.x1), y1: round1(b.y1) });

function aborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The page was not read: cancelled', 'AbortError');
}

/** Letters or digits in a text (punctuation alone is not a line worth keeping). */
const hasLetters = (text: string) => /[\p{L}\p{N}]/u.test(text);

interface ReadLine {
  read: CtcRead;
  /** Characters with their centres along the line, in page pixels. */
  placed: PlacedChar[];
}

export class MangaPageReader {
  private readonly ort: OrtLike;
  private readonly det: OrtSession;
  private readonly rec: OrtSession;
  private readonly dict: readonly string[];
  /** W59 (MANGA-18): manga-ocr, when downloaded, reads Japanese blocks' text. */
  mocr: MangaOcrRecogniser | undefined;
  /** Milliseconds spent, for measurements. */
  readonly timing = { det: 0, layout: 0, rec: 0, mocr: 0, pages: 0, lines: 0 };

  constructor(ort: OrtLike, det: OrtSession, rec: OrtSession, dict: readonly string[], mocr?: MangaOcrRecogniser) {
    this.ort = ort;
    this.det = det;
    this.rec = rec;
    this.dict = dict;
    this.mocr = mocr;
  }

  static async load(ort: OrtLike, models: MangaModels, sessionOptions: Record<string, unknown> = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }): Promise<MangaPageReader> {
    const det = await ort.InferenceSession.create(models.det, sessionOptions);
    const rec = await ort.InferenceSession.create(models.rec, sessionOptions);
    return new MangaPageReader(ort, det, rec, models.dict);
  }

  /** Text regions on the whole page (page pixels), grown back to the text's size. */
  async regions(page: RgbaImage): Promise<Region[]> {
    const size = pageDetSize(page.width, page.height);
    const input = resize(page, size.width, size.height);
    const t0 = performance.now();
    const out = await this.det.run({ [this.det.inputNames[0]!]: new this.ort.Tensor('float32', detTensorData(input), [1, 3, size.height, size.width]) });
    this.timing.det += performance.now() - t0;
    const map = out[this.det.outputNames[0]!]!;
    const [mh, mw] = map.dims.slice(-2) as [number, number];
    const sx = page.width / mw;
    const sy = page.height / mh;
    return boxesFromMap(map.data as Float32Array, mw, mh, MANGA_DET).map((b) => ({
      x0: Math.max(0, b.x * sx),
      y0: Math.max(0, b.y * sy),
      x1: Math.min(page.width, (b.x + b.width) * sx),
      y1: Math.min(page.height, (b.y + b.height) * sy),
      score: b.score,
    }));
  }

  /**
   * Reads one column or line (`vertical`: turned to the left first, or with `upright` its glyphs set
   * side by side); character centres in page pixels along its axis (not for `upright`).
   */
  async readLine(page: RgbaImage, box: Box, vertical: boolean, em: number, upright = false, kanaEm = 0): Promise<ReadLine> {
    const pad = vertical ? { x: em * 0.06, y: em * 0.12 } : { x: em * 0.12, y: em * 0.06 };
    const rect = clampRect({ x: box.x0 - pad.x, y: box.y0 - pad.y, width: width(box) + 2 * pad.x, height: height(box) + 2 * pad.y }, page.width, page.height);
    if (rect.width < 2 || rect.height < 2) return { read: { text: '', chars: [], score: 0, steps: 0 }, placed: [] };
    const cut = crop(page, rect);
    const img = vertical ? (upright ? stackUpright(cut) : rotateLeft(cut)) : cut;
    const { data, width: inputWidth } = recTensor(img);
    const t0 = performance.now();
    const out = await this.rec.run({ [this.rec.inputNames[0]!]: new this.ort.Tensor('float32', data, [1, 3, REC_HEIGHT, inputWidth]) });
    this.timing.rec += performance.now() - t0;
    this.timing.lines++;
    const probs = out[this.rec.outputNames[0]!]!;
    const [steps, classes] = probs.dims.slice(-2) as [number, number];
    const read = ctcChars(probs.data as Float32Array, steps, classes, this.dict);
    const scaledWidth = Math.min(3200, Math.max(1, Math.ceil((REC_HEIGHT * img.width) / Math.max(1, img.height))));
    const centres = charCentres(read, inputWidth, scaledWidth, img.width);
    // W59: small kana told by the size of their glyph (きょう, not きよう)
    if (kanaEm > 0 && read.chars.length) {
      const cells = glyphCells(vertical ? cut.height : cut.width, inkAcross(cut, vertical), kanaEm);
      const fixed = smallKana(read.chars.map((c, i) => ({ char: c.char, at: upright ? undefined : centres[i] })), cells, kanaEm);
      fixed.forEach((c, i) => (read.chars[i]!.char = c));
      read.text = fixed.join('');
    }
    const start = vertical ? rect.y : rect.x;
    return { read, placed: read.chars.map((c, i) => ({ char: c.char, at: start + centres[i]! })) };
  }

  /**
   * W65 (READ-24): a column turned sideways loses its 、 and 。 and its small っ and ゃ, however sure the
   * reading: where a character's room is left between two that were read and holds ink, that glyph is
   * read upright, three times in a row (as `readLoneKana`), and put back when it is such a mark.
   */
  private async withLostMarks(page: RgbaImage, column: Box, em: number, line: ReadLine): Promise<ReadLine> {
    const lost = holes(line.placed, column.y1, em);
    if (!lost.length) return line;
    const chars = [...line.read.chars];
    const placed = [...line.placed];
    for (const hole of lost.reverse()) {
      const cut = crop(page, clampRect({ x: column.x0 - 1, y: hole.from, width: width(column) + 2, height: hole.to - hole.from }, page.width, page.height));
      const across = inkAcross(cut, true);
      // what stands on its own between the two, not the ends of its neighbours
      const runs: { from: number; to: number; x0: number; x1: number }[] = [];
      for (let y = 0; y < cut.height; y++) {
        const span = across(y);
        if (!span) continue;
        const run = runs.at(-1);
        if (run && run.to >= y - 2) Object.assign(run, { to: y, x0: Math.min(run.x0, span[0]), x1: Math.max(run.x1, span[1]) });
        else runs.push({ from: y, to: y, x0: span[0], x1: span[1] });
      }
      const ink = runs.filter((r) => runs.length === 1 || (r.from > 1 && r.to < cut.height - 2)).sort((p, q) => q.to - q.from - (p.to - p.from))[0];
      if (!ink) continue;
      const [tall, wide] = [ink.to - ink.from + 1, ink.x1 - ink.x0 + 1];
      if (tall < em * 0.1) continue;
      let mark: string | undefined;
      let score = 0.6;
      if (tall <= em * 0.42 && wide <= em * 0.42) {
        // a dot of ink alone: 。 is a ring, 、 is not
        if ((ink.x0 + ink.x1) / 2 < cut.width * 0.5) continue;
        const mid = across(Math.round((ink.from + ink.to) / 2))!;
        mark = lightInside(cut, ink, mid) ? '。' : '、';
      } else {
        const { read } = await this.readRow(threeTimes(cut));
        const text = [...read.text.trim()];
        const most = text.find((c) => text.filter((d) => d === c).length >= 2);
        if (read.score < 0.6 || text.length !== 3 || !most) continue;
        const small = tall <= em * 0.75 && wide <= em * 0.8;
        mark = small ? (SMALL_KANA[most] ?? most) : most;
        score = read.score;
      }
      if (!LOST_MARKS.test(mark)) continue;
      const at = (hole.from + hole.to) / 2;
      const before = chars[Math.max(0, hole.index - 1)]!;
      chars.splice(hole.index, 0, { ...before, char: mark, p: score });
      placed.splice(hole.index, 0, { char: mark, at });
    }
    return { read: { ...line.read, chars, text: chars.map((c) => c.char).join('') }, placed };
  }

  /** W65 (READ-24): a book's long column read in parts of about ten characters, as one line. */
  private async readColumn(page: RgbaImage, line: Box, em: number): Promise<ReadLine> {
    const value = (x: number, y: number) => {
      const p = (Math.min(page.height - 1, y) * page.width + Math.min(page.width - 1, x)) * 4;
      return (page.data[p]! * 77 + page.data[p + 1]! * 150 + page.data[p + 2]! * 29) >> 8;
    };
    const parts: ReadLine[] = [];
    for (const part of cutColumn(line, em * 10, value)) parts.push(await this.withLostMarks(page, part, em, await this.readLine(page, part, true, em, false, em)));
    const chars = parts.reduce((n, p) => n + p.read.chars.length, 0);
    return {
      read: {
        text: parts.map((p) => p.read.text.trim()).join(''),
        chars: parts.flatMap((p) => p.read.chars),
        score: parts.reduce((n, p) => n + p.read.score * p.read.chars.length, 0) / Math.max(1, chars),
        steps: parts.reduce((n, p) => n + p.read.steps, 0),
      },
      placed: parts.flatMap((p) => p.placed),
    };
  }

  private readRow(row: RgbaImage): Promise<ReadLine> {
    return this.readLine(row, { x0: 0, y0: 0, x1: row.width, y1: row.height }, false, 0);
  }

  /**
   * W65 (MANGA-22): one kana alone (い over 行) is too little for the recogniser, which reads lines: it
   * answers nothing, or adds a digit. The same kana three times in a row is a line it reads surely.
   */
  private async readLoneKana(page: RgbaImage, run: Box): Promise<string | undefined> {
    const cut = crop(page, clampRect({ x: run.x0 - 1, y: run.y0 - 1, width: width(run) + 2, height: height(run) + 2 }, page.width, page.height));
    const { read } = await this.readRow(threeTimes(cut));
    const text = [...read.text.trim()];
    return read.score >= 0.7 && text.length === 3 && text.every((c) => c === text[0]) && isReading(text[0]!) ? text[0] : undefined;
  }

  async read(page: RgbaImage, options: MangaReadOptions): Promise<MangaPageText> {
    const { signal } = options;
    aborted(signal);
    this.timing.pages++;
    const regions = await this.regions(page);
    aborted(signal);
    const t0 = performance.now();
    const ink = inkMap(page);
    // W65 (OCR-08, READ-24): a page of text or a screenshot has a layout of its own
    const layout = options.document ? layoutText(regions, page, { lang: options.lang }) : layoutPage(regions, ink, { lang: options.lang, leftToRight: options.leftToRight });
    this.timing.layout += performance.now() - t0;
    const blocks: { block: MangaBlock; em: number; chars: number; layout: LayoutBlock }[] = [];
    for (const lb of layout) {
      aborted(signal);
      const lines: string[] = [];
      const coords: MangaQuad[] = [];
      const scores: number[] = [];
      const kept: (ReadLine | undefined)[] = [];
      const kana = hasFurigana(options.lang) && !options.document;
      for (const line of lb.lines) {
        const r = options.document && lb.vertical ? await this.readColumn(page, line, lb.em) : await this.readLine(page, line, lb.vertical, lb.em, false, kana ? lb.em : 0);
        const text = r.read.text.trim();
        if (!text || r.read.score < MIN_LINE_SCORE) {
          kept.push(undefined);
          continue;
        }
        kept.push(r);
        lines.push(text);
        coords.push(quad(roundBox(line)));
        scores.push(r.read.score * [...text].length);
      }
      if (!lines.length || !lines.some(hasLetters)) continue;
      // furigana: read each run and give it to the characters beside it
      const ruby: MangaRuby[] = [];
      for (const run of lb.ruby) {
        const of = run.of ?? -1;
        const target = kept[of];
        if (!target) continue;
        aborted(signal);
        // read turned sideways, as columns are; when that is no reading (a kana or two alone turned
        // sideways reads as digits or letters), upright glyph by glyph
        // (small kana are not told by size here: furigana glyphs are too small to measure, W59 found;
        // the manga page matches such readings to the dictionary's, lib/manga/kana.ts)
        let r = await this.readLine(page, run, lb.vertical, lb.em * 0.5);
        const good = (x: ReadLine) => x.read.score >= MIN_LINE_SCORE && isReading(x.read.text.trim());
        // (W65: also when the turned reading is unsure: きよう 0.69 is きょう 1.00 upright)
        if (lb.vertical && (!good(r) || r.read.score < 0.9)) {
          const upright = await this.readLine(page, run, true, lb.em * 0.5, true);
          if (good(upright) && (!good(r) || upright.read.score > r.read.score)) r = upright;
        }
        const lone = !good(r) && width(run) <= 0.75 * lb.em && height(run) <= 0.75 * lb.em ? await this.readLoneKana(page, run) : undefined;
        const reading = lone ?? r.read.text.trim();
        if (!lone && !good(r)) continue;
        const span = rubySpan(target.placed, lb.vertical ? run.y0 : run.x0, lb.vertical ? run.y1 : run.x1, lb.em);
        if (!span) continue;
        // `line` counts only the lines kept
        const line = kept.slice(0, of).filter(Boolean).length;
        addRuby(ruby, { line, start: span.start, end: span.end, reading });
      }
      const chars = lines.reduce((n, l) => n + [...l].length, 0);
      const confidence = Math.round((scores.reduce((a, b) => a + b, 0) / Math.max(1, chars)) * 1000) / 1000;
      const box = roundBox(lb);
      blocks.push({
        block: { box: [box.x0, box.y0, box.x1, box.y1], vertical: lb.vertical, fontSize: Math.round(lb.em), linesCoords: coords, lines, ...(ruby.length && { ruby }), confidence },
        em: lb.em,
        chars,
        layout: lb,
      });
    }
    const kept = options.document ? blocks.map((b) => ({ ...b, side: false })) : markSideText(blocks, ink);
    const shown = kept.filter((b) => options.sideText || !b.side);
    const mocr = this.mocr && hasFurigana(options.lang) && !options.document ? this.mocr : undefined;
    // sound effects and side notes keep PaddleOCR's reading (they stay unsure; a page reads faster)
    const forMocr = shown.filter((b) => b.chars <= MOCR_MAX_CHARS && !b.side);
    if (mocr && forMocr.length) await this.readWithMocr(mocr, page, forMocr, signal);
    return {
      width: page.width,
      height: page.height,
      blocks: shown.map((b) => (b.side ? { ...b.block, side: true } : b.block)),
      ...(options.sideText && { sideText: true }),
      source: 'ocr',
      engine: mocr ? MANGA_ENGINE_MOCR : MANGA_ENGINE,
      at: Date.now(),
    };
  }

  /**
   * MANGA-18: each block cut out of the page (with a little margin) and read by manga-ocr; its text
   * replaces PaddleOCR's, cut back into the block's columns by aligning the two readings, with the
   * furigana moved along.
   */
  private async readWithMocr(mocr: MangaOcrRecogniser, page: RgbaImage, blocks: readonly { block: MangaBlock; em: number; chars: number; layout: LayoutBlock }[], signal?: AbortSignal): Promise<void> {
    const t0 = performance.now();
    const crops = blocks.map(({ layout, em }) => mocrCrop(page, layout, em));
    const reads = await mocr.read(crops, signal, blocks.map((b) => mocrLimit(b.chars)));
    for (const [i, { block }] of blocks.entries()) {
      const read = reads[i];
      if (!read || !useMocrText(block.lines, read.text)) continue;
      const split = splitIntoLines(block.lines, read.text, block.ruby ?? []);
      if (!split.lines.length) continue;
      block.lines = split.lines;
      block.linesCoords = split.kept.map((k) => block.linesCoords[k]!);
      if (split.ruby.length) block.ruby = split.ruby;
      else delete block.ruby;
      // a sound effect or side note keeps its low confidence
      block.confidence = Math.min(block.confidence ?? 1, Math.round(read.score * 1000) / 1000);
    }
    this.timing.mocr += performance.now() - t0;
  }

  async release(): Promise<void> {
    await this.det.release?.();
    await this.rec.release?.();
    await this.mocr?.release();
  }
}

/**
 * MANGA-12: sound effects (lettering far larger than the page's dialogue) and small side text over
 * the art (smaller than the dialogue, with drawing around it rather than a bubble's white) are kept
 * apart with a low confidence. The page's dialogue size is the median character size of its blocks,
 * weighted by their characters.
 */
export function markSideText<T extends { block: MangaBlock; em: number; chars: number; layout: Box }>(blocks: readonly T[], ink: InkMap): (T & { side: boolean })[] {
  const sizes = blocks.flatMap((b) => Array<number>(Math.min(b.chars, 40)).fill(b.em)).sort((a, b) => a - b);
  const dialogue = sizes.length ? sizes[(sizes.length - 1) >> 1]! : 0;
  return blocks.map((b) => {
    let side = false;
    if (dialogue && blocks.length > 1) {
      if (b.em >= 1.8 * dialogue) side = true;
      else if (b.em <= 0.72 * dialogue && !b.block.ruby?.length) {
        // over the art: the ring around the block holds drawing
        const m = b.em * 0.6;
        const outer = { x0: b.layout.x0 - m, y0: b.layout.y0 - m, x1: b.layout.x1 + m, y1: b.layout.y1 + m };
        const ring = (width(outer) * height(outer) - width(b.layout) * height(b.layout)) || 1;
        side = (inkIn(ink, outer) - inkIn(ink, b.layout)) / ring > 0.04;
      }
    }
    if (side) b.block.confidence = Math.min(b.block.confidence ?? 1, SIDE_TEXT_CONFIDENCE);
    return { ...b, side };
  });
}
