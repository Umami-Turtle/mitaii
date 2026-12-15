import { describe, expect, it } from 'vitest';
import { boxesFromMap, ctcDecode, detSize, detTensorData, groupLines, parseCharacterDict, recTensor, REC_HEIGHT, PaddleOcr, type OrtLike, type OrtSession } from './paddle.ts';
import { solid } from './image.ts';
import { DET_SETTINGS, OCR_MODELS, ocrModelFor, ocrModelSize } from './catalog.ts';

describe('character dictionary', () => {
  it("reads PaddleOCR's YAML list, plain and single-quoted", () => {
    const yml = ['PostProcess:', '  name: CTCLabelDecode', '  character_dict:', "  - '!'", "  - ''''", '  - A', '  - 你', "  - ':'", '  - ä', 'PreProcess:', '  - x'].join('\n');
    expect(parseCharacterDict(yml)).toEqual(['!', "'", 'A', '你', ':', 'ä']);
  });

  it('refuses a config without one', () => {
    expect(() => parseCharacterDict('Global:\n  model_name: x\n')).toThrow();
  });
});

describe('CTC decoding', () => {
  const dict = ['你', '好', 'a'];
  /** One-hot steps over [blank, 你, 好, a, space]. */
  const steps = (classes: number[]) => {
    const probs = new Float32Array(classes.length * 5);
    classes.forEach((c, t) => (probs[t * 5 + c] = 0.9));
    return probs;
  };

  it('collapses repeats, drops blanks, keeps doubled letters split by a blank', () => {
    expect(ctcDecode(steps([1, 1, 0, 2, 2, 0, 0]), 7, 5, dict).text).toBe('你好');
    expect(ctcDecode(steps([3, 0, 3]), 3, 5, dict).text).toBe('aa');
  });

  it('reads the class after the dictionary as a space, and averages confidence', () => {
    const r = ctcDecode(steps([3, 4, 3]), 3, 5, dict);
    expect(r.text).toBe('a a');
    expect(r.score).toBeCloseTo(0.9);
  });

  it('gives nothing for all blanks', () => {
    expect(ctcDecode(steps([0, 0, 0]), 3, 5, dict)).toEqual({ text: '', score: 0 });
  });
});

describe('detection post-processing', () => {
  it('finds boxes in the probability map and grows them', () => {
    const w = 40;
    const h = 20;
    const map = new Float32Array(w * h);
    for (let y = 8; y < 12; y++) for (let x = 5; x < 15; x++) map[y * w + x] = 0.9; // a 10×4 word
    for (let y = 8; y < 12; y++) for (let x = 25; x < 35; x++) map[y * w + x] = 0.4; // too unsure
    map[1 * w + 1] = 0.9; // a speck
    const boxes = boxesFromMap(map, w, h, { thresh: 0.3, boxThresh: 0.6, unclipRatio: 1.5 });
    expect(boxes).toHaveLength(1);
    const d = (10 * 4 * 1.5) / (2 * 14);
    expect(boxes[0]!.x).toBeCloseTo(5 - d);
    expect(boxes[0]!.width).toBeCloseTo(10 + 2 * d);
    expect(boxes[0]!.score).toBeCloseTo(0.9);
  });

  it('joins words on one line and orders lines top to bottom', () => {
    const lines = groupLines([
      { x: 300, y: 60, width: 200, height: 30 },
      { x: 100, y: 10, width: 150, height: 40 },
      { x: 100, y: 62, width: 180, height: 28 },
      { x: 260, y: 12, width: 100, height: 36 },
    ]);
    expect(lines).toEqual([
      { x: 100, y: 10, width: 260, height: 40 },
      { x: 100, y: 60, width: 400, height: 30 },
    ]);
  });

  it('sizes the detector input in multiples of 32 within the limit', () => {
    expect(detSize(1280, 138, 960)).toEqual({ width: 960, height: 96 });
    expect(detSize(300, 20, 960)).toEqual({ width: 288, height: 32 });
  });
});

describe('tensors', () => {
  it('feeds the detector BGR planes with ImageNet normalisation', () => {
    const data = detTensorData(solid(2, 1, [255, 0, 0]));
    expect(data).toHaveLength(6);
    expect(data[0]).toBeCloseTo((0 - 0.485) / 0.229); // blue plane first
    expect(data[4]).toBeCloseTo((1 - 0.406) / 0.225); // red plane last
  });

  it('feeds the recogniser a 48-pixel-high line, padded to at least 320 wide', () => {
    const short = recTensor(solid(100, 50, [255, 255, 255]));
    expect(short.width).toBe(320);
    expect(short.data).toHaveLength(3 * REC_HEIGHT * 320);
    expect(short.data[0]).toBeCloseTo(1);
    expect(short.data[200]).toBe(0); // padding
    expect(recTensor(solid(1000, 50, [0, 0, 0])).width).toBe(960);
  });
});

describe('engine with a stand-in runtime', () => {
  it('detects, cuts out and reads each line', async () => {
    const created: number[] = [];
    const det: OrtSession = {
      inputNames: ['x'],
      outputNames: ['out'],
      async run(feeds) {
        const dims = (feeds.x as { dims: number[] }).dims;
        const [h, w] = [dims[2]!, dims[3]!];
        const map = new Float32Array(h * w);
        for (let y = Math.floor(h * 0.4); y < Math.floor(h * 0.7); y++) for (let x = Math.floor(w * 0.3); x < Math.floor(w * 0.7); x++) map[y * w + x] = 0.95;
        return { out: { data: map, dims: [1, 1, h, w] } };
      },
    };
    const rec: OrtSession = {
      inputNames: ['x'],
      outputNames: ['out'],
      async run(feeds) {
        created.push((feeds.x as { dims: number[] }).dims[3]!);
        const probs = new Float32Array(4 * 4);
        [1, 0, 2, 2].forEach((c, t) => (probs[t * 4 + c] = 0.95));
        return { out: { data: probs, dims: [1, 4, 4] } };
      },
    };
    const ort: OrtLike = {
      InferenceSession: { create: async (model) => (model[0] === 1 ? det : rec) },
      Tensor: class {
        constructor(
          readonly type: string,
          readonly data: Float32Array,
          readonly dims: readonly number[],
        ) {}
      } as unknown as OrtLike['Tensor'],
    };
    const engine = await PaddleOcr.load(ort, { det: new Uint8Array([1]), rec: new Uint8Array([2]), dict: ['好', '的'] }, DET_SETTINGS);
    const lines = await engine.recognize(solid(640, 120, [20, 20, 20]));
    expect(lines.map((l) => l.text)).toEqual(['好的']);
    expect(lines[0]!.box.x).toBeGreaterThan(150);
    expect(created).toHaveLength(1);
  });
});

describe('model catalog', () => {
  it('pins every file and covers the first languages', () => {
    for (const set of OCR_MODELS) for (const f of set.files) {
      expect(f.url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(ocrModelFor('zh')?.id).toBe('ppocr-v6-small');
    expect(ocrModelFor('zh-Hant')?.id).toBe('ppocr-v6-small');
    expect(ocrModelFor('ja-JP')?.id).toBe('ppocr-v6-small');
    expect(ocrModelFor('de')?.id).toBe('ppocr-v6-small');
    expect(ocrModelFor('ko')).toBeUndefined();
    expect(Math.round(ocrModelSize(OCR_MODELS[0]!) / 1e6)).toBe(23);
  });
});
