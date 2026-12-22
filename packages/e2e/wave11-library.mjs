// Wave 11, W55: the library and progress, in a real browser.
//
// - fixtures: a video on the local site watched part of the way (a word saved with its sound, a word looked
//   up, left at about 36 s: the overlay sends the video and the moment with the session, DISC-09); a German
//   text of 30 paragraphs in the reader, left at paragraph 21; a Japanese manga volume (CBZ + .mokuro)
//   left at page 3;
// - library   DISC-09, DISC-02: the library lists the video and the book (German) and the volume (Japanese)
//             with progress, time, words and cards, a difficulty label, and each “Continue” reopens it at
//             its place: the video at the moment (through moment.html), the book at its paragraph, the
//             volume at its page; an entry removed and put back with Undo;
// - words     DISC-05: the video's word list, ranked, each word with its scene; a card in one click, Undo;
// - prime     DISC-03: two minutes on the episode's key words, each with a line; → moves on, Esc leaves;
// - search    DISC-08: “Garten” in every form across the video and the book; “Play this moment” plays it;
// - panel     DICT-08, DICT-11: the word panel on the video says how often the word is in the library and
//             where the learner met it;
// - time      DISC-13, DISC-14: on the progress page, time added by hand, and a minutes-a-day goal;
//             the shows-over-time section (DISC-10);
// - drill     LISTEN-03: dictation of the saved card's line, compared word by word;
// - a11y: axe-core on the library's views and the progress page.
//
//   TMPDIR=… node wave11-library.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only a,b] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { setUp, sleep } from './lib/harness.mjs';
import { moveMouse } from './lib/mouse.mjs';
import { firefoxChrome } from './lib/keys.mjs';

const h = await setUp('wave11-library.mjs');
const { b, site } = h;
const require = createRequire(new URL('../extension/package.json', import.meta.url));
const { zipSync } = await import(require.resolve('fflate'));

// Firefox has been seen to drop the helper extension page (see wave9-watch.mjs): open it again from the window.
const inExtension = h.inExtension.bind(h);
h.inExtension = async (fn, arg) => {
  if (b.name === 'firefox' && h.origin && !(await b.tabs()).some((u) => u.includes('e2e-helper'))) {
    h.note('(the helper tab was gone; opened it again from the browser window)');
    await firefoxChrome(b.rdp, `
      const win = Services.wm.getMostRecentWindow('navigator:browser');
      win.gBrowser.addTab(${JSON.stringify(`${h.origin}/options.html?e2e-helper`)}, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(), inBackground: true });
      return 1;
    `);
    await h.until(async () => ((await b.tabs()).some((u) => u.includes('e2e-helper')) && (await b.evaluate('e2e-helper', () => document.readyState === 'complete' || null))), 'the helper extension page did not open again');
  }
  return inExtension(fn, arg);
};

// ------------------------------------------------------------------ fixtures
const stamp = (ms) => `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const start = (i) => 1000 + i * 4000;
const LINES = [
  'Guten Morgen, wie geht es dir heute?',
  'Ich habe heute leider keine Zeit für einen Kaffee.',
  'Der Hund schläft noch im Garten hinter dem Haus.',
  'Wir müssen jetzt wirklich nach Hause gehen.',
  'Kannst du mir bitte das Buch geben?',
  'Im Garten wachsen viele Blumen.',
  'Sie trinkt jeden Morgen einen Kaffee im Garten.',
  'Die Kinder spielen draußen in den Gärten.',
  'Er wohnt seit zwei Jahren in Berlin.',
  'Morgen fahren wir mit dem Zug nach München.',
];
fs.writeFileSync(path.join(site.dir, 'w11l.vtt'), 'WEBVTT\n\n' + LINES.map((text, i) => `${stamp(start(i))} --> ${stamp(start(i) + 3500)}\n${text}\n`).join('\n'));
fs.writeFileSync(path.join(site.dir, 'w11l.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Gartenzeit Folge 4</title><style>body{margin:0;background:#111} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body><video id="v" src="video.mp4" controls playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="w11l.vtt" default></video></body></html>`);
const PAGE = 'w11l.html';
const BOOK = Array.from({ length: 30 }, (_, i) => `Absatz ${i + 1}. ${['Der Garten ist groß und grün.', 'Wir lesen ein Buch über Gärten.', 'Am Abend gehen wir nach Hause.'][i % 3]} Heute scheint die Sonne über dem Dorf.`).join('\n\n');

