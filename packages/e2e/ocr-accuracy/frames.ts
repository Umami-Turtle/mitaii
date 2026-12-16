// W42: reads frames captured by ocr-frames.mjs offline, the way the live reader reads them (lib/ocr
// live.ts `job`: the text mask of the 640-wide frame, line boxes from it (layout.ts), scaled to the
// 960-wide frame, the part around them packed, then `recognizeBoxes`; the detector when unsure), and
// prints per frame: the boxes, what was read, and whether it matches the line with its spaces.
// Comparing two browsers' captures shows whether a difference comes from the frames or the runtime.
//
//   node packages/e2e/ocr-accuracy/frames.ts <frames dir> [--kind paused,playing] [--lang de] [--path boxes|detector] [--opt k=v,…]
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readPng } from './png.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const EXT = path.join(ROOT, 'packages/extension');
const OUT = process.env.OCR_ACCURACY_DIR ?? path.join(ROOT, 'target/ocr-accuracy');
const { PaddleOcr, parseCharacterDict } = await import(`${EXT}/lib/ocr/paddle.ts`);
const { DET_SETTINGS } = await import(`${EXT}/lib/ocr/catalog.ts`);
const { cleanLines } = await import(`${EXT}/lib/ocr/text/index.ts`);
const { noneInLanguage } = await import(`${EXT}/lib/ocr/host.ts`).catch(() => ({ noneInLanguage: undefined }));
const change = await import(`${EXT}/lib/ocr/change.ts`);
const layout = await import(`${EXT}/lib/ocr/layout.ts`);
const sampler = await import(`${EXT}/lib/ocr/sampler.ts`);
const require = createRequire(`${EXT}/package.json`);
const ort = await import(pathToFileURL(require.resolve('onnxruntime-web')).href);
ort.env.wasm.numThreads = 1;

const args = process.argv.slice(2);
const flag = (name: string, fallback?: string) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const dir = path.resolve(args[0] ?? '');
const kinds = flag('kind')?.split(',');
const langs = flag('lang')?.split(',');
const PATH = flag('path', 'boxes');
const OPTIONS: Record<string, number> = Object.fromEntries((flag('opt', '') ?? '').split(',').filter(Boolean).map((p) => { const [k, v] = p.split('='); return [k!, Number(v)]; }));
const LIVE_MASK = { width: 640, bright: 140, contrast: 80 }; // live.ts LIVE_MASK

const det = path.join(OUT, 'models', flag('det', 'PP-OCRv6_tiny_det')!);
const rec = path.join(OUT, 'models', flag('rec', 'PP-OCRv6_small_rec')!);
const dict = parseCharacterDict(fs.readFileSync(path.join(rec, 'inference.yml'), 'utf8'));
const engine = await PaddleOcr.load(ort, { det: fs.readFileSync(path.join(det, 'inference.onnx')), rec: fs.readFileSync(path.join(rec, 'inference.onnx')), dict }, { ...DET_SETTINGS, ...OPTIONS });

const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')) as { browser: string; frames: { name: string; lang: string; line: number; text: string; kind: string; width: number; t: number }[] };
const spaced = (lang: string) => !['zh', 'ja'].includes(lang);
const norm = (s: string, lang: string) => (spaced(lang) ? s.normalize('NFKC').replace(/\s+/gu, ' ').trim() : s.normalize('NFKC').replace(/\s+/gu, ''));
console.log(`${index.browser} frames, path ${PATH}${Object.keys(OPTIONS).length ? `, options ${JSON.stringify(OPTIONS)}` : ''}`);
let right = 0;
let all = 0;
for (const f of index.frames) {
  if (f.width !== 960 || (kinds && !kinds.includes(f.kind)) || (langs && !langs.includes(f.lang))) continue;
  const large = readPng(fs.readFileSync(path.join(dir, `${f.name}.png`)));
  const smallFile = path.join(dir, `${f.name.replace(/-960$/u, '-640')}.png`);
  const small = fs.existsSync(smallFile) ? readPng(fs.readFileSync(smallFile)) : large;
  const mask = change.textMask(small, LIVE_MASK);
  const boxes = layout.dropFaint(layout.linesFromMask(mask), mask);
  const sx = large.width / mask.width;
  const sy = large.height / mask.height;
  const lines = layout.tooTall(boxes, mask) ? [] : boxes.map((b: never) => layout.scaleRect(b, sx, sy));
  const inBand = { x: 0, y: 0, width: large.width, height: large.height };
  const h = Math.max(8, ...lines.map((l: { height: number }) => l.height));
  const part = layout.unionRect(lines, h, inBand) ?? inBand;
  const packed = sampler.unpackPixels(sampler.packPixels(large, part));
  const given = lines.map((l: { x: number; y: number; width: number; height: number }) => ({ x: l.x - part.x, y: l.y - part.y, width: l.width, height: l.height }));
  const t0 = performance.now();
  let read;
  let via = 'detector';
  if (PATH === 'boxes' && given.length) {
    const r = await engine.recognizeBoxes(packed, given);
    const wrong = noneInLanguage?.(r.lines, f.lang) ?? false;
    if ((r.lines.length || !(r.near ?? r.unsure)) && !wrong) {
      read = r.lines;
      via = 'boxes';
    }
  }
  read ??= await engine.recognize(packed);
  const ms = performance.now() - t0;
  const text = cleanLines(read, f.lang, { width: large.width }).map((l: { text: string }) => l.text).join('\n');
  const ok = norm(text, f.lang) === norm(f.text, f.lang);
  all++;
  if (ok) right++;
  const boxText = given.map((b: { x: number; y: number; width: number; height: number }) => `${Math.round(b.width)}×${b.height.toFixed(1)}@${Math.round(b.x)},${b.y.toFixed(1)}`).join(' ');
  console.log(`${ok ? '✓' : '✗'} ${f.name} t=${f.t.toFixed(2)} ${via} ${Math.round(ms)} ms boxes [${boxText}] part ${part.width}×${part.height} → ${JSON.stringify(text)}${ok ? '' : ` (want ${JSON.stringify(f.text)})`} raw ${JSON.stringify(read.map((l: { text: string; score: number }) => `${l.text} ${l.score.toFixed(2)}`))}`);
}
console.log(`\n${right}/${all} read exactly with spaces`);
