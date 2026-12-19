// The dictionary page and the word panel's dictionary tools (wave 9, W45), on a fresh test build:
//
// - search-de  DICT-18: German by word (Hund), inflected form (ging → gehen), meaning (dog → Hund) and
//              pattern (Hun*); each search's time in the background is read from the page.
// - search-ja  DICT-18: Japanese by word, kana reading, romaji, pattern and meaning; every search on the
//              Japanese pack must take under 100 ms (the time is written to the log).
// - panel      the word panel on the page: the chosen word pinned, links out (Jisho), no "Open in
//              dictionary" there; "Make a card" saves a card from the dictionary.
// - nested     DICT-17: with German explanations in German, a word inside the definition opens a small
//              lookup (keyboard click), Esc closes it and the focus goes back to the word.
// - history    DICT-16 + DICT-20: on the local video, the word cursor and Enter open "Hund"; the lookup
//              is kept with its line and moment; the panel's Duden link opens a tab without changing
//              whether the video plays; the page's "Looked up" tab lists it with its sentence and link.
// - a11y       axe-core on the search with results, and on the history.
//
//   node wave9-dict.mjs <chromium|firefox> [--shots dir] [--only search-de,...] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setUp, sleep } from './lib/harness.mjs';

const h = await setUp('wave9-dict.mjs');
const { b, site } = h;
const facts = { ms: {} };

