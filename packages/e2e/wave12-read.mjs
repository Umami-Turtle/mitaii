// Reading, manga, pictures and dictionary search (wave 12, W65) in the test build.
//
// - cbr       MANGA-15, MANGA-01: CBR files made with RAR 6.24 (RAR 4 stored and compressed, RAR 5
//             solid) chosen on the manga page become volumes with their pages in order and a page is
//             shown; a locked one and a broken one are refused, each with its own message; the
//             decoder is loaded only then. With target/wave12/w65/cbr (100 MB archives, see
//             README.md) also the time, the longest frame and the memory.
// - scan      READ-24: an EPUB whose pages are only pictures, saying nothing true about its language,
//             chosen in the reader: the language is asked for with a guess from the title, and the
//             book opens on the manga page and is read, furigana beside the words. A book with one
//             picture chapter: its text read under the picture when asked.
// - shot      OCR-08: a screenshot of a chat pasted on the manga page: opened, read as paragraphs in
//             order; a Chinese one pasted while learning German is noticed and read again as Chinese.
// - out       READ-25: a highlight with a note becomes a sentence card with the note on its back, and
//             goes out as Markdown and CSV; Undo takes the card back.
// - zhuyin    READ-23: 行 under xíng and under ㄏㄤˊ in a Chinese page are looked up as two words.
// - link      READ-26: the page a link leads to read from the right-click menu without opening it; an
//             address pasted on the start screen; a page that is not there.
// - novel     READ-17: a Syosetu chapter (the site's markup, answered in the page) kept as a novel, the
//             next chapter added when asked for, nothing else fetched, the place kept.
// - parallel  READ-14: a book's translation from a file, matched, blurred, beside and under.
// - ai        AI-17 (and READ-14): a chapter and a manga volume prepared with a stand-in service.
// - save      MANGA-20: the library saved (Chromium: to a folder, Firefox: as downloads) and read back.
// - dict      DICT-06: a StarDict dictionary imported from its loose files. DICT-18, DICT-32: an imported dictionary searched by meaning and with *…; the time *…
//             takes on the Japanese pack.
// - feeds     READ-15: a site's feed found from its address, articles ordered by the share of words known,
//             one read; new articles only when asked for.
// - pages     the reader, manga and dictionary pages at 1280 and 700 px, nothing wider than the window.
// - lookups   DICT-33: lookups saved as CSV, cards made of several, Undo.
// - short     the reader in a window 420 px high with every panel open: its paper reaches under all of it.
//
//   packages/e2e/slot.sh wave12-read <chromium|firefox> [--shots dir] [--only cbr,...]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { OPENAI_MODELS, STUB_KEY, startAiStub } from './lib/ai-stub.mjs';
import { SMALL_TITLE, smallDictionary } from './lib/fixtures.mjs';
import { CATCH_DOWNLOADS, CLICK, setUp, sleep } from './lib/harness.mjs';
import { inPage } from './manga-ocr/in-page.mjs';
import { installReader, serveModels } from './lib/models.mjs';
import { lev, norm } from './manga-ocr/score.mjs';
import { browserMemory, watchMemory } from './lib/memory.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CBR = path.join(ROOT, 'packages/extension/test/fixtures/cbr');
const BIG = path.join(ROOT, 'target/wave12/w65/cbr');

const TEXTS = path.join(ROOT, 'target/wave12/w65/bench/texts');
const { zipSync, strToU8 } = await import(createRequire(new URL('../extension/package.json', import.meta.url)).resolve('fflate'));

const XHTML = (lang, title, body) => `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" lang="${lang}"><head><title>${title}</title></head><body>${body}</body></html>`;
/** An EPUB of chapters `[title, body]`, with pictures `{name: bytes}`. */
function epub(title, lang, chapters, pictures = {}) {
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OPS/book.opf': strToU8(`<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">w65</dc:identifier><dc:title>${title}</dc:title>${lang ? `<dc:language>${lang}</dc:language>` : ''}</metadata><manifest>${Object.keys(pictures).map((n, i) => `<item id="p${i}" href="${n}" media-type="image/png"/>`).join('')}${chapters.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`),
  };
  for (const [name, bytes] of Object.entries(pictures)) files[`OPS/${name}`] = new Uint8Array(bytes);
  chapters.forEach(([name, body], i) => (files[`OPS/c${i}.xhtml`] = strToU8(XHTML(lang || 'en', name, body))));
  return Buffer.from(zipSync(files));
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAG7buVgAAAABJRU5ErkJggg==', 'base64');
/** A CBZ with its text in a .mokuro file: per page the bubbles' lines. The pictures are a white dot. */
function mokuroCbz(title, lang, pages) {
  const files = {};
  pages.forEach((_, i) => (files[`${i + 1}.png`] = [new Uint8Array(PNG), { level: 0 }]));
  files[`${title}.mokuro`] = strToU8(JSON.stringify({
    version: '0.2.1', title, title_uuid: `t-${title}`, volume: title, volume_uuid: `v-${title}`, ...(lang && { mitaii: { format: 1, id: `w65-${title.toLowerCase().replace(/\W/g, '')}`, series: title, title, lang } }),
    pages: pages.map((bubbles, i) => ({ version: '0.2.1', img_width: 600, img_height: 800, img_path: `${i + 1}.png`, blocks: bubbles.map((line, n) => ({ box: [60, 60 + n * 120, 540, 150 + n * 120], vertical: false, font_size: 28, lines: [line], lines_coords: [[[60, 60 + n * 120], [540, 60 + n * 120], [540, 150 + n * 120], [60, 150 + n * 120]]] })) })),
  }));
  return Buffer.from(zipSync(files));
}

const h = await setUp('wave12-read.mjs');
const { site } = h;
const facts = {};
const files = fs.mkdtempSync(path.join(site.dir, 'w65-'));
const web = (name) => `${site.origin}/${path.basename(files)}/${name}`;
const serve = (name, source) => (typeof source === 'string' ? fs.copyFileSync(source, path.join(files, name)) : fs.writeFileSync(path.join(files, name), source));

/** Page-side: puts files (from the test site) on the file input matching `selector`. */
const PUT_FILES = async ([selector, list]) => {
  const input = document.querySelector(selector);
  if (!input) throw new Error(`no file input ${selector}`);
  const dt = new DataTransfer();
  for (const [url, name] of list) dt.items.add(new File([await (await fetch(url)).blob()], name));
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return list.length; // (Chromium empties the input's list once the page has taken the files)
};

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
/** Fails when axe-core finds a violation on a page as it is now. */
async function accessible(page, what) {
  if (!(await h.evaluate(page, () => typeof window.axe === 'object'))) await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
  const found = await h.evaluate(page, async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] });
    return r.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)) }));
  });
  assert.deepEqual(found, [], `axe-core, ${what}: ${JSON.stringify(found)}`);
}

/** Page-side: every record of a store of the manga library's database. */
const MANGA_DB = async (store) => {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open('mitaii-manga');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  try {
    return await new Promise((res, rej) => {
      const r = db.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => res(r.result.map((x) => (x.blob ? { ...x, blob: x.blob.size } : x)));
      r.onerror = () => rej(r.error);
    });
  } finally {
    db.close();
  }
};

