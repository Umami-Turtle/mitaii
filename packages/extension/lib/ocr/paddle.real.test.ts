/**
 * The recogniser with the real models, in Node (ONNX Runtime Web, WebAssembly, one thread). The models
 * are 23 MB, so they are not downloaded here: point MITAII_OCR_DIR at a folder holding each catalog
 * file under its Hugging Face repository name (PP-OCRv6_tiny_det_onnx/inference.onnx,
 * PP-OCRv6_small_rec_onnx/inference.onnx, PP-OCRv6_small_rec_onnx/inference.yml). The test frames are
 * drawn with ffmpeg and a Noto Sans CJK font, which must be installed. Without them, these tests skip.
 *
 *   MITAII_OCR_DIR=~/ocr-models bunx vitest run lib/ocr/paddle.real.test.ts
 */
// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DET_SETTINGS, OCR_MODELS, type OcrFileRole } from './catalog.ts';
import { sha256Hex } from '../tts/download.ts';
import { PaddleOcr, parseCharacterDict, type OrtLike } from './paddle.ts';
import { BurnedInReader } from './reader.ts';
import type { RgbaImage } from './types.ts';

const dir = process.env.MITAII_OCR_DIR;
const set = OCR_MODELS[0]!;
const local = (role: OcrFileRole) => {
  const file = set.files.find((f) => f.role === role)!;
  const parts = new URL(file.url).pathname.split('/');
  return join(dir ?? '', parts[2]!, parts[parts.length - 1]!);
};
const have = Boolean(dir) && set.files.every((f) => existsSync(local(f.role)));

function font(): string | undefined {
  try {
    return execFileSync('fc-match', ['-f', '%{file}', 'Noto Sans CJK SC:style=Regular'], { encoding: 'utf8' }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** A 1280×200 subtitle band: white text, black outline, on a dark textured background (ffmpeg drawtext). */
function band(text: string, color = 'white'): RgbaImage {
  const width = 1280;
  const height = 200;
  const escaped = text.replace(/\\/gu, '\\\\').replace(/:/gu, '\\:').replace(/'/gu, "\\'");
  const out = execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `cellauto=s=${width}x${height}:rule=110`,
    '-vf', `format=rgba,colorlevels=romax=0.45:gomax=0.4:bomax=0.5,drawtext=fontfile=${font()}:text='${escaped}':fontcolor=${color}:borderw=3:bordercolor=black:fontsize=46:x=(w-tw)/2:y=(h-th)/2`,
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-',
  ], { maxBuffer: 1 << 24 });
  return { width, height, data: new Uint8Array(out.buffer, out.byteOffset, out.byteLength) };
}

async function engine(): Promise<PaddleOcr> {
  const ort = (await import('onnxruntime-web')) as unknown as OrtLike & { env: { wasm: { numThreads: number } } };
  ort.env.wasm.numThreads = 1;
  return PaddleOcr.load(ort, { det: readFileSync(local('det')), rec: readFileSync(local('rec')), dict: parseCharacterDict(readFileSync(local('recConfig'), 'utf8')) }, DET_SETTINGS);
}

describe.skipIf(!have || !font())('PaddleOCR with the real models', () => {
  it('has the files the catalog pins', async () => {
    for (const f of set.files) expect(await sha256Hex(new Uint8Array(readFileSync(local(f.role))))).toBe(f.sha256);
  });

  it('reads Chinese, Japanese and German subtitle lines', async () => {
    const ocr = await engine();
    for (const [text, color] of [['你今天怎么来得这么早', 'white'], ['別擔心，一切都會好起來的', 'yellow'], ['ちょっと待って、何か聞こえた', 'white'], ['Schließ die Tür, draußen ist es kalt.', 'white']] as const) {
      const lines = await ocr.recognize(band(text, color));
      expect(lines.map((l) => l.text).join('')).toBe(text);
      expect(lines[0]!.score).toBeGreaterThan(0.8);
    }
    await ocr.release();
  }, 60_000);

  it('W42: keeps the narrow word gaps of the German fixture', async () => {
    // Two lines of the German fixture of packages/e2e/ocr.mjs as the browsers drew them (Noto Sans
    // CJK's Latin, 36 px in a 960 px picture with grain), cut to the box the text mask gave: what the
    // live reader sends. Without the soft spaces (`softSpace: 0`) they read “Das Wetterist schön,
    // aberkalt.” (Firefox 162) and “Sie trinktjeden Morgen einen Kaffee.” (Chromium 159). Frames
    // decoded by ffmpeg instead read right either way, so these are kept as they were captured
    // (packages/e2e/ocr-frames.mjs).
    const ocr = await engine();
    const crops: [string, string][] = [['firefox-de-2-paused-375x29', 'Das Wetter ist schön, aber kalt.'], ['chromium-de-5-paused-446x29', 'Sie trinkt jeden Morgen einen Kaffee.']];
    for (const [name, text] of crops) {
      const [width, height] = /(\d+)x(\d+)$/u.exec(name)!.slice(1).map(Number) as [number, number];
      const rgb = gunzipSync(readFileSync(join(import.meta.dirname, 'testdata', `${name}.rgb.gz`)));
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i++) data.set([rgb[3 * i]!, rgb[3 * i + 1]!, rgb[3 * i + 2]!, 255], 4 * i);
      expect((await ocr.read({ width, height, data })).text).toBe(text);
    }
    await ocr.release();
  }, 60_000);

  it('turns a few frames into a cue', async () => {
    const ocr = await engine();
    const shown = band('数据已经全部上传完毕');
    const blank = band(' ');
    const frames = [blank, shown, shown, shown, shown, blank, blank, blank, blank, blank, blank];
    const reader = new BurnedInReader(ocr, { band: { x: 0, y: 0, width: 1280, height: 200 }, interval: 0.5 });
    for (let i = 0; i < frames.length; i++) await reader.push({ ...frames[i]!, time: i * 0.5 });
    expect(reader.cues().map((c) => [c.start, c.end, c.text])).toEqual([[0.25, 2.25, '数据已经全部上传完毕']]);
    expect(reader.stats.recognised).toBeLessThanOrEqual(3);
    await ocr.release();
  }, 60_000);
});
