/**
 * manga-ocr (MANGA-18): Maciej Budyś's (kha-white) recogniser for Japanese manga, Apache-2.0, trained
 * on Manga109-s and CC-100. A ViT encoder looks at one bubble cut out of the page (224 × 224, grey)
 * and a BERT decoder writes its text one character at a time. It reads the bubble's main text only
 * (furigana left out, as it was trained), vertical or horizontal, and reads Japanese far better than
 * the general recogniser (docs/manga-ocr.md, section 5).
 *
 * The page reader (reader.ts) keeps finding the blocks, columns and furigana with PaddleOCR and its
 * own layout; for Japanese, when this optional download is installed, each block's text is read again
 * by manga-ocr and cut back into the columns found, by aligning it with PaddleOCR's own reading of
 * them (`splitIntoLines`). Furigana spans follow the alignment.
 *
 * Export: onnx-community's ONNX conversion (encoder and decoder, no past key values), the vocabulary
 * from kha-white's repository. Which quantisation is used is measured (docs/manga-ocr.md, section 9):
 * catalog.ts. Decoding is greedy (the original uses a beam of 4; greedy read the benchmark's bubbles
 * at 0.1 % CER), batched over the blocks of a page.
 *
 * ONNX Runtime is injected, so this runs in the manga page's worker and in Node.
 */
import type { OrtSession } from '../paddle.ts';
import type { RgbaImage } from '../types.ts';

/** The encoder's input side (pixels). */
export const MOCR_SIZE = 224;
/** Special tokens of the vocabulary (BERT's: [PAD] 0, [UNK] 1, [CLS] 2, [SEP] 3, [MASK] 4). */
export const MOCR_PAD = 0;
export const MOCR_START = 2;
export const MOCR_END = 3;
/** Longest text read from one block, in tokens (one token is one character). */
export const MOCR_MAX_TOKENS = 160;
/** Blocks given to the models at once. One at a time measured fastest on one thread (1.2 s a block against 1.7 s in fours: docs/manga-ocr.md); larger batches stay possible for a machine with threads. */
export const MOCR_BATCH = 1;

/** The most characters read from a block PaddleOCR read `chars` characters from. */
export const mocrLimit = (chars: number): number => Math.min(MOCR_MAX_TOKENS, Math.ceil(chars * 1.5) + 8);

/** ONNX Runtime as this file needs it: float and int64 tensors. */
export interface MocrOrt {
  InferenceSession: { create(model: Uint8Array, options?: Record<string, unknown>): Promise<OrtSession> };
  Tensor: new (type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: readonly number[]) => unknown;
}

export interface MocrModels {
  encoder: Uint8Array;
  decoder: Uint8Array;
  /** vocab.txt: one token per line, the line number is its id. */
  vocab: readonly string[];
}

/** One block as manga-ocr read it. */
export interface MocrRead {
  text: string;
  /** Mean probability of the characters written (0 when none). */
  score: number;
}