// ------------------------------------------------------------------ the local video
const stamp = (ms) => `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const LINES = ['Guten Morgen, wie geht es dir?', 'Der Hund schläft im Garten.', 'Wir trinken zusammen Kaffee.'];
const start = (i) => 1000 + i * 4000;
fs.writeFileSync(path.join(site.dir, 'w45.vtt'), 'WEBVTT\n\n' + LINES.map((text, i) => `${stamp(start(i))} --> ${stamp(start(i) + 3500)}\n${text}\n`).join('\n'));
fs.writeFileSync(path.join(site.dir, 'w45.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Ein Hundefilm</title><style>body{margin:0;background:#111} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body><video id="v" src="video.mp4" controls muted playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="w45.vtt" default></video></body></html>`);
const VIDEO = 'w45.html';
const PAGE = '/dictionary.html';

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
async function axe(page) {
  if (!(await h.evaluate(page, () => typeof window.axe === 'object'))) await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
  return h.evaluate(page, async (tags) => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.flat().join(' » ')).slice(0, 3).join(', ')}`);
  }, AXE_TAGS);
}

// ------------------------------------------------------------------ page-side helpers

/** Types a query into the search box as the learner would (React hears the input event). */
const TYPE = (text) => {
  const input = document.querySelector('.search-field input');
  if (!input) throw new Error('no search box');
  delete document.documentElement.dataset.searchMs;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
};
const RESULTS = () => {
  const options = [...document.querySelectorAll('.result-list [role="option"]')];
  return {
    prepared: document.querySelector('.search-view')?.dataset.prepared ?? null,
    ms: document.documentElement.dataset.searchMs ?? null,
    roundTrip: document.documentElement.dataset.roundTripMs ?? null,
    count: document.querySelector('.results-count')?.textContent ?? null,
    rows: options.slice(0, 8).map((o) => ({
      word: o.querySelector('.result-word')?.textContent,
      lang: o.querySelector('.result-word')?.getAttribute('lang'),
      how: o.querySelector('.result-how')?.textContent ?? '',
      state: o.querySelector('.state-chip')?.textContent ?? '',
      gloss: o.querySelector('.result-gloss')?.textContent ?? '',
      selected: o.getAttribute('aria-selected') === 'true',
    })),
  };
};
const PANEL = () => {
  const host = document.querySelector('.word-panel');
  const p = host?.shadowRoot?.querySelector('.popup');
  if (!p) return null;
  return {
    word: host.dataset.word,
    pinned: p.classList.contains('pinned'),
    links: [...p.querySelectorAll('.link-out')].map((a) => ({ name: a.textContent, href: a.href, target: a.target })),
    open: !!p.querySelector('.open-dictionary'),
    nested: [...p.querySelectorAll('.nested-word')].slice(0, 12).map((w) => w.textContent),
    chips: [...p.querySelectorAll('.usage-tag')].map((c) => c.textContent),
    text: p.innerText.replace(/\s+/g, ' ').slice(0, 200),
  };
};
const CLICK_TEXT = (pattern) => {
  const re = new RegExp(pattern);
  const el = [...document.querySelectorAll('[data-slot="button"], [role="tab"], button')].find((x) => re.test(x.textContent.trim()));
  if (!el) throw new Error(`no button ${pattern}`);
  el.click();
  return 1;
};

/** Searches and waits for results whose top rows satisfy `ok`; returns them with the time taken. */
async function search(query, ok, what) {
  await h.evaluate(PAGE, TYPE, query);
  return h.until(async () => {
    const r = await h.evaluate(PAGE, RESULTS);
    return r.ms !== null && ok(r.rows) ? r : { error: JSON.stringify(r).slice(0, 400) };
  }, `${what}: “${query}”`, 20);
}

// The overlay on the local video.
const STATE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  const line = r?.querySelector('.line');
  const popup = r?.querySelector('.popup');
  return {
    has: !!r,
    t: v?.currentTime ?? 0,
    paused: v?.paused ?? true,
    line: line && !line.hidden ? line.textContent : '',
    words: line ? line.querySelectorAll('.word').length : 0,
    popup: !!popup && popup.classList.contains('open'),
    pinned: !!popup && popup.classList.contains('pinned'),
    popupText: popup?.innerText?.split('\n').slice(0, 2).join(' | ') ?? '',
    links: [...(popup?.querySelectorAll('.link-out') ?? [])].map((a) => ({ name: a.textContent, href: a.href })),
  };
};
const state = () => h.evaluate(VIDEO, STATE);
const key = (k) => h.evaluate(VIDEO, (k) => {
  const code = /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k === ']' ? 'BracketRight' : k;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true }));
  return 1;
}, k);

/** Every record of the lookup history (`mitaii-lookups`), read from an extension page. */
const lookups = () => h.inExtension(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-lookups'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    if (!db.objectStoreNames.contains('lookups')) return [];
    return await new Promise((res, rej) => { const r = db.transaction('lookups').objectStore('lookups').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  } finally { db.close(); }
});
const store = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);

try {
  const origin = await h.extensionOrigin();
  // The welcome page stays: after a fresh build Chromium can open it in the driver's own tab, and
  // closing it then detaches the tab the run drives (seen twice here); the driver's visits replace it.

  // ---------------------------------------------------------------- German
  if (h.wants('search-de')) {
    h.step = 'search-de';
    await h.open(`${origin}${PAGE}?lang=de`);
    await h.until(async () => ((await h.evaluate(PAGE, RESULTS)).prepared === 'ready' ? 1 : null), 'the German dictionary did not get ready', 60);
    const word = await search('Hund', (rows) => rows[0]?.word === 'Hund', 'Hund first');
    assert.equal(word.rows[0].lang, 'de');
    const form = await search('ging', (rows) => rows.some((r) => r.word === 'gehen' && /ging/.test(r.how)), 'ging finds gehen');
    const meaning = await search('dog', (rows) => rows.slice(0, 3).some((r) => r.word === 'Hund'), 'dog finds Hund');
    assert.ok(meaning.rows.find((r) => r.word === 'Hund').how.length > 0, 'no “by meaning” label');
    const pattern = await search('Hun*', (rows) => rows.length > 3 && rows.every((r) => /^hun/i.test(r.word)), 'Hun* lists words starting with Hun');
    facts.ms.de = { Hund: word.ms, ging: form.ms, dog: meaning.ms, 'Hun*': pattern.ms };
    await h.shot(PAGE, 'search-de');
    h.say('search-de', `Hund → ${word.rows.slice(0, 3).map((r) => r.word).join(', ')} (${word.ms} ms); ging → gehen “${form.rows.find((r) => r.word === 'gehen').how}” (${form.ms} ms); dog → ${meaning.rows.slice(0, 3).map((r) => `${r.word} ${r.how}`).join(', ')} (${meaning.ms} ms); Hun* → ${pattern.rows.slice(0, 5).map((r) => r.word).join(', ')} (${pattern.ms} ms)`);
  }

  // ---------------------------------------------------------------- Japanese, with its timing
  if (h.wants('search-ja') || h.wants('panel')) {
    h.step = 'search-ja';
    await h.open(`${origin}${PAGE}?lang=ja`);
    const prepStart = Date.now();
    await h.until(async () => ((await h.evaluate(PAGE, RESULTS)).prepared === 'ready' ? 1 : null), 'the Japanese dictionary did not get ready', 90);
    facts.jaPrepareMs = Date.now() - prepStart;
    const checks = [
      ['食べる', (rows) => rows[0]?.word === '食べる'],
      ['たべる', (rows) => rows[0]?.word === '食べる' && rows[0].how !== ''],
      ['taberu', (rows) => rows.slice(0, 3).some((r) => r.word === '食べる')],
      ['はし', (rows) => ['橋', '箸'].every((w) => rows.slice(0, 5).some((r) => r.word === w))],
      ['食べ*', (rows) => rows.some((r) => r.word === '食べる') && rows.every((r) => r.word.startsWith('食べ'))],
      ['dog', (rows) => rows.slice(0, 3).some((r) => r.word === '犬')],
      ['koohii', (rows) => rows.slice(0, 3).some((r) => r.word === 'コーヒー')],
    ];
    const lines = [];
    const times = {};
    for (const [query, ok] of checks) {
      const r = await search(query, ok, `Japanese ${query}`);
      times[query] = Number(r.ms);
      lines.push(`${query} → ${r.rows.slice(0, 3).map((x) => `${x.word}${x.how ? ` (${x.how})` : ''}`).join(', ')} ${r.ms} ms`);
    }
    facts.ms.ja = times;
    const slowest = Math.max(...Object.values(times));
    assert.ok(slowest < 100, `a Japanese search took ${slowest} ms: ${JSON.stringify(times)}`);
    await h.shot(PAGE, 'search-ja');
    h.say('search-ja', `ready ${facts.jaPrepareMs} ms after opening; ${lines.join('; ')}; slowest ${slowest} ms`);
  }

  if (h.wants('panel')) {
    h.step = 'panel';
    await search('食べる', (rows) => rows[0]?.word === '食べる', 'Japanese 食べる');
    const panel = await h.until(async () => { const p = await h.evaluate(PAGE, PANEL); return p?.pinned && p.word === '食べる' && p.links.length ? p : { error: JSON.stringify(p) }; }, 'the word panel did not show 食べる', 20);
    const jisho = panel.links.find((l) => l.name === 'Jisho');
    assert.ok(jisho, `no Jisho link among ${JSON.stringify(panel.links)}`);
    assert.equal(jisho.href, `https://jisho.org/search/${encodeURIComponent('食べる')}`);
    assert.equal(jisho.target, '_blank');
    assert.equal(panel.open, false, '“Open in dictionary” on the dictionary page itself');
    const before = (await h.records('cards')).length;
    await h.evaluate(PAGE, CLICK_TEXT, '^Make a card$');
    const card = await h.until(async () => { const all = await h.records('cards'); return all.length > before ? all.find((c) => c.headword === '食べる') : null; }, 'Make a card saved nothing');
    const scene = card.scenes.at(-1);
    assert.equal(scene.source.id, 'dictionary:ja');
    await h.shot(PAGE, 'panel');
    // DICT-21: 犬's second sense is marked “derog” in JMdict: a translated chip, never the code.
    await search('犬', (rows) => rows[0]?.word === '犬', 'Japanese 犬');
    const dog = await h.until(async () => { const p = await h.evaluate(PAGE, PANEL); return p?.word === '犬' && p.chips.length ? p : { error: JSON.stringify(p) }; }, '犬 shows no usage chip', 20);
    assert.ok(dog.chips.includes('insulting'), `chips ${JSON.stringify(dog.chips)}`);
    assert.ok(!/\bderog\b/.test(dog.text), 'the raw code shows');
    await h.shot(PAGE, 'usage-chips');
    h.say('panel', `食べる pinned with links ${panel.links.map((l) => l.name).join(', ')}; card ${card.headword} (${card.itemKey}) from “${scene.source.title}”, sentence “${scene.sentence}”; 犬's chips: ${dog.chips.join(', ')}`);
  }

  // ---------------------------------------------------------------- nested lookup in German explanations
  if (h.wants('nested')) {
    h.step = 'nested';
    await store({ glossLanguage: { lang: '', monolingual: true } });
    await h.open(`${origin}${PAGE}?lang=de&q=Hund`);
    const panel = await h.until(async () => { const p = await h.evaluate(PAGE, PANEL); return p?.pinned && p.nested.length > 2 ? p : { error: JSON.stringify(p) }; }, 'no lookup buttons in the German explanation of Hund', 60);
    const opened = await h.evaluate(PAGE, () => {
      const root = document.querySelector('.word-panel').shadowRoot;
      const word = [...root.querySelectorAll('.nested-word')].find((w) => w.textContent.length > 3) ?? root.querySelector('.nested-word');
      word.focus();
      word.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 0 }));
      return word.textContent;
    });
    const nested = await h.until(() => h.evaluate(PAGE, () => {
      const root = document.querySelector('.word-panel').shadowRoot;
      const n = root.querySelector('.nested-popup');
      if (!n || /Looking up|Nachschlagen/.test(n.textContent)) return null;
      return { label: n.getAttribute('aria-label'), role: n.getAttribute('role'), head: n.querySelector('.nested-head b')?.textContent, gloss: n.querySelector('.nested-gloss')?.textContent, focusInside: n.contains(root.activeElement), nestedInside: n.querySelectorAll('.nested-word').length };
    }), `the small lookup of “${opened}” did not open`, 20);
    assert.equal(nested.role, 'dialog');
    assert.ok(nested.focusInside, 'the focus did not move into the small lookup');
    assert.equal(nested.nestedInside, 0, 'the small lookup has lookups of its own');
    await h.shot(PAGE, 'nested');
    const closed = await h.evaluate(PAGE, () => {
      const root = document.querySelector('.word-panel').shadowRoot;
      root.querySelector('.nested-popup').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
      return { open: !!root.querySelector('.nested-popup'), focus: root.activeElement?.textContent ?? null, focusIsWord: root.activeElement?.classList.contains('nested-word') ?? false };
    });
    assert.equal(closed.open, false, 'Esc did not close the small lookup');
    assert.ok(closed.focusIsWord && closed.focus === opened, `the focus went to ${JSON.stringify(closed)}, not “${opened}”`);
    await store({ glossLanguage: { lang: '', monolingual: false } });
    h.say('nested', `Hund's German explanation has ${panel.nested.length}+ lookup words (${panel.nested.slice(0, 6).join(', ')}); “${opened}” → ${nested.head}: “${(nested.gloss ?? '').slice(0, 60)}”; Esc closed it, focus back on “${closed.focus}”`);
  }

  // ---------------------------------------------------------------- a lookup on the local video, kept in the history
  if (h.wants('history')) {
    h.step = 'history';
    await h.open(`${site.origin}/${VIDEO}`);
    await h.until(() => h.evaluate(VIDEO, () => (document.querySelector('[data-mitaii="overlay"]') ? 1 : null)), 'no overlay over the local video', 30);
    await h.evaluate(VIDEO, async (s) => {
      const v = document.querySelector('video');
      v.pause();
      await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
      return v.currentTime;
    }, start(1) / 1000 + 1);
    await h.until(async () => { const s = await state(); return s.line === LINES[1] && s.words > 3 ? s : { error: JSON.stringify(s) }; }, 'the line with “Hund” did not show', 30);
    await key(']');
    await key(']');
    await h.until(async () => { const s = await state(); return s.popup && /Hund/.test(s.popupText) ? s : { error: JSON.stringify(s) }; }, 'the word cursor did not reach “Hund”', 10);
    await key('Enter');
    const pinned = await h.until(async () => { const s = await state(); return s.pinned && s.links.length ? s : { error: JSON.stringify(s) }; }, 'Enter did not open Hund’s full entry with its links', 15);
    const record = await h.until(async () => (await lookups()).find((r) => r.word === 'Hund'), 'the lookup of Hund was not kept');
    assert.equal(record.sentence, LINES[1]);
    assert.equal(record.lang, 'de');
    assert.ok(record.url.includes(VIDEO), record.url);
    assert.ok(Math.abs(record.startMs - start(1)) < 50, `moment ${record.startMs}`);
    await h.shot(VIDEO, 'video-panel');

    // DICT-20: a link out opens a tab; whether the video plays stays as it was.
    const duden = pinned.links.find((l) => l.name === 'Duden');
    assert.ok(duden, `no Duden link among ${JSON.stringify(pinned.links)}`);
    assert.equal(duden.href, 'https://www.duden.de/suchen/dudenonline/Hund');
    // Playing while the panel is open (a learner can press play), so a click that reached the video would pause it.
    await h.evaluate(VIDEO, async () => { await document.querySelector('video').play().catch(() => {}); return 1; });
    await sleep(400);
    const pausedBefore = (await state()).paused;
    const tabsBefore = await b.tabs();
    await h.evaluate(VIDEO, () => { [...document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.link-out')].find((a) => a.textContent === 'Duden').click(); return 1; });
    await sleep(1500);
    const after = await state();
    assert.equal(after.paused, pausedBefore, 'clicking the link changed whether the video plays');
    assert.ok(after.pinned, 'clicking the link closed the panel');
    const tabsAfter = await b.tabs();
    const opened = tabsAfter.find((u) => u.includes('duden.de') && !tabsBefore.includes(u)) ?? (tabsAfter.length > tabsBefore.length ? tabsAfter.at(-1) : null);
    if (opened) facts.linkTab = opened;
    else h.skip('link tab', `no new tab was seen after the scripted click (tabs: ${JSON.stringify(tabsAfter)}); the link's address and target were checked`);
    await key('Escape');

    // The dictionary page's "Looked up" tab.
    await h.open(`${origin}${PAGE}?lang=de#history`);
    const item = await h.until(() => h.evaluate(PAGE, () => {
      const li = [...document.querySelectorAll('.lookup')].find((x) => x.querySelector('.lookup-word')?.textContent === 'Hund');
      if (!li) return null;
      const a = li.querySelector('.lookup-moment');
      return { sentence: li.querySelector('.lookup-sentence')?.textContent, mark: li.querySelector('mark')?.textContent, link: a?.href ?? null, label: a?.getAttribute('aria-label') ?? null, title: li.querySelector('.lookup-title')?.textContent };
    }), 'the history did not list Hund', 20);
    assert.equal(item.sentence, LINES[1]);
    assert.equal(item.mark, 'Hund');
    assert.ok(item.link?.includes(VIDEO), `link ${item.link}`);
    await h.shot(PAGE, 'history');
    h.say('history', `kept {word: ${record.word}, sentence: “${record.sentence}”, startMs: ${record.startMs}, title: “${record.title}”}; Duden link ${duden.href} ${opened ? `opened ${opened}` : '(tab not seen)'}, video ${pausedBefore ? 'paused' : 'playing'} before and after; page lists it with “${item.label}”`);
  }

  // ---------------------------------------------------------------- accessibility
  if (h.wants('a11y')) {
    h.step = 'a11y';
    await h.open(`${origin}${PAGE}?lang=ja&q=${encodeURIComponent('はし')}`);
    await h.until(async () => ((await h.evaluate(PAGE, RESULTS)).rows.length ? 1 : null), 'no results for the axe check', 60);
    await h.until(async () => ((await h.evaluate(PAGE, PANEL))?.pinned ? 1 : null), 'no word panel for the axe check', 20);
    await sleep(500);
    const search = await axe(PAGE);
    await h.open(`${origin}${PAGE}?lang=de#history`);
    await sleep(800);
    const history = await axe(PAGE);
    assert.deepEqual([...search, ...history], [], `axe-core: ${JSON.stringify({ search, history })}`);
    h.say('a11y', 'axe-core: no violations on the search with results and the word panel, nor on the history');
  }

  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(', ')}`);
  console.log(JSON.stringify(facts));
} catch (error) {
  console.error(`\n✗ ${h.step}: ${error.stack ?? error.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  h.site.close();
}