/** A small grey PNG, written by hand (the manga reader only needs a picture of the page's size). */
function png(width, height) {
  const crc = (buf) => zlib.crc32(buf);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body) >>> 0);
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0; // greyscale
  const rows = Buffer.alloc((width + 1) * height, 0xdd);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const MANGA = [['猫が', 'いる'], ['本を', '読みます'], ['水を', '飲みたい'], ['友達と', '話した'], ['雨が', '降って', 'きた']];
const mokuro = {
  version: '0.2.5',
  title: 'ライブラリ',
  title_uuid: '00000000-0000-4000-8000-000000000011',
  volume: 'ライブラリ 1',
  volume_uuid: '00000000-0000-4000-8000-000000000012',
  pages: MANGA.map((lines, i) => ({
    version: '0.2.5',
    img_width: 400,
    img_height: 600,
    blocks: [{ box: [200, 100, 200 + lines.length * 50, 100 + 6 * 42], vertical: true, font_size: 40, lines_coords: lines.map((l, j) => [[250 - j * 50, 100], [300 - j * 50, 100], [300 - j * 50, 100 + [...l].length * 42], [250 - j * 50, 100 + [...l].length * 42]]), lines }],
    img_path: `${String(i + 1).padStart(3, '0')}.png`,
  })),
};
const dir = fs.mkdtempSync(path.join(site.dir, 'w11-'));
fs.writeFileSync(path.join(dir, 'vol.cbz'), zipSync(Object.fromEntries(MANGA.map((_, i) => [`ライブラリ 1/${String(i + 1).padStart(3, '0')}.png`, [png(400, 600), { level: 0 }]]))));
fs.writeFileSync(path.join(dir, 'vol.mokuro'), JSON.stringify(mokuro));
const fileUrl = (name) => `${site.origin}/${path.basename(dir)}/${name}`;

// ------------------------------------------------------------------ helpers
const OVERLAY = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  const line = r?.querySelector('.line');
  const popup = r?.querySelector('.popup');
  return { has: !!r, t: v?.currentTime ?? 0, paused: v?.paused ?? true, line: line && !line.hidden ? line.textContent : '', words: line ? line.querySelectorAll('.word').length : 0, toast: r?.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '', popup: !!popup && popup.classList.contains('open'), panel: popup?.innerText.replace(/\n+/g, ' | ') ?? '' };
};
const state = () => h.evaluate(PAGE, OVERLAY);
const until = (check, what, seconds = 15) => h.until(async () => { const s = await state(); return check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
const seek = (s, play, rate = 1) => h.evaluate(PAGE, async ([s, play, rate]) => {
  const v = document.querySelector('video');
  v.playbackRate = rate;
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return v.paused ? 'paused' : 'playing';
}, [s, play, rate]);
const key = (k, extra = {}) => h.evaluate(PAGE, ([k, extra]) => {
  const code = /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...extra }));
  return 1;
}, [k, extra]);
const clickWord = (text) => h.evaluate(PAGE, (text) => {
  const word = [...document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.line .word')].find((w) => w.textContent === text);
  if (!word) throw new Error(`no word ${text}`);
  word.click();
  return 1;
}, text);
const storage = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
const stored = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);
const setTarget = (lang) => h.inExtension(async (l) => { const api = globalThis.browser ?? chrome; const { settings } = await api.storage.local.get('settings'); await api.storage.local.set({ settings: { ...settings, targetLang: l } }); return 1; }, lang);
const PRESS = ([pattern, selector = '[data-slot="button"], button, [role="checkbox"], [role="tab"], [data-slot="segmented-control-item"]']) => {
  const re = new RegExp(pattern);
  const el = [...document.querySelectorAll(selector)].find((x) => re.test(x.getAttribute('aria-label') ?? '') || re.test(x.textContent));
  if (!el) throw new Error(`nothing matches /${pattern}/`);
  if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('data-disabled')) throw new Error(`/${pattern}/ is disabled`);
  el.click();
  return el.getAttribute('aria-label') ?? el.textContent;
};
/** Opens an entry's “More” menu and picks an item (W64). */
async function fromMenu(title, item) {
  await h.evaluate(LIB, PRESS, [`^More for “${title}`]);
  await h.until(() => h.evaluate(LIB, (text) => {
    const el = [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim() === text);
    if (!el) return null;
    el.click();
    return 1;
  }, item), `the menu of “${title}” has no “${item}”`, 10);
}
/**
 * Opens the library at an address. Firefox's driver may leave an open library tab that differs only by
 * its hash where it was, so the hash is then set from inside the page (the page follows `hashchange`).
 */