/** Page-side: the longest time between two frames from now on, in `window.__frame`. */
const WATCH_FRAMES = () => {
  window.__frame = 0;
  let last = performance.now();
  const tick = (now) => {
    window.__frame = Math.max(window.__frame, now - last);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return 1;
};

const origin = await h.extensionOrigin();
try {
  await h.closeWelcome();

  if (h.wants('cbr')) {
    const PAGE = '/manga.html';
    const outcome = () => h.evaluate(PAGE, () => document.querySelector('.import-outcome')?.textContent ?? null);
    const loaded = () => h.evaluate(PAGE, () => performance.getEntriesByType('resource').some((r) => /unrar/.test(r.name)));
    await h.open(`${origin}${PAGE}`);
    assert.equal(await loaded(), false, 'the decoder was loaded before a CBR was chosen');
    const small = ['rar4-stored.cbr', 'rar4-packed.cbr', 'rar5-solid-small.cbr', 'rar5-locked.cbr'];
    for (const name of small) serve(name, path.join(CBR, name));
    serve('broken.cbr', Buffer.from('This is not an archive at all.'));
    await h.evaluate(PAGE, PUT_FILES, ['.import input[type=file]', [...small, 'broken.cbr'].map((n) => [web(n), n])]);
    const said = await h.until(outcome, 'the import did not end', 60);
    const volumes = await h.evaluate(PAGE, MANGA_DB, 'volumes');
    assert.equal(volumes.length, 3, said);
    const pages = (await h.evaluate(PAGE, MANGA_DB, 'pages')).filter((p) => p.volume === volumes[0].id).sort((a, b) => a.index - b.index);
    assert.deepEqual(pages.map((p) => `${p.name} ${p.width}`), ['ch1/1.png 101', 'ch1/2.png 102', 'ch1/10.png 110', 'ch2/ページ1.jpg 90']);
    assert.match(said, /rar5-locked\.cbr: this file is locked with a password/);
    assert.match(said, /broken\.cbr: this file is damaged or not a comic archive/);
    await h.shot(PAGE, 'cbr');
    await h.open(`${origin}${PAGE}?v=${encodeURIComponent(volumes[0].id)}`);
    await h.until(() => h.evaluate(PAGE, () => { const i = document.querySelector('.mpage img'); return i?.complete && i.naturalWidth > 0 ? i.naturalWidth : null; }), 'the first page was not shown');
    h.say('cbr', '3 CBR files opened (RAR 4 stored and compressed, RAR 5 solid), pages in order; a locked and a broken one refused with their reasons');

    for (const name of ['rar4-m3', 'rar5-m3', 'rar5-solid']) {
      const source = path.join(BIG, `${name}.cbr`);
      if (!fs.existsSync(source)) {
        h.skip(`cbr ${name}`, `no ${source}`);
        continue;
      }
      serve(`${name}.cbr`, source);
      await h.open(`${origin}${PAGE}`);
      await h.evaluate(PAGE, WATCH_FRAMES);
      const before = (await h.evaluate(PAGE, MANGA_DB, 'volumes')).length;
      const stop = watchMemory(h.browserName);
      const t0 = Date.now();
      const put1 = await inPage(h, PAGE, 'put', PUT_FILES, ['.import input[type=file]', [[web(`${name}.cbr`), `${name}.cbr`]]]);
      assert.ok(!put1.error, put1.error);
      const put = Date.now() - t0;
      const t1 = Date.now();
      await h.until(outcome, `${name} was not imported`, 120);
      const seconds = (Date.now() - t1) / 1000;
      const memory = stop();
      const now = await h.evaluate(PAGE, MANGA_DB, 'volumes');
      assert.equal(now.length, before + 1);
      const volume = now.find((v) => v.title === name);
      assert.equal(volume.pages, 573);
      const frame = Math.round(await h.evaluate(PAGE, () => window.__frame));
      facts[name] = { file: `${(fs.statSync(source).size / 1e6).toFixed(0)} MB`, pages: volume.pages, unpacked: `${(volume.bytes / 1e6).toFixed(0)} MB`, seconds, longestFrameMs: frame, memoryMB: memory, putMs: put, afterMB: Math.round(browserMemory(h.browserName)) };
      h.say(`cbr ${name}`, JSON.stringify(facts[name]));
      fs.rmSync(path.join(files, `${name}.cbr`));
    }
  }

  const reads = ['scan', 'shot'].filter((s) => h.wants(s));
  let host;
  if (reads.length) {
    host = await serveModels();
    if (!host || !fs.existsSync(TEXTS)) {
      for (const step of reads) h.skip(step, 'needs target/w27/models and the pictures of manga-ocr/make-texts.py');
      host = undefined;
    } else {
      await h.open(`${origin}/manga.html`);
      await installReader(h, '/manga.html', host, 'ja');
    }
  }
  const truthOf = (id) => JSON.parse(fs.readFileSync(path.join(TEXTS, `${id}.json`), 'utf8'));
  const textOf = (truth) => truth.blocks.map((b) => b.lines.join('')).join('');
  /** The texts of a volume on the manga page, once `pages` of them are read. */
  const textsOf = (id, pages) =>
    h.until(async () => {
      const texts = (await h.evaluate('/manga.html', MANGA_DB, 'texts')).filter((t) => t.volume === id).sort((a, b) => a.index - b.index);
      return texts.length >= pages ? texts.map((t) => t.text) : null;
    }, `the ${pages} pages of ${id} were not read`, 240);
  const wrong = (truth, blocks) => {
    const want = norm(textOf(truth));
    return lev(want, norm(blocks.map((b) => b.lines.join('')).join(''))) / [...want].length;
  };

  if (host && h.wants('scan')) {
    serve('scan.epub', epub('古い灯台', '', ['book-ja-1', 'book-ja-vertical'].map((n, i) => [`${i + 1}`, `<div><img src="${n}.png" alt=""/></div>`]), Object.fromEntries(['book-ja-1', 'book-ja-vertical'].map((n) => [`${n}.png`, fs.readFileSync(path.join(TEXTS, `${n}.png`))]))));
    const R = '/reader.html';
    await h.open(`${origin}${R}`);
    await h.until(() => h.evaluate(R, () => document.querySelector('input[type="file"]') !== null || null), 'the reader did not show its file input');
    await h.evaluate(R, PUT_FILES, ['input[type="file"]', [[web('scan.epub'), 'scan.epub']]]);
    const asked = await h.until(() => h.evaluate(R, () => {
      const form = document.querySelector('.scan-question');
      return form && { heading: form.querySelector('h2').textContent, lang: form.querySelector('[data-slot="select-trigger"], [role="combobox"]')?.textContent, comic: form.querySelector('[role="switch"]')?.getAttribute('aria-checked') };
    }), 'the language of the scan was not asked for');
    assert.match(asked.heading, /古い灯台/);
    assert.match(asked.lang, /Japanese|Japanisch/, 'the language was not guessed from the title');
    assert.equal(asked.comic, 'false');
    await h.shot(R, 'scan-question');
    await accessible(R, 'the question for a scan');
    await h.evaluate(R, CLICK, ['^(Open it|Öffnen)$', '.scan-question']);
    await h.until(async () => (await h.b.tabs()).some((u) => u.includes('/manga.html?v=')), 'the scan did not open on the manga page', 60);
    const id = decodeURIComponent(/v=([^&]+)/.exec((await h.b.tabs()).find((u) => u.includes('/manga.html?v=')))[1]);
    const [across, down] = await textsOf(id, 2);
    const volume = (await h.evaluate('/manga.html', MANGA_DB, 'volumes')).find((v) => v.id === id);
    assert.deepEqual([volume.lang, volume.document, volume.pages], ['ja', true, 2]);
    facts.scan = { horizontal: wrong(truthOf('book-ja-1'), across.blocks), vertical: wrong(truthOf('book-ja-vertical'), down.blocks), readings: [across, down].map((t) => t.blocks.reduce((n, b) => n + (b.ruby?.length ?? 0), 0)) };
    assert.ok(facts.scan.horizontal < 0.03 && facts.scan.vertical < 0.05, JSON.stringify(facts.scan));
    assert.ok(facts.scan.readings.every((n) => n >= 15), JSON.stringify(facts.scan));
    await h.until(() => h.evaluate('/manga.html', () => document.querySelectorAll('.mpage .mblock').length || null), 'no text over the scan');
    await h.shot('/manga.html', 'scan');
    h.say('scan', `asked “${asked.heading}”, ${asked.lang} chosen beforehand; wrong characters ${(100 * facts.scan.horizontal).toFixed(1)} % across, ${(100 * facts.scan.vertical).toFixed(1)} % down; furigana ${facts.scan.readings.join(' and ')}`);

    serve('plate.epub', epub('Der Leuchtturm', 'de', [['Am Hafen', '<h1>Am Hafen</h1><p>Der alte Fischer wohnt in einem kleinen Haus am Hafen. Jeden Morgen sieht er den Leuchtturm.</p>'], ['Der Brief', '<div><img src="book-de-1.png" alt=""/></div>']], { 'book-de-1.png': fs.readFileSync(path.join(TEXTS, 'book-de-1.png')) }));
    await h.open(`${origin}${R}`);
    await h.until(() => h.evaluate(R, () => document.querySelector('input[type="file"]') !== null || null), 'the reader did not show its file input');
    await h.evaluate(R, PUT_FILES, ['input[type="file"]', [[web('plate.epub'), 'plate.epub']]]);
    await h.until(() => h.evaluate(R, () => /Fischer/.test(document.querySelector('.reader')?.textContent ?? '') || null), 'the book did not open', 60);
    await h.until(() => h.evaluate(R, () => {
      if (document.querySelector('.picture-chapter')) return true;
      [...document.querySelectorAll('.reader [data-slot="button"]')].find((b) => /^(Next chapter|Nächstes Kapitel)/.test(b.textContent) || /^(Next chapter|Nächstes Kapitel)/.test(b.getAttribute('aria-label') ?? ''))?.click();
      return null;
    }), 'the picture chapter was not reached');
    await h.until(() => h.evaluate(R, () => document.querySelector('.picture-chapter [data-slot="button"]') !== null || null), 'no button to read the picture');
    await h.evaluate(R, (base) => (globalThis.mitaiiMangaOcrHost?.(base), 1), host);
    await h.evaluate(R, CLICK, ['Read the text|Text in diesem Bild', '.picture-chapter']);
    const under = await h.until(() => h.evaluate(R, () => (document.querySelector('.picture-chapter') ? null : [...document.querySelectorAll('.reader-stage p, .chapter p, article p')].map((p) => p.textContent))), 'the text of the picture did not appear', 120);
    const truth = truthOf('book-de-1');
    const want = norm(textOf(truth));
    const got = norm(under.join(''));
    assert.ok(lev(want, got) / want.length < 0.05, `read: ${under.join(' | ').slice(0, 300)}`);
    await h.shot(R, 'picture-chapter');
    h.say('picture chapter', `${under.length} paragraphs under the picture`);
  }

  if (host && h.wants('shot')) {
    const M = '/manga.html';
    for (const n of ['chat-de-light', 'chat-zh-Hans-light']) serve(`${n}.png`, path.join(TEXTS, `${n}.png`));
    const paste = async (name) => {
      await h.open(`${origin}${M}`);
      await h.until(() => h.evaluate(M, () => document.querySelector('.manga-start .import') !== null || null), 'the manga page did not open');
      await h.evaluate(M, async (url) => {
        const dt = new DataTransfer();
        dt.items.add(new File([await (await fetch(url)).blob()], 'image.png', { type: 'image/png' }));
        const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        // (Firefox gives a made-up event an empty clipboard of its own)
        Object.defineProperty(paste, 'clipboardData', { value: dt });
        document.body.dispatchEvent(paste);
        return 1;
      }, web(`${name}.png`));
      await h.until(() => h.evaluate(M, () => /[?&]v=/.test(location.href) || null), 'the pasted picture did not open', 30);
      return h.evaluate(M, () => new URLSearchParams(location.search).get('v'));
    };
    const id = await paste('chat-de-light');
    const [chat] = await textsOf(id, 1);
    const truth = truthOf('chat-de-light');
    assert.deepEqual(chat.blocks.map((b) => norm(b.lines.join(''))), truth.blocks.map((b) => norm(b.lines.join(''))), 'the messages, in order');
    await h.until(() => h.evaluate(M, () => document.querySelectorAll('.mpage .mblock').length || null), 'no text over the screenshot');
    await h.shot(M, 'shot-chat');
    const zh = await paste('chat-zh-Hans-light');
    await textsOf(zh, zh === id ? 2 : 1);
    await h.until(() => h.evaluate(M, () => /This looks like|Das sieht nach/.test(document.body.textContent) || null), 'the other language was not noticed', 60);
    await h.shot(M, 'shot-other-language');
    await h.evaluate(M, CLICK, ['^(Read it as|Als .* lesen)']);
    const chinese = await h.until(async () => {
      const volumes = await h.evaluate(M, MANGA_DB, 'volumes');
      const v = volumes.find((v) => v.document && /^zh/.test(v.lang));
      if (!v) return null;
      const t = (await h.evaluate(M, MANGA_DB, 'texts')).filter((t) => t.volume === v.id).at(-1);
      return t && /^zh/.test(t.text.lang ?? v.lang) ? { v, text: t.text } : null;
    }, 'the screenshot was not read as Chinese', 120);
    h.say('shot', `a pasted chat read as ${chat.blocks.length} messages in order without a mistake; a Chinese one noticed and read as ${chinese.v.lang}: ${chinese.text.blocks.length} blocks`);
  }

  if (h.wants('short')) {
    h.step = 'short';
    const R = '/reader.html';
    serve('short.epub', epub('Kurz', 'de', [['Am Hafen', `<h1>Am Hafen</h1>${'<p>Der alte Fischer wohnt in einem kleinen Haus am Hafen. Jeden Morgen sieht er den Leuchtturm.</p>'.repeat(8)}`]]));
    await h.open(`${origin}${R}`);
    await h.until(() => h.evaluate(R, () => document.querySelector('input[type="file"]') !== null || null), 'the reader did not show its file input');
    await h.evaluate(R, PUT_FILES, ['input[type="file"]', [[web('short.epub'), 'short.epub']]]);
    await h.until(() => h.evaluate(R, () => /Fischer/.test(document.querySelector('.reader')?.textContent ?? '') || null), 'the book did not open', 60);
    // the same page in a frame 420 px high (a test browser's window cannot be made that low)
    await h.evaluate(R, () => {
      const f = document.createElement('iframe');
      f.id = 'low';
      f.src = location.href;
      f.style.cssText = 'position:fixed;inset:0 0 auto 0;width:1000px;height:420px;z-index:99999;border:0';
      document.body.append(f);
      return 1;
    });
    const low = await h.until(() => h.evaluate(R, () => {
      const d = document.querySelector('#low').contentDocument;
      if (!/Fischer/.test(d.querySelector('.reader-stage, .reader')?.textContent ?? '') || !d.querySelector('.reader-tools')) return null;
      const closed = [...d.querySelectorAll('.reader-tools [aria-expanded="false"]')].filter((b) => b.getAttribute('data-slot') === 'collapsible-trigger');
      if (closed.length) return void closed[0].click() ?? null;
      const paper = d.querySelector('.reader').getBoundingClientRect();
      // (the panels scroll inside themselves; what counts is how far the page itself goes)
      const page = d.documentElement.scrollHeight - d.defaultView.scrollY;
      return { paper: Math.round(paper.bottom), lowest: Math.round(page), stage: Math.round(d.querySelector('.reader-stage')?.getBoundingClientRect().height ?? 0), high: d.defaultView.innerHeight };
    }), 'the low reader did not open its panels', 60);
    assert.equal(low.high, 420);
    assert.ok(low.paper >= low.lowest, `the paper ends above the panels: ${JSON.stringify(low)}`);
    await h.shot(R, 'short');
    h.say('short', `every panel open in a window 420 px high: the reader’s paper reaches ${low.paper} px, the page ${low.lowest} px, ${low.stage} px of text`);
  }

  // ---------------------------------------------------------------- the reader, items 8 and 9

  const R = '/reader.html';
  const KEY = (key) => (document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })), 1);
  const READER = () => {
    const content = document.querySelector('.reader-content');
    return {
      words: content?.querySelectorAll('span.w').length ?? 0,
      text: content?.innerText.replace(/\s+/g, ' ').trim() ?? '',
      title: document.querySelector('.reader-title')?.textContent ?? null,
      toast: document.querySelector('.reader-toast')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
      alert: document.querySelector('[role="alert"]')?.textContent ?? null,
      doc: new URLSearchParams(location.search).get('doc'),
    };
  };
  const shown = (words = 1, what = 'the text did not open') => h.until(async () => { const s = await h.evaluate(R, READER); return s.doc && s.words >= words ? s : s.alert ? { error: s.alert } : null; }, what, 60);
  const readerStart = async () => {
    await h.open(`${origin}${R}`);
    await h.until(() => h.evaluate(R, () => document.querySelector('textarea') && 1), 'the start screen did not draw');
  };
  const paste = async (text) => {
    await h.evaluate(R, (text) => {
      const area = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, text);
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    }, text);
    await h.until(() => h.evaluate(R, CLICK, ['^Read this text$']), 'the text could not be read');
  };
  const openFile = async (name) => {
    await readerStart();
    await h.evaluate(R, PUT_FILES, ['input[type="file"]', [[web(name), name]]]);
  };
  const panel = (name) => h.until(() => h.evaluate(R, CLICK, [name, '.reader-tools', '[data-slot="collapsible-trigger"]']), `no panel ${name}`);
  /** Moves the word cursor to a word and gives the popup's text. */
  const wordPopup = async (word) => {
    for (let i = 0; i < 40; i++) {
      await h.evaluate(R, KEY, ']');
      const at = await h.until(() => h.evaluate(R, () => {
        const w = document.querySelector('.reader-content span.w.cursor');
        const p = document.querySelector('[data-mitaii="reader-popup"]')?.shadowRoot?.querySelector('.popup');
        return w && p?.classList.contains('open') ? { word: w.textContent.replace(/\s/g, ''), base: [...w.childNodes].map((n) => (n.nodeType === 3 ? n.data : '')).join(''), popup: p.innerText.replace(/\s+/g, ' ') } : null;
      }), 'the word cursor opened no popup');
      if (at.word.startsWith(word)) return at;
    }
    throw new Error(`no word ${word}`);
  };
  const downloaded = (page, ending) => h.until(() => h.evaluate(page, (ending) => window.__downloads.find((d) => d.done && d.name.endsWith(ending)) ?? null, ending), `no download ${ending}`, 60);

  if (h.wants('out')) {
    h.step = 'out';
    await readerStart();
    await paste('Am Rand des Dorfes stand ein alter Leuchtturm. Niemand wusste, wer ihn gebaut hatte.\n\nAnna ging am Abend hinunter zum Hafen.');
    await shown(10);
    await h.evaluate(R, () => {
      const p = document.querySelectorAll('.reader-content .rblock')[0];
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.data.includes('Leuchtturm')) continue;
        const s = getSelection();
        s.removeAllRanges();
        const r = document.createRange();
        r.selectNodeContents(n);
        s.addRange(r);
        return s.toString();
      }
      throw new Error('no Leuchtturm');
    });
    await h.until(() => h.evaluate(R, CLICK, ['^Highlight with a note$', '.selection-bar', '[data-slot]']), 'no bar over the selection');
    await h.until(() => h.evaluate(R, () => {
      const area = document.activeElement;
      if (area?.tagName !== 'TEXTAREA') return null;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, 'Licht + Turm');
      area.dispatchEvent(new Event('input', { bubbles: true }));
      area.blur();
      return 1;
    }), 'the note field did not take focus');
    // (a hidden window has no focus to lose, so the note is saved a moment after typing)
    await h.until(() => h.evaluate(R, async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-reader'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      try {
        const all = await new Promise((res, rej) => { const r = db.transaction('reading').objectStore('reading').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        return all.some((s) => s.marks?.some((m) => m.note === 'Licht + Turm')) || null;
      } finally { db.close(); }
    }), 'the note was not saved');
    await h.evaluate(R, CATCH_DOWNLOADS);
    await h.until(() => h.evaluate(R, CLICK, ['^Make 1 card$', '.take-out']), 'no card is offered');
    const said = await h.until(async () => { const { toast } = await h.evaluate(R, READER); return /1 card made/.test(toast ?? '') ? toast : null; }, 'the card was not made');
    const card = (await h.records('cards')).find((c) => c.kind === 'sentence' && /Leuchtturm/.test(c.headword));
    assert.equal(card?.notes, 'Licht + Turm', JSON.stringify(card));
    assert.equal(card.headword, 'Am Rand des Dorfes stand ein alter Leuchtturm.');
    assert.equal(card.headword.slice(...card.scenes[0].marks[0]), 'Leuchtturm');
    await h.evaluate(R, CLICK, ['^Save as Markdown$', '.take-out']);
    const md = Buffer.from((await downloaded(R, '.md')).base64, 'base64').toString();
    assert.match(md, /> Leuchtturm\n\n\*\*.*:\*\* Licht \+ Turm/);
    await h.evaluate(R, CLICK, ['^Save as a table', '.take-out']);
    const csv = Buffer.from((await downloaded(R, '.csv')).base64, 'base64').toString();
    assert.match(csv, /Leuchtturm.*Licht \+ Turm/);
    await h.shot(R, 'out');
    await accessible(R, 'the marks with their buttons');
    await h.evaluate(R, CLICK, ['^Undo', '.reader-toast']);
    await h.until(async () => !(await h.records('cards')).some((c) => /Leuchtturm/.test(c.headword)) || null, 'Undo did not take the card back');
    h.say('out', `${said}; a sentence card with the highlighted word marked and the note on its back; Markdown ${md.length} and CSV ${csv.length} characters; Undo took the card back`);
  }

  if (h.wants('zhuyin')) {
    h.step = 'zhuyin';
    serve('zh.html', Buffer.from('<html lang="zh"><meta charset="utf-8"><title>读音</title><p>你<ruby>行<rt>xíng</rt></ruby>！</p><p>他写了三<ruby>行<rt>ㄏㄤˊ</rt></ruby>。</p></html>'));
    await openFile('zh.html');
    await shown(3);
    const first = await wordPopup('行');
    const second = await wordPopup('行');
    assert.match(first.popup, /xíng/);
    assert.match(second.popup, /háng/, second.popup.slice(0, 200));
    await h.shot(R, 'zhuyin');
    h.say('zhuyin', `行 under xíng: “${first.popup.slice(0, 60)}”; 行 under ㄏㄤˊ: “${second.popup.slice(0, 60)}”`);
  }

  if (h.wants('link')) {
    h.step = 'link';
    const body = '<p>Die Stadt hat am Montag eine neue Brücke eröffnet. Viele Menschen kamen, um sie zu sehen, und die Kinder liefen als Erste hinüber.</p>'.repeat(5);
    serve('bruecke.html', Buffer.from(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Neue Brücke – Zeitung</title></head><body><nav><a href="/">Startseite</a></nav><article><h1>Neue Brücke</h1>${body}</article><footer>Impressum</footer></body></html>`));
    serve('liste.html', Buffer.from(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Liste</title></head><body><a href="bruecke.html">Zur Brücke</a></body></html>`));
    await h.open(web('liste.html'));
    const items = await h.message({ type: 'readerMenu:items' });
    assert.ok(items.some((i) => i.title === 'Read this link in mitaii' && i.contexts.includes('link')), JSON.stringify(items));
    await h.message({ type: 'readerMenu:click', id: 'mitaii-read-link', url: `*://127.0.0.1/${path.basename(files)}/liste.html*`, linkUrl: web('bruecke.html') });
    const read = await shown(20, 'the linked page did not open in the reader');
    assert.equal(read.title, 'Neue Brücke');
    assert.ok(!/Impressum|Startseite/.test(read.text), read.text.slice(0, 200));
    assert.ok(!(await h.b.tabs()).some((u) => u.includes('bruecke.html')), 'the page itself was opened');
    await h.inExtension(async () => {
      const tabs = (globalThis.browser ?? chrome).tabs;
      for (const t of await tabs.query({})) if (t.url?.includes('/reader.html')) await tabs.remove(t.id);
      return 1;
    });
    // the same address pasted on the start screen
    await readerStart();
    await paste(web('bruecke.html'));
    assert.equal((await shown(20, 'the pasted address did not open')).title, 'Neue Brücke');
    await readerStart();
    await paste(web('gibt-es-nicht.html'));
    const gone = await h.until(() => h.evaluate(R, () => document.querySelector('.from-address [role="alert"]')?.textContent ?? null), 'a missing page was not reported');
    h.say('link', `the link’s article read in a new tab without opening the page; the same from its address on the start screen; a missing page: “${gone}”`);
  }

  if (h.wants('novel')) {
    h.step = 'novel';
    // The site itself is not asked: its pages (their markup, other words) are answered in the page.
    const chapter = (n, last) => `<title>灯台の話</title><div class="c-announce"><a href="/n1234ab/">灯台の話</a> 作者：<a href="https://mypage.syosetu.com/1/">海野</a></div>${last ? '' : `<a href="/n1234ab/${n + 1}/" class="c-pager__item c-pager__item--next">次へ</a>`}<h1 class="p-novel__title">第${n}話</h1><div class="p-novel__body"><div class="js-novel-text p-novel__text">${`<p>　古い灯台が海の近くに立っていた。第${n}の夜、彼は本を読んだ。</p>`.repeat(4)}</div></div>`;
    const stand = (pages) => {
      const api = globalThis.browser ?? chrome;
      const real = window.fetch;
      window.__asked = [];
      window.fetch = async (url, init) => {
        if (!String(url).startsWith('https://ncode.syosetu.com/')) return real(url, init);
        window.__asked.push(String(url));
        return new Response(pages[String(url)] ?? '', { status: pages[String(url)] ? 200 : 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
      };
      api.permissions.request = async () => true;
      return 1;
    };
    const at = (n) => `https://ncode.syosetu.com/n1234ab/${n}/`;
    const pages = { [at(1)]: chapter(1), [at(2)]: chapter(2, true) };
    await readerStart();
    await h.evaluate(R, stand, pages);
    await paste(at(1));
    const one = await shown(10, 'the chapter did not open');
    assert.equal(one.title, '灯台の話');
    assert.deepEqual(await h.evaluate(R, () => window.__asked), [at(1)], 'more than the chapter was fetched');
    await h.evaluate(R, CLICK, ['^Get the next chapter$', '.reader-bar']);
    await h.until(async () => /第(だい)?2の夜/.test((await h.evaluate(R, READER)).text) || null, 'the next chapter was not shown', 30);
    await h.shot(R, 'novel');
    await h.evaluate(R, CLICK, ['^Look for a new chapter$', '.reader-bar']);
    const none = await h.until(async () => { const { toast } = await h.evaluate(R, READER); return /no newer chapter/.test(toast ?? '') ? toast : null; }, 'nothing was said about a newer chapter');
    const asked = await h.evaluate(R, () => window.__asked);
    assert.deepEqual(asked, [at(1), at(2), at(2)]);
    // opened again: one text, at the chapter left
    await h.open(`${origin}${R}?doc=${one.doc}`);
    const again = await shown(10);
    assert.match(again.text, /第(だい)?2の夜/);
    h.say('novel', `one text with two chapters, each fetched when asked for (${asked.length} requests); “${none}”; the place kept`);
  }

  if (h.wants('parallel')) {
    h.step = 'parallel';
    const de = ['Am Rand des kleinen Dorfes stand seit vielen Jahren ein alter Leuchtturm. Niemand wusste mehr, wer ihn gebaut hatte.', '„Warum brennt dort Licht?“, fragte Anna.', '„Ich weiß es nicht.“', 'Im Jahr 1923 hatte ein Sturm das Dach abgedeckt, und seitdem regnete es hinein. Der alte Fischer erzählte davon jeden Abend.', 'Anna ging hinunter.'];
    const en = ['On the edge of the small village an old lighthouse had been standing for many years. Nobody knew any longer who had built it.', '“Why is there a light burning?” asked Anna.', '“I do not know.”', 'In 1923 a storm had torn off the roof, and it had been raining in ever since.', 'The old fisherman told the story every evening.', 'Anna went down.'];
    serve('turm-de.epub', epub('Der Turm', 'de', [['Kapitel 1', `<h1>Kapitel 1</h1>${de.map((p) => `<p>${p}</p>`).join('')}`], ['Kapitel 2', `<h1>Kapitel 2</h1><p>${de[0]}</p>`]]));
    serve('tower-en.epub', epub('The Tower', 'en', [['Chapter 1', `<h1>Chapter 1</h1>${en.map((p) => `<p>${p}</p>`).join('')}`], ['Chapter 2', `<h1>Chapter 2</h1><p>${en[0]}</p>`]]));
    await openFile('turm-de.epub');
    await shown(20);
    await panel('^Translation');
    await h.evaluate(R, PUT_FILES, ['.reader-tools section input[type="file"]', [[web('tower-en.epub'), 'tower-en.epub']]]);
    const PAIRS = () => [...document.querySelectorAll('.reader-content .parallel')].map((p) => {
      const own = p.closest('.rblock').cloneNode(true);
      own.querySelectorAll('.parallel').forEach((x) => x.remove());
      const [a, b] = [p.getBoundingClientRect(), p.closest('.rblock').getBoundingClientRect()];
      return { own: own.textContent, text: p.textContent, veiled: p.classList.contains('veiled'), filter: getComputedStyle(p).filter, beside: a.left > b.left + b.width * 0.45, top: Math.round(a.top - b.top) };
    });
    const pairs = await h.until(async () => { const p = await h.evaluate(R, PAIRS); return p.length ? p : null; }, 'no translation was shown', 60);
    assert.equal(pairs.length, 6, JSON.stringify(pairs));
    assert.ok(pairs.every((p) => p.veiled && /blur/.test(p.filter) && p.beside && Math.abs(p.top) < 12), JSON.stringify(pairs));
    assert.equal(pairs.find((p) => p.own.startsWith('Im Jahr 1923')).text, `${en[3]}\n${en[4]}`);
    assert.equal(pairs.at(-1).text, 'Anna went down.');
    await h.evaluate(R, () => (document.querySelectorAll('.reader-content .parallel')[1].click(), 1));
    await h.until(async () => (await h.evaluate(R, PAIRS))[1].veiled === false || null, 'a click did not show the translation');
    await panel('^Translation');
    await h.shot(R, 'parallel');
    // the words of the text are still looked up as before, the translation's are not words
    const popup = await wordPopup('Leuchtturm');
    assert.match(popup.popup, /lighthouse/i);
    await h.evaluate(R, KEY, 'Escape');
    const before = (await h.evaluate(R, PAIRS)).filter((p) => !p.veiled).length;
    await h.evaluate(R, KEY, 'w');
    await h.until(async () => (await h.evaluate(R, PAIRS)).filter((p) => !p.veiled).length !== before || null, 'the key did not show a translation');
    await panel('^Translation');
    await h.evaluate(R, CLICK, ['^Under each paragraph$', '.reader-tools', '[data-slot="segmented-control-item"]']);
    await h.until(async () => (await h.evaluate(R, PAIRS)).every((p) => !p.beside && p.top > 10) || null, 'it did not go under the paragraphs');
    // the panel's parts beside each other, none over another
    const boxes = await h.evaluate(R, () => [...document.querySelectorAll('.parallel-look [data-slot="segmented-control-item"], .parallel-look .setting')].map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, what: e.textContent.slice(0, 20) }; }));
    assert.equal(boxes.length, 4);
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert.ok(a.r <= b.l + 1 || b.r <= a.l + 1 || a.b <= b.t + 1 || b.b <= a.t + 1, `“${a.what}” lies over “${b.what}”: ${JSON.stringify([a, b])}`);
    await h.shot(R, 'parallel-under');
    // the second chapter has its own
    await h.evaluate(R, CLICK, ['next chapter|Next chapter', '.reader-bar']);
    await h.until(async () => { const p = await h.evaluate(R, PAIRS); return p.length === 2 && p[0].text === 'Chapter 2' ? 1 : null; }, 'the second chapter has no translation');
    await h.evaluate(R, CLICK, ['^Remove the translation$', '.reader-tools']);
    await h.until(async () => (await h.evaluate(R, PAIRS)).length === 0 || null, 'it was not removed');
    await h.evaluate(R, CLICK, ['^Undo', '.reader-toast']);
    await h.until(async () => (await h.evaluate(R, PAIRS)).length === 2 || null, 'Undo did not bring it back');
    h.say('parallel', `6 of 6 paragraphs matched (one with two), blurred beside the text; a click and W show one; under the paragraphs, the second chapter, removed and brought back`);
  }

  if (h.wants('ai')) {
    h.step = 'ai';
    const stub = await startAiStub(Number(process.env.E2E_SITE_PORT ?? 8770) + 130);
    try {
      const get = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);
      const set = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
      await set({ settings: { ...((await get('settings')) ?? {}), targetLang: 'de', nativeLang: 'en' }, ai: { enabled: true, provider: 'openai', providers: { openai: { baseUrl: `${stub.origin}/v1`, apiKey: STUB_KEY, wordModel: OPENAI_MODELS[0], explainModel: OPENAI_MODELS[1] } }, precompute: false, monthlyCapUsd: 10, prices: { 'stub-small': { input: 1, output: 2 }, 'stub-large': { input: 3, output: 6 } } } });
      await h.message({ type: 'ai:clearCache' }).catch(() => {});
      await readerStart();
      await paste('Das Schloss auf dem Berg ist sehr alt. Der Schlüssel passt nicht in das Schloss.\n\nAuf der Bank im Park sitzt ein Mann.');
      await shown(15);
      const sent = () => stub.state.requests.filter((r) => /chat/.test(r.path)).length;
      const prepare = async (page, label, scope) => {
        await h.until(() => h.evaluate(page, CLICK, [label, scope]), `no “${label}”`);
        const cost = await h.until(() => h.evaluate(page, () => { const e = document.querySelector('.ai-prepare [role="status"] strong'); return e ? e.closest('.ai-prepare').innerText.replace(/\s+/g, ' ') : null; }), 'no estimate');
        assert.equal(sent(), before, 'something was sent before Start');
        await h.shot(page, `ai${page.replace(/\W|html/g, '-')}`);
        await h.evaluate(page, CLICK, ['^Start|^Prepare', '.ai-prepare']);
        const end = await h.until(() => h.evaluate(page, () => { const e = document.querySelector('.ai-prepare > p[role="status"]'); return e?.textContent || null; }), 'the preparing did not end', 60);
        return { cost, end };
      };
      let before = sent();
      assert.equal(before, 0, 'reading alone sent a request');
      await panel('^Words in this text');
      const chapter = await prepare(R, '^Prepare this chapter with AI help', '.reader-tools');
      const used = sent();
      assert.ok(used > 0);
      await panel('^Words in this text');
      const popup = await wordPopup('Bank');
      const pick = await h.until(async () => { const p = await h.evaluate(R, () => document.querySelector('[data-mitaii="reader-popup"]').shadowRoot.querySelector('.popup').innerText.replace(/\s+/g, ' ')); return /AI/.test(p) ? p : null; }, `the popup does not show the prepared meaning: ${popup.popup.slice(0, 200)}`);
      assert.equal(sent(), used, 'a lookup sent a request');
      await h.shot(R, 'ai-popup');

      // the translation of a chapter, where the browser has no translator of its own
      let translated = 'the browser has its own translator';
      if (await h.evaluate(R, () => typeof globalThis.Translator === 'undefined')) {
        before = sent();
        await panel('^Translation');
        await prepare(R, '^Translate this chapter with AI help', '.reader-tools').catch(async (e) => { if (!/preparing did not end/.test(e.message)) throw e; });
        const rows = await h.until(async () => { const r = await h.evaluate(R, () => [...document.querySelectorAll('.reader-content .parallel')].map((p) => p.textContent)); return r.length ? r : null; }, 'no translation by AI help was shown', 60);
        assert.deepEqual(rows, ['EN Das Schloss auf dem Berg ist sehr alt. EN Der Schlüssel passt nicht in das Schloss.', 'EN Auf der Bank im Park sitzt ein Mann.']);
        translated = `${rows.length} paragraphs translated`;
      }

      // a manga volume, its text from a .mokuro file
      const M = '/manga.html';
      serve('ai.cbz', mokuroCbz('AI Band', 'de', [['Das Schloss ist alt.'], ['Der Mann sitzt auf der Bank.']]));
      await h.open(`${origin}${M}`);
      await h.until(() => h.evaluate(M, PUT_FILES, ['.import input[type=file]', [[web('ai.cbz'), 'ai.cbz']]]), 'the manga page has no file input');
      const volume = await h.until(async () => (await h.evaluate(M, MANGA_DB, 'volumes')).find((v) => /AI Band/.test(v.title) || v.textPages === 2) ?? null, 'the volume was not imported', 60);
      await h.open(`${origin}${M}?v=${encodeURIComponent(volume.id)}`);
      await h.until(() => h.evaluate(M, () => document.querySelectorAll('.mpage .mblock').length || null), 'no text over the page', 60);
      before = sent();
      await h.evaluate(M, CLICK, ['^Page settings', 'body', '[data-slot="collapsible-trigger"]']);
      const vol = await prepare(M, '^Prepare this volume with AI help', 'body');
      assert.ok(sent() > before);
      h.say('ai', `chapter: ${chapter.cost.slice(0, 160)} → “${chapter.end}”, ${used} request(s), then “Bank” showed “${pick.slice(0, 80)}” without another; ${translated}; volume: “${vol.end}”`);
    } finally {
      await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.remove('ai'); return 1; });
      stub.close();
    }
  }

  if (h.wants('save')) {
    h.step = 'save';
    const M = '/manga.html';
    serve('eins.cbz', mokuroCbz('Turm', null, [['Der Leuchtturm ist alt.'], ['Anna geht hinunter.'], []]));
    serve('zwei.cbz', mokuroCbz('Hafen', null, [['Das Boot kommt.']]));
    const forget = () => h.evaluate(M, async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-manga'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const names = [...db.objectStoreNames];
      const tx = db.transaction(names, 'readwrite');
      for (const n of names) tx.objectStore(n).clear();
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      db.close();
      return 1;
    });
    await h.open(`${origin}${M}`);
    await forget();
    await h.open(`${origin}${M}?again`);
    await h.until(() => h.evaluate(M, PUT_FILES, ['.import input[type=file]', [[web('eins.cbz'), 'eins.cbz'], [web('zwei.cbz'), 'zwei.cbz']]]), 'the manga page has no file input');
    const library = async () => {
      const [volumes, texts, reading] = [await h.evaluate(M, MANGA_DB, 'volumes'), await h.evaluate(M, MANGA_DB, 'texts'), await h.evaluate(M, MANGA_DB, 'reading')];
      return volumes.sort((a, b) => a.title.localeCompare(b.title)).map((v) => ({ title: v.title, lang: v.lang, pages: v.pages, textPages: v.textPages, texts: texts.filter((t) => t.volume === v.id).sort((a, b) => a.index - b.index).map((t) => t.text.blocks.map((b) => b.corrected ?? b.lines)), page: reading.find((r) => r.volume === v.id || r.id === v.id)?.page ?? 0 }));
    };
    await h.until(async () => (await library()).length === 2 || null, 'the two volumes were not imported', 60);
    const settled = await h.until(async () => { const l = await library(); return l.length === 2 && l.every((v) => v.textPages > 0) ? l : null; }, 'the volumes have no text', 60);
    await h.open(`${origin}${M}?saving`);
    await h.evaluate(M, CATCH_DOWNLOADS);
    const picker = await h.evaluate(M, () => typeof window.showDirectoryPicker === 'function');
    if (picker) await h.evaluate(M, () => {
      // (the browser's own dialog cannot be answered here: a folder of the page's private storage)
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('w65-save', { create: true });
      return 1;
    });
    await h.until(() => h.evaluate(M, CLICK, ['^Save the library as files', 'body', '[data-slot="collapsible-trigger"]']), 'nothing to save the library with');
    await h.evaluate(M, CLICK, ['^Choose a folder$|^Save 2 volumes$', '.save-library']);
    const outcome = await h.until(() => h.evaluate(M, () => document.querySelector('.save-library .save-outcome')?.textContent || null), 'the saving did not end', 60);
    assert.match(outcome, /2 volumes saved/);
    await h.shot(M, 'save');
    // the files, whatever way they went
    const saved = picker
      ? await h.evaluate(M, async () => {
          const out = [];
          const walk = async (dir, at) => {
            for await (const [name, handle] of dir.entries()) {
              if (handle.kind === 'directory') await walk(handle, `${at}${name}/`);
              else {
                const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
                out.push({ name: `${at}${name}`, base64: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) });
              }
            }
          };
          await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('w65-save'), '');
          return out;
        })
      : await h.until(async () => { const d = await h.evaluate(M, () => window.__downloads.filter((d) => d.done).map(({ name, base64 }) => ({ name, base64 }))); return d.length === 2 ? d : null; }, 'not two downloads');
    const names = saved.map((f) => f.name).sort();
    assert.equal(names.filter((n) => n.endsWith('.cbz')).length, 2, names.join(', '));
    if (picker) assert.equal(names.filter((n) => n.endsWith('.mokuro')).length, 2, names.join(', '));
    // and back
    await h.open(`${origin}${M}?back`);
    await forget();
    await h.open(`${origin}${M}?empty`);
    assert.equal((await library()).length, 0);
    const put = saved.map((f, i) => { const name = f.name.split('/').pop(); serve(`saved-${i}`, Buffer.from(f.base64, 'base64')); return [web(`saved-${i}`), name]; });
    await h.until(() => h.evaluate(M, PUT_FILES, ['.import input[type=file]', put]), 'the manga page has no file input');
    const back = await h.until(async () => { const l = await library(); return l.length === 2 && l.every((v) => v.textPages > 0) ? l : null; }, 'the saved volumes did not come back', 60);
    assert.deepEqual(back, settled);
    h.say('save', `${picker ? 'to a folder' : 'as downloads'}: ${names.join(', ')}; an emptied library read them back with nothing lost`);
  }

  if (h.wants('dict')) {
    h.step = 'dict';
    const D = '/dictionary.html';
    const O = '/options.html';
    serve('small.zip', smallDictionary());
    await h.open(`${origin}${O}#dictionaries`);
    await h.until(() => h.evaluate(O, () => document.querySelector('input[type="file"][accept*=".zip"]') !== null || null), 'no input for dictionaries');
    await h.evaluate(O, PUT_FILES, ['input[type="file"][accept*=".zip"]', [[web('small.zip'), 'small.zip']]]);
    await h.until(() => h.evaluate(O, (title) => document.body.innerText.includes(title) || null, SMALL_TITLE), 'the dictionary was not imported', 60);
    const search = async (lang, query, ok, what) => {
      await h.evaluate(D, (text) => {
        const input = document.querySelector('.search-field input');
        delete document.documentElement.dataset.searchMs;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return 1;
      }, query);
      return h.until(async () => {
        const r = await h.evaluate(D, () => ({ ms: document.documentElement.dataset.searchMs ?? null, words: [...document.querySelectorAll('.result-list .result-word')].map((w) => w.textContent), imported: document.querySelector('.imported-terms, .imported')?.innerText.replace(/\s+/g, ' ') ?? '', all: document.querySelector('.search-view')?.innerText.replace(/\s+/g, ' ').slice(0, 1500) ?? '' }));
        return r.ms !== null && ok(r) ? r : { error: JSON.stringify(r).slice(0, 500) };
      }, what, 20);
    };
    const openDictionary = async (lang) => {
      await h.open(`${origin}${D}?lang=${lang}`);
      await h.until(() => h.evaluate(D, () => document.querySelector('.search-view')?.dataset.prepared === 'ready' || null), `the ${lang} dictionary did not get ready`, 90);
    };
    // DICT-06: a StarDict dictionary, its loose files chosen together
    const entry = Buffer.from('<div>ein kleines Fass</div><div>a small barrel, firkin</div>');
    const places = Buffer.concat([Buffer.from('Zuberlein\0'), Buffer.alloc(4), Buffer.from([0, 0, 0, entry.length])]);
    serve('klein.ifo', Buffer.from(`StarDict's dict ifo file\nversion=2.4.2\nbookname=Kleines StarDict\nwordcount=1\nidxfilesize=${places.length}\nsametypesequence=h\ndate=2026\n`));
    serve('klein.idx', places);
    serve('klein.dict.dz', gzipSync(entry));
    await h.evaluate(O, PUT_FILES, ['input[type="file"][accept*=".zip"]', ['klein.ifo', 'klein.idx', 'klein.dict.dz'].map((n) => [web(n), n])]);
    await h.until(() => h.evaluate(O, () => document.body.innerText.includes('Added “Kleines StarDict”') || null), 'the StarDict dictionary was not imported', 60);
    await h.shot(O, 'dict-import');
    await openDictionary('de');
    await search('de', 'Zuberlein', (r) => /a small barrel, firkin/.test(r.all) && /Kleines StarDict/.test(r.imported), 'the word of the StarDict dictionary was not found');
    await search('de', 'firkin', (r) => /Kleines StarDict/.test(r.imported) && /Zuberlein/.test(r.imported), 'the word of the StarDict dictionary was not found by its meaning');
    await search('de', 'unfortunately', (r) => /leider/.test(r.imported) && /Testwörterbuch/.test(r.imported), 'the imported word was not found by its meaning');
    await h.shot(D, 'dict-meaning');
    await search('de', '*ute', (r) => /heute/.test(r.imported) && /Testwörterbuch/.test(r.imported), 'a pattern starting with a wildcard did not reach the imported dictionary');
    await openDictionary('ja');
    const times = [];
    for (const q of ['*食べる', '*語', '*たべ*', '*食べる', '*語', '*たべ*']) times.push([q, Number((await search('ja', q, (r) => r.words.length > 0, `nothing for ${q}`)).ms)]);
    facts.wildcards = times;
    const slowest = Math.max(...times.slice(3).map(([, ms]) => ms));
    assert.ok(slowest < 110, `patterns are slow: ${JSON.stringify(times)}`);
    h.say('dict', `a StarDict dictionary imported and searched; “unfortunately” found leider in the imported dictionary by its meaning, *ute found heute; on the Japanese pack ${times.map(([q, ms]) => `${q} ${Math.round(ms)} ms`).join(', ')}`);
  }

  if (h.wants('feeds') || h.wants('pages')) {
    // what each page starts with, in a wide and a narrow window (a frame: the test windows have one size)
    h.step = 'pages';
    for (const [page, name] of [[R, 'reader'], ['/manga.html', 'manga'], ['/dictionary.html', 'dictionary']]) {
      await h.open(`${origin}${page}`);
      await h.until(() => h.evaluate(page, () => document.querySelector('h1') && 1), `${page} did not draw`, 30);
      await sleep(800);
      await h.shot(page, `start-${name}-1280`);
      await h.evaluate(page, () => {
        const f = document.createElement('iframe');
        f.src = location.href;
        f.style.cssText = 'position:fixed;inset:0;width:700px;height:100vh;z-index:99999;border:0;background:#fff';
        document.body.append(f);
        document.documentElement.style.background = '#888';
        return 1;
      });
      const wide = await h.until(() => h.evaluate(page, () => {
        const d = document.querySelector('iframe').contentDocument;
        return d?.querySelector('h1') ? { inner: d.documentElement.clientWidth, scroll: d.documentElement.scrollWidth } : null;
      }), `${page} did not draw in a narrow window`, 30);
      await sleep(800);
      await h.shot(page, `start-${name}-700`);
      assert.ok(wide.scroll <= wide.inner, `${page} is wider than a window of 700 px: ${JSON.stringify(wide)}`);
    }
    // the drop area shows only while a file is over the window
    for (const page of [R, '/manga.html']) {
      await h.open(`${origin}${page}`);
      const area = () => h.evaluate(page, () => { const z = document.querySelector('[data-slot="file-input-dropzone"]'); return z ? { shown: getComputedStyle(z).display !== 'none', width: Math.round(z.getBoundingClientRect().width / innerWidth * 100) } : null; });
      const drag = (type) => h.evaluate(page, (type) => {
        const dt = new DataTransfer();
        dt.items.add(new File(['x'], 'buch.txt', { type: 'text/plain' }));
        document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
        return 1;
      }, type);
      const before = await h.until(area, `${page} has no drop area`, 30);
      assert.equal(before.shown, false, `${page}: the drop area is always there`);
      await drag('dragenter');
      await drag('dragover');
      await h.until(async () => { const z = await area(); return z.shown && z.width > 90 ? 1 : { error: JSON.stringify(z) }; }, `${page}: no drop area while a file is over the window`);
      await h.shot(page, `drop-${page.replace(/\W|html/g, '')}`);
      await drag('dragleave');
      await h.until(async () => !(await area()).shown || null, `${page}: the drop area stayed`);
    }
    h.say('pages', 'the reader, manga and dictionary pages drawn at 1280 and 700 px, nothing wider than the window; the drop area only while a file is dragged');
  }

  if (h.wants('feeds')) {
    h.step = 'feeds';
    const easy = 'Der Hund und die Katze sind im Haus. Der Hund ist alt und die Katze ist jung. Das Haus ist klein.';
    const hard = 'Der Bundesgerichtshof verwirft die Beschwerde wegen unzulässiger Beweiswürdigung sowie mangelhafter Urteilsbegründung.';
    const feed = (more = '') => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Kleine Zeitung</title><language>de</language>${more}
      <item><title>Urteil in Karlsruhe</title><link>urteil.html</link><description>${hard}</description><pubDate>Tue, 22 Dec 2026 08:00:00 GMT</pubDate></item>
      <item><title>Tiere im Haus</title><link>tiere.html</link><description>&lt;p&gt;${easy}&lt;/p&gt;</description><pubDate>Mon, 21 Dec 2026 08:00:00 GMT</pubDate></item>
      <item><title>Kurz</title><link>kurz.html</link><pubDate>Sun, 20 Dec 2026 08:00:00 GMT</pubDate></item></channel></rss>`;
    serve('feed.xml', Buffer.from(feed()));
    serve('zeitung.html', Buffer.from('<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Kleine Zeitung</title><link rel="alternate" type="application/rss+xml" href="feed.xml"></head><body><p>Willkommen</p></body></html>'));
    serve('tiere.html', Buffer.from(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Tiere im Haus</title></head><body><article><h1>Tiere im Haus</h1>${`<p>${easy}</p>`.repeat(6)}</article></body></html>`));
    // the easy article's words are known
    const { lines } = await h.message({ type: 'analyze', lang: 'de', lines: [`Tiere im Haus. ${easy}`] });
    for (const key of new Set(lines[0].filter((x) => x.isWord && x.itemKey).map((x) => x.itemKey))) await h.message({ type: 'event', lang: 'de', key, event: { type: 'mark', at: Date.now(), state: 'known' } });
    const F = '.feeds';
    const list = () => h.evaluate(R, () => [...document.querySelectorAll('.feeds .articles > li')].map((li) => ({ title: li.querySelector('.doc-title').textContent, known: li.dataset.known === undefined ? null : Number(li.dataset.known), facts: li.querySelector('.muted').textContent, button: li.querySelector('[data-slot="button"], button')?.textContent })));
    await readerStart();
    await h.until(() => h.evaluate(R, CLICK, ['^News and blogs$', '.feeds', '[data-slot="collapsible-trigger"]']), 'no place for feeds');
    await h.until(() => h.evaluate(R, (url) => {
      const input = document.querySelector('.feeds form input');
      if (!input) return null;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, url);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    }, web('zeitung.html')), 'no field for the address');
    await h.until(() => h.evaluate(R, CLICK, ['^Add$', F]), 'the feed could not be added');
    const all = await h.until(async () => { const l = await list(); return l.length === 3 ? l : null; }, 'the articles were not listed', 30);
    assert.deepEqual(all.map((a) => a.title), ['Tiere im Haus', 'Urteil in Karlsruhe', 'Kurz'], JSON.stringify(all));
    assert.ok(all[0].known === 100 && all[1].known < 60 && all[2].known === null, JSON.stringify(all));
    await h.shot(R, 'feeds');
    await accessible(R, 'the feeds');
    // nothing new until it is asked for, not even after opening the page again
    serve('feed.xml', Buffer.from(feed('<item><title>Neues</title><link>neu.html</link><pubDate>Wed, 23 Dec 2026 08:00:00 GMT</pubDate></item>')));
    await readerStart();
    await h.until(async () => (await list()).length === 3 || null, 'the articles were not kept', 30);
    await h.evaluate(R, CLICK, ['^Look for new articles$', F]);
    await h.until(async () => (await list()).some((a) => a.title === 'Neues') || null, 'the new article was not found', 30);
    await h.evaluate(R, () => { document.querySelector('.feeds .articles > li button, .feeds .articles > li [data-slot="button"]').click(); return 1; });
    assert.equal((await shown(20, 'the article did not open')).title, 'Tiere im Haus');
    await readerStart();
    const again = await h.until(async () => (await list()).find((a) => a.title === 'Tiere im Haus' && a.button === 'Read again') ?? null, 'an article read before is not marked', 30);
    h.say('feeds', `the feed found from the site’s page; order ${all.map((a) => `${a.title} (${a.facts.split(' · ')[0]})`).join(', ')}; a new article only after asking; the first opened, then “${again.button}”`);
  }

  if (h.wants('lookups')) {
    h.step = 'lookups';
    const D = '/dictionary.html';
    for (const [word, sentence, n] of [['Hund', 'Der Hund schläft.', 1], ['Katze', 'Die „Katze“ ist hier, oder?', 2], ['Brücke', 'Sie geht über die Brücke.', 3]]) await h.message({ type: 'dict:historyAdd', lookup: { lang: 'de', word, sentence, title: 'Ein Film', url: `${site.origin}/film`, site: 'web', startMs: n * 61_000 } });
    await h.open(`${origin}${D}?lang=de#history`);
    const rows = () => h.evaluate(D, () => [...document.querySelectorAll('.lookup .lookup-word')].map((w) => w.textContent));
    await h.until(async () => (await rows()).length >= 3 || null, 'the lookups were not listed', 30);
    await h.evaluate(D, CATCH_DOWNLOADS);
    await h.evaluate(D, CLICK, ['^Save as a table', '.history-view']);
    const csv = Buffer.from((await downloaded(D, '.csv')).base64, 'base64').toString();
    assert.match(csv, /Katze,,,"Die „Katze“ ist hier, oder\?",Ein Film,[^,]+,122,de,/, csv);
    await h.evaluate(D, CLICK, ['^Choose several for cards$', '.history-view']);
    for (const word of ['Hund', 'Brücke']) await h.until(() => h.evaluate(D, (word) => {
      const box = [...document.querySelectorAll('.lookup [role="checkbox"], .lookup input[type="checkbox"]')].find((c) => (c.getAttribute('aria-label') ?? '').includes(word));
      if (!box) return null;
      if (box.getAttribute('aria-checked') === 'true' || box.checked) return 1;
      box.click();
      return null;
    }, word), `${word} could not be chosen`);
    await h.shot(D, 'lookups-choose');
    await accessible(D, 'choosing lookups');
    await h.until(() => h.evaluate(D, CLICK, ['^Make 2 cards$', '.history-choosing']), 'the cards are not offered');
    const said = await h.until(() => h.evaluate(D, () => document.querySelector('.history-made')?.firstChild?.textContent ?? null), 'the cards were not made', 30);
    const cards = async () => (await h.records('cards')).filter((c) => ['Hund', 'Brücke'].includes(c.headword) && c.scenes.some((x) => x.source.title === 'Ein Film'));
    const made = await cards();
    assert.equal(made.length, 2, JSON.stringify(made));
    assert.ok(made.every((c) => c.gloss && c.scenes[0].sentence.slice(...c.scenes[0].marks[0]) === c.headword && c.scenes[0].source.startMs > 0), JSON.stringify(made));
    await h.shot(D, 'lookups-made');
    await h.evaluate(D, CLICK, ['^Undo$', '.history-made']);
    await h.until(async () => (await cards()).length === 0 || null, 'Undo did not take the cards back');
    h.say('lookups', `CSV with ${csv.trim().split(/\r?\n/).length - 1} lookups; ${said} from two chosen, each with its meaning, sentence and moment; Undo took them back`);
  }

  console.log(`\nall checked (${h.browserName}): ${h.results.join(', ')}`);
  console.log(JSON.stringify(facts));
} catch (error) {
  console.error(`✗ ${h.step}: ${error.stack ?? error}`);
  const page = (await h.b.tabs().catch(() => [])).find((u) => u.startsWith(origin) && !u.includes('e2e-helper'));
  if (page) await h.shot(page.slice(origin.length).replace(/[?#].*/, ''), 'failure').catch(() => {});
  process.exitCode = 1;
} finally {
  await h.b.close();
  await h.site.close?.();
}
