// Does voting across frames help (lib/ocr/text `voteText`)? For every checked line of a real
// source that stayed on screen for several scanned frames (`from`–`to` in lines/*.json, frames
// 0.5 s apart from `capture.mjs scan`), each frame is read and cleaned up as the reader does. The
// errors are then counted four ways: the first frame (what a reader that reads once sees), the
// average single frame, a vote over the first three frames, and a vote over all of them.
//
//   node packages/e2e/ocr-accuracy/vote.ts [--source a,b] [--rec PP-OCRv6_small_rec]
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
const { editDistance } = await import(`${EXT}/lib/ocr/cues.ts`);
const { cleanLines, voteText } = await import(`${EXT}/lib/ocr/text/index.ts`);
const require = createRequire(`${EXT}/package.json`);
const ort = await import(pathToFileURL(require.resolve('onnxruntime-web')).href);
ort.env.wasm.numThreads = 1;

const args = process.argv.slice(2);
const flag = (name: string, fallback?: string) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const only = flag('source')?.split(',');
const models = path.join(OUT, 'models');
const recDir = path.join(models, flag('rec', 'PP-OCRv6_small_rec')!);
const detDir = path.join(models, flag('det', 'PP-OCRv6_tiny_det')!);
const engine = await PaddleOcr.load(ort, { det: fs.readFileSync(path.join(detDir, 'inference.onnx')), rec: fs.readFileSync(path.join(recDir, 'inference.onnx')), dict: parseCharacterDict(fs.readFileSync(path.join(recDir, 'inference.yml'), 'utf8')) }, DET_SETTINGS);

interface Line { source: string; t: number; from?: number; to?: number; text: string }
const SOURCES: { id: string; lang: string; kind: string }[] = JSON.parse(fs.readFileSync(path.join(HERE, 'sources.json'), 'utf8'));
const squash = (s: string) => s.normalize('NFKC').replace(/\s+/gu, '');
const errors = (want: string, got: string) => Math.min([...squash(want)].length, editDistance(squash(want), squash(got)));

type Tally = { lines: number; chars: number; first: number; mean: number; vote3: number; voteAll: number; exactFirst: number; exactVote: number };
const tallies = new Map<string, Tally>();
for (const source of SOURCES.filter((s) => s.kind !== 'synthetic' && (!only || only.includes(s.id)))) {
  const file = path.join(HERE, 'lines', `${source.id}.json`);
  if (!fs.existsSync(file)) continue;
  const lines: Line[] = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tally: Tally = { lines: 0, chars: 0, first: 0, mean: 0, vote3: 0, voteAll: 0, exactFirst: 0, exactVote: 0 };
  for (const line of lines) {
    if (!line.text || line.from === undefined || line.to === undefined || line.to - line.from < 1) continue;
    const readings: { text: string; score: number }[] = [];
    for (let t = line.from; t <= line.to + 1e-6; t += 0.5) {
      const band = path.join(OUT, 'scan', source.id, `${t.toFixed(2)}.png`);
      if (!fs.existsSync(band)) continue;
      const image = readPng(fs.readFileSync(band));
      const read = cleanLines(await engine.recognize(image), source.lang, { width: image.width });
      readings.push({ text: read.map((l: { text: string }) => l.text).join('\n'), score: read.length ? Math.min(...read.map((l: { score: number }) => l.score)) : 0 });
    }
    if (readings.length < 3) continue;
    const chars = [...squash(line.text)].length;
    const first = errors(line.text, readings[0]!.text);
    const vote = voteText(readings).text;
    tally.lines++;
    tally.chars += chars;
    tally.first += first;
    tally.mean += readings.reduce((sum, r) => sum + errors(line.text, r.text), 0) / readings.length;
    tally.vote3 += errors(line.text, voteText(readings.slice(0, 3)).text);
    tally.voteAll += errors(line.text, vote);
    if (!first) tally.exactFirst++;
    if (!errors(line.text, vote)) tally.exactVote++;
  }
  tallies.set(source.id, tally);
  console.error(`${source.id}: ${tally.lines} lines`);
}
const pct = (n: number, d: number) => `${((100 * n) / Math.max(1, d)).toFixed(2)} %`;
console.log('| source | lines seen in 3+ frames | first frame | average frame | vote of the first 3 | vote of all | exact: first frame → vote of all |');
console.log('|---|---|---|---|---|---|---|');
for (const [id, t] of tallies) console.log(`| ${id} | ${t.lines} | ${pct(t.first, t.chars)} | ${pct(t.mean, t.chars)} | ${pct(t.vote3, t.chars)} | ${pct(t.voteAll, t.chars)} | ${t.exactFirst} → ${t.exactVote} |`);
