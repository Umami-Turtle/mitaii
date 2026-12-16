// Finds the subtitle lines of a scanned stretch of video (capture.mjs scan), to start a source's
// checked line list: reads every scanned band with the reader's models, groups consecutive bands that
// read alike into one line, and picks the middle band of each as the line's stable frame. Writes a
// draft (time, the models' reading, how long it stayed) to target/ocr-accuracy/drafts/<source>.json,
// and copies the chosen bands to target/ocr-accuracy/bands/<source>/ for the benchmark. The draft
// text is only a start: every line is then checked by eye against its picture and corrected before
// it goes into lines/<source>.json.
//
//   node packages/e2e/ocr-accuracy/find-lines.ts <source> [--rec PP-OCRv6_small_rec]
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
const { textSimilarity } = await import(`${EXT}/lib/ocr/cues.ts`);
const { cleanLines } = await import(`${EXT}/lib/ocr/text/index.ts`);
const require = createRequire(`${EXT}/package.json`);
const ort = await import(pathToFileURL(require.resolve('onnxruntime-web')).href);
ort.env.wasm.numThreads = 1;

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]!; };
const id = args[0];
const source = (JSON.parse(fs.readFileSync(path.join(HERE, 'sources.json'), 'utf8')) as { id: string; lang: string }[]).find((s) => s.id === id);
if (!source) throw new Error(`usage: node find-lines.ts <source id from sources.json>`);
const models = path.join(OUT, 'models');
const recDir = path.join(models, flag('rec', 'PP-OCRv6_small_rec'));
const detDir = path.join(models, flag('det', 'PP-OCRv6_tiny_det'));
const engine = await PaddleOcr.load(ort, { det: fs.readFileSync(path.join(detDir, 'inference.onnx')), rec: fs.readFileSync(path.join(recDir, 'inference.onnx')), dict: parseCharacterDict(fs.readFileSync(path.join(recDir, 'inference.yml'), 'utf8')) }, DET_SETTINGS);

const scanDir = path.join(OUT, 'scan', id);
const files = fs.readdirSync(scanDir).filter((f) => f.endsWith('.png')).sort((a, b) => parseFloat(a) - parseFloat(b));
const readings: { t: number; text: string; all: string }[] = [];
for (const f of files) {
  const band = readPng(fs.readFileSync(path.join(scanDir, f)));
  const read = await engine.recognize(band);
  const lines = cleanLines(read, source.lang, { width: band.width });
  readings.push({ t: parseFloat(f), text: lines.map((l: { text: string }) => l.text).join('\n'), all: read.map((l: { text: string }) => l.text).join(' / ') });
}
const groups: { t: number[]; texts: string[]; all: string[] }[] = [];
for (const r of readings) {
  const last = groups[groups.length - 1];
  if (r.text && last && textSimilarity(r.text, last.texts[last.texts.length - 1]!) >= 0.7) {
    last.t.push(r.t);
    last.texts.push(r.text);
    last.all.push(r.all);
  } else if (r.text) groups.push({ t: [r.t], texts: [r.text], all: [r.all] });
}
const draft = groups.map((g) => {
  const mid = Math.floor((g.t.length - 1) / 2);
  return { source: id, t: g.t[mid]!, text: g.texts[mid]!, seen: g.t.length, from: g.t[0], to: g.t[g.t.length - 1], variants: [...new Set(g.texts)], everything: g.all[mid] };
});
fs.mkdirSync(path.join(OUT, 'drafts'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'drafts', `${id}.json`), JSON.stringify(draft, null, 1));
fs.mkdirSync(path.join(OUT, 'bands', id), { recursive: true });
for (const d of draft) fs.copyFileSync(path.join(scanDir, `${d.t.toFixed(2)}.png`), path.join(OUT, 'bands', id, `${d.t.toFixed(2)}.png`));
console.log(`${id}: ${readings.length} bands, ${draft.length} lines (${draft.filter((d) => d.seen === 1).length} seen in one band only) → drafts/${id}.json`);