/** The vocabulary file: one token per line (the line's number is the token's id). */
export function parseVocab(text: string): string[] {
  const lines = text.split(/\r?\n/u);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/**
 * The resampling weights of one axis, as PIL's bilinear resize computes them: a triangle filter
 * stretched by the scale when shrinking, so every source pixel counts (ViTImageProcessor resizes with
 * PIL, `resample=2`). `[first source pixel, weights]` per output pixel.
 */
export function resampleWeights(inSize: number, outSize: number): { start: number; weights: Float32Array }[] {
  const scale = inSize / outSize;
  const support = Math.max(1, scale);
  const out: { start: number; weights: Float32Array }[] = [];
  for (let o = 0; o < outSize; o++) {
    const centre = (o + 0.5) * scale;
    const lo = Math.max(0, Math.floor(centre - support));
    const hi = Math.min(inSize, Math.ceil(centre + support));
    const weights = new Float32Array(Math.max(1, hi - lo));
    let sum = 0;
    for (let i = lo; i < hi; i++) {
      const w = Math.max(0, 1 - Math.abs((i + 0.5 - centre) / support));
      weights[i - lo] = w;
      sum += w;
    }
    if (sum > 0) for (let k = 0; k < weights.length; k++) weights[k]! /= sum;
    else weights[0] = 1;
    out.push({ start: hi > lo ? lo : Math.min(inSize - 1, lo), weights });
  }
  return out;
}

/**
 * A block's picture as the encoder takes it: grey (PIL's `convert('L')`: 299/587/114), scaled to
 * 224 × 224 without keeping its shape (as manga-ocr's processor does), the same grey in all three
 * channels, scaled to −1…1. Written into `into` at `offset` (one image is 3 × 224 × 224 floats).
 */
export function mocrPixels(img: RgbaImage, into = new Float32Array(3 * MOCR_SIZE * MOCR_SIZE), offset = 0): Float32Array {
  const { width: w, height: h, data } = img;
  const grey = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) grey[i] = (data[p]! * 299 + data[p + 1]! * 587 + data[p + 2]! * 114) / 1000;
  const S = MOCR_SIZE;
  // across first (h rows of S), then down (S rows of S)
  const xs = resampleWeights(w, S);
  const ys = resampleWeights(h, S);
  const across = new Float32Array(h * S);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < S; x++) {
      const { start, weights } = xs[x]!;
      let v = 0;
      for (let k = 0; k < weights.length; k++) v += grey[row + start + k]! * weights[k]!;
      across[y * S + x] = v;
    }
  }
  const plane = S * S;
  for (let y = 0; y < S; y++) {
    const { start, weights } = ys[y]!;
    for (let x = 0; x < S; x++) {
      let v = 0;
      for (let k = 0; k < weights.length; k++) v += across[(start + k) * S + x]! * weights[k]!;
      // PIL rounds to whole grey levels; then rescale (1/255) and normalise (mean 0.5, std 0.5)
      const value = (Math.min(255, Math.max(0, Math.round(v))) / 255 - 0.5) / 0.5;
      const i = offset + y * S + x;
      into[i] = value;
      into[i + plane] = value;
      into[i + 2 * plane] = value;
    }
  }
  return into;
}

const FULL_WIDTH_OFFSET = 0xfee0;

/**
 * manga-ocr's own clean-up of what it wrote (`post_process`): no spaces; runs of dots (`…`, `・・・`,
 * `...`) kept as dots; ASCII and digits as full-width characters (jaconv `h2z`). One change: three
 * dots are written `…`, as manga is lettered, not `．．．`.
 */
export function mocrPostProcess(text: string): string {
  let s = text.replace(/\s+/gu, '').replace(/…/gu, '...');
  s = s.replace(/[・.]{2,}/gu, (m) => '.'.repeat(m.length));
  // half-width katakana to full width (NFKC does just that for this block)
  s = s.replace(/[｡-ﾟ]+/gu, (m) => m.normalize('NFKC'));
  s = s.replace(/\.{2,}/gu, (m) => (m.length % 3 === 0 ? '…'.repeat(m.length / 3) : '．'.repeat(m.length)));
  return s.replace(/[!-~]/gu, (c) => String.fromCharCode(c.charCodeAt(0) + FULL_WIDTH_OFFSET));
}

/** The text of a list of token ids: special tokens (`[…]`) left out, BERT's `##` taken off, cleaned. */
export function decodeTokens(ids: readonly number[], vocab: readonly string[]): string {
  let text = '';
  for (const id of ids) {
    const token = vocab[id];
    if (token === undefined || /^\[[A-Z]+\]$/u.test(token)) continue;
    text += token.startsWith('##') ? token.slice(2) : token;
  }
  return mocrPostProcess(text);
}

/** The best token of one row of logits (the next character) and its probability. */
export function bestToken(logits: Float32Array, from: number, size: number): { id: number; p: number } {
  let best = 0;
  let max = -Infinity;
  for (let v = 0; v < size; v++) {
    const x = logits[from + v]!;
    if (x > max) {
      max = x;
      best = v;
    }
  }
  let sum = 0;
  for (let v = 0; v < size; v++) sum += Math.exp(logits[from + v]! - max);
  return { id: best, p: 1 / sum };
}

function aborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The page was not read: cancelled', 'AbortError');
}

