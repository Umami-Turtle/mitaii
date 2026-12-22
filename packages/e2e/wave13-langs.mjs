// Wave 13, more languages and their packs (W75), in a real browser with a fresh profile. The build is a store build,
// with no pack inside: every pack is downloaded, from the local site instead of the packs repository (lib/packs.mjs),
// so what is checked is what a learner gets. Packs come from `E2E_PACKS` (folders, `:` between them), then from
// packages/extension/public/packs; a language with no pack in either is said to be left out.
//
// - languages  LANG-62, LANG-08: nineteen languages read a real sentence: words, dictionary forms, meanings, direction;
// - turkish    LANG-10: Evlerimizden is taken apart; marking ev known makes every form of it known;
// - hebrew     LANG-09, LANG-63: vowel marks and Latin letters over words not known, gone once known;
// - cantonese  LANG-57: 食咗 is two words with Jyutping over them, found in the dictionary page by "sik6" and "sik";
// - reader     LANG-70: stress marks (Ukrainian) and vowel marks (Hebrew) drawn over the text, which stays as written;
// - through    LANG-13: "Learn Japanese through German" in Settings: meanings in German for Japanese alone;
// - report     DICT-25: "Report a mistake" in the panel opens the page; the link holds the correction;
// - update     DICT-24: a newer version published while the browser runs is fetched by itself and waits; the words of
//              the open page keep their meanings;
// - restart    PLAT-18: the background stopped as the browser stops it; how long the next word takes, and that moving
//              the pointer first makes the language ready.
//
//   E2E_PACKS=<folder> packages/e2e/slot.sh wave13-langs <chromium|firefox> [--shots dir] [--only step,step]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CLICK, setUp, sleep } from './lib/harness.mjs';
import { packHostEnv, publishPacks } from './lib/packs.mjs';

/** Lines, then the word looked at, its dictionary form, what its meaning says and, for some, what form it is. */
const READ = {
  it: ['Le ragazze sono andate al mare.', 'andate', 'andare', /to go/, /participle/],
  pt: ['Os meninos compraram pães frescos.', 'compraram', 'comprar', /buy/, /^simple past \(they\)$/],
  pl: ['Kupiłem nową książkę w mieście.', 'książkę', 'książka', /book/],
  uk: ['Я читаю цікаву книгу.', 'книгу', 'книга', /book/],
  el: ['Τα παιδιά παίζουν στον κήπο.', 'παίζουν', 'παίζω', /play/],
  nl: ['De kinderen liepen naar huis.', 'kinderen', 'kind', /child/],
  sv: ['Barnen springer till skolan.', 'Barnen', 'barn', /child/],
  tr: ['Evlerimizden geldiler.', 'geldiler', 'gelmek', /come/],
  he: ['הילדים קוראים ספרים.', 'ספרים', 'ספר', /book/],
  fa: ['من کتاب می‌خوانم.', 'می‌خوانم', 'خواندن', /read/],
  hi: ['मैं किताब पढ़ता हूँ।', 'पढ़ता', 'पढ़ना', /read/],
  ur: ['میں کتاب پڑھتا ہوں۔', 'پڑھتا', 'پڑھنا', /read/],
  id: ['Dia membaca buku itu.', 'buku', 'buku', /book/],
  vi: ['Tôi là sinh viên.', 'sinh viên', 'sinh viên', /student/],
  lo: ['ຂ້ອຍກິນເຂົ້າ', 'ຂ້ອຍ', 'ຂ້ອຍ', /\bI\b/],
  km: ['ខ្ញុំញ៉ាំបាយ', 'ខ្ញុំ', 'ខ្ញុំ', /\bI\b/],
  my: ['ကျွန်တော် ထမင်း စားတယ်။', 'ထမင်း', 'ထမင်း', /rice/],
  bo: ['ང་བོད་པ་ཡིན།', 'བོད་པ', 'བོད་པ', /Tibetan/],
  yue: ['我哋今日食咗飯。', '今日', '今日', /today/],
};
/** Lines only some steps need. */
const MORE = { ja: ['田中さんは本を読んだ。'], tr: [READ.tr[0], 'Bu bizim evimiz.'] };
const RTL = new Set(['he', 'fa', 'ur']);

