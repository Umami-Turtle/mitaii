// Manga accuracy and comfort (wave 11, W59) in the test build, on the manga page and the reader,
// with the models served by this script from local copies (no download from Hugging Face).
//
// - status    MANGA-18: for Japanese the page reader also offers manga-ocr: its size (about 117 MB),
//             its licence, its author and its training data, before the download.
// - install   the page reader, then manga-ocr: the connection is cut once in the middle of its
//             encoder; the next download goes on from the part where it stopped (the server sees a
//             range that starts there), checked by SHA-256; then ready.
// - read      MANGA-18, MANGA-04: a generated page (manga-ocr/fixtures/demo-ja.png) and a synthetic
//             Japanese page are read with manga-ocr and without it (`better: false`): the text right,
//             the furigana kept beside it, small kana as the dictionary has them; time per page.
// - library   the library's "Reading pages from their pictures" shows both downloads, manga-ocr with Remove.
// - import    MANGA-16, reading on import: a CBZ of two pages imported as Japanese (chosen in the
//             language list, the learned language being German), "Read the pages as they are
//             imported" on: the library shows the reading's progress, then every page has text.
// - side      MANGA-12: in that volume, the sound effects are not drawn until "Sound effects and side
//             notes" is switched on; then drawn, marked (dashed, a title saying they are unsure);
//             switched off, gone again.
// - scan      READ-24: a PDF holding only a scanned page (German) chosen in the reader opens in the
//             manga reader as a book volume; its page is read there by itself; German words.
// - remove    manga-ocr removed: not ready any more, the page reader still ready.
//
//   node wave11-manga.mjs <chromium|firefox> [--shots dir] [--only status,install,read,...] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLICK, setUp, sleep } from './lib/harness.mjs';
import { inPage as run } from './manga-ocr/in-page.mjs';
import { lev, norm } from './manga-ocr/score.mjs';

const require = createRequire(new URL('../extension/package.json', import.meta.url));
const { zipSync } = await import(require.resolve('fflate'));

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MODELS = path.join(ROOT, 'target/w27/models');
const MOCR = path.join(ROOT, 'target/wave11/w59/models/manga-ocr');
const BENCH = path.join(ROOT, 'target/wave10/w49/bench/synth');
const FIXTURE = new URL('./manga-ocr/fixtures/', import.meta.url);
const demoTruth = JSON.parse(fs.readFileSync(new URL('demo-ja.json', FIXTURE), 'utf8'));
const demoPng = fs.readFileSync(new URL('demo-ja.png', FIXTURE));
for (const need of [MODELS, MOCR, path.join(BENCH, 'ja-v-00.png'), path.join(BENCH, 'de-h-01.jpg')])
  if (!fs.existsSync(need)) throw new Error(`missing ${need}: see packages/e2e/README.md (wave11-manga.mjs) for how to get it`);

// ------------------------------------------------------------------ the local model server

/** The catalog's addresses → local files (the files are the same bytes: the checksums are checked). */
function localFile(url) {
  const name = url.slice(url.lastIndexOf('/') + 1);
  if (url.includes('PP-OCRv6_tiny_det_onnx')) return path.join(MODELS, 'PP-OCRv6_tiny_det_onnx', name);
  if (url.includes('PP-OCRv6_small_rec_onnx')) return path.join(MODELS, 'PP-OCRv6_small_rec_onnx', name);
  if (url.includes('manga-ocr')) return path.join(MOCR, name);
  return undefined;
}

