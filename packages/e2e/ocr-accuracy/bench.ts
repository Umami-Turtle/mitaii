// Reading-accuracy benchmark of the burned-in subtitle reader (W40, wave 8).
//
// Runs the reader's own code (lib/ocr/paddle.ts, lib/ocr/text) on the captured subtitle bands
// (capture.mjs, synthetic.mjs) and compares what it reads with the checked line texts (lines/*.json):
// character error rate and exact lines per language and per source, and time per band.
//
//   node packages/e2e/ocr-accuracy/bench.ts [--det PP-OCRv6_tiny_det] [--rec PP-OCRv6_small_rec]
//        [--rec-for de=latin_PP-OCRv5_mobile_rec,…] [--source a,b] [--lang zh,ja] [--raw] [--threads 1]
//        [--opt padX=0.3,padY=0.1] [--path detector|boxes] [--fetch] [--tag name] [--show errors|all]
//
// Models come from models.json (PaddlePaddle's own Hugging Face exports, pinned, checked by
// SHA-256), downloaded with --fetch into target/ocr-accuracy/models/<id>/; a folder of the same
// shape (inference.onnx + inference.yml) can be named instead of an id, e.g. an int8 copy.
// `--raw` scores the recogniser's lines as the reader joined them before W40 (no text clean-up).
// CER: edit distance over the truth's length after NFKC and with spaces removed; "no punct." also
// drops punctuation and symbols. Lines marked `unsure` are scored but listed apart.
import { createHash } from 'node:crypto';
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
const { cleanLines } = await import(`${EXT}/lib/ocr/text/index.ts`);
const require = createRequire(`${EXT}/package.json`);
const ort = await import(pathToFileURL(require.resolve('onnxruntime-web')).href);

const args = process.argv.slice(2);
const flag = (name: string, fallback?: string) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
ort.env.wasm.numThreads = Number(flag('threads', '1'));
// Reader options to try (`--opt padX=0.3,padY=0.1`), on top of the catalog's detector settings.
const OPTIONS: Record<string, number> = Object.fromEntries((flag('opt', '') ?? '').split(',').filter(Boolean).map((p) => { const [k, v] = p.split('='); return [k!, Number(v)]; }));
// `--path boxes`: as the live reader reads (W38): line boxes from the text mask, the recogniser
// only; the detector when that reads nothing.
const PATH = flag('path', 'detector');
const live = PATH === 'boxes' ? { change: await import(`${EXT}/lib/ocr/change.ts`), layout: await import(`${EXT}/lib/ocr/layout.ts`), mask: { width: 640, bright: 140, contrast: 80 } /* live.ts LIVE_MASK (live.ts itself does not load in Node) */ } : undefined;

interface ModelEntry { id: string; repo: string; commit: string; files: { name: string; size: number; sha256: string | null }[] }
const MODELS: ModelEntry[] = JSON.parse(fs.readFileSync(path.join(HERE, 'models.json'), 'utf8'));
const SOURCES: { id: string; lang: string; kind: string }[] = JSON.parse(fs.readFileSync(path.join(HERE, 'sources.json'), 'utf8'));
interface Line { source: string; t: number; text: string; unsure?: boolean; other?: string; note?: string }
const LINES: Line[] = fs.readdirSync(path.join(HERE, 'lines')).filter((f) => f.endsWith('.json')).flatMap((f) => JSON.parse(fs.readFileSync(path.join(HERE, 'lines', f), 'utf8')));