async function openLibrary(hash) {
  await h.open(`${h.origin}/${LIB}${hash}`);
  await h.evaluate(LIB, (want) => { if (location.hash !== want) location.hash = want; return 1; }, hash);
}
/** Page-side: types into the input of the field labelled `label`. */
const TYPE = ([label, value]) => {
  const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => f.querySelector('[data-slot="field-label"]')?.textContent.trim() === label);
  const input = field?.querySelector('input');
  if (!input) throw new Error(`no input ${label}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input.value;
};
const PASTE = (text) => {
  const area = document.querySelector('textarea');
  if (!area) throw new Error('no textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, text);
  area.dispatchEvent(new Event('input', { bubbles: true }));
  return area.value.length;
};
const PUT_FILES = async (list) => {
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error('no file input');
  const dt = new DataTransfer();
  for (const [url, name] of list) dt.items.add(new File([await (await fetch(url)).blob()], name));
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return dt.files.length;
};
const DB_ROWS = async ([name, store]) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    return await new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result.map((x) => (x.blob ? { ...x, blob: null } : x))); r.onerror = () => rej(r.error); });
  } finally { db.close(); }
};
/** The library page's entries as shown. */
const ENTRIES = () => [...document.querySelectorAll('.lib-entry')].map((li) => ({
  id: li.dataset.id,
  kind: li.dataset.kind,
  hidden: li.hasAttribute('data-hidden'),
  title: li.querySelector('.lib-entry-title')?.textContent ?? '',
  where: li.querySelector('.lib-entry-where')?.textContent ?? '',
  progress: li.querySelector('.lib-entry-progress')?.textContent ?? '',
  figures: li.querySelector('.lib-entry-figures')?.textContent ?? '',
  label: li.querySelector('.difficulty')?.dataset.label ?? null,
  labelText: li.querySelector('.difficulty')?.getAttribute('title') ?? '',
  open: li.querySelector('a[data-slot="button"][target="_blank"]')?.getAttribute('href') ?? null,
}));
const LIB = 'library.html';
/** A link that opens in a new tab, found by its name or text (page side): clicked in Chromium; its address is returned. */
const LINK = ([pattern, click]) => {
  const re = new RegExp(pattern);
  const el = [...document.querySelectorAll('a[target="_blank"]')].find((x) => re.test(x.getAttribute('aria-label') ?? '') || re.test(x.textContent));
  if (!el) throw new Error(`no link matches /${pattern}/`);
  if (click) el.click();
  return el.href;
};
/** A search hit's “Play this moment” (page side), by its line. */
const HIT_LINK = ([line, click]) => {
  const li = [...document.querySelectorAll('.lib-search li')].find((x) => x.textContent.includes(line));
  if (!li) throw new Error('no hit for the line');
  const a = li.querySelector('a');
  if (click) a.click();
  return a.href;
};
/**
 * Follows a new-tab link: a click in Chromium; in Firefox a script's click on a `target=_blank` link is
 * stopped by the pop-up blocker (a person's click is not), so the same address opens in a new tab.
 */
const follow = async (page, pick, arg) => {
  const chromium = h.browserName === 'chromium';
  const href = await h.evaluate(page, pick, [arg, chromium]);
  if (!chromium) await h.inExtension(async (url) => { await (globalThis.browser ?? chrome).tabs.create({ url }); return 1; }, href);
  return href;
};
/** Closes every tab whose address has `part` (a page opened by Continue or Play, before the next one opens). */
const closeTabs = (part) => h.inExtension(async (part) => { const api = globalThis.browser ?? chrome; const tabs = await api.tabs.query({}); const ids = tabs.filter((t) => t.url?.includes(part)).map((t) => t.id); if (ids.length) await api.tabs.remove(ids); return ids.length; }, part);
const libraryReady = async () => {
  await h.until(() => h.evaluate(LIB, () => (document.querySelector('.lib-indexing')?.textContent ? null : document.querySelector('.lib-list, .lib-wordlists, .lib-search, .lib-drills, .prime-page') ? 1 : null)), 'the library did not finish indexing', 120);
};

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
async function axe(page) {
  if (!(await h.evaluate(page, () => typeof window.axe === 'object'))) await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
  return h.evaluate(page, async (tags) => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.flat().join(' » ')).slice(0, 3).join(', ')}`);
  }, AXE_TAGS);
}

