// The manga page reader's benchmark (MANGA-02, W49): the real models, in the manga page's worker of a
// hidden browser, over the benchmark pages; prints accuracy and speed per group of pages.
//
// The pages are made, not kept in the repository (about 6 MB and 20 MB):
//
//   python3 manga-ocr/make-pages.py --out ../../target/wave10/w49/bench/synth   # 36 synthetic pages
//   python3 manga-ocr/pepper-carrot.py --out ../../target/wave10/w49/bench/pc   # 36 Pepper&Carrot pages (CC BY 4.0)
//
// Synthetic pages (Noto Sans/Serif CJK, OFL): Japanese vertical with furigana (ja-v), Japanese
// horizontal (ja-h), traditional Chinese vertical (zh-hant-v), simplified Chinese horizontal
// (zh-hans-h), German horizontal (de-h); with art, screentone, speed lines, bubbles with tails, sound
// effects and side text, some pages scaled down, blurred and saved as JPEG. The truth is where each
// block, column and furigana run was drawn. Pepper&Carrot (David Revoy, CC BY 4.0): the published
// Japanese, Chinese and German pages, the truth from the episodes' SVG sources (text only, no boxes).
//
// Per group: character error rate (CER, NFKC, spaces ignored), blocks missed and invented, exact
// blocks, furigana right (reading on the right characters), columns found as drawn, side text kept
// apart (marked unsure) or leaked into the text, and seconds per page (models loaded; the first page,
// which loads them, is reported apart). Results: target/wave10/w49/bench-<browser>-<set>.json.
//
//   node manga-ocr-bench.mjs <chromium|firefox> [--set synth|pc] [--pages N] [--only ja-v,de-h] [--no-build]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setUp } from './lib/harness.mjs';
import { inPage } from './manga-ocr/in-page.mjs';
import { add, scoreBoxes, scoreText, summary } from './manga-ocr/score.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const SET = flag('set', 'synth');
const ONLY = flag('only')?.split(',');
const PAGES = Number(flag('pages', '999'));
const ROOT = fileURLToPath(new URL('../../target/wave10/w49/', import.meta.url));
const DIR = `${ROOT}bench/${SET}`;
if (!fs.existsSync(`${DIR}/index.json`)) {
  console.error(`No benchmark pages in ${DIR}: make them first (see the top of this file).`);
  process.exit(2);
}
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`, 'utf8'))
  .filter((p) => !ONLY || ONLY.some((o) => p.id.startsWith(o)))
  .slice(0, PAGES);

const h = await setUp('manga-ocr-bench.mjs', { env: { WXT_E2E_VOICES: '1' } });
const { b } = h;
const PAGE = '/manga.html';
const group = (id) => id.replace(/-\d+$/, '').replace(/-e\d+p\d+$/, '');

try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  await h.open(`${origin}${PAGE}`);
  await h.until(() => h.evaluate(PAGE, () => typeof globalThis.mitaiiMangaOcr === 'function' || null), 'the manga page did not expose the page reader (test build only)');
  const t0 = Date.now();
  const prepared = await inPage(h, PAGE, 'prepare', async () => globalThis.mitaiiMangaOcr().prepare('ja'), undefined, 300);
  if (prepared.error) throw new Error(`download failed: ${prepared.error}`);
  console.log(`models downloaded in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  const groups = {};
  const times = {};
  const counts = {};
  const out = [];
  let first;
  for (const [n, p] of index.entries()) {
    const truth = JSON.parse(fs.readFileSync(`${DIR}/${p.id}.json`, 'utf8'));
    const file = `${DIR}/${p.file ?? truth.file}`;
    const type = file.endsWith('.png') ? 'image/png' : 'image/jpeg';
    const answer = await inPage(h, PAGE, `page${n}`, async ([base64, type, lang]) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const t = performance.now();
      const text = await globalThis.mitaiiMangaOcr().readPage(new Blob([bytes], { type }), { lang, sideText: true });
      return { text, ms: performance.now() - t };
    }, [fs.readFileSync(file).toString('base64'), type, truth.lang], 300);
    if (answer.error) throw new Error(`${p.id}: ${answer.error}`);
    const { text, ms } = answer.value;
    out.push({ id: p.id, ms: Math.round(ms), read: text });
    if (n === 0) {
      first = ms;
      console.log(`first page (loads the models): ${(ms / 1000).toFixed(1)} s`);
    }
    const g = group(p.id);
    const s = truth.blocks[0]?.box ? scoreBoxes(truth, text) : scoreText(truth, text);
    add((groups[g] ??= {}), s);
    if (n > 0) {
      times[g] = (times[g] ?? 0) + ms;
      counts[g] = (counts[g] ?? 0) + 1;
    }
    process.stdout.write(`\r${n + 1}/${index.length} ${p.id} ${(ms / 1000).toFixed(1)} s   `);
  }
  process.stdout.write('\n');
  // seconds per page over the pages read with the models loaded (the first page loads them)
  const pagesOf = (g) => index.filter((p) => group(p.id) === g).length;
  const rows = Object.entries(groups).map(([g, t]) => ({ group: g, ...summary(t, counts[g] ? (times[g] / counts[g]) * pagesOf(g) : 0, pagesOf(g)) }));
  for (const r of rows) console.log(JSON.stringify(r));
  const result = { browser: b.version, set: SET, pages: index.length, firstPageMs: Math.round(first ?? 0), at: new Date().toISOString(), rows, out };
  fs.mkdirSync(ROOT, { recursive: true });
  fs.writeFileSync(`${ROOT}bench-${h.browserName}-${SET}.json`, JSON.stringify(result));
  console.log(`\n${b.version}: ${index.length} pages; results in target/wave10/w49/bench-${h.browserName}-${SET}.json`);
} catch (error) {
  console.error(`\n✗ ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await b.close();
  h.site.close();
}
