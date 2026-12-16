/**
 * PaddleOCR (PP-OCRv5 / PP-OCRv6) on ONNX Runtime Web: a text detector finds the lines in the subtitle
 * band, a recogniser reads each line (CTC). Pre- and post-processing follow PaddleOCR's own
 * (`DetResizeForTest`, `NormalizeImage`, `DBPostProcess`, `RecResizeImg`, `CTCLabelDecode`), simplified
 * for subtitles: lines are horizontal, so boxes are upright rectangles.
 *
 * ONNX Runtime is injected (`OrtLike`), as in lib/tts/runtime.ts, so this runs in an offscreen
 * document, a background page, or Node.
 */
import { clampRect, crop, resize } from './image.ts';
import type { OcrEngine, OcrLine, Rect, RgbaImage } from './types.ts';

/** W38: an unsure box read this confidently (just under `minLineScore`), as two characters or more, may be text in a box drawn badly. */
const NEAR_SCORE = 0.45;

export interface OrtTensor {
  data: unknown;
  dims: readonly number[];
}

export interface OrtSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>;
  release?(): Promise<void>;
}

export interface OrtLike {
  InferenceSession: { create(model: Uint8Array, options?: Record<string, unknown>): Promise<OrtSession> };
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => unknown;
}

/**
 * Reads the recogniser's alphabet from its `inference.yml` (`PostProcess.character_dict`). PaddleOCR
 * writes it as a YAML list of plain or single-quoted scalars, one character each; we read just that.
 */
export function parseCharacterDict(yml: string): string[] {
  const lines = yml.split(/\r?\n/u);
  const start = lines.findIndex((l) => /^\s*character_dict:\s*$/u.test(l));
  if (start < 0) throw new Error('no character_dict in the recogniser config');
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^\s*- (.*)$/u.exec(lines[i]!);
    if (!m) {
      if (/^\s*-\s*$/u.test(lines[i]!)) continue;
      break;
    }
    let v = m[1]!;
    if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1).replace(/''/gu, "'");
    else if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) v = JSON.parse(v) as string;
    out.push(v);
  }
  if (!out.length) throw new Error('empty character_dict');
  return out;
}

export interface DetOptions {
  /** Longest side the band is scaled to before detection (multiple of 32). */
  maxSide?: number;
  /** Probability above which a pixel is text (PP-OCRv6 det: 0.2, v5: 0.3). */
  thresh?: number;
  /** Mean probability a box needs to be kept. */
  boxThresh?: number;
  /** How far boxes grow beyond the shrunk text kernel the model predicts. */
  unclipRatio?: number;
}

const DET_DEFAULTS: Required<DetOptions> = { maxSide: 960, thresh: 0.3, boxThresh: 0.6, unclipRatio: 1.5 };

/** Detection input: BGR, ImageNet mean and deviation applied in that channel order, as PaddleOCR does. */
export function detTensorData(img: RgbaImage): Float32Array {
  const { width, height, data } = img;
  const plane = width * height;
  const out = new Float32Array(plane * 3);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  for (let i = 0, p = 0; i < plane; i++, p += 4) {
    // channel 0 = blue, 1 = green, 2 = red
    out[i] = (data[p + 2]! / 255 - mean[0]!) / std[0]!;
    out[plane + i] = (data[p + 1]! / 255 - mean[1]!) / std[1]!;
    out[2 * plane + i] = (data[p]! / 255 - mean[2]!) / std[2]!;
  }
  return out;
}

/** Size the detector sees: within `maxSide`, both sides multiples of 32. */
export function detSize(width: number, height: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const round = (v: number) => Math.max(32, Math.round((v * scale) / 32) * 32);
  return { width: round(width), height: round(height) };
}

/**
 * Boxes from the detector's probability map: connected regions above `thresh` (8-neighbour), kept when
 * their mean probability reaches `boxThresh`, grown by PaddleOCR's unclip distance (area × ratio / perimeter).
 * Coordinates are in map pixels.
 */