export class MangaOcrRecogniser {
  /** Milliseconds spent, for measurements. */
  readonly timing = { encoder: 0, decoder: 0, blocks: 0, steps: 0 };

  private readonly ort: MocrOrt;
  private readonly encoder: OrtSession;
  private readonly decoder: OrtSession;
  private readonly vocab: readonly string[];
  private readonly batch: number;

  // (fields written out: the benchmark runs this file in Node, which strips types but not parameter properties)
  constructor(ort: MocrOrt, encoder: OrtSession, decoder: OrtSession, vocab: readonly string[], batch = MOCR_BATCH) {
    this.ort = ort;
    this.encoder = encoder;
    this.decoder = decoder;
    this.vocab = vocab;
    this.batch = batch;
  }

  static async load(ort: MocrOrt, models: MocrModels, sessionOptions: Record<string, unknown> = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }, batch = MOCR_BATCH): Promise<MangaOcrRecogniser> {
    const encoder = await ort.InferenceSession.create(models.encoder, sessionOptions);
    const decoder = await ort.InferenceSession.create(models.decoder, sessionOptions);
    return new MangaOcrRecogniser(ort, encoder, decoder, models.vocab, batch);
  }

  /**
   * Reads each picture (one block cut out of the page), a few at a time. `limits` caps each one's
   * length in characters (the page reader gives about one and a half times what PaddleOCR read
   * there): without it a block the model cannot read may run on to `MOCR_MAX_TOKENS`, and each step
   * reads the whole text again (no cache), which took one page 94 s (W59).
   */
  async read(images: readonly RgbaImage[], signal?: AbortSignal, limits?: readonly number[]): Promise<MocrRead[]> {
    const out: MocrRead[] = [];
    for (let i = 0; i < images.length; i += this.batch) {
      aborted(signal);
      out.push(...(await this.readBatch(images.slice(i, i + this.batch), signal, limits?.slice(i, i + this.batch))));
    }
    return out;
  }

  private async readBatch(images: readonly RgbaImage[], signal?: AbortSignal, limits?: readonly number[]): Promise<MocrRead[]> {
    const n = images.length;
    if (!n) return [];
    const plane = 3 * MOCR_SIZE * MOCR_SIZE;
    const pixels = new Float32Array(n * plane);
    images.forEach((img, i) => mocrPixels(img, pixels, i * plane));
    let t0 = performance.now();
    const encoded = await this.encoder.run({ [this.encoder.inputNames[0] ?? 'pixel_values']: new this.ort.Tensor('float32', pixels, [n, 3, MOCR_SIZE, MOCR_SIZE]) });
    this.timing.encoder += performance.now() - t0;
    const hidden = encoded[this.encoder.outputNames[0] ?? 'last_hidden_state']!;
    const hiddenData = hidden.data as Float32Array;
    const perImage = hiddenData.length / n;
    const ids: number[][] = images.map(() => [MOCR_START]);
    const probs: number[][] = images.map(() => []);
    const done = images.map(() => false);
    const idsName = this.decoder.inputNames.find((name) => name.includes('input_ids')) ?? 'input_ids';
    const hiddenName = this.decoder.inputNames.find((name) => name.includes('encoder_hidden_states')) ?? 'encoder_hidden_states';
    // Only the blocks still being read go to the decoder: one that ended early costs nothing more.
    let active: number[] = [];
    let hiddenTensor: unknown;
    t0 = performance.now();
    for (let step = 0; step < MOCR_MAX_TOKENS; step++) {
      aborted(signal);
      const now = images.map((_, i) => i).filter((i) => !done[i]);
      if (!now.length) break;
      if (now.length !== active.length) {
        active = now;
        const rows = new Float32Array(active.length * perImage);
        active.forEach((i, k) => rows.set(hiddenData.subarray(i * perImage, (i + 1) * perImage), k * perImage));
        hiddenTensor = new this.ort.Tensor('float32', rows, [active.length, ...hidden.dims.slice(1)]);
      }
      const length = step + 1;
      const flat = new BigInt64Array(active.length * length);
      active.forEach((i, k) => {
        for (let j = 0; j < length; j++) flat[k * length + j] = BigInt(ids[i]![j]!);
      });
      const out = await this.decoder.run({ [idsName]: new this.ort.Tensor('int64', flat, [active.length, length]), [hiddenName]: hiddenTensor });
      const logits = out[this.decoder.outputNames[0] ?? 'logits']!;
      const vocabSize = logits.dims.at(-1)!;
      const data = logits.data as Float32Array;
      this.timing.steps++;
      active.forEach((i, k) => {
        const { id, p } = bestToken(data, (k * length + length - 1) * vocabSize, vocabSize);
        ids[i]!.push(id);
        if (id === MOCR_END) done[i] = true;
        else {
          probs[i]!.push(p);
          // longer than the block can hold: stop (the text so far is kept)
          if (limits?.[i] !== undefined && probs[i]!.length >= limits[i]!) done[i] = true;
        }
      });
    }
    this.timing.decoder += performance.now() - t0;
    this.timing.blocks += n;
    return ids.map((row, i) => {
      const end = row.indexOf(MOCR_END);
      const text = decodeTokens(row.slice(1, end < 0 ? undefined : end), this.vocab);
      const p = probs[i]!;
      return { text, score: p.length ? p.reduce((a, b) => a + b, 0) / p.length : 0 };
    });
  }

  async release(): Promise<void> {
    await this.encoder.release?.();
    await this.decoder.release?.();
  }
}