async function modelDir(name: string): Promise<string> {
  if (name.includes('/')) return path.resolve(name);
  const entry = MODELS.find((m) => m.id === name);
  if (!entry) throw new Error(`unknown model ${name} (models.json)`);
  const dir = path.join(OUT, 'models', name);
  for (const f of entry.files) {
    const file = path.join(dir, f.name);
    if (fs.existsSync(file) && fs.statSync(file).size === f.size) continue;
    if (!args.includes('--fetch')) throw new Error(`${file} missing: run with --fetch`);
    fs.mkdirSync(dir, { recursive: true });
    const res = await fetch(`https://huggingface.co/${entry.repo}/resolve/${entry.commit}/${f.name}`);
    if (!res.ok) throw new Error(`${entry.repo} ${f.name}: HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const sum = createHash('sha256').update(bytes).digest('hex');
    if (f.sha256 && sum !== f.sha256) throw new Error(`${entry.repo} ${f.name}: checksum ${sum}`);
    fs.writeFileSync(file, bytes);
    console.log(`fetched ${entry.repo}/${f.name} (${(bytes.length / 1e6).toFixed(1)} MB)`);
  }
  return dir;
}

async function engineFor(det: string, rec: string) {
  const detDir = await modelDir(det);
  const recDir = await modelDir(rec);
  const dict = parseCharacterDict(fs.readFileSync(path.join(recDir, 'inference.yml'), 'utf8'));
  const t0 = performance.now();
  const engine = await PaddleOcr.load(ort, { det: fs.readFileSync(path.join(detDir, 'inference.onnx')), rec: fs.readFileSync(path.join(recDir, 'inference.onnx')), dict }, { ...DET_SETTINGS, ...OPTIONS });
  return { engine, loadMs: performance.now() - t0, recBytes: fs.statSync(path.join(recDir, 'inference.onnx')).size };
}

const squash = (s: string) => s.normalize('NFKC').replace(/\s+/gu, '');
const noPunct = (s: string) => squash(s).replace(/[\p{P}\p{S}]/gu, '');
const len = (s: string) => [...s].length;
const groupOf = (lang: string) => (lang === 'zh-Hant' ? 'zh-Hant' : lang.split('-')[0]!);

async function main() {
  const det = flag('det', 'PP-OCRv6_tiny_det')!;
  const rec = flag('rec', 'PP-OCRv6_small_rec')!;
  const recFor = Object.fromEntries((flag('rec-for', '') ?? '').split(',').filter(Boolean).map((p) => p.split('=') as [string, string]));
  const onlySources = flag('source')?.split(',');
  const onlyLangs = flag('lang')?.split(',');
  const raw = args.includes('--raw');
  const show = flag('show', 'errors');
  const engines = new Map<string, Awaited<ReturnType<typeof engineFor>>>();
  const engineOf = async (lang: string) => {
    const r = recFor[groupOf(lang)] ?? recFor[lang] ?? rec;
    if (!engines.has(r)) engines.set(r, await engineFor(det, r));
    return { name: r, ...engines.get(r)! };
  };

  type Tally = { n: number; chars: number; errs: number; charsNP: number; errsNP: number; exact: number; ms: number[]; lines: number; empty: number; spurious: number };
  const blank = (): Tally => ({ n: 0, chars: 0, errs: 0, charsNP: 0, errsNP: 0, exact: 0, ms: [], lines: 0, empty: 0, spurious: 0 });
  const byLang = new Map<string, Tally>();
  const bySource = new Map<string, Tally>();
  const rows: unknown[] = [];
  let missing = 0;
  for (const line of LINES) {
    const source = SOURCES.find((s) => s.id === line.source);
    if (!source || (onlySources && !onlySources.includes(source.id)) || (onlyLangs && !onlyLangs.includes(groupOf(source.lang)))) continue;
    const file = path.join(OUT, 'bands', source.id, `${line.t.toFixed(2)}.png`);
    if (!fs.existsSync(file)) { missing++; continue; }
    const band = readPng(fs.readFileSync(file));
    const { engine, name } = await engineOf(source.lang);
    const s = performance.now();
    let read;
    if (live) {
      const mask = live.change.textMask(band, live.mask);
      const boxes = live.layout.linesFromMask(mask).map((b: unknown) => live.layout.scaleRect(b, band.width / mask.width, band.height / mask.height));
      read = boxes.length ? (await engine.recognizeBoxes(band, boxes)).lines : [];
      if (!read.length) read = await engine.recognize(band);
    } else read = await engine.recognize(band);
    const ms = performance.now() - s;
    const lines = raw ? read : cleanLines(read, source.lang, { width: band.width });
    const got = lines.map((l: { text: string }) => l.text).join('\n');
    const e = Math.min(len(squash(line.text)), editDistance(squash(line.text), squash(got)));
    const eNP = Math.min(len(noPunct(line.text)), editDistance(noPunct(line.text), noPunct(got)));
    for (const [map, key] of [[byLang, groupOf(source.lang)], [bySource, source.id]] as const) {
      const t = map.get(key) ?? blank();
      t.ms.push(ms);
      t.lines += read.length;
      if (!line.text) {
        // A band with no subtitle (a logo, a banner): anything read is spurious.
        t.empty++;
        if (squash(got)) t.spurious++;
        map.set(key, t);
        continue;
      }
      t.n++;
      t.chars += len(squash(line.text));
      t.errs += e;
      t.charsNP += len(noPunct(line.text));
      t.errsNP += eNP;
      t.exact += e === 0 ? 1 : 0;
      map.set(key, t);
    }
    rows.push({ source: source.id, t: line.t, want: line.text, got, e, eNP, ms: Math.round(ms), rec: name, unsure: line.unsure ?? false, read: read.map((l: { text: string; score: number }) => `${l.text} (${l.score.toFixed(2)})`) });
    const wrong = line.text ? e > 0 : squash(got) !== '';
    if (show === 'all' || (show === 'errors' && wrong)) console.log(`${wrong ? '✗' : '✓'} ${source.id} ${line.t.toFixed(2)}${line.unsure ? ' (unsure)' : ''}\n   want ${JSON.stringify(line.text)}\n   got  ${JSON.stringify(got)}${raw ? '' : `\n   read ${JSON.stringify(read.map((l: { text: string }) => l.text))}`}`);
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
  const table = (map: Map<string, Tally>, title: string) => {
    console.log(`\n| ${title} | lines | CER | CER no punct. | exact lines | text read where there is none | median ms per band | ms per line read |\n|---|---|---|---|---|---|---|---|`);
    let all = blank();
    for (const [k, t] of [...map].sort()) {
      console.log(`| ${k} | ${t.n} | ${((100 * t.errs) / t.chars).toFixed(2)} % | ${((100 * t.errsNP) / t.charsNP).toFixed(2)} % | ${t.exact}/${t.n} (${Math.round((100 * t.exact) / t.n)} %) | ${t.spurious}/${t.empty} | ${Math.round(median(t.ms))} | ${Math.round(t.ms.reduce((a, b) => a + b, 0) / Math.max(1, t.lines))} |`);
      all = { n: all.n + t.n, chars: all.chars + t.chars, errs: all.errs + t.errs, charsNP: all.charsNP + t.charsNP, errsNP: all.errsNP + t.errsNP, exact: all.exact + t.exact, ms: [...all.ms, ...t.ms], lines: all.lines + t.lines, empty: all.empty + t.empty, spurious: all.spurious + t.spurious };
    }
    console.log(`| **all** | ${all.n} | ${((100 * all.errs) / all.chars).toFixed(2)} % | ${((100 * all.errsNP) / all.charsNP).toFixed(2)} % | ${all.exact}/${all.n} (${Math.round((100 * all.exact) / all.n)} %) | ${all.spurious}/${all.empty} | ${Math.round(median(all.ms))} | ${Math.round(all.ms.reduce((a, b) => a + b, 0) / Math.max(1, all.lines))} |`);
  };
  const recs = [...engines.entries()].map(([k, v]) => `${k} (${(v.recBytes / 1e6).toFixed(1)} MB, load ${Math.round(v.loadMs)} ms)`).join(', ');
  console.log(`\n${PATH === 'boxes' ? 'boxes from the text mask (detector when none read), ' : ''}${Object.keys(OPTIONS).length ? `options ${JSON.stringify(OPTIONS)}, ` : ''}detector ${det}, recogniser ${recs}, ${raw ? 'raw lines' : 'cleaned (lib/ocr/text)'}, ${ort.env.wasm.numThreads} thread(s)${missing ? `, ${missing} lines without a captured band (capture.mjs lines)` : ''}`);
  table(byLang, 'language');
  table(bySource, 'source');
  const tag = flag('tag', `${det}+${rec}${Object.entries(recFor).map(([k, v]) => `+${k}=${v}`).join('')}${Object.entries(OPTIONS).map(([k, v]) => `+${k}=${v}`).join('')}${PATH === 'boxes' ? '+boxes' : ''}${raw ? '+raw' : ''}`.replace(/[^\w.+=-]+/gu, '_'));
  fs.mkdirSync(path.join(OUT, 'results'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'results', `${tag}.json`), JSON.stringify({ det, rec, recFor, raw, rows }, null, 1));
}

await main();