export function boxesFromMap(prob: Float32Array, width: number, height: number, options: DetOptions = {}): (Rect & { score: number })[] {
  const o = { ...DET_DEFAULTS, ...options };
  const seen = new Uint8Array(width * height);
  const boxes: (Rect & { score: number })[] = [];
  const stack: number[] = [];
  for (let start = 0; start < prob.length; start++) {
    if (seen[start] || prob[start]! <= o.thresh) continue;
    let x0 = width;
    let y0 = height;
    let x1 = -1;
    let y1 = -1;
    let sum = 0;
    let n = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      sum += prob[i]!;
      n++;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const j = yy * width + xx;
          if (!seen[j] && prob[j]! > o.thresh) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    if (Math.min(w, h) < 3) continue;
    const score = sum / n;
    if (score < o.boxThresh) continue;
    const d = (w * h * o.unclipRatio) / (2 * (w + h));
    boxes.push({ x: x0 - d, y: y0 - d, width: w + 2 * d, height: h + 2 * d, score });
  }
  return boxes;
}

/**
 * Joins boxes that sit on the same line (they overlap vertically by half the smaller height and the
 * gap between them is under 1.5 line heights), then orders lines top to bottom.
 */
export function groupLines<T extends Rect>(boxes: readonly T[]): Rect[] {
  const sorted = [...boxes].sort((a, b) => a.x - b.x);
  const lines: Rect[] = [];
  for (const b of sorted) {
    const line = lines.find((l) => {
      const overlap = Math.min(l.y + l.height, b.y + b.height) - Math.max(l.y, b.y);
      const gap = b.x - (l.x + l.width);
      return overlap >= 0.5 * Math.min(l.height, b.height) && gap < 1.5 * Math.max(l.height, b.height);
    });
    if (line) {
      const right = Math.max(line.x + line.width, b.x + b.width);
      const bottom = Math.max(line.y + line.height, b.y + b.height);
      line.x = Math.min(line.x, b.x);
      line.y = Math.min(line.y, b.y);
      line.width = right - line.x;
      line.height = bottom - line.y;
    } else {
      lines.push({ x: b.x, y: b.y, width: b.width, height: b.height });
    }
  }
  return lines.sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2));
}

/** W40: a line's box widened by `padX` and heightened by `padY` (shares of its height), kept inside the band. */
export function padBox(box: Rect, padX: number, padY: number, band: { width: number; height: number }): Rect {
  if (!padX && !padY) return box;
  const dx = box.height * padX;
  const dy = box.height * padY;
  return clampRect({ x: box.x - dx, y: box.y - dy, width: box.width + 2 * dx, height: box.height + 2 * dy }, band.width, band.height);
}

export const REC_HEIGHT = 48;
const REC_MIN_WIDTH = 320;
const REC_MAX_WIDTH = 3200;

/** Recogniser input: height 48, width by aspect, (v/255 − 0.5) / 0.5, BGR; padded right with zeros. */
export function recTensor(line: RgbaImage): { data: Float32Array; width: number } {
  const scaledWidth = Math.min(REC_MAX_WIDTH, Math.max(1, Math.ceil((REC_HEIGHT * line.width) / Math.max(1, line.height))));
  const width = Math.max(REC_MIN_WIDTH, scaledWidth);
  const img = resize(line, scaledWidth, REC_HEIGHT);
  const plane = width * REC_HEIGHT;
  const out = new Float32Array(plane * 3);
  for (let y = 0; y < REC_HEIGHT; y++) {
    for (let x = 0; x < scaledWidth; x++) {
      const p = (y * scaledWidth + x) * 4;
      const i = y * width + x;
      out[i] = img.data[p + 2]! / 127.5 - 1;
      out[plane + i] = img.data[p + 1]! / 127.5 - 1;
      out[2 * plane + i] = img.data[p]! / 127.5 - 1;
    }
  }
  return { data: out, width };
}

/**
 * W42: a word gap the recogniser saw but scored just under "nothing here": in the steps between two
 * letters, the space class reached this probability while the blank won. On the German fixture
 * (Noto Sans CJK's narrow Latin spaces, 36 px lines) the lost gaps scored 0.33–0.45 and the steps
 * inside words under 0.02 (docs/burned-in-subtitles.md section 9).
 */
export const SOFT_SPACE = 0.2;