const h = await setUp('wave13-langs.mjs', { env: packHostEnv() });
h.prefix = 'langs';
const { b, site } = h;
const chromium = h.browserName === 'chromium';
const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23);
const linesOf = (lang) => MORE[lang] ?? [READ[lang][0]];
const STEP = 4;
for (const lang of new Set([...Object.keys(READ), ...Object.keys(MORE)])) {
  fs.writeFileSync(path.join(site.dir, `w75-${lang}.vtt`), `WEBVTT\n\n${linesOf(lang).map((l, i) => `${stamp(1 + i * STEP)} --> ${stamp(1 + i * STEP + 3.6)}\n${l}\n`).join('\n')}`);
  fs.writeFileSync(path.join(site.dir, `w75-${lang}.html`), `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Language: ${lang}</title>
<style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body><video src="video.mp4" controls muted autoplay playsinline loop><track kind="subtitles" srclang="${lang}" label="${lang}" src="w75-${lang}.vtt" default></video></body></html>`);
}

// ------------------------------------------------------------------ page-side helpers

const SEEK = async (s) => {
  const v = document.querySelector('video');
  v.pause();
  if (Math.abs(v.currentTime - s) > 0.05) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; });
  return 1;
};
const WORDS = () => {
  const line = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line');
  if (!line) return null;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
  const plain = (s) => s.replace(/[\u0301\u05B0-\u05BC\u05C1\u05C2\u05C7]/g, '');
  return { text: plain(base(line)), dir: getComputedStyle(line).direction, wide: line.scrollWidth > line.clientWidth + 1, words: [...line.querySelectorAll('.word')].map((w) => ({ shown: base(w), text: plain(base(w)), rt: [...w.querySelectorAll('rt')].map((x) => x.textContent).join(''), cls: w.className })) };
};
const HOVER = (text) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent.replace(/[\u0301\u05B0-\u05BC\u05C1\u05C2\u05C7]/g, ''); };
  const word = [...r.querySelectorAll('.line .word')].find((w) => base(w) === text);
  if (!word) return { error: `no word ${text}` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  return 1;
};
const KEY = (key) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true })); return 1; };
const POPUP = () => {
  const p = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.popup.open');
  if (!p) return { error: 'no popup' };
  const text = (sel) => [...p.querySelectorAll(sel)].map((e) => e.textContent.trim());
  return {
    pinned: p.classList.contains('pinned'),
    word: p.querySelector('.headword')?.textContent,
    gloss: p.querySelector('.gloss')?.textContent ?? '',
    form: text('.word-form'),
    parts: [...p.querySelectorAll('.part')].map((e) => `${e.firstChild?.textContent}=${e.querySelector('small')?.textContent ?? ''}`),
    facts: text('.word-fact'),
    first: p.querySelector('.entry ol li')?.textContent ?? '',
    text: p.innerText.replace(/\s+/g, ' '),
    wide: p.scrollWidth > p.clientWidth + 1,
    raw: /\b(grammar|tier|langDetails|dictPanel)\.[a-z]/i.exec(p.textContent)?.[0] ?? '',
  };
};
/** Picks `option` (a pattern) in the select called `label`. */
const PICK = async ([label, option]) => {
  const trigger = [...document.querySelectorAll('[data-slot="select-trigger"]')].find((e) => new RegExp(label).test(e.getAttribute('aria-label') ?? ''));
  if (!trigger) return { error: `no select ${label}` };
  // Options of a closed list are in the page too, without their text.
  if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
  // Only this control's own list: another one may still be closing.
  const options = () => [...(document.getElementById(trigger.getAttribute('aria-controls')) ?? document.createElement('i')).querySelectorAll('[role="option"]')];
  for (let i = 0; i < 20; i++) {
    const item = options().find((o) => new RegExp(option).test(o.textContent.trim()));
    if (item) { item.click(); return { picked: item.textContent.trim() }; }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { error: `no option ${option}: ${options().map((o) => o.textContent).join(', ')} in ${trigger.outerHTML.slice(0, 200)}` };
};
const TYPE = ([label, text]) => {
  const area = [...document.querySelectorAll('[data-slot="field"]')].find((f) => new RegExp(label).test(f.textContent))?.querySelector('textarea, input') ?? document.querySelector(label);
  if (!area) return { error: `no field ${label}` };
  Object.getOwnPropertyDescriptor(area.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(area, text);
  area.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
};

// ------------------------------------------------------------------ steps' helpers

const page = (lang) => `w75-${lang}.html`;
const store = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);
const analyze = async (lang, line) => (await h.message({ type: 'analyze', lang, lines: [line] })).lines[0];
const target = async (lang) => store({ settings: { ...((await read('settings')) ?? {}), targetLang: lang } });
const installed = (lang, version) => h.until(async () => {
  const i = await h.message({ type: 'packs:info', lang });
  if (i.install?.error) throw new Error(i.install.error);
  return i.source === 'installed' && (!version || i.version === version) ? i : { error: `${lang}: ${i.source} ${i.version} ${i.install?.state}` };
}, `the ${lang} pack did not install`, 120);
const have = new Set();
async function install(lang) {
  if (have.has(lang)) return;
  await h.message({ type: 'packs:install', lang });
  await installed(lang);
  have.add(lang);
}
async function toLine(lang, i) {
  await h.evaluate(page(lang), KEY, 'Escape');
  await h.evaluate(page(lang), SEEK, 1 + i * STEP + 1.5);
  return h.until(async () => { const l = await h.evaluate(page(lang), WORDS); return l?.words.length && l.text === linesOf(lang)[i] ? l : { error: `line “${l?.text}”` }; }, `${lang}: line ${i} did not show`, 60);
}
async function start(lang) {
  await install(lang);
  await target(lang);
  await h.open(`${site.origin}/${page(lang)}`);
  return toLine(lang, 0);
}
async function look(lang, i, word, shot, stay = false) {
  await toLine(lang, i);
  await h.until(() => h.evaluate(page(lang), HOVER, word), `${lang}: no word ${word}`);
  const state = (check, what) => h.until(async () => { const p = await h.evaluate(page(lang), POPUP); return !p.error && check(p) ? p : { error: JSON.stringify(p).slice(0, 500) }; }, what, 30);
  const quick = await state((p) => p.gloss !== '' && !p.pinned, `${lang}: no quick popup for ${word}`);
  await h.evaluate(page(lang), KEY, 'Enter');
  const full = await state((p) => p.pinned && p.first, `${lang}: the panel of ${word} did not open`);
  if (shot) await h.shot(page(lang), shot);
  for (const p of [quick, full]) {
    assert.equal(p.raw, '', `${word}: text without a translation: ${p.raw}`);
    assert.equal(p.wide, false, `${word}: the popup is cut off at the side`);
  }
  if (!stay) await h.evaluate(page(lang), KEY, 'Escape');
  return { quick, full };
}
/** Stops the background the way the browser does when it has been idle. */
async function stopBackground() {
  if (chromium) {
    const helper = (await b.browser.pages()).find((p) => p.url().includes('e2e-helper'));
    const cdp = await helper.createCDPSession();
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await cdp.detach();
    await h.until(async () => !b.browser.targets().some((t) => t.type() === 'service_worker' && t.url().startsWith(h.origin)), 'the service worker did not stop', 10);
    return;
  }
  const status = async () => (await b.rdp.request({ to: 'root', type: 'listAddons' })).addons.find((a) => a.id === 'mitaii@umami-turtle.github.io');
  await b.rdp.request({ to: (await status()).actor, type: 'terminateBackgroundScript' });
  await h.until(async () => (await status()).backgroundScriptStatus === 'STOPPED', 'the background did not stop', 10);
}
const timed = (message) => h.inExtension(async (m) => {
  const at = performance.now();
  const reply = await (globalThis.browser ?? chrome).runtime.sendMessage(m);
  if (!reply?.ok) throw new Error(reply?.error);
  return performance.now() - at;
}, message);

try {
  await h.closeWelcome();
  await store({ watching: { ...((await read('watching')) ?? {}), theme: 'dark' } });
  const all = [...new Set([...Object.keys(READ), 'ja'])];
  const there = new Set(publishPacks(site, all));
  const missing = all.filter((l) => !there.has(l));
  if (missing.length) h.skip('packs', `no pack for ${missing.join(', ')} (set E2E_PACKS)`);
  const wants = (step, ...langs) => h.wants(step) && (langs.every((l) => there.has(l)) || h.skip(step, `needs ${langs.join(', ')}`) || false);

  if (h.wants('languages')) {
    h.step = 'languages';
    const said = [];
    for (const [lang, [line, word, lemma, means, form]] of Object.entries(READ)) {
      if (!there.has(lang)) continue;
      const shown = await start(lang);
      assert.equal(shown.dir, RTL.has(lang) ? 'rtl' : 'ltr', `${lang} runs ${shown.dir}`);
      const tokens = (await analyze(lang, line)).filter((t) => t.isWord);
      assert.ok(tokens.every((t) => t.entryIds?.length), `${lang}: not in the dictionary: ${tokens.filter((t) => !t.entryIds?.length).map((t) => t.text)}`);
      const { quick } = await look(lang, 0, word, `read-${lang}`);
      assert.equal(tokens.find((t) => t.text === word)?.lemma, lemma, `${lang}: ${word}`);
      assert.match(quick.gloss, means, `${lang}: ${word}`);
      if (form) assert.match(quick.form.join(), form, `${lang}: ${word}`);
      said.push(`${lang} ${tokens.length} words, ${word} → ${quick.word}${quick.form.length ? ` (${quick.form.join(', ')})` : ''}`);
    }
    h.say('languages', said.join('; '));
  }

  if (wants('turkish', 'tr')) {
    h.step = 'turkish';
    await start('tr');
    const home = await look('tr', 0, 'Evlerimizden', 'turkish-parts');
    assert.equal(home.quick.word, 'ev');
    assert.match(home.quick.parts.join(' + '), /^ev=.*lar|ler/i, home.quick.parts.join(' + '));
    assert.ok(home.quick.parts.length >= 4, home.quick.parts.join(' + '));
    const keys = [(await analyze('tr', MORE.tr[0]))[0].itemKey, (await analyze('tr', MORE.tr[1])).find((t) => t.text === 'evimiz').itemKey];
    assert.equal(keys[0], keys[1], 'two forms of ev are two items');
    await h.message({ type: 'markItems', lang: 'tr', keys: [keys[0]], state: 'known' });
    await h.open(`${site.origin}/${page('tr')}`);
    await h.until(async () => { const w = (await toLine('tr', 1)).words.find((x) => x.text === 'evimiz'); return /\bknown\b/.test(w?.cls) ? 1 : { error: w?.cls }; }, 'evimiz is not known though ev is', 30);
    h.say('turkish', `${home.quick.parts.join(' + ')}; one item: ${keys[0]}`);
  }

  if (wants('hebrew', 'he')) {
    h.step = 'hebrew';
    const line = await start('he');
    const books = line.words.find((w) => w.text === 'ספרים');
    assert.match(books.shown, /[\u05B0-\u05BC]/, `no vowel marks: ${JSON.stringify(line.words)}`);
    assert.match(books.rt, /^[a-zāēīōūəʾʿšṣṭḥ'’-]+$/i, `no Latin letters: ${JSON.stringify(books)}`);
    await h.shot(page('he'), 'hebrew-line');
    await h.message({ type: 'markItems', lang: 'he', keys: [(await analyze('he', READ.he[0])).find((t) => t.text === 'ספרים').itemKey], state: 'known' });
    await h.open(`${site.origin}/${page('he')}`);
    await h.until(async () => { const w = (await toLine('he', 0)).words.find((x) => x.text === 'ספרים'); return w.shown === 'ספרים' && !w.rt ? 1 : { error: JSON.stringify(w) }; }, 'the marks stayed on a known word', 30);
    h.say('hebrew', `${line.words.map((w) => `${w.shown} ${w.rt}`).join(', ')}; gone once known`);
  }

  if (wants('cantonese', 'yue')) {
    h.step = 'cantonese';
    const line = await start('yue');
    const eat = line.words.find((w) => w.text === '食');
    assert.ok(eat && line.words.some((w) => w.text === '咗') && line.words.some((w) => w.text === '我哋'), JSON.stringify(line.words.map((w) => w.text)));
    assert.deepEqual([eat.rt, line.words.find((w) => w.text === '今日')?.rt], ['sik6', 'gam1 jat6'], 'the readings are not Jyutping');
    await h.shot(page('yue'), 'cantonese-line');
    const D = '/dictionary.html';
    const results = [];
    for (const query of ['sik6', 'sik', '食']) {
      await h.open(`${h.origin}${D}?lang=yue&q=${encodeURIComponent(query)}`);
      results.push(await h.until(async () => { const text = await h.evaluate(D, () => document.querySelector('#root')?.innerText.replace(/\s+/g, ' ')); return /食/.test(text) && /sik6/.test(text) && /eat/.test(text) ? query : { error: text?.slice(0, 200) || 'nothing drawn yet' }; }, `“${query}” did not find 食`));
    }
    await h.shot(D, 'cantonese-search');
    h.say('cantonese', `${line.words.map((w) => `${w.text} ${w.rt}`).join(', ')}; found by ${results.join(', ')}`);
  }

  if (wants('reader', 'uk', 'he')) {
    h.step = 'reader';
    const R = '/reader.html';
    const seen = [];
    for (const [lang, text, word, marks] of [['uk', 'Я читаю цікаву книгу. Моя сестра живе в місті.', 'книгу', /\u0301/], ['he', 'הילדים קוראים ספרים. האישה הלכה הביתה.', 'קוראים', /[\u05B0-\u05BC]/]]) {
      await install(lang);
      await target(lang);
      await h.open(`${h.origin}${R}`);
      await h.until(() => h.evaluate(R, TYPE, ['textarea', text]), 'the start screen did not draw');
      await h.until(() => h.evaluate(R, CLICK, ['^Read this text$']), 'the text could not be read');
      const got = await h.until(async () => h.evaluate(R, (word) => {
        const spans = [...document.querySelectorAll('.reader-content span.w')];
        const w = spans.find((s) => (s.querySelector('ruby > span')?.textContent ?? s.textContent) === word);
        const on = w && (w.dataset.marked ? w : w.querySelector('[data-marked]'));
        if (!on) return { error: `${spans.length} words, ${word}: ${w?.outerHTML}` };
        const drawn = getComputedStyle(on, '::after');
        const [a, c] = [on.getBoundingClientRect().width, parseFloat(drawn.width)];
        return { marked: on.dataset.marked, own: on.textContent, drawn: drawn.content, wider: Math.abs(a - c) };
      }, word), `${lang}: no marks in the reader`, 40);
      assert.match(got.marked, marks);
      assert.equal(got.own, word, 'the text itself was changed');
      await h.shot(R, `reader-${lang}`);
      seen.push(`${word} drawn as ${got.marked}`);
    }
    h.say('reader', seen.join('; '));
  }

  if (wants('through', 'ja')) {
    h.step = 'through';
    await install('ja');
    const O = '/options.html';
    await h.open(`${h.origin}${O}#general`);
    await h.until(() => h.evaluate(O, PICK, ['^Settings for$', '^Japanese$']), 'no choice of language in Settings');
    await h.until(() => h.evaluate(O, PICK, ['^Learn Japanese through$', '^German$']), 'no “Learn Japanese through” in Settings');
    await h.until(async () => ((await read('glossLanguage'))?.through?.ja === 'de' ? 1 : null), 'the choice was not kept');
    await h.evaluate(O, () => { [...document.querySelectorAll('[aria-label="Learn Japanese through"]')][0].scrollIntoView({ block: 'center' }); return 1; });
    await h.shot(O, 'through-setting');
    await start('ja');
    // The German file is fetched the first time it is wanted.
    const book = await h.until(async () => { const { full } = await look('ja', 0, '本', 'through-ja'); return /Buch/.test(full.first) ? full : { error: full.first }; }, '本 is not explained in German', 40);
    if (there.has('it')) {
      await start('it');
      assert.match((await look('it', 0, 'mare')).quick.gloss, /sea/, 'Italian changed its language too');
    }
    h.say('through', `本: ${book.first}; Italian still in English`);
  }

  if (wants('report', 'it')) {
    h.step = 'report';
    await start('it');
    await look('it', 0, 'mare', 'report-panel', true);
    await h.until(() => h.evaluate(page('it'), () => {
      const button = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup .report-mistake');
      if (!button) return { error: 'no “Report a mistake” in the panel' };
      button.click();
      return 1;
    }), 'the panel offers no report');
    const P = '/report.html';
    await h.until(async () => (await b.tabs()).some((u) => u.includes(P)) || null, 'the report page did not open');
    await h.until(() => h.evaluate(P, TYPE, ['What should it say', 'sea; seaside']), 'the report page did not draw');
    const report = await h.until(() => h.evaluate(P, () => {
      const link = [...document.querySelectorAll('a')].find((a) => /Send to mitaii/.test(a.textContent));
      if (!link) return { error: document.body.innerText.slice(0, 300) };
      return { body: new URL(link.href).searchParams.get('body'), host: new URL(link.href).host, sources: [...document.querySelectorAll('a')].map((a) => a.href).filter((x) => /wiktionary/.test(x)), wide: document.documentElement.scrollWidth > innerWidth, plain: document.querySelectorAll('button:not([data-slot]), select').length };
    }), 'no link to send the report');
    assert.equal(report.host, 'github.com');
    assert.match(report.body, /mare\t[^\t]*\tmeaning\tsea\tsea; seaside/, report.body);
    assert.ok(!report.body.includes('ragazze'), 'the report holds the line it was met in');
    assert.deepEqual([report.sources.length, report.wide, report.plain], [1, false, 0]);
    await h.shot(P, 'report-page');
    h.say('report', report.body.replace(/\n/g, ' ⏎ '));
  }

  if (wants('update', 'lo')) {
    h.step = 'update';
    const first = await installed('lo').catch(() => null) ?? (await install('lo'), await installed('lo'));
    publishPacks(site, all, { lo: 'newer-version' });
    // As if the last look for updates was more than a day ago.
    const stored = () => h.inExtension(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-packs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      try {
        const s = db.transaction('packs', 'readonly').objectStore('packs').get('lo');
        return await new Promise((res) => { s.onsuccess = () => res({ version: s.result.version, held: s.result.held?.version ?? '' }); });
      } finally { db.close(); }
    });
    await h.inExtension(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-packs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const packs = db.transaction('packs', 'readwrite').objectStore('packs');
      await new Promise((res) => { packs.get('lo').onsuccess = (e) => { packs.put({ ...e.target.result, checkedAt: Date.now() - 25 * 3600 * 1000 }).onsuccess = res; }; });
      db.close();
      return 1;
    });
    await stopBackground();
    const before = await analyze('lo', READ.lo[0]);
    await h.until(async () => { const s = await stored(); return s.held === 'newer-version' ? s : { error: JSON.stringify(s) }; }, 'the newer version did not arrive by itself', 60);
    await stopBackground();
    assert.deepEqual((await analyze('lo', READ.lo[0])).map((t) => t.entryIds), before.map((t) => t.entryIds));
    assert.equal((await stored()).version, first.version, 'the update was used while pages may be open');
    // The browser starts: what is kept for the session is gone.
    await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.session.clear(); return 1; });
    await stopBackground();
    assert.ok((await analyze('lo', READ.lo[0])).some((t) => t.entryIds?.length));
    const after = await stored();
    assert.deepEqual(after, { version: 'newer-version', held: '' });
    h.say('update', `${first.version} → ${after.version} without an app release, from the next browser start on`);
  }

  if (wants('restart', 'ja')) {
    h.step = 'restart';
    await start('ja');
    const ask = { type: 'analyze', lang: 'ja', lines: [MORE.ja[0]] };
    const rows = { ready: [], stopped: [], warmed: [] };
    const median = (a) => Math.round([...a].sort((x, y) => x - y)[a.length >> 1]);
    for (let i = 0; i < 5; i++) {
      await stopBackground();
      rows.stopped.push(await timed(ask));
      rows.ready.push(await timed(ask));
      await stopBackground();
      await h.message({ type: 'packs:warm', lang: 'ja' });
      rows.warmed.push(await timed(ask));
    }
    // In the page: nothing starts the background while nobody is there; moving the pointer does.
    await sleep(21_000);
    await stopBackground();
    const running = async () => (chromium ? b.browser.targets().some((t) => t.type() === 'service_worker' && t.url().startsWith(h.origin)) : (await b.rdp.request({ to: 'root', type: 'listAddons' })).addons.find((a) => a.id === 'mitaii@umami-turtle.github.io').backgroundScriptStatus === 'RUNNING');
    assert.equal(await running(), false, 'the background is running though nobody asked');
    await h.evaluate(page('ja'), () => { document.body.dispatchEvent(new PointerEvent('pointermove', { bubbles: true })); return 1; });
    await h.until(async () => (await running()) || null, 'moving the pointer did not make the language ready', 10);
    assert.ok(median(rows.warmed) < median(rows.stopped), JSON.stringify(rows));
    h.say('restart', `Japanese, first line: ${median(rows.stopped)} ms after the background stopped, ${median(rows.warmed)} ms once made ready, ${median(rows.ready)} ms while it runs`);
  }

  console.log(`\nall passed (${h.browserName}): ${h.results.join(', ')}`);
} catch (error) {
  console.error(`\n✗ ${h.step}: ${error.message}`);
  for (const p of [page('it'), page('ja'), page('tr'), page('he'), page('yue'), '/report.html', '/options.html#general', '/reader.html']) if ((await b.tabs().catch(() => [])).some((u) => u.includes(p))) await h.shot(p, 'failure').catch(() => {});
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