// ------------------------------------------------------------------ cutting a block's text into its columns

/** Code points of a string. */
const chars = (s: string) => [...s];
/** Two characters count as the same when they are after NFKC and ignoring case (`！` and `!`). */
const same = (a: string, b: string) => a === b || a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();

/**
 * The cheapest edit path between two strings (Levenshtein), row by row: after the first `i`
 * characters of `a`, the path is at positions `from[i]` to `to[i]` of `b` (the characters of `b` in
 * between are extra, inserted after `a[i - 1]`); `a[i]` is then matched to `b[to[i]]`, or dropped.
 * Both have `a.length + 1` entries.
 */
export function alignment(a: readonly string[], b: readonly string[]): { from: number[]; to: number[]; distance: number } {
  const n = a.length;
  const m = b.length;
  const d = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = 0; i <= n; i++) d[at(i, 0)] = i;
  for (let j = 0; j <= m; j++) d[at(0, j)] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) d[at(i, j)] = Math.min(d[at(i - 1, j)]! + 1, d[at(i, j - 1)]! + 1, d[at(i - 1, j - 1)]! + (same(a[i - 1]!, b[j - 1]!) ? 0 : 1));
  const from = new Array<number>(n + 1).fill(-1);
  const to = new Array<number>(n + 1).fill(-1);
  let i = n;
  let j = m;
  to[n] = m;
  from[n] = m;
  while (i > 0 || j > 0) {
    const here = d[at(i, j)]!;
    if (i > 0 && j > 0 && here === d[at(i - 1, j - 1)]! + (same(a[i - 1]!, b[j - 1]!) ? 0 : 1)) {
      i--;
      j--;
    } else if (j > 0 && here === d[at(i, j - 1)]! + 1) j--;
    else i--;
    // the path walks back; the first time a row is met is its last point
    if (to[i] === -1) to[i] = j;
    from[i] = j;
  }
  return { from, to, distance: d[at(n, m)]! };
}

/** One line of a block: its text and the furigana on it (UTF-16 offsets). */
export interface SplitRuby {
  line: number;
  start: number;
  end: number;
  reading: string;
}

const KANJI = /[\p{Script=Han}々〆ヶ]/u;

/**
 * Cuts `text` (manga-ocr's reading of a whole block) into the block's lines, by aligning it with the
 * lines as PaddleOCR read them: each line gets the stretch of `text` matched to it, characters `text`
 * has more between two lines go with the line before (PaddleOCR often misses a column's last `！`).
 * Furigana spans move with their characters and are trimmed to kanji; one that no longer covers a
 * kanji is dropped. Lines left empty are dropped (`kept` says which of the old lines remain).
 */