/** Scripts written without spaces between words, and their punctuation (、。「」, full-width forms): no space is guessed next to them. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303f\u30fc\uff00-\uffef]/u;

/**
 * Greedy CTC decoding: best class per step, repeats collapsed, blanks (class 0) dropped. Class k is
 * `dict[k − 1]`; the class after the dictionary is a space. Score: mean probability of the kept steps.
 *
 * W42: a space is also kept where blanks won between two characters but the space class reached
 * `softSpace` in one of those steps (a narrow word gap), unless a character next to it is of a script
 * written without spaces (Chinese, Japanese, Thai…). 0 turns this off.
 */
export function ctcDecode(probs: Float32Array, steps: number, classes: number, dict: readonly string[], softSpace = SOFT_SPACE): { text: string; score: number } {
  let text = '';
  let sum = 0;
  let n = 0;
  let previous = -1;
  const spaceClass = classes === dict.length + 2 ? dict.length + 1 : -1;
  // The space class's best probability in the blank steps since the last character kept.
  let gapSpace = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0;
    let bestP = -Infinity;
    const base = t * classes;
    for (let c = 0; c < classes; c++) {
      const p = probs[base + c]!;
      if (p > bestP) {
        bestP = p;
        best = c;
      }
    }
    if (best === 0) {
      if (spaceClass > 0) gapSpace = Math.max(gapSpace, probs[base + spaceClass]!);
    } else if (best !== previous) {
      const char = best - 1 < dict.length ? dict[best - 1]! : ' ';
      if (softSpace > 0 && gapSpace >= softSpace && char !== ' ' && text && !text.endsWith(' ') && !UNSPACED.test(char) && !UNSPACED.test(text.at(-1)!)) text += ' ';
      text += char;
      sum += bestP;
      n++;
      gapSpace = 0;
    } else gapSpace = 0;
    previous = best;
  }
  return { text: text.trim(), score: n ? sum / n : 0 };
}

export interface PaddleModels {
  det: Uint8Array;
  rec: Uint8Array;
  /** The recogniser's alphabet (`parseCharacterDict` of its inference.yml). */
  dict: readonly string[];
}

export interface PaddleOptions extends DetOptions {
  /** Lines the recogniser is less sure of than this are dropped (reads of background clutter). */
  minLineScore?: number;
  /** Lines shorter than this share of the band's height are ignored (specks). */
  minLineHeight?: number;
  /**
   * W40: each line's box is widened by this share of its height on both sides before it is read. The
   * detector's box often stops short of a thin first or last stroke (一, ～, ？), most on small or
   * pale-backed text; 0.5 measured best (Bilibili 360p: 7.6 → 4.6 % character errors, no loss
   * elsewhere; docs/burned-in-subtitles.md section 9).
   */
  padX?: number;
  /** W40: and made taller by this share of its height, above and below. */
  padY?: number;
  /** W42: a word gap the recogniser nearly read as a space counts as one from this probability (`ctcDecode`; 0: off). */
  softSpace?: number;
  /**
   * W42: boxes given to `recognizeBoxes` (from the text mask) are made taller by this share of their
   * height, above and below, before they are read. The mask's boxes hug the letters; a little more
   * height means a narrower input for the recogniser (it scales each line to 48 pixels high), so
   * every read is 16–19 % faster, and Chinese and Japanese are read slightly better (accuracy set:
   * 2.89 → 2.52 % and 11.16 → 10.29 % character errors; German 1.21 → 1.24 %; docs/burned-in-subtitles.md section 9).
   */
  boxPadY?: number;
}

export class PaddleOcr implements OcrEngine {
  private readonly ort: OrtLike;
  private readonly det: OrtSession;
  private readonly rec: OrtSession;
  private readonly dict: readonly string[];
  private readonly options: Required<PaddleOptions>;
  /** Milliseconds spent, for measurements. */
  readonly timing = { det: 0, rec: 0, runs: 0, lines: 0 };