const served = [];
/** Cut the connection once, when a range starting at or after this byte of the encoder is asked for. */
let cutEncoderAt;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1').searchParams.get('u') ?? '';
  const file = localFile(u);
  if (!file || !fs.existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  const size = fs.statSync(file).size;
  const range = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '');
  served.push(`${path.basename(file)} ${range ? `${range[1]}-${range[2]}` : 'all'}`);
  if (range && cutEncoderAt !== undefined && file.includes('encoder') && Number(range[1]) >= cutEncoderAt) {
    cutEncoderAt = undefined;
    res.writeHead(206, { 'content-range': `bytes ${range[1]}-${range[2]}/${size}`, 'content-length': Number(range[2]) - Number(range[1]) + 1 });
    res.write(Buffer.alloc(1000));
    setTimeout(() => res.destroy(), 50);
    return;
  }
  if (range) {
    const start = Number(range[1]);
    const end = Math.min(Number(range[2]), size - 1);
    res.writeHead(206, { 'content-type': 'application/octet-stream', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': size });
    fs.createReadStream(file).pipe(res);
  }
});
// 8791, or next to this lane's site when regress.mjs runs checks side by side.
const MODEL_PORT = process.env.E2E_SITE_PORT ? Number(process.env.E2E_SITE_PORT) + 120 : 8791;
await new Promise((r) => server.listen(MODEL_PORT, '127.0.0.1', r));
const MODEL_HOST = `http://127.0.0.1:${MODEL_PORT}`;

// ------------------------------------------------------------------ test files

