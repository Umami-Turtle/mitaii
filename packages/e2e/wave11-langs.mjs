// W56, more languages, seen in a real browser on the local video site with a fresh profile. The
// test build bundles the packs in packages/extension/public/packs, so the Spanish, Arabic, Thai and
// Russian packs must have been built there first (`cargo run --release -p mitaii-pack -- es ar th ru`).
//
// - spanish  LANG-03: a Spanish video; "Escribo" is found through the Wiktionary pack's inflection
//            index (escribir, "to write"), "dámelo" through its attached pronouns.
// - arabic   LANG-07: an Arabic line is drawn right to left (dir="rtl", the first word right of the
//            last), the number and the Latin word inside it stay readable, the word cursor key `[`
//            starts at the right end and moves left on screen, and الكتاب is looked up (book) with its romanisation.
// - thai     LANG-08: a Thai line written without spaces is split into the pack's words.
// - russian  LANG-11: Russian words not known yet carry their romanisation above them (BGN/PCGN,
//            "kníga"); a word marked known loses it.
// - reader   LANG-07, LANG-11 in the reader: a pasted Arabic text is laid out right to left, `[` starts
//            at the right end and moves left, `]` back; words not known yet carry their romanisation.
// - switch   LANG-12: on a Spanish page while learning German, the toolbar popup says "This looks
//            like Spanish. Switch?"; switching makes Spanish the language being learned, both
//            languages show under "Your languages", and one click there switches back. The language
//            list shows each language's tier.
//
//   node wave11-langs.mjs <chromium|firefox> [--shots dir] [--only spanish,arabic,thai,russian,reader,switch] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CLICK, setUp, sleep } from './lib/harness.mjs';

const LINES = {
  es: ['Hola, ¿cómo estás?', 'Escribo una carta a mi madre.', 'Dámelo, por favor.'],
  ar: ['قرأت الكتاب في 2024 مع Ahmed.', 'ذهبت إلى المدرسة.'],
  th: ['ผมไม่เข้าใจภาษาไทย', 'วันนี้อากาศดีมาก'],
  ru: ['Привет, как дела?', 'Это моя книга.'],
};

const h = await setUp('wave11-langs.mjs');
const { b, site } = h;

// The pages: one video per language, with its subtitle track, and a Spanish page for the switch.
const stamp = (ms) => new Date(ms).toISOString().slice(11, 23);
const vtt = (lines) => `WEBVTT\n\n${lines.map((l, i) => `${stamp(1000 + i * 4000)} --> ${stamp(4500 + i * 4000)}\n${l}\n`).join('\n')}`;
const page = (lang, title, body) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} video{display:block;width:960px;height:540px;border:0;margin:20px auto;background:#000}</style></head><body>${body}</body></html>`;
for (const [lang, lines] of Object.entries(LINES)) {
  fs.writeFileSync(path.join(site.dir, `w56-${lang}.vtt`), vtt(lines));
  fs.writeFileSync(path.join(site.dir, `w56-${lang}.html`), page(lang, `Video ${lang}`, `<video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="${lang}" label="${lang}" src="w56-${lang}.vtt" default></video>`));
}
const SPANISH_TEXT = 'La casa de mis padres está cerca del mar. Todos los días vamos a la playa con los niños, y por la tarde comemos juntos en el jardín. Me gusta mucho vivir aquí porque la gente es muy amable y el pueblo es tranquilo.';
fs.writeFileSync(path.join(site.dir, 'w56-switch.html'), page('es', 'Una página en español', `<h1>Mi pueblo</h1><p>${SPANISH_TEXT}</p><p>${SPANISH_TEXT}</p>`));

// ------------------------------------------------------------------ page-side helpers

const SEEK = async ([s]) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  v.pause();
  return 1;
};

/** The line: its text without readings and without the stress and vowel marks of W62, direction, and each word's text, romanisation, class and box. */
const LINE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const line = r?.querySelector('.line');
  if (!line) return null;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent.replace(/[\u0301\u064B-\u0652\u0670]/g, ''); };
  return {
    text: base(line), dir: line.dir, direction: getComputedStyle(line).direction,
    words: [...line.querySelectorAll('.word')].map((w) => { const box = w.getBoundingClientRect(); return { text: base(w), rt: w.querySelector('rt')?.textContent ?? '', cls: w.className, left: Math.round(box.left), right: Math.round(box.right) }; }),
  };
};