  private constructor(ort: OrtLike, det: OrtSession, rec: OrtSession, dict: readonly string[], options: PaddleOptions) {
    this.ort = ort;
    this.det = det;
    this.rec = rec;
    this.dict = dict;
    this.options = { ...DET_DEFAULTS, minLineScore: 0.5, minLineHeight: 0.08, padX: 0.5, padY: 0, softSpace: SOFT_SPACE, boxPadY: 0.1, ...options };
  }

  static async load(ort: OrtLike, models: PaddleModels, options: PaddleOptions = {}): Promise<PaddleOcr> {
    const sessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const det = await ort.InferenceSession.create(models.det, sessionOptions);
    const rec = await ort.InferenceSession.create(models.rec, sessionOptions);
    return new PaddleOcr(ort, det, rec, models.dict, options);
  }

  /** Text lines in the band, top to bottom. */
  async detect(band: RgbaImage): Promise<Rect[]> {
    const size = detSize(band.width, band.height, this.options.maxSide);
    const input = resize(band, size.width, size.height);
    const t0 = performance.now();
    const out = await this.det.run({ [this.det.inputNames[0]!]: new this.ort.Tensor('float32', detTensorData(input), [1, 3, size.height, size.width]) });
    this.timing.det += performance.now() - t0;
    const map = out[this.det.outputNames[0]!]!;
    const [mh, mw] = map.dims.slice(-2) as [number, number];
    const sx = band.width / mw;
    const sy = band.height / mh;
    const boxes = boxesFromMap(map.data as Float32Array, mw, mh, this.options).map((b) =>
      clampRect({ x: b.x * sx, y: b.y * sy, width: b.width * sx, height: b.height * sy }, band.width, band.height),
    );
    return groupLines(boxes).filter((l) => l.height >= this.options.minLineHeight * band.height && l.width >= l.height * 0.5);
  }

  /** Reads one cut-out line. */
  async read(line: RgbaImage): Promise<{ text: string; score: number }> {
    const { data, width } = recTensor(line);
    const t0 = performance.now();
    const out = await this.rec.run({ [this.rec.inputNames[0]!]: new this.ort.Tensor('float32', data, [1, 3, REC_HEIGHT, width]) });
    this.timing.rec += performance.now() - t0;
    const probs = out[this.rec.outputNames[0]!]!;
    const [steps, classes] = probs.dims.slice(-2) as [number, number];
    return ctcDecode(probs.data as Float32Array, steps, classes, this.dict, this.options.softSpace);
  }

  async recognize(band: RgbaImage): Promise<OcrLine[]> {
    this.timing.runs++;
    const lines: OcrLine[] = [];
    for (const box of await this.detect(band)) {
      const { text, score } = await this.read(crop(band, padBox(box, this.options.padX, this.options.padY, band)));
      this.timing.lines++;
      if (text && score >= this.options.minLineScore) lines.push({ text, score, box });
    }
    return lines;
  }

  /**
   * W38: reads lines whose boxes are already known (from the text mask, layout.ts) without running
   * the detector. A line read with less confidence than `minLineScore`, or as nothing, counts as
   * `unsure`: the caller may then run `recognize` (detector first) instead. `near` counts the unsure
   * ones that still read as two characters or more with some confidence (text in a box drawn badly),
   * as opposed to scenery read as a stray letter or nothing.
   */
  async recognizeBoxes(band: RgbaImage, boxes: readonly Rect[]): Promise<{ lines: OcrLine[]; unsure: number; near: number }> {
    this.timing.runs++;
    const lines: OcrLine[] = [];
    let unsure = 0;
    let near = 0;
    for (const raw of boxes) {
      const box = clampRect(raw, band.width, band.height);
      if (box.width < 4 || box.height < 4) continue;
      // Read a little taller than the box (`boxPadY`); the line keeps the box it was given.
      const { text, score } = await this.read(crop(band, padBox(box, 0, this.options.boxPadY, band)));
      this.timing.lines++;
      if (text && score >= this.options.minLineScore) lines.push({ text, score, box });
      else {
        unsure++;
        if ([...text.trim()].length >= 2 && score >= NEAR_SCORE) near++;
      }
    }
    return { lines, unsure, near };
  }

  async release(): Promise<void> {
    await this.det.release?.();
    await this.rec.release?.();
  }
}