const facts = {};
try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  await storage({ capture: { aroundAudio: false, clip: false, momentMedia: true } });

  // ---------------------------------------------------------------- watch part of the video
  {
    h.step = 'watch';
    await h.open(`${site.origin}/${PAGE}`);
    await h.until(() => state().then((s) => (s.has ? s : null)), 'no overlay on the page');
    await moveMouse(b, PAGE, 5, 5);
    // A word saved with its line's sound while line 3 plays (for the drill).
    await seek(start(1) / 1000 - 0.4, true);
    await until((s) => s.line === LINES[2] && s.t > start(2) / 1000 + 0.3, 'line 3 is not playing', 10);
    await clickWord('Hund');
    await until((s) => s.popup, 'the word did not open', 5);
    await key('e');
    await until((s) => /saved|gespeichert/i.test(s.toast), 'E did not save the word', 8);
    await key('Escape', { code: 'Escape' });
    // The line's sound is taken when the line has played to its end.
    await h.evaluate(PAGE, async () => { await document.querySelector('video').play().catch(() => {}); return 1; });
    await until((s) => s.t > (start(2) + 3500) / 1000 + 0.5, 'line 3 did not play to its end', 15);
    await h.until(async () => { const c = (await h.records('cards')).find((x) => /hund/i.test(x.headword)); return c?.scenes[0]?.hasAudio ? 1 : { error: JSON.stringify(c?.scenes[0] ?? 'no card') }; }, 'the card did not get its sound', 30);
    // A word looked up on line 9.
    await seek(start(8) / 1000 + 0.5, false);
    await until((s) => s.line === LINES[8] && s.words > 3, 'line 9 has no words', 10);
    await clickWord('Berlin');
    await until((s) => s.popup, 'Berlin did not open', 5);
    await key('Escape', { code: 'Escape' });
    // Watched on from 20 s at twice the speed, left at about 36 s.
    await seek(20, true, 2);
    await until((s) => s.t > 35.5, 'the video did not reach 36 s', 20);
    await seek(36, false);
    await sleep(300);
    await h.open(`${origin}/options.html?left-the-video`);
    const history = await h.until(async () => { const v = await stored('watchHistory'); const s = v?.sessions?.find((x) => x.place); return s ? s : null; }, 'the session was not saved with its place', 20);
    assert.ok(history.place.atMs > 34_000 && history.place.atMs < 38_000, `left at ${history.place.atMs}`);
    assert.equal(history.place.site, 'web');
    facts.watch = history.place;
    h.say('watch', `a card for “Hund” with sound, “Berlin” looked up, left at ${(history.place.atMs / 1000).toFixed(1)} s of ${(history.place.durationMs / 1000).toFixed(0)} s (${history.place.url})`);
  }

  // ---------------------------------------------------------------- a book left at paragraph 21
  {
    h.step = 'book';
    await h.open(`${origin}/reader.html`);
    await h.until(() => h.evaluate('reader.html', () => document.querySelector('textarea') && 1), 'the reader start screen did not draw');
    await h.evaluate('reader.html', PASTE, BOOK);
    await sleep(200);
    await h.evaluate('reader.html', PRESS, ['^Read this text$']);
    await h.until(() => h.evaluate('reader.html', () => (document.querySelectorAll('.reader-content span.w').length > 20 ? 1 : null)), 'the pasted text was not analysed');
    const doc = await h.until(() => h.evaluate('reader.html', () => new URLSearchParams(location.search).get('doc')), 'no doc in the address');
    await h.open(`${origin}/reader.html?doc=${doc}&ch=0&b=20`);
    await h.until(() => h.evaluate('reader.html', () => (document.querySelectorAll('.reader-content span.w').length > 20 ? 1 : null)), 'the text did not open at paragraph 21');
    const position = await h.until(async () => { const rows = await h.evaluate('reader.html', DB_ROWS, ['mitaii-reader', 'reading']); const p = rows.find((r) => r.id === doc)?.position; return p && p.block >= 15 ? p : null; }, 'the reader did not keep the place', 20);
    facts.book = { doc, position };
    h.say('book', `30 paragraphs pasted, opened at paragraph 21; the reader keeps chapter ${position.chapter}, paragraph ${position.block + 1}`);
  }

  // ---------------------------------------------------------------- a manga volume left at page 3
  {
    h.step = 'manga';
    await h.open(`${origin}/manga.html`);
    await h.until(() => h.evaluate('manga.html', () => document.querySelector('input[type="file"]') && 1), 'the manga library did not draw');
    await h.evaluate('manga.html', PUT_FILES, [[fileUrl('vol.cbz'), 'ライブラリ 1.cbz'], [fileUrl('vol.mokuro'), 'ライブラリ 1.mokuro']]);
    const volume = await h.until(async () => (await h.evaluate('manga.html', DB_ROWS, ['mitaii-manga', 'volumes'])).find((v) => v.title === 'ライブラリ 1' && v.textPages === 5) ?? null, 'the volume was not imported', 60);
    await h.open(`${origin}/manga.html?v=${encodeURIComponent(volume.id)}`);
    // Two pages on (a right-to-left volume: ArrowLeft), which the reader saves as it turns.
    for (const want of [2, 3]) {
      await h.until(() => h.evaluate('manga.html', () => (document.querySelector('.manga-stage') ? 1 : null)), 'the volume did not open');
      await h.evaluate('manga.html', (key) => {
        const active = document.activeElement;
        const target = active?.classList.contains('mblock') ? active : document.querySelector('.manga-stage') ?? document.body;
        target.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }));
        return 1;
      }, 'ArrowLeft');
      await h.until(() => h.evaluate('manga.html', (want) => (new RegExp(`Page ${want}\\b`).test(document.querySelector('.page-number')?.textContent ?? '') ? 1 : { error: document.querySelector('.page-number')?.textContent ?? '' }), want), `ArrowLeft did not go to page ${want}`, 10);
    }
    const reading = await h.until(async () => (await h.evaluate('manga.html', DB_ROWS, ['mitaii-manga', 'reading'])).find((r) => r.id === volume.id && r.page === 2) ?? null, 'the manga reader did not keep page 3', 20);
    facts.manga = { volume: volume.id, page: reading.page };
    h.say('manga', `“${volume.title}” (${volume.lang}, ${volume.pages} pages of Mokuro text) opened at page 3`);
  }

  // ---------------------------------------------------------------- the library (DISC-09, DISC-02)
  if (h.wants('library')) {
    h.step = 'library';
    await h.open(`${origin}/${LIB}`);
    await libraryReady();
    const entries = await h.until(async () => { const e = await h.evaluate(LIB, ENTRIES); return e.some((x) => x.kind === 'video' && x.open && x.label) && e.some((x) => x.kind === 'book' && x.label) ? e : { error: JSON.stringify(e) }; }, 'the library does not list the video and the book with their difficulty', 30);
    const video = entries.find((e) => e.kind === 'video');
    const book = entries.find((e) => e.kind === 'book');
    assert.match(video.title, /Gartenzeit/);
    assert.match(video.progress, /Left at 0:36 of 1:00|Left at 0:35 of 1:00/);
    assert.match(video.figures, /1 card/);
    assert.ok(video.label, `no difficulty label on the video: ${JSON.stringify(video)}`);
    assert.match(video.labelText, /You know \d+(\.\d)?\s?% of the running words/);
    assert.match(video.open, /moment\.html\?u=.*w11l\.html&t=3[45]/);
    assert.match(book.progress, /read/);
    assert.ok(book.label, `no difficulty label on the book: ${JSON.stringify(book)}`);
    await h.shot(LIB, 'library');
    // Continue: the video opens a moment before where it was left.
    await follow(LIB, LINK, '^Continue “Gartenzeit');
    const resumed = await h.until(async () => { if (!(await b.tabs()).some((u) => u.includes(PAGE))) return null; const s = await h.evaluate(PAGE, () => ({ t: document.querySelector('video')?.currentTime ?? 0 })); return s.t > 30 ? s : null; }, 'Continue did not open the video at its moment', 30);
    assert.ok(resumed.t > 33 && resumed.t < 38, `resumed at ${resumed.t}`);
    await closeTabs(PAGE);
    // The book at its paragraph.
    await follow(LIB, LINK, '^Continue “Absatz 1');
    const atBlock = await h.until(async () => {
      if (!(await b.tabs()).some((u) => u.includes('reader.html?doc='))) return null;
      return h.evaluate('reader.html?doc=', () => {
        const blocks = [...document.querySelectorAll('.reader-content [data-b]')];
        const top = blocks.find((x) => x.getBoundingClientRect().bottom > 80);
        return top && Number(top.dataset.b) >= 15 ? Number(top.dataset.b) : null;
      });
    }, 'Continue did not open the book at its paragraph', 30);
    await closeTabs('reader.html?doc=');
    // Remove and put back.
    await fromMenu('Absatz 1', 'Remove');
    await h.until(() => h.evaluate(LIB, () => (/out of the library/.test(document.querySelector('.lib-status')?.textContent ?? '') ? 1 : null)), 'removing said nothing');
    assert.ok(!(await h.evaluate(LIB, ENTRIES)).some((e) => e.kind === 'book'), 'the removed book is still listed');
    await h.evaluate(LIB, PRESS, ['^Undo$']);
    await h.until(async () => ((await h.evaluate(LIB, ENTRIES)).some((e) => e.kind === 'book') ? 1 : null), 'Undo did not put the book back');
    // The manga volume, in the Japanese library.
    await setTarget('ja');
    await h.open(`${origin}/${LIB}`);
    await libraryReady();
    const manga = await h.until(async () => (await h.evaluate(LIB, ENTRIES)).find((e) => e.kind === 'manga') ?? null, 'the Japanese library does not list the volume', 30);
    assert.match(manga.progress, /Page 3 of 5/);
    assert.match(manga.open, /manga\.html\?v=.*&p=2$/);
    await h.shot(LIB, 'library-ja');
    await follow(LIB, LINK, '^Continue “ライブラリ');
    const page = await h.until(async () => {
      const tab = (await b.tabs()).find((u) => u.includes('manga.html?v='));
      if (!tab) return null;
      // While the volume loads the page says "Page 1 of 0": wait for its pages.
      return h.evaluate('manga.html?v=', () => { const text = document.querySelector('.page-number')?.textContent ?? ''; return /of [1-9]/.test(text) ? text : null; });
    }, 'Continue did not open the volume at its page', 30);
    assert.match(page, /3/);
    await closeTabs('manga.html?v=');
    await setTarget('de');
    facts.library = { video, book, manga, resumed, atBlock, page };
    h.say('library', `video “${video.title}”: ${video.progress}, ${video.figures}, ${video.label} (${video.labelText}); Continue played from ${resumed.t.toFixed(1)} s · book: ${book.progress}, ${book.label}; Continue opened at paragraph ${atBlock + 1}; removed and put back with Undo · volume: ${manga.progress}; Continue opened page “${page}”`);
  }

  // ---------------------------------------------------------------- a series word list (DISC-05)
  if (h.wants('words')) {
    h.step = 'words';
    await h.open(`${origin}/${LIB}`);
    await libraryReady();
    // The show's word list, from its entry (the book's list would come first: it was opened last).
    await h.evaluate(LIB, PRESS, ['^Library$']);
    await h.until(() => h.evaluate(LIB, () => (document.querySelector('.lib-entry[data-kind="video"]') ? 1 : null)), 'the library list did not come back');
    await fromMenu('Gartenzeit', 'Word list');
    const list = await h.until(() => h.evaluate(LIB, () => {
      const rows = [...document.querySelectorAll('.lib-word')];
      return rows.length >= 3 ? { summary: document.querySelector('.lib-wordlist > p')?.textContent, covers: document.querySelector('.lib-wordlist > p.muted')?.textContent, words: rows.slice(0, 5).map((r) => `${r.querySelector('.lib-word-headword')?.textContent} (${r.querySelector('.lib-word-why')?.textContent})`), scene: rows[0].querySelector('.lib-scene-text')?.textContent, mark: rows[0].querySelector('mark')?.textContent, play: rows[0].querySelector('.lib-scene a')?.getAttribute('href'), first: rows[0].dataset.key } : null;
    }), 'the word list did not draw', 60);
    assert.match(list.summary, /You know .* of the running words in/);
    assert.ok(list.mark && list.scene.includes(list.mark), JSON.stringify(list));
    assert.match(list.play ?? '', /moment\.html/);
    await h.shot(LIB, 'words');
    const before = (await h.records('cards')).length;
    await h.evaluate(LIB, PRESS, ['^Make a card for “']);
    await h.until(async () => ((await h.records('cards')).length === before + 1 ? 1 : null), 'one click made no card', 20);
    const status = await h.until(() => h.evaluate(LIB, () => {
      const box = document.querySelector('.lib-word-tools [role="status"]');
      return box?.querySelector('[data-slot="button"]') ? box.textContent : null;
    }), 'no Undo after the card was made', 20);
    await h.evaluate(LIB, PRESS, ['^Undo$']);
    await h.until(async () => ((await h.records('cards')).length === before ? 1 : null), 'Undo did not take the card back', 20);
    facts.words = list;
    h.say('words', `${list.summary} ${list.covers} First: ${list.words.slice(0, 3).join(' / ')}; scene “${list.scene}”; one click: “${status?.trim()}”, Undo took it back`);
  }

  // ---------------------------------------------------------------- priming (DISC-03)
  if (h.wants('prime')) {
    h.step = 'prime';
    const source = (await h.message({ type: 'library:entries', lang: 'de' })).find((e) => e.kind === 'video' && e.source)?.source;
    assert.ok(source, 'the video has no index');
    const primeHash = `#prime=${encodeURIComponent(source)}`;
    await openLibrary(primeHash);
    const first = await h.until(() => h.evaluate(LIB, () => {
      const w = document.querySelector('.prime-word');
      return w ? { title: document.querySelector('h1')?.textContent, coverage: document.querySelector('.prime-page > p')?.textContent, progress: w.querySelector('.muted')?.textContent, word: w.querySelector('h2')?.textContent, line: w.querySelector('.prime-line')?.textContent, mark: w.querySelector('mark')?.textContent, lang: w.querySelector('h2')?.getAttribute('lang') } : null;
    }), 'priming showed no word', 60).catch(async (e) => {
      const shown = await h.evaluate(LIB, () => `${location.hash} | ${document.querySelector('main')?.innerText.slice(0, 300)}`).catch(() => '?');
      throw new Error(`${e.message}; the page showed: ${shown}`);
    });
    assert.equal(first.lang, 'de');
    assert.ok(first.mark && first.line.includes(first.mark), JSON.stringify(first));
    await h.shot(LIB, 'prime');
    await h.evaluate(LIB, () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); return 1; });
    const second = await h.until(() => h.evaluate(LIB, () => document.querySelector('.prime-word .muted')?.textContent ?? null).then((p) => (p && /Word 2 of/.test(p) ? p : null)), '→ did not move on');
    await h.evaluate(LIB, () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return 1; });
    await h.until(() => h.evaluate(LIB, () => (document.querySelector('.lib-entries') ? 1 : null)), 'Esc did not leave priming');
    facts.prime = first;
    h.say('prime', `“${first.title}”: ${first.coverage}; ${first.progress}: “${first.word}” in “${first.line}”; → gave “${second}”; Esc went back to the library`);
  }

  // ---------------------------------------------------------------- search (DISC-08)
  if (h.wants('search')) {
    h.step = 'search';
    await openLibrary('#search=Garten');
    const found = await h.until(() => h.evaluate(LIB, () => {
      const groups = [...document.querySelectorAll('.lib-search-group')];
      return groups.length >= 2 ? { status: document.querySelector('.lib-search [role="status"]')?.textContent, groups: groups.map((g) => `${g.querySelector('h3')?.textContent}: ${g.querySelectorAll('li').length}`), marks: [...document.querySelectorAll('.lib-search mark')].map((m) => m.textContent), video: [...document.querySelectorAll('.lib-search a')].map((a) => a.getAttribute('href')).filter((x) => x.includes('moment.html')) } : null;
    }), 'searching for Garten found less than the video and the book', 60);
    assert.ok(found.marks.includes('Gärten'), `“Gärten” not found as a form of Garten: ${found.marks}`);
    assert.ok(found.video.length >= 2, JSON.stringify(found));
    await h.shot(LIB, 'search');
    // Play the moment of line 6 (“Im Garten wachsen viele Blumen.”, at 21 s).
    await follow(LIB, HIT_LINK, LINES[5]);
    const played = await h.until(async () => { if (!(await b.tabs()).some((u) => u.includes(PAGE))) return null; const s = await h.evaluate(PAGE, () => ({ t: document.querySelector('video')?.currentTime ?? 0 })); return s.t > 15 && s.t < 30 ? s : null; }, '“Play this moment” did not open the video at the line', 30);
    await closeTabs(PAGE);
    facts.search = { ...found, played };
    h.say('search', `${found.status}: ${found.groups.join('; ')}; marked ${[...new Set(found.marks)].join(', ')}; “Play this moment” opened the video at ${played.t.toFixed(1)} s`);
  }

  // ---------------------------------------------------------------- the word panel (DICT-08, DICT-11)
  if (h.wants('panel')) {
    h.step = 'panel';
    await h.open(`${site.origin}/${PAGE}`);
    await h.until(() => state().then((s) => (s.has ? s : null)), 'no overlay on the page');
    await seek(start(5) / 1000 + 0.5, false);
    await until((s) => s.line === LINES[5] && s.words > 3, 'line 6 has no words', 10);
    await clickWord('Garten');
    const panel = await until((s) => s.popup && /in your library/.test(s.panel), 'the panel does not say how often the word is in the library', 20);
    const lines = panel.panel.split(' | ').filter((l) => /library|heard this|read this/.test(l));
    assert.ok(lines.some((l) => /Appears \d+ times in your library · \d+ times? in Gartenzeit/.test(l)), JSON.stringify(lines));
    assert.ok(lines.some((l) => /You (heard|read) this in/.test(l)), JSON.stringify(lines));
    await h.shot(PAGE, 'panel');
    await key('Escape', { code: 'Escape' });
    facts.panel = lines;
    h.say('panel', lines.join(' / '));
  }

  // ---------------------------------------------------------------- time and goals (DISC-13, DISC-14, DISC-10)
  if (h.wants('time')) {
    h.step = 'time';
    await h.open(`${origin}/progress.html`);
    await h.until(() => h.evaluate('progress.html', () => (document.querySelector('.time') && document.querySelector('.goals') ? 1 : null)), 'the progress page has no time log or goals', 30);
    // The forms open when they are asked for (W64).
    await h.evaluate('progress.html', PRESS, ['^Add time done outside the app$']);
    await h.evaluate('progress.html', PRESS, ['^Add a goal$']);
    await h.until(() => h.evaluate('progress.html', () => (document.querySelector('.time-form') && document.querySelector('.goal-form') ? 1 : null)), 'the forms did not open', 10);
    await h.evaluate('progress.html', TYPE, ['Note (if you like)', 'Podcast']);
    await h.evaluate('progress.html', PRESS, ['^Add$', '.time-form [data-slot="button"]']);
    await h.until(() => h.evaluate('progress.html', PRESS, ['^Added by you \\(1\\)$']), 'the time added by hand is not counted', 15);
    const entry = await h.until(() => h.evaluate('progress.html', () => document.querySelector('.manual-list li')?.textContent ?? null), 'the time added by hand is not listed', 15);
    assert.match(entry, /30 minutes.*Podcast|Listening.*30 minutes/);
    const log = await stored('immersionLog');
    assert.equal(log.manual.length, 1);
    assert.equal(log.manual[0].kind, 'listen');
    await h.evaluate('progress.html', PRESS, ['^Add goal$', '.goal-form [data-slot="button"]']);
    const goal = await h.until(() => h.evaluate('progress.html', () => { const g = document.querySelector('.goal'); return g ? g.innerText.replace(/\n+/g, ' | ') : null; }), 'the goal is not shown', 15);
    assert.match(goal, /20 minutes a day/);
    assert.match(goal, /of 140 minutes this week/);
    const shows = await h.evaluate('progress.html', () => document.querySelector('.shows')?.innerText.replace(/\n+/g, ' | ') ?? '');
    assert.match(shows, /Hours listened/);
    await h.shot('progress.html', 'progress');
    facts.time = { entry, goal, shows };
    h.say('time', `entry “${entry.trim()}”; goal “${goal}”; ${shows.slice(0, 200)}`);
  }

  // ---------------------------------------------------------------- a dictation drill (LISTEN-03)
  if (h.wants('drill')) {
    h.step = 'drill';
    await openLibrary('#drills');
    const drill = await h.until(() => h.evaluate(LIB, () => (document.querySelector('.drill input') ? { from: document.querySelector('.drill .muted')?.textContent } : null)), 'no dictation drill', 30);
    // What was heard, typed with a slip and without capitals and punctuation.
    await h.evaluate(LIB, TYPE, ['What you hear', 'der hund schlaft noch im garten hinter dem hause']);
    await h.evaluate(LIB, PRESS, ['^Check$']);
    const result = await h.until(() => h.evaluate(LIB, () => { const r = document.querySelector('.drill-result'); return r ? { text: r.innerText.replace(/\n+/g, ' | '), verdicts: [...r.querySelectorAll('.drill-word')].map((w) => w.dataset.verdict) } : null; }), 'checking showed nothing', 15);
    assert.ok(result.verdicts.filter((v) => v === 'right').length >= 6, JSON.stringify(result));
    await h.shot(LIB, 'drill');
    facts.drill = { drill, result };
    h.say('drill', `${drill.from}: ${result.text} (${result.verdicts.join(' ')})`);
  }

  // ---------------------------------------------------------------- accessibility
  if (h.wants('a11y')) {
    h.step = 'a11y';
    const found = [];
    for (const hash of ['', '#words', '#search=Garten', '#drills']) {
      await h.open(`${h.origin}/${LIB}${hash}`);
      await libraryReady();
      await sleep(1500);
      const v = await axe(LIB);
      if (v.length) found.push(`library${hash}: ${v.join('; ')}`);
    }
    await h.open(`${origin}/progress.html`);
    await h.until(() => h.evaluate('progress.html', () => (document.querySelector('.goals') ? 1 : null)), 'the progress page did not draw', 30);
    for (const name of ['^Add time done outside the app$', '^Add a goal$']) await h.evaluate('progress.html', PRESS, [name]);
    await sleep(1000);
    const v = await axe('progress.html');
    if (v.length) found.push(`progress: ${v.join('; ')}`);
    assert.deepEqual(found, [], found.join('\n'));
    h.say('a11y', 'axe-core finds nothing on the library (list, word lists, search, drills) or the progress page');
  }

  if (h.shots) fs.writeFileSync(path.join(h.shots, `wave11-library-${h.browserName}.json`), JSON.stringify(facts, null, 1));
  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nLibrary checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll library checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
