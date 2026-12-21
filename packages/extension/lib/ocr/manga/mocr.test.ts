/**
 * W59 (MANGA-18): manga-ocr's pre- and post-processing, decoding with fake sessions, cutting its text
 * back into our columns, the crop it is given, and the catalog entry.
 */
import { describe, expect, it, vi } from 'vitest';
import type { OrtSession, OrtTensor } from '../paddle.ts';
import type { RgbaImage } from '../types.ts';
import { MANGA_MODELS, MANGA_OCR, MOCR_EXPORT, MOCR_EXPORTS, mangaModelFor, mangaModelSize, mocrModelFor } from './catalog.ts';
import type { LayoutBlock } from './layout.ts';
import {
  alignment,
  bestToken,
  decodeTokens,
  MangaOcrRecogniser,
  MOCR_END,
  MOCR_MAX_TOKENS,
  MOCR_SIZE,
  MOCR_START,
  mocrLimit,
  mocrPixels,
  mocrPostProcess,
  parseVocab,
  resampleWeights,
  splitIntoLines,
  useMocrText,
  type MocrOrt,
} from './mocr.ts';
import { mocrCrop } from './reader.ts';

const flat = (w: number, h: number, grey: number): RgbaImage => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(grey) });

describe('manga-ocr pre-processing', () => {
  it('reads the vocabulary one token per line', () => {
    expect(parseVocab('[PAD]\n[UNK]\n[CLS]\n[SEP]\nあ\n')).toEqual(['[PAD]', '[UNK]', '[CLS]', '[SEP]', 'あ']);
    expect(parseVocab('a\r\nb')).toEqual(['a', 'b']);
  });

  it('resamples like PIL: every source pixel counts when shrinking, weights sum to one', () => {
    for (const [from, to] of [[1000, 224], [50, 224], [224, 224], [7, 224]] as const) {
      const w = resampleWeights(from, to);
      expect(w).toHaveLength(to);
      for (const { start, weights } of w) {
        expect(start).toBeGreaterThanOrEqual(0);
        expect(start + weights.length).toBeLessThanOrEqual(from);
        expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
      }
    }
    // shrinking by 4: each output pixel looks at about 8 source pixels
    expect(resampleWeights(896, 224)[100]!.weights.length).toBeGreaterThanOrEqual(7);
  });

  it('gives the encoder 3 × 224 × 224 grey values in −1…1, written at an offset for batches', () => {
    const white = mocrPixels(flat(300, 120, 255));
    expect(white).toHaveLength(3 * MOCR_SIZE * MOCR_SIZE);
    expect(white.every((v) => v === 1)).toBe(true);
    const black = mocrPixels(flat(40, 400, 0));
    expect(black.every((v) => v === -1)).toBe(true);
    const plane = 3 * MOCR_SIZE * MOCR_SIZE;
    const both = new Float32Array(2 * plane);
    mocrPixels(flat(10, 10, 255), both, 0);
    mocrPixels(flat(10, 10, 0), both, plane);
    expect([both[0], both[plane - 1], both[plane], both[2 * plane - 1]]).toEqual([1, 1, -1, -1]);
    // grey as PIL's convert('L') weighs red, green and blue (299/587/114), rounded to a level
    const red: RgbaImage = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) };
    expect(mocrPixels(red)[0]).toBeCloseTo((Math.round(76.245) / 255 - 0.5) / 0.5, 5);
  });
});