/** Hovers the word `text` (pins it when asked) and returns the popup's text. */
const LOOK = async ([text, pin]) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent.replace(/[\u0301\u064B-\u0652\u0670]/g, ''); };
  const word = [...r.querySelectorAll('.line .word')].find((w) => base(w) === text);
  if (!word) return { error: `no word ${text} in “${base(r.querySelector('.line'))}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(900);
  const quick = r.querySelector('.popup')?.innerText ?? '';
  let pinned = '';
  if (pin) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    await pause(900);
    pinned = r.querySelector('.popup.pinned')?.innerText ?? '';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  }
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  await pause(400);
  if (!quick.trim()) return { error: `no popup for ${text}` };
  return { quick: quick.replace(/\n+/g, ' | '), pinned: pinned.replace(/\n+/g, ' | ') };
};

/** Presses a key on the page and returns the word under the word cursor. */
const CURSOR = async (key) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent.replace(/[\u0301\u064B-\u0652\u0670]/g, ''); };
  document.dispatchEvent(new KeyboardEvent('keydown', { key, code: key === ']' ? 'BracketRight' : 'BracketLeft', bubbles: true }));
  await new Promise((res) => setTimeout(res, 500));
  const on = r.querySelector('.line .word.cursor') ?? r.querySelector('.line .word.active') ?? r.querySelector('.line .word.on');
  const popup = r.querySelector('.popup')?.innerText ?? '';
  return on ? { text: base(on), left: Math.round(on.getBoundingClientRect().left) } : popup ? { popup: popup.slice(0, 40) } : { error: 'no word under the cursor' };
};

const store = (values) => h.inExtension(async (values) => { await (globalThis.browser ?? chrome).storage.local.set(values); return 1; }, values);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);

async function target(lang) {
  const settings = (await read('settings')) ?? {};
  const watching = (await read('watching')) ?? {};
  await store({ settings: { ...settings, targetLang: lang }, watching: { ...watching, theme: 'dark' } });
}

async function lineAt(pageName, at, expected) {
  await h.evaluate(pageName, SEEK, [at]);
  return h.until(async () => {
    const l = await h.evaluate(pageName, LINE);
    return l && l.text.replace(/\s+/g, '') === expected.replace(/\s+/g, '') && l.words.length ? l : { error: `line “${l?.text}”` };
  }, `no line “${expected}” at ${at} s on ${pageName} (the pack may still be loading)`, 90);
}

const look = (pageName, text, pin = false) => h.until(() => h.evaluate(pageName, LOOK, [text, pin]), `no popup for ${text}`, 25);
const packOf = async (lang) => (await h.message({ type: 'packStatus', lang }))?.state;

try {
  await sleep(1500);
  await h.extensionOrigin();

  // ------------------------------------------------------------------ LANG-03: Spanish from Wiktionary
  if (h.wants('spanish')) {
    h.step = 'spanish';
    assert.equal(await packOf('es'), 'ready', 'no Spanish pack in the test build: build it first (mitaii-pack es)');
    await target('es');
    await h.open(`${site.origin}/w56-es.html`);
    const l = await lineAt('w56-es.html', 6, LINES.es[1]);
    assert.deepEqual(l.words.map((w) => w.text), ['Escribo', 'una', 'carta', 'a', 'mi', 'madre'], `words: ${l.words.map((w) => w.text).join(' / ')}`);
    const escribo = await look('w56-es.html', 'Escribo', true);
    assert.match(`${escribo.quick} ${escribo.pinned}`, /write/i, `Escribo's popup: ${escribo.quick}`);
    assert.match(escribo.pinned, /escribir/, `Escribo's panel does not name escribir: ${escribo.pinned}`);
    await h.shot('w56-es.html', 'spanish-escribo');
    h.say('Escribo → escribir', escribo.quick.slice(0, 90));
    await lineAt('w56-es.html', 10, LINES.es[2]);
    const damelo = await look('w56-es.html', 'Dámelo', true);
    assert.match(`${damelo.quick} ${damelo.pinned}`, /give/i, `Dámelo's popup: ${damelo.quick}`);
    h.say('Dámelo → dar', damelo.quick.slice(0, 90));
  }

  // ------------------------------------------------------------------ LANG-07: Arabic right to left
  if (h.wants('arabic')) {
    h.step = 'arabic';
    assert.equal(await packOf('ar'), 'ready', 'no Arabic pack in the test build');
    await target('ar');
    await h.open(`${site.origin}/w56-ar.html`);
    const l = await lineAt('w56-ar.html', 2, LINES.ar[0]);
    assert.equal(l.dir, 'rtl', 'the Arabic line has no dir="rtl"');
    assert.equal(l.direction, 'rtl', 'the Arabic line is not laid out right to left');
    const arabic = l.words.filter((w) => /\p{Script=Arabic}/u.test(w.text));
    assert.ok(arabic.length >= 3, `words: ${l.words.map((w) => w.text).join(' / ')}`);
    assert.ok(arabic[0].left > arabic.at(-1).left, `the first word (${arabic[0].text} at ${arabic[0].left}) is not right of the last (${arabic.at(-1).text} at ${arabic.at(-1).left})`);
    assert.ok(l.text.includes('2024') && l.text.includes('Ahmed'), `the number or the Latin word went missing: ${l.text}`);
    await h.shot('w56-ar.html', 'arabic-line');
    h.say('drawn right to left', `${l.words.map((w) => w.text).join(' / ')}; first word at x=${arabic[0].left}, last at x=${arabic.at(-1).left}`);
    const kitab = await look('w56-ar.html', 'الكتاب', true);
    assert.match(`${kitab.quick} ${kitab.pinned}`, /book/i, `الكتاب's popup: ${kitab.quick}`);
    await h.shot('w56-ar.html', 'arabic-popup');
    h.say('الكتاب looked up', kitab.quick.slice(0, 90));
    // The word cursor follows the screen: `[` starts at the right end (the first word read) and moves
    // left, to the next word read; `]` moves back to the right.
    const first = await h.until(() => h.evaluate('w56-ar.html', CURSOR, '['), 'the word cursor did not start');
    const second = await h.until(() => h.evaluate('w56-ar.html', CURSOR, '['), 'the word cursor did not move');
    const back = await h.until(() => h.evaluate('w56-ar.html', CURSOR, ']'), 'the word cursor did not move back');
    assert.equal(first.text, arabic[0].text, `[ did not start at the first word read: ${JSON.stringify(first)}`);
    assert.ok(second.left < first.left, `[ did not move left on screen: ${JSON.stringify([first, second])}`);
    assert.equal(back.text, first.text, `] did not move back to the right: ${JSON.stringify([first, second, back])}`);
    h.say('word cursor keys follow the screen', `[ → ${first.text} (x=${first.left}), [ → ${second.text} (x=${second.left}), ] → ${back.text}`);
  }

  // ------------------------------------------------------------------ LANG-08: Thai without spaces
  if (h.wants('thai')) {
    h.step = 'thai';
    assert.equal(await packOf('th'), 'ready', 'no Thai pack in the test build');
    await target('th');
    await h.open(`${site.origin}/w56-th.html`);
    const l = await lineAt('w56-th.html', 2, LINES.th[0]);
    const words = l.words.map((w) => w.text);
    assert.ok(words.length >= 3, `the Thai line was not split: ${words.join(' / ')}`);
    assert.ok(words.includes('ไม่') && words.includes('เข้าใจ'), `words: ${words.join(' / ')}`);
    const khaochai = await look('w56-th.html', 'เข้าใจ');
    assert.match(khaochai.quick, /understand/i, `เข้าใจ's popup: ${khaochai.quick}`);
    await h.shot('w56-th.html', 'thai-line');
    h.say('Thai split into words', `${words.join(' / ')}; เข้าใจ: ${khaochai.quick.slice(0, 60)}`);
  }

  // ------------------------------------------------------------------ LANG-11: Russian romanisation
  if (h.wants('russian')) {
    h.step = 'russian';
    assert.equal(await packOf('ru'), 'ready', 'no Russian pack in the test build');
    await target('ru');
    await h.open(`${site.origin}/w56-ru.html`);
    // (Привет, an interjection, is plain text like names and numbers: KNOW-18.)
    const l = await lineAt('w56-ru.html', 6, LINES.ru[1]);
    const kniga = l.words.find((w) => w.text === 'книга');
    assert.ok(kniga, `words: ${l.words.map((w) => w.text).join(' / ')}`);
    assert.match(kniga.rt, /^kn[ií]ga$/, `книга's romanisation: “${kniga.rt}”`);
    await h.shot('w56-ru.html', 'russian-roman');
    h.say('romanisation over new words', l.words.map((w) => `${w.text} (${w.rt})`).join(' '));
    // Marked known, the word loses it (the reading fades as the learner learns).
    const key = await h.until(async () => {
      const { lines: [tokens] } = await h.message({ type: 'analyze', lang: 'ru', lines: [LINES.ru[1]] });
      return tokens.find((t) => t.text === 'книга')?.itemKey ?? null;
    }, 'книга has no item key');
    await h.message({ type: 'markItems', lang: 'ru', keys: [key], state: 'known' });
    await h.open(`${site.origin}/w56-ru.html`);
    const after = await h.until(async () => {
      await h.evaluate('w56-ru.html', SEEK, [6]);
      const x = await h.evaluate('w56-ru.html', LINE);
      const w = x?.words.find((w) => w.text === 'книга');
      return w && !w.rt ? x : { error: JSON.stringify(w) };
    }, 'книга kept its romanisation once known', 40);
    h.say('known words lose it', after.words.map((w) => `${w.text} (${w.rt || '–'})`).join(' '));
  }

  // ------------------------------------------------------------------ LANG-07 and LANG-11 in the reader
  if (h.wants('reader')) {
    h.step = 'reader';
    assert.equal(await packOf('ar'), 'ready', 'no Arabic pack in the test build');
    await target('ar');
    const origin = await h.extensionOrigin();
    const PAGE = '/reader.html';
    await h.open(`${origin}${PAGE}`);
    // A background tab gets about one frame a second (Chromium): bring the reader to the front.
    await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const tab = (await api.tabs.query({})).find((t) => t.url?.includes('/reader.html')); if (tab) await api.tabs.update(tab.id, { active: true }); return 1; }).catch(() => {});
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('textarea') && 1), 'the reader\'s start screen did not draw');
    await h.evaluate(PAGE, (text) => {
      const area = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, text);
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    }, `${LINES.ar[0]} ${LINES.ar[1]}`);
    await sleep(200);
    await h.evaluate(PAGE, CLICK, ['^Read this text$']);
    const WORDS = () => {
      const content = document.querySelector('.reader-content');
      const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent.replace(/[\u0301\u064B-\u0652\u0670]/g, ''); };
      const words = [...(content?.querySelectorAll('span.w') ?? [])].map((w) => { const r = w.getBoundingClientRect(); return { text: base(w), rt: w.querySelector('rt')?.textContent ?? '', left: Math.round(r.left), top: Math.round(r.top), cursor: w.classList.contains('cursor') }; });
      return { dir: content?.dir, direction: content ? getComputedStyle(content).direction : '', lang: content?.lang, words };
    };
    const shown = await h.until(async () => { const s = await h.evaluate(PAGE, WORDS); return s.words.length >= 6 ? s : null; }, 'the pasted Arabic text was not shown', 60);
    assert.equal(shown.lang, 'ar', `the text was read as ${shown.lang}`);
    assert.equal(shown.dir, 'rtl', 'the reader\'s text has no dir="rtl"');
    assert.equal(shown.direction, 'rtl', 'the reader\'s text is not laid out right to left');
    const line = shown.words.filter((w) => w.top === shown.words[0].top && /\p{Script=Arabic}/u.test(w.text));
    assert.ok(line.length >= 3 && line[0].left > line.at(-1).left, `the first word is not right of the last: ${JSON.stringify(line)}`);
    const roman = shown.words.filter((w) => w.rt);
    assert.ok(roman.length >= 1, `no romanisation over any word: ${shown.words.map((w) => w.text).join(' / ')}`);
    const KEY = (key) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); return 1; };
    const cursorWord = async () => (await h.evaluate(PAGE, WORDS)).words.find((w) => w.cursor) ?? null;
    await h.evaluate(PAGE, KEY, '[');
    const first = await h.until(cursorWord, '[ did not put the word cursor on a word');
    await h.evaluate(PAGE, KEY, '[');
    const second = await h.until(async () => { const w = await cursorWord(); return w && w.text !== first.text ? w : null; }, '[ did not move the word cursor');
    await h.evaluate(PAGE, KEY, ']');
    const back = await h.until(async () => { const w = await cursorWord(); return w && w.text === first.text ? w : null; }, '] did not move the word cursor back');
    assert.ok(second.left < first.left, `[ did not move left on screen: ${JSON.stringify([first, second])}`);
    await h.shot(PAGE, 'reader-arabic');
    h.say('the reader, right to left', `${line.map((w) => w.text).join(' / ')}; [ → ${first.text} (x=${first.left}), [ → ${second.text} (x=${second.left}), ] → ${back.text}; romanised: ${roman.map((w) => `${w.text} (${w.rt})`).join(' ')}`);
  }

  // ------------------------------------------------------------------ LANG-12: switching languages
  if (h.wants('switch')) {
    h.step = 'switch';
    await target('de');
    await store({ 'languages:recent': [] });
    // Without the welcome page, the Spanish page is the active one.
    await h.closeWelcome();
    await h.open(`${site.origin}/w56-switch.html`);
    const origin = await h.extensionOrigin();
    // The popup in a background tab, so the Spanish page stays the active one it looks at.
    await h.inExtension(async (url) => { await (globalThis.browser ?? chrome).tabs.create({ url, active: false }); return 1; }, `${origin}/popup.html`);
    // The browser tells a page's language a moment after it loads: a popup opened before then is
    // opened again, as a learner would.
    let tries = 0;
    const offer = await h.until(async () => {
      const found = await h.evaluate('/popup.html', () => document.querySelector('.language-offer')?.textContent || null);
      if (!found && ++tries % 4 === 0) await h.evaluate('/popup.html', () => (location.reload(), 1)).catch(() => {});
      return found;
    }, 'the popup made no offer to switch to Spanish', 40);
    assert.match(offer, /Spanish/, `offer: ${offer}`);
    h.say('the offer', offer);
    await h.evaluate('/popup.html', () => { [...document.querySelectorAll('.language-offer [data-slot="button"]')].find((x) => /Switch to/.test(x.textContent)).click(); return 1; });
    await h.until(async () => ((await read('settings'))?.targetLang === 'es' ? 1 : null), 'switching did not make Spanish the language being learned');
    // From here the popup is in front: a list may not open in a tab that is never painted.
    await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const tab = (await api.tabs.query({})).find((t) => t.url?.includes('/popup.html')); await api.tabs.update(tab.id, { active: true }); return 1; });
    // The language choice in the popup's header: the learner's own languages first, then the others.
    const LIST = () => {
      if (!document.querySelector('[data-slot="select-item"]')) document.querySelector('.popup-head [data-slot="select-trigger"]').click();
      const groups = [...document.querySelectorAll('[data-slot="select-group"]')].map((g) => ({ name: g.querySelector('[data-slot="select-group-label"]')?.textContent, items: [...g.querySelectorAll('[data-slot="select-item"]')].map((x) => x.textContent) }));
      return groups.length === 2 && groups[1].items.some((x) => /·/.test(x)) ? groups : null;
    };
    const groups = await h.until(() => h.evaluate('/popup.html', LIST), 'the language list does not have the learner’s languages first');
    assert.equal(groups[0].name, 'Your languages');
    assert.deepEqual(groups[0].items.map((x) => x.split(' ')[0]).sort(), ['German', 'Spanish'], `your languages: ${groups[0].items.join(', ')}`);
    await h.shot('/popup.html', 'switch-list');
    // The list says each language's tier.
    const items = groups.flatMap((g) => g.items);
    assert.ok(items.some((x) => /German · Full support/.test(x)), `items: ${items.slice(0, 6).join(' | ')}`);
    assert.ok(items.some((x) => /Spanish · (Good|Full) support/.test(x)), `items: ${items.join(' | ')}`);
    h.say('switched to Spanish', `your languages: ${groups[0].items.join(', ')}`);
    // Back again from the list.
    await h.evaluate('/popup.html', () => { [...document.querySelectorAll('[data-slot="select-item"]')].find((x) => /^German/.test(x.textContent)).click(); return 1; });
    await h.until(async () => ((await read('settings'))?.targetLang === 'de' ? 1 : null), 'the list did not switch back to German');
    h.say('switched back');
  }

  console.log(`\nall passed (${h.browserName}): ${h.results.join(', ')}`);
} catch (error) {
  console.error(`\n✗ ${h.step}: ${error.message}`);
  await h.shot(b.lastPage ?? '/popup.html', 'failure').catch(() => {});
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