export function splitIntoLines(lines: readonly string[], text: string, ruby: readonly SplitRuby[] = []): { lines: string[]; kept: number[]; ruby: SplitRuby[] } {
  const a = lines.flatMap(chars);
  const b = chars(text);
  const { from, to } = alignment(a, b);
  const starts: number[] = [];
  let n = 0;
  for (const line of lines) {
    starts.push(n);
    n += chars(line).length;
  }
  starts.push(n);
  // where each line starts in `b`: the first line at 0, the last ends at the end
  const cut = starts.map((s, k) => (k === 0 ? 0 : k === lines.length ? b.length : to[s]!));
  for (let k = 1; k < cut.length; k++) cut[k] = Math.max(cut[k]!, cut[k - 1]!);
  const pieces = lines.map((_, k) => b.slice(cut[k], cut[k + 1]));
  const kept: number[] = [];
  const out: string[] = [];
  const newIndex = new Map<number, number>();
  for (const [k, piece] of pieces.entries()) {
    if (!piece.join('').trim()) continue;
    newIndex.set(k, out.length);
    kept.push(k);
    out.push(piece.join(''));
  }
  const moved: SplitRuby[] = [];
  for (const r of ruby) {
    const line = newIndex.get(r.line);
    const old = lines[r.line];
    if (line === undefined || old === undefined) continue;
    // UTF-16 offsets → code points in the old line → positions in `b`
    const cpStart = chars(old.slice(0, r.start)).length;
    const cpEnd = chars(old.slice(0, r.end)).length;
    if (cpEnd <= cpStart) continue;
    const g0 = starts[r.line]! + cpStart;
    const g1 = starts[r.line]! + cpEnd - 1;
    let s = Math.max(to[g0]!, cut[r.line]!);
    let e = Math.min(from[g1 + 1]!, cut[r.line + 1]!);
    const piece = pieces[r.line]!;
    let ls = s - cut[r.line]!;
    let le = e - cut[r.line]!;
    while (ls < le && !KANJI.test(piece[ls] ?? '')) ls++;
    while (le > ls && !KANJI.test(piece[le - 1] ?? '')) le--;
    if (le <= ls) continue;
    s = piece.slice(0, ls).join('').length;
    e = piece.slice(0, le).join('').length;
    if (moved.some((x) => x.line === line && x.start < e && s < x.end)) continue;
    moved.push({ line, start: s, end: e, reading: r.reading });
  }
  moved.sort((x, y) => x.line - y.line || x.start - y.start);
  return { lines: out, kept, ruby: moved };
}

/**
 * Whether manga-ocr's reading should replace PaddleOCR's for a block: not for text that PaddleOCR
 * read as mostly Latin letters (English on a sign, a sound effect in letters: manga-ocr writes
 * Japanese only), not when manga-ocr wrote nothing, and not when it left out one of PaddleOCR's lines
 * (seen on horizontal blocks of several lines: the first or last line dropped).
 */
export function useMocrText(paddle: string | readonly string[], mocrText: string): boolean {
  if (!mocrText.trim()) return false;
  const paddleText = typeof paddle === 'string' ? paddle : paddle.join('');
  const letters = [...paddleText].filter((c) => /\p{L}/u.test(c));
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  if (letters.length >= 3 && latin / letters.length >= 0.6) return false;
  if (typeof paddle === 'string' || paddle.length < 2) return true;
  const theirs = [...mocrText].filter((c) => /\p{L}|\p{N}/u.test(c));
  return paddle.every((line) => {
    const mine = [...line].filter((c) => /\p{L}|\p{N}/u.test(c));
    return mine.length < 2 || commonInOrder(mine, theirs) >= MOCR_LINE_FOUND * mine.length;
  });
}

/** Share of a line's letters manga-ocr's text must hold, in order, for its reading to be used. */
export const MOCR_LINE_FOUND = 0.5;

/** Length of the longest common subsequence. */
function commonInOrder(a: readonly string[], b: readonly string[]): number {
  let prev = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 0; j < b.length; j++) row[j + 1] = x === b[j] ? prev[j]! + 1 : Math.max(prev[j + 1]!, row[j]!);
    prev = row;
  }
  return prev[b.length]!;
}