describe('manga-ocr post-processing', () => {
  it('cleans the text as manga-ocr does: no spaces, full-width letters and digits, dots kept', () => {
    expect(mocrPostProcess('こ ん に ち は')).toBe('こんにちは');
    expect(mocrPostProcess('OK!? 42')).toBe('ＯＫ！？４２');
    expect(mocrPostProcess('まさか...')).toBe('まさか…');
    expect(mocrPostProcess('えっ・・・')).toBe('えっ…');
    expect(mocrPostProcess('あ..')).toBe('あ．．');
    expect(mocrPostProcess('ｶﾀｶﾅ')).toBe('カタカナ');
  });

  it('decodes token ids without special tokens and BERT’s ##', () => {
    const vocab = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]', '今', '##日', 'は', '!'];
    expect(decodeTokens([5, 6, 7, 3, 0], vocab)).toBe('今日は');
    expect(decodeTokens([5, 8], vocab)).toBe('今！');
  });

  it('picks the most likely token with its probability', () => {
    const logits = new Float32Array([0, 0, 5, 0, 1, 2, 0, 0]);
    expect(bestToken(logits, 0, 4)).toMatchObject({ id: 2 });
    expect(bestToken(logits, 0, 4).p).toBeCloseTo(Math.exp(5) / (Math.exp(5) + 3), 5);
    expect(bestToken(logits, 4, 4)).toMatchObject({ id: 1 });
  });

  it('caps each block by what PaddleOCR read there', () => {
    expect(mocrLimit(10)).toBe(23);
    expect(mocrLimit(1000)).toBe(MOCR_MAX_TOKENS);
  });
});

/** Fake sessions: the decoder writes `texts[i]` (as token ids) for image i, then [SEP]. */
function fakeModels(script: number[][]) {
  const vocab = 16;
  const decoderRows: number[] = [];
  let seen = 0;
  const ort: MocrOrt = {
    InferenceSession: { create: async () => ({}) as OrtSession },
    Tensor: class {
      constructor(
        public type: string,
        public data: Float32Array | BigInt64Array,
        public dims: readonly number[],
      ) {}
    } as unknown as MocrOrt['Tensor'],
  };
  type T = { data: Float32Array | BigInt64Array; dims: number[] };
  const encoder: OrtSession = {
    inputNames: ['pixel_values'],
    outputNames: ['last_hidden_state'],
    run: async (feeds) => {
      const n = (feeds.pixel_values as T).dims[0]!;
      // each image's hidden state holds its own number, so the decoder knows which image a row is
      const data = new Float32Array(n * 2 * 3);
      for (let i = 0; i < n; i++) data.fill(seen++, i * 6, i * 6 + 6);
      return { last_hidden_state: { data, dims: [n, 2, 3] } as OrtTensor };
    },
  };
  const decoder: OrtSession = {
    inputNames: ['input_ids', 'encoder_hidden_states'],
    outputNames: ['logits'],
    run: async (feeds) => {
      const ids = feeds.input_ids as T;
      const hidden = feeds.encoder_hidden_states as T;
      const [rows, length] = ids.dims as [number, number];
      decoderRows.push(rows);
      const logits = new Float32Array(rows * length * vocab);
      for (let r = 0; r < rows; r++) {
        const image = (hidden.data as Float32Array)[r * 6]!;
        const want = script[image]![length - 1] ?? MOCR_END;
        logits[(r * length + length - 1) * vocab + want] = 10;
      }
      return { logits: { data: logits, dims: [rows, length, vocab] } as OrtTensor };
    },
  };
  return { ort, encoder, decoder, decoderRows };
}

const VOCAB = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]', 'あ', 'い', 'う', 'え', 'お', 'か', 'き', 'く', 'け', 'こ', '!'];