/** A PDF with one JPEG picture per page and no text (a scan), written by hand (as wave10-manga.mjs). */
function pdfOf(jpegs, width, height, pixels) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add(null);
  const pagesObj = add(null);
  const kids = [];
  for (const jpeg of jpegs) {
    const image = add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${pixels[0]} /Height ${pixels[1]} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`), jpeg, Buffer.from('\nendstream')]));
    const draw = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;
    const content = add(Buffer.from(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    kids.push(add(Buffer.from(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`)));
  }
  objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  objects[pagesObj - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const parts = [Buffer.from('%PDF-1.4\n')];
  const offsets = [];
  let at = parts[0].length;
  objects.forEach((body, i) => {
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    offsets.push(at);
    parts.push(chunk);
    at += chunk.length;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${at}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}

const h = await setUp('wave11-manga.mjs');
const { site } = h;
const PAGE = '/manga.html';
const facts = {};
const inPage = (key, fn, arg, seconds) => run(h, PAGE, key, fn, arg, seconds);

// the test site serves the files the page takes
const files = fs.mkdtempSync(path.join(site.dir, 'w59-'));
const web = (name) => `${site.origin}/${path.basename(files)}/${name}`;
const japanesePage = fs.readFileSync(path.join(BENCH, 'ja-v-00.png'));
fs.writeFileSync(path.join(files, 'demo-ja.png'), demoPng);
fs.writeFileSync(path.join(files, 'ja-v-00.png'), japanesePage);
fs.writeFileSync(path.join(files, 'test2.cbz'), Buffer.from(zipSync({ '01.png': new Uint8Array(demoPng), '02.png': new Uint8Array(japanesePage) })));
fs.writeFileSync(path.join(files, 'scan.pdf'), pdfOf([fs.readFileSync(path.join(BENCH, 'de-h-01.jpg'))], 427, 601, [854, 1202]));
const sfx = JSON.parse(fs.readFileSync(path.join(BENCH, 'ja-v-00.json'), 'utf8')).blocks.filter((b) => b.kind === 'sfx').length;

/** Page-side: puts files (from the test site) on the file input matching `selector`. */
const PUT_FILES = async ([selector, list]) => {
  const input = document.querySelector(selector);
  if (!input) throw new Error(`no file input ${selector}`);
  const dt = new DataTransfer();
  for (const [url, name] of list) dt.items.add(new File([await (await fetch(url)).blob()], name));
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return dt.files.length;
};

/** Page-side: the manga library's database, read directly. */
const MANGA_DB = async (store) => {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open('mitaii-manga');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  try {
    return await new Promise((res, rej) => {
      const r = db.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  } finally {
    db.close();
  }
};

const cer = (want, got) => {
  const w = norm(want);
  return { errors: lev(w, norm(got)), chars: [...w].length };
};

try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  await h.open(`${origin}${PAGE}`);
  await h.until(() => h.evaluate(PAGE, () => (typeof globalThis.mitaiiMangaOcr === 'function' && typeof globalThis.mitaiiMangaOcrHost === 'function') || null), 'the manga page did not expose the page reader (test build only)');
  await h.evaluate(PAGE, (base) => (globalThis.mitaiiMangaOcrHost(base), 1), MODEL_HOST);

  if (h.wants('status')) {
    const out = await inPage('status', async () => ({ ja: await globalThis.mitaiiMangaOcr().status('ja'), de: await globalThis.mitaiiMangaOcr().status('de') }));
    assert.ok(!out.error, out.error);
    const { ja, de } = out.value;
    assert.equal(de.better, undefined, 'manga-ocr is offered for Japanese only');
    assert.equal(ja.better.ready, false);
    assert.ok(ja.better.size > 100e6 && ja.better.size < 130e6, `manga-ocr size ${ja.better.size}`);
    assert.match(ja.better.licence, /manga-ocr by Maciej Budyś \(kha-white\), Apache-2\.0 licence, made with the Manga109-s, CC-100 datasets/);
    h.say('status', `manga-ocr: ${(ja.better.size / 1e6).toFixed(1)} MB, “${ja.better.licence}”`);
  }

  if (['install', 'read', 'library', 'import', 'side', 'scan', 'remove'].some((s) => h.wants(s))) {
    let t0 = Date.now();
    const reader = await inPage('reader', async () => {
      await globalThis.mitaiiMangaOcr().prepare('ja');
      return (await globalThis.mitaiiMangaOcr().status('ja')).ready;
    }, undefined, 300);
    assert.ok(!reader.error && reader.value, `the page reader did not install: ${reader.error}`);
    // manga-ocr, cut off in the middle of its encoder (after three parts of 8 MB)
    served.length = 0;
    cutEncoderAt = 3 * 8 * 1024 * 1024;
    t0 = Date.now();
    const first = await inPage('better1', async () => {
      try {
        await globalThis.mitaiiMangaOcr().prepareBetter('ja');
        return { done: true };
      } catch (error) {
        return { failed: String(error.message ?? error), status: (await globalThis.mitaiiMangaOcr().status('ja')).better };
      }
    }, undefined, 600);
    assert.ok(!first.error, first.error);
    assert.ok(first.value.failed, 'the cut download should fail');
    const firstServed = [...served];
    assert.ok(first.value.status.downloadBytes < first.value.status.size - 50e6, `what is left after the cut: ${first.value.status.downloadBytes}`);
    served.length = 0;
    const second = await inPage('better2', async () => {
      const steps = [];
      await globalThis.mitaiiMangaOcr().prepareBetter('ja', (done, total) => steps.push([done, total]));
      return { steps: steps.length, first: steps.slice(0, 6), status: (await globalThis.mitaiiMangaOcr().status('ja')).better };
    }, undefined, 600);
    assert.ok(!second.error, `the download did not finish: ${second.error}`);
    assert.equal(second.value.status.ready, true);
    // the second download fetched neither the vocabulary nor the decoder again, and began the encoder where it stopped
    assert.ok(!served.some((s) => s.startsWith('vocab') || s.startsWith('decoder')), `fetched again: ${served.join(', ')}`);
    assert.match(served[0], new RegExp(`^encoder_model_int8\\.onnx ${3 * 8 * 1024 * 1024}-`), `first range asked again: ${served[0]}`);
    // progress: the vocabulary and the decoder already there, then the encoder's three stored parts, counted without fetching
    assert.equal(second.value.first[4][0], 24072 + 29627936 + 3 * 8 * 1024 * 1024, `progress: ${JSON.stringify(second.value.first)}`);
    facts.installSeconds = (Date.now() - t0) / 1000;
    if (h.wants('install')) h.say('install', `cut after ${firstServed.length} requests (“${first.value.failed}”), went on from byte ${3 * 8 * 1024 * 1024} of the encoder; ready in ${facts.installSeconds.toFixed(1)} s`);
  }

  if (h.wants('read')) {
    const read = async ([demo, page]) => {
      const blob = async (url) => (await fetch(url)).blob();
      const out = {};
      for (const [name, url] of [['demo', demo], ['page', page]]) {
        const b = await blob(url);
        let t = performance.now();
        const plain = await globalThis.mitaiiMangaOcr().readPage(b, { lang: 'ja', better: false });
        const plainMs = performance.now() - t;
        // the first read with manga-ocr loads it
        t = performance.now();
        const better = await globalThis.mitaiiMangaOcr().readPage(b, { lang: 'ja' });
        const betterMs = performance.now() - t;
        out[name] = { plain, better, plainMs: Math.round(plainMs), betterMs: Math.round(betterMs) };
      }
      return out;
    };
    const out = await inPage('read', read, [web('demo-ja.png'), web('ja-v-00.png')], 600);
    assert.ok(!out.error, `reading failed: ${out.error}`);
    const { demo, page } = out.value;
    assert.match(demo.better.engine, /manga-ocr/);
    assert.doesNotMatch(demo.plain.engine, /manga-ocr/);
    // the demo page: three bubbles, text right, furigana beside it
    assert.equal(demo.better.blocks.length, demoTruth.blocks.length);
    let d = { errors: 0, chars: 0 };
    for (const [i, want] of demoTruth.blocks.entries()) {
      const c = cer(want.lines.join(''), demo.better.blocks[i].lines.join(''));
      d = { errors: d.errors + c.errors, chars: d.chars + c.chars };
    }
    for (const b of demo.better.blocks) h.note(`demo: ${b.lines.join(' / ')}  ruby ${JSON.stringify((b.ruby ?? []).map((r) => `${b.lines[r.line].slice(r.start, r.end)}=${r.reading}`))}`);
    assert.equal(d.errors, 0, `the demo page read with ${d.errors} errors`);
    const rubies = demo.better.blocks.flatMap((b, i) => (b.ruby ?? []).map((r) => `${i}:${b.lines[r.line].slice(r.start, r.end)}=${r.reading}`));
    assert.ok(rubies.length >= 8, `furigana kept: ${rubies.join(' ')}`);
    // the synthetic page: bubbles (not the sound effects) against the truth, both ways
    const truth = JSON.parse(fs.readFileSync(path.join(BENCH, 'ja-v-00.json'), 'utf8'));
    const score = (text) => {
      let errors = 0;
      let chars = 0;
      const sx = text.width / truth.width;
      for (const t of truth.blocks.filter((b) => b.kind !== 'sfx')) {
        const hit = text.blocks.filter((b) => {
          const [x0, y0, x1, y1] = b.box.map((v) => v / sx);
          const ix = Math.max(0, Math.min(x1, t.box[2]) - Math.max(x0, t.box[0]));
          const iy = Math.max(0, Math.min(y1, t.box[3]) - Math.max(y0, t.box[1]));
          return ix * iy > 0.3 * Math.min((t.box[2] - t.box[0]) * (t.box[3] - t.box[1]), (x1 - x0) * (y1 - y0));
        });
        const c = cer(t.lines.join(''), hit.map((b) => b.lines.join('')).join(''));
        errors += c.errors;
        chars += c.chars;
      }
      return errors / chars;
    };
    facts.page = { plainCer: +(score(page.plain) * 100).toFixed(1), betterCer: +(score(page.better) * 100).toFixed(1), plainMs: page.plainMs, betterMs: page.betterMs, demoPlainMs: demo.plainMs, demoBetterMs: demo.betterMs };
    assert.ok(facts.page.betterCer <= facts.page.plainCer, `manga-ocr read worse: ${JSON.stringify(facts.page)}`);
    assert.ok(facts.page.betterCer <= 8, `CER with manga-ocr ${facts.page.betterCer} %`);
    h.say('read', `demo page right with manga-ocr (${demo.betterMs} ms, ${demo.plainMs} ms without); synthetic page CER ${facts.page.plainCer} % → ${facts.page.betterCer} %, ${(page.plainMs / 1000).toFixed(1)} s → ${(page.betterMs / 1000).toFixed(1)} s`);
    // the page with its text drawn over, for the screenshot
    await h.evaluate(PAGE, ([url, text]) => {
      const host = document.createElement('div');
      host.id = 'w59-shot';
      host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fff;overflow:auto';
      const scale = 900 / text.width;
      const img = document.createElement('img');
      img.src = url;
      img.style.cssText = `position:absolute;left:0;top:0;width:900px;height:${text.height * scale}px`;
      host.append(img);
      for (const block of text.blocks) {
        const label = document.createElement('div');
        label.lang = 'ja';
        label.textContent = block.lines.join('');
        label.style.cssText = `position:absolute;left:${Math.max(0, block.box[0] * scale - 30)}px;top:${block.box[3] * scale + 2}px;font:13px sans-serif;background:${block.side ? '#ffe3c2' : '#d8f5d0'};padding:1px 3px`;
        host.append(label);
      }
      document.body.append(host);
      return 1;
    }, [web('ja-v-00.png'), page.better]);
    await sleep(400);
    await h.shot(PAGE, 'read');
    await h.evaluate(PAGE, () => (document.getElementById('w59-shot')?.remove(), 1));
  }

  if (h.wants('library') || h.wants('import') || h.wants('side')) {
    await h.open(`${origin}${PAGE}`);
    await h.evaluate(PAGE, (base) => (globalThis.mitaiiMangaOcrHost(base), 1), MODEL_HOST);
    // (W65: one level down once the page reader is there)
    await h.until(() => h.evaluate(PAGE, () => {
      const trigger = document.querySelector('.models [data-slot="collapsible-trigger"]');
      if (trigger?.getAttribute('aria-expanded') === 'false') trigger.click();
      return trigger?.getAttribute('aria-expanded') === 'true' || null;
    }), 'the downloads section did not open');
    const models = await h.until(() => h.evaluate(PAGE, () => {
      const rows = [...document.querySelectorAll('.model-row')].map((r) => ({ name: r.getAttribute('aria-label'), text: r.innerText.replace(/\s+/g, ' '), buttons: [...r.querySelectorAll('[data-slot="button"], button')].map((x) => x.textContent) }));
      return rows.length === 2 ? rows : null;
    }), 'the downloads section did not show');
    assert.match(models[1].text, /Downloaded/);
    assert.ok(models[1].buttons.includes('Remove'), `manga-ocr row: ${JSON.stringify(models[1])}`);
    assert.match(models[1].text, /kha-white/);
    if (h.wants('library')) h.say('library', `${models.map((m) => m.name).join(' and ')} downloaded; manga-ocr can be removed`);
  }

  if (h.wants('import') || h.wants('side')) {
    // the language list: Japanese, though the learned language is German
    await h.until(() => h.evaluate(PAGE, () => {
      const trigger = document.querySelector('.import-options [data-slot="collapsible-trigger"]');
      if (trigger?.getAttribute('aria-expanded') === 'false') trigger.click();
      return trigger?.getAttribute('aria-expanded') === 'true' || null;
    }), 'the options for adding did not open');
    await h.evaluate(PAGE, () => {
      const trigger = [...document.querySelectorAll('.import-options [role="combobox"], .import-options button')].find((x) => /As the files say/.test(x.textContent));
      if (!trigger) throw new Error('no language list');
      trigger.click();
      return 1;
    });
    await h.until(() => h.evaluate(PAGE, () => {
      const option = [...document.querySelectorAll('[role="option"]')].find((o) => /^Japanese$/.test(o.textContent.trim()));
      if (!option) return null;
      option.click();
      return 1;
    }), 'no Japanese in the language list');
    // reading on import is offered once the page reader is there for the language
    await h.until(() => h.evaluate(PAGE, () => {
      const row = [...document.querySelectorAll('.import .setting')].find((r) => /Read the pages as they are imported/.test(r.textContent));
      const sw = row?.querySelector('[role="switch"]');
      if (!sw) return null;
      if (sw.getAttribute('aria-checked') !== 'true') sw.click();
      return sw.getAttribute('aria-checked') === 'true' || null;
    }), 'reading on import was not offered');
    // (Chromium: say if the page crashes or logs an error while the volume is read)
    const watched = h.b.browser && (await h.b.browser.pages()).find((p) => p.url().includes(PAGE));
    watched?.on('error', (e) => console.log(`  page crashed: ${e.message}`));
    watched?.on('pageerror', (e) => console.log(`  page error: ${e.message}`));
    watched?.on('console', (m) => m.type() === 'error' && console.log(`  console: ${m.text().slice(0, 300)}`));
    await h.evaluate(PAGE, PUT_FILES, ['.import input[type="file"]:not([webkitdirectory])', [[web('test2.cbz'), 'テスト 2.cbz']]]);
    const seen = new Set();
    const done = await h.until(async () => {
      if (!(await h.b.tabs()).some((u) => u.includes(PAGE))) console.log(`  tabs: ${JSON.stringify(await h.b.tabs())}`);
      const state = await h.evaluate(PAGE, () => ({ job: document.querySelector('.volume-job')?.textContent ?? '', facts: document.querySelector('.volume .volume-text .muted')?.textContent ?? '' }));
      if (state.job) seen.add(state.job);
      return /text on every page|Text auf jeder Seite/i.test(state.facts) ? state : null;
    }, 'the imported volume was not read', 300);
    const volumes = await h.evaluate(PAGE, MANGA_DB, 'volumes');
    const volume = volumes.find((v) => v.title.startsWith('テスト'));
    assert.equal(volume.lang, 'ja');
    assert.equal(volume.direction, 'rtl');
    const texts = (await h.evaluate(PAGE, MANGA_DB, 'texts')).filter((t) => t.volume === volume.id);
    assert.equal(texts.length, 2);
    assert.ok(texts.every((t) => /manga-ocr/.test(t.text.engine)), 'read with manga-ocr');
    facts.volume = volume.id;
    h.say('import', `imported as Japanese (learned: German), read as imported (${[...seen].join(' → ') || 'progress not caught'}), ${done.facts}`);
  }

  if (h.wants('side')) {
    await h.open(`${origin}${PAGE}?v=${encodeURIComponent(facts.volume)}&p=1`);
    const count = () => h.evaluate(PAGE, () => ({ all: document.querySelectorAll('.mpage .mblock').length, side: document.querySelectorAll('.mpage .mblock.side').length, title: document.querySelector('.mblock.side')?.title ?? '', outline: document.querySelector('.mblock.side') ? getComputedStyle(document.querySelector('.mblock.side')).outlineStyle : '' }));
    const before = await h.until(async () => {
      const c = await count();
      return c.all > 0 ? c : null;
    }, 'the page had no text layer');
    assert.equal(before.side, 0, 'side text drawn while the switch is off');
    const flip = () => h.evaluate(PAGE, () => {
      if (!document.querySelector('.manga-tools [data-open], .manga-tools[data-open]')) [...document.querySelectorAll('.manga-tools button, .manga-tools [data-slot="button"]')].find((b) => /Page settings/.test(b.textContent))?.click();
      return 1;
    }).then(() => h.until(() => h.evaluate(PAGE, () => {
      const row = [...document.querySelectorAll('.manga-tools .setting')].find((r) => /Sound effects and side notes/.test(r.textContent));
      const sw = row?.querySelector('[role="switch"]');
      if (!sw) return null;
      sw.click();
      return sw.getAttribute('aria-checked') ?? 'clicked';
    }), 'no side text switch'));
    await flip();
    const on = await h.until(async () => {
      const c = await count();
      return c.side > 0 ? c : null;
    }, 'side text not drawn with the switch on');
    assert.match(on.title, /less certainty/);
    assert.equal(on.outline, 'dashed');
    await h.shot(PAGE, 'side');
    await flip();
    const off = await h.until(async () => {
      const c = await count();
      return c.side === 0 ? c : null;
    }, 'side text still drawn with the switch off');
    assert.equal(off.all, before.all);
    h.say('side', `${before.all} blocks; with the switch ${on.all} (${on.side} sound effects or side notes of ${sfx} drawn, dashed, “${on.title}”); off again ${off.all}`);
  }

  if (h.wants('scan')) {
    await h.open(`${origin}/reader.html`);
    await h.until(() => h.evaluate('/reader.html', () => document.querySelector('input[type="file"]') !== null || null), 'the reader did not show its file input');
    await h.evaluate('/reader.html', PUT_FILES, ['input[type="file"]', [[web('scan.pdf'), 'Scan.pdf']]]);
    // (W65: the language is asked for first, the learned one chosen beforehand)
    await h.until(() => h.evaluate('/reader.html', CLICK, ['^Open it$', '.scan-question']), 'the language of the scan was not asked for', 60);
    await h.until(async () => (await h.b.tabs()).some((u) => u.includes('/manga.html?v=')), 'the scan did not open in the manga reader', 60);
    const url = (await h.b.tabs()).find((u) => u.includes('/manga.html?v='));
    const id = decodeURIComponent(/v=([^&]+)/.exec(url)[1]);
    const read = await h.until(async () => {
      const texts = (await h.evaluate('/manga.html', MANGA_DB, 'texts')).filter((t) => t.volume === id);
      return texts.length ? texts[0].text : null;
    }, 'the scanned page was not read', 300);
    const volume = (await h.evaluate('/manga.html', MANGA_DB, 'volumes')).find((v) => v.id === id);
    assert.equal(volume.document, true);
    assert.equal(volume.lang, 'de');
    assert.equal(volume.source, 'pdf');
    const words = read.blocks.map((b) => b.lines.join(' ')).join(' ');
    assert.match(words, /GLAUBE|SCHLÜSSEL|Ruhe|gefunden/i);
    await h.until(() => h.evaluate('/manga.html', () => document.querySelectorAll('.mpage .mblock').length || null), 'no text layer over the scan');
    await h.shot('/manga.html', 'scan');
    h.say('scan', `the scanned PDF opened in the manga reader as a German book volume; its page read by itself: ${read.blocks.length} blocks (“${words.slice(0, 60)}…”)`);
  }

  if (h.wants('remove')) {
    const out = await run(h, '/manga.html', 'remove', async () => {
      await globalThis.mitaiiMangaOcr().removeBetter('ja');
      const s = await globalThis.mitaiiMangaOcr().status('ja');
      return { better: s.better.ready, reader: s.ready, left: s.better.downloadBytes };
    }, undefined, 60);
    assert.ok(!out.error, out.error);
    assert.deepEqual([out.value.better, out.value.reader], [false, true]);
    h.say('remove', `manga-ocr removed (${(out.value.left / 1e6).toFixed(1)} MB to download again); the page reader kept`);
  }

  console.log(`\nall checked (${h.browserName}): ${h.results.join(', ')}`);
  console.log(JSON.stringify(facts));
} catch (error) {
  console.error(`✗ ${h.step}: ${error.stack ?? error}`);
  await h.shot(PAGE, 'failure').catch(() => {});
  process.exitCode = 1;
} finally {
  await h.b.close();
  await h.site.close?.();
  server.close();
}