describe('MangaOcrRecogniser', () => {
  it('reads a batch greedily, each block to its own end, the finished ones left out of later steps', async () => {
    const { ort, encoder, decoder, decoderRows } = fakeModels([[5, 6], [7, 8, 9, 10, 11], [12]]);
    const reader = new MangaOcrRecogniser(ort, encoder, decoder, VOCAB, 4);
    const reads = await reader.read([flat(20, 40, 255), flat(20, 40, 255), flat(20, 40, 255)]);
    expect(reads.map((r) => r.text)).toEqual(['あい', 'うえおかき', 'く']);
    expect(reads[0]!.score).toBeGreaterThan(0.99);
    // rows given to the decoder shrink as blocks end: 3, 3 (く ends), 2 (あい ends), then one row
    expect(decoderRows).toEqual([3, 3, 2, 1, 1, 1]);
    expect(reader.timing.blocks).toBe(3);
  });

  it('stops a block at its limit, and reads in batches of the size asked', async () => {
    const run = Array.from({ length: 50 }, () => 15);
    const { ort, encoder, decoder, decoderRows } = fakeModels([run, [5]]);
    const reader = new MangaOcrRecogniser(ort, encoder, decoder, VOCAB, 1);
    const reads = await reader.read([flat(10, 10, 255), flat(10, 10, 255)], undefined, [4, 10]);
    expect(reads.map((r) => r.text)).toEqual(['！！！！', 'あ']);
    expect(Math.max(...decoderRows)).toBe(1);
  });

  it('stops when cancelled', async () => {
    const { ort, encoder, decoder } = fakeModels([[5, 6, 7]]);
    const reader = new MangaOcrRecogniser(ort, encoder, decoder, VOCAB);
    const controller = new AbortController();
    controller.abort();
    await expect(reader.read([flat(10, 10, 255)], controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('loads both sessions through the runtime given', async () => {
    const create = vi.fn(async () => ({ inputNames: [], outputNames: [], run: async () => ({}) }) as OrtSession);
    const ort = { InferenceSession: { create }, Tensor: class {} } as unknown as MocrOrt;
    const reader = await MangaOcrRecogniser.load(ort, { encoder: new Uint8Array([1]), decoder: new Uint8Array([2]), vocab: VOCAB });
    expect(reader).toBeInstanceOf(MangaOcrRecogniser);
    expect(create).toHaveBeenCalledTimes(2);
    expect(MOCR_START).toBe(2);
  });
});

describe('cutting manga-ocr’s text into our columns', () => {
  it('aligns two readings', () => {
    const { distance } = alignment([...'今日は'], [...'今日は!']);
    expect(distance).toBe(1);
  });

  it('gives each column its stretch, extra characters to the column before, furigana moved along', () => {
    // PaddleOCR missed the last 「！」 and read 日 as 目
    const split = splitIntoLines(['今目は本当に', '楽しかった', 'ね'], '今日は本当に楽しかったね！', [
      { line: 0, start: 0, end: 2, reading: 'きょう' },
      { line: 1, start: 0, end: 1, reading: 'たの' },
    ]);
    expect(split.lines).toEqual(['今日は本当に', '楽しかった', 'ね！']);
    expect(split.kept).toEqual([0, 1, 2]);
    expect(split.ruby).toEqual([
      { line: 0, start: 0, end: 2, reading: 'きょう' },
      { line: 1, start: 0, end: 1, reading: 'たの' },
    ]);
  });

  it('drops columns left empty and furigana no longer over a kanji', () => {
    const split = splitIntoLines(['あいう', 'xx', 'えお'], 'あいうえお', [{ line: 1, start: 0, end: 2, reading: 'かな' }]);
    expect(split.lines).toEqual(['あいう', 'えお']);
    expect(split.kept).toEqual([0, 2]);
    expect(split.ruby).toEqual([]);
  });

  it('keeps PaddleOCR’s reading of Latin text and when manga-ocr wrote nothing', () => {
    expect(useMocrText('今日は', '今日は！')).toBe(true);
    expect(useMocrText('BOOM', 'ボーン')).toBe(false);
    expect(useMocrText('今日', '  ')).toBe(false);
  });

  it('is not used when it left out one of the block’s lines', () => {
    // Pepper&Carrot, Japanese, episode 4: the first line of a horizontal block dropped
    expect(useMocrText(['あー、キャロット！', 'かわいい子ねこちゃん'], 'かわいい子ねこちゃん')).toBe(false);
    // a few characters read differently is fine
    expect(useMocrText(['うまくいナば、天才の', 'ひらめきが訪れるはす'], 'うまくいけば、天才のひらめきが訪れるはず')).toBe(true);
    // a line of punctuation or one letter says nothing
    expect(useMocrText(['今日は本当に', 'ね！'], '今日は本当に楽しかったね！')).toBe(true);
  });
});

describe('the crop manga-ocr is given', () => {
  it('keeps the block’s columns and paints the rest white (a neighbour’s text, furigana)', () => {
    const img = flat(200, 200, 255);
    const ink = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data.fill(0, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
    };
    ink(100, 50, 120, 150); // the column
    ink(123, 60, 128, 70); // furigana beside it
    ink(70, 50, 80, 150); // the next bubble's column, inside the margin
    const block: LayoutBlock = { x0: 100, y0: 50, x1: 120, y1: 150, vertical: true, em: 20, lines: [{ x0: 100, y0: 50, x1: 120, y1: 150 }], ruby: [] };
    const cut = mocrCrop(img, block, 60);
    const dark = (x: number, y: number) => cut.data[(y * cut.width + x) * 4]! < 128;
    // the crop starts 18 px (0.3 em) before the block
    expect(dark(100 - 82, 60)).toBe(true);
    expect(dark(125 - 82, 65)).toBe(false);
    expect(dark(75 - 82 < 0 ? 0 : 75 - 82, 60)).toBe(false);
    // the page itself is not changed
    expect(img.data[(65 * 200 + 125) * 4]).toBe(0);
  });

  it('reads the whole box when the layout found only some of its columns', () => {
    const img = flat(200, 200, 255);
    const ink = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data.fill(0, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
    };
    ink(140, 50, 155, 150); // a column the layout missed
    ink(110, 50, 125, 150); // the one it found
    ink(80, 50, 95, 90); // another missed one
    const block: LayoutBlock = { x0: 80, y0: 50, x1: 155, y1: 150, vertical: true, em: 15, lines: [{ x0: 110, y0: 50, x1: 125, y1: 150 }], ruby: [] };
    const cut = mocrCrop(img, block, 15);
    const dark = (x: number, y: number) => cut.data[(y - 50 + 5) * cut.width * 4 + (x - 80 + 5) * 4]! < 128;
    expect(dark(145, 100)).toBe(true);
    expect(dark(85, 60)).toBe(true);
    expect(dark(115, 100)).toBe(true);
  });
});

describe('manga-ocr in the catalog', () => {
  it('is an optional set for Japanese only, apart from the page reader’s own', () => {
    expect(mocrModelFor('ja')).toBe(MANGA_OCR);
    expect(mocrModelFor('ja-JP')).toBe(MANGA_OCR);
    expect(mocrModelFor('zh')).toBeUndefined();
    expect(MANGA_MODELS).not.toContain(MANGA_OCR);
    expect(mangaModelFor('ja')?.id).toBe('ppocr-v6-small');
  });

  it('pins every file to a commit on Hugging Face, with a checksum and a size', () => {
    expect(MANGA_OCR.files.id).toBe(`manga-ocr-${MOCR_EXPORT}`);
    expect(MANGA_OCR.files.files.map((f) => f.role)).toEqual(['vocab', 'decoder', 'encoder']);
    for (const f of MANGA_OCR.files.files) {
      expect(f.url).toMatch(/^https:\/\/huggingface\.co\/(onnx-community\/manga-ocr-base-ONNX|kha-white\/manga-ocr-base)\/resolve\/[0-9a-f]{40}\//);
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.size).toBeGreaterThan(20_000);
    }
    const e = MOCR_EXPORTS[MOCR_EXPORT];
    expect(mangaModelSize(MANGA_OCR)).toBe(e.encoder.size + e.decoder.size + 24072);
  });

  it('names its licence, its author and its training data, as its model card asks', () => {
    expect(MANGA_OCR.licence).toMatchObject({ models: 'manga-ocr', licence: 'Apache-2.0', by: 'Maciej Budyś (kha-white)', data: 'Manga109-s, CC-100' });
  });
});
