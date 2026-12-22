// Wave 12, Japanese and Chinese in depth (W61), in a real browser on the local site with a fresh profile.
// The packs in packages/extension/public/packs must be wave 12 packs of ja and zh (cargo run --release
// -p mitaii-pack -- ja zh): they carry the look-alike characters and the register labels.
//
// - alike     DICT-23: the page of 未 shows 末 beside it with reading and meaning, and opens it;
// - write     SRS-19: 大 written with a pointer: a right stroke, one begun at the wrong end, two misses and
//             the hint, "Show this stroke" from the keyboard to the end; axe on the page;
// - words     LANG-39, LANG-41, LANG-14: 召し上がる beside 食べる, すっごーい is すごい drawn out, めっちゃ is
//             marked, 垃圾 with its Taiwan reading, 看看 and 哪儿 belong to 看 and 哪;
// - tones     LANG-59, DICT-22: 还/行/长 read by context, a separated 洗了个澡 is one expression;
// - ruby      LANG-64: 本気(まじ) in a subtitle file: the bracket is gone, まじ stands over the word;
// - spacing   LANG-54: gaps between words on the video, in the reader (upright, vertical, in pages) and on
//             the manga text layer; the text itself unchanged; none with "Never";
// - kana      LANG-40: a line in kana alone keeps its gaps when every word is known, a mixed line does not;
// - drill     LANG-58, LISTEN-06: the tone and pitch drills on the listening page: asked, answered by key,
//             the voice credited; nothing is fetched from Wikimedia before the learner allows it; axe;
// - german    the notes, the drill and the writing practice in a German interface, light theme.
//
//   packages/e2e/slot.sh wave12-cjk <chromium|firefox> [--shots dir] [--only alike,write,...]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { CLICK, setUp, sleep } from './lib/harness.mjs';

const JA = [
  '先生はもう召し上がりましたか。',
  'この景色、すっごーい！',
  'めっちゃ楽しかった。',
  '本気(まじ)で言ってるの？',
  'きょうはみんなでこうえんにいきました。',
  '私は毎日学校へ行きます。',
];
const ZH = ['垃圾放在哪儿？', '你还没还我钱，这样不行。', '他洗了个澡就睡了。', '你来看看。'];
const STEP = 4;
const READING = '昨日、友達と公園へ行きました。天気がとてもよくて、たくさんの人が散歩していました。私たちは池のそばに座って、お弁当を食べながらゆっくり話しました。';

const h = await setUp('wave12-cjk.mjs');
h.prefix = 'cjk';
const { b, site } = h;
const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23);
for (const [lang, lines] of [['ja', JA], ['zh', ZH]]) {
  fs.writeFileSync(path.join(site.dir, `w61-${lang}.vtt`), `WEBVTT\n\n${lines.map((l, i) => `${stamp(1 + i * STEP)} --> ${stamp(1 + i * STEP + 3.6)}\n${l}\n`).join('\n')}`);
  fs.writeFileSync(path.join(site.dir, `w61-${lang}.html`), `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${lang} in depth</title>
<style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body><video src="video.mp4" controls muted autoplay playsinline loop><track kind="subtitles" srclang="${lang}" label="${lang}" src="w61-${lang}.vtt" default></video></body></html>`);
}

// ------------------------------------------------------------------ page-side helpers

const SEEK = async (s) => {
  const v = document.querySelector('video');
  v.pause();
  if (Math.abs(v.currentTime - s) > 0.05) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; });
  return 1;
};
/** The line without readings, its words with their readings and the gap before each. */
const LINE = () => {
  const line = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line');
  if (!line) return null;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
  return { text: base(line), spaced: line.classList.contains('mt-spaced'), words: [...line.querySelectorAll('.word')].map((w) => ({ text: base(w), rt: [...w.querySelectorAll('rt')].map((x) => x.textContent).join(''), gap: parseFloat(getComputedStyle(w).marginInlineStart) || 0 })) };
};
const HOVER = (text) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
  const words = [...r.querySelectorAll('.line .word')];
  const word = words.find((w) => base(w) === text);
  if (!word) return { error: `no word ${text} in ${words.map(base).join(' / ')}` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  return 1;
};
const KEY = ({ key, code }) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, code: code ?? key, bubbles: true, cancelable: true })); return 1; };
const POPUP = () => {
  const p = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.popup.open');
  if (!p) return { error: 'no popup' };
  const text = (sel) => [...p.querySelectorAll(sel)].map((e) => e.textContent.trim());
  return {
    pinned: p.classList.contains('pinned'),
    all: p.innerText.replace(/\s+/g, ' '),
    gloss: p.querySelector('.gloss')?.textContent ?? '',
    notes: text('.cjk-note'),
    marked: [...p.querySelectorAll('.cjk-note .cjk-word')].map((e) => e.lang),
    tags: text('.usage-tag'),
    entries: p.querySelectorAll('.entry').length,
    cut: [...p.querySelectorAll('.cjk-note')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline'),
  };
};

/**
 * Draws the stroke that is due with pointer events: "good" along the printed stroke, "back" from its other
 * end, "bad" a short zigzag elsewhere. A pointer made by a script cannot be captured, so capturing is a no-op.
 */
const DRAW = (how) => {
  const svg = document.querySelector('.writing-area');
  if (!svg) return { error: 'no writing area' };
  svg.setPointerCapture = () => {};
  const due = Number(svg.dataset.shown);
  const stroke = svg.querySelectorAll('.guide path')[due];
  const box = svg.getBoundingClientRect();
  const m = svg.getScreenCTM();
  const length = stroke.getTotalLength();
  let points = Array.from({ length: 16 }, (_, i) => stroke.getPointAtLength((length * i) / 15)).map((p) => [p.x * m.a + p.y * m.c + m.e, p.x * m.b + p.y * m.d + m.f]);
  if (how === 'back') points.reverse();
  if (how === 'bad') points = Array.from({ length: 16 }, (_, i) => [box.left + box.width * (0.75 + (i % 4 < 2 ? 0 : 0.12)), box.top + box.height * (0.6 + i * 0.02)]);
  const fire = (type, [x, y]) => svg.dispatchEvent(new PointerEvent(type, { pointerId: 7, isPrimary: true, button: 0, buttons: 1, pointerType: 'pen', clientX: x, clientY: y, bubbles: true, cancelable: true }));
  fire('pointerdown', points[0]);
  points.slice(1).forEach((p) => fire('pointermove', p));
  fire('pointerup', points.at(-1));
  return 1;
};
const WRITING = () => {
  const f = document.querySelector('.writing');
  if (!f) return { error: document.body.innerText.slice(0, 200) };
  const said = f.querySelector('.write-said');
  return { state: f.dataset.state, done: Number(f.dataset.done), misses: Number(f.dataset.misses), what: said.dataset.said, said: said.textContent.trim(), hint: Boolean(f.querySelector('.write-hint')), total: Number(f.querySelector('svg').dataset.strokes) };
};

const PASTE = (text) => {
  const area = document.querySelector('textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, text);
  area.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
};
const SWITCH = (label) => {
  const s = [...document.querySelectorAll('.setting')].find((x) => x.querySelector('[data-slot="field-label"], label')?.textContent.trim() === label)?.querySelector('[role="switch"]');
  if (!s) throw new Error(`no switch “${label}”`);
  s.click();
  return 1;
};
/** The reader's words: gap before each along the line, and whether any runs over its column or off its line. */
const READER = () => {
  const scroller = document.querySelector('.reader-scroller');
  const words = [...document.querySelectorAll('.reader-content span.w')];
  if (words.length < 10) return { error: `${words.length} words` };
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
  const block = words[0].closest('.rblock');
  const view = scroller.getBoundingClientRect();
  const b = block.getBoundingClientRect();
  return {
    vertical: scroller.classList.contains('vertical'),
    paged: scroller.classList.contains('paged'),
    writingMode: getComputedStyle(block).writingMode,
    spaced: Boolean(words[0].closest('.mt-spaced')),
    gaps: words.map((w) => parseFloat(getComputedStyle(w).marginInlineStart) || 0),
    font: parseFloat(getComputedStyle(words[0]).fontSize),
    text: base(block).replace(/\s+/g, ''),
    copied: (() => { const s = getSelection(); s.removeAllRanges(); s.selectAllChildren(block); const t = s.toString(); s.removeAllRanges(); return t.replace(/\n/g, ''); })(),
    over: scroller.classList.contains('vertical') ? b.bottom - view.bottom : b.right - view.right,
  };
};
const MANGA = () => {
  const blocks = [...document.querySelectorAll('.mblock')].filter((x) => x.querySelector('span.w'));
  if (!blocks.length) return { error: `no bubbles with words: ${document.body.innerText.slice(0, 200)}` };
  const reader = document.querySelector('.show-text');
  return {
    shown: Boolean(reader),
    blocks: blocks.map((x) => {
      const words = [...x.querySelectorAll('span.w')];
      const box = x.getBoundingClientRect();
      const ends = words.map((w) => w.getBoundingClientRect());
      return { text: words.map((w) => w.textContent).join('/'), spaced: x.classList.contains('mt-spaced'), gaps: words.map((w) => parseFloat(getComputedStyle(w).marginInlineStart) || 0), mode: getComputedStyle(words[0].closest('.mline')).writingMode, over: Math.round(Math.max(...ends.map((r) => r.bottom)) - box.bottom), font: parseFloat(getComputedStyle(words[0]).fontSize) };
    }),
  };
};

/** A page with one speech bubble, drawn on a canvas; the PNG as base64. */
const PICTURE = async ([lines, w, hh, size]) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hh;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, hh);
  g.strokeRect(20, 20, w - 40, hh - 40);
  g.fillStyle = '#000';
  g.font = `${size}px "Noto Sans CJK JP", sans-serif`;
  g.textBaseline = 'top';
  lines.forEach((l, i) => [...l].forEach((ch, k) => g.fillText(ch, 500 - i * size * 1.25, 200 + k * size * 1.05)));
  return c.toDataURL('image/png').split(',')[1];
};
const PUT_FILES = async (list) => {
  const input = document.querySelector('input[type="file"]');
  const dt = new DataTransfer();
  for (const [name, type, base64] of list) dt.items.add(new File([Uint8Array.from(atob(base64), (x) => x.charCodeAt(0))], name, { type }));
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 1;
};

const DRILL = () => {
  const d = document.querySelector('.tone-drill');
  if (!d) return { error: document.querySelector('.tone-section')?.innerText ?? document.body.innerText.slice(0, 200) };
  return {
    state: d.dataset.state, kind: d.dataset.kind, pattern: d.dataset.pattern ?? null, verdict: d.querySelector('.drill-result')?.dataset.verdict ?? null,
    by: d.querySelector('.tone-voice')?.dataset.by ?? null, voice: d.querySelector('.tone-voice')?.textContent ?? '', text: d.innerText.replace(/\s+/g, ' '),
    online: Boolean(d.querySelector('.tone-online')), choices: [...d.querySelectorAll('.tone-choices button')].map((x) => x.textContent.trim()),
    fetched: performance.getEntriesByType('resource').filter((r) => /wikimedia/.test(r.name)).length,
  };
};

// ------------------------------------------------------------------ driver-side helpers

const store = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);
const target = async (lang, theme = 'dark') => {
  await store({ settings: { ...((await read('settings')) ?? {}), targetLang: lang }, watching: { ...((await read('watching')) ?? {}), theme } });
  await h.until(async () => ((await h.message({ type: 'packStatus', lang }))?.state === 'ready' ? 1 : null), `no ${lang} pack in the test build`, 60);
};
const analyze = async (lang, line) => (await h.message({ type: 'analyze', lang, lines: [line] })).lines[0];
const pageOf = (lang) => `w61-${lang}.html`;
const linesOf = { ja: JA, zh: ZH };
const shown = (line) => line.replace(/[(（][ぁ-ん]+[)）]/, '');
let onPage;
async function toLine(lang, i) {
  const page = pageOf(lang);
  if (onPage !== lang) {
    await h.open(`${site.origin}/${page}`);
    onPage = lang;
  }
  await h.evaluate(page, KEY, { key: 'Escape' });
  await h.evaluate(page, SEEK, 1 + i * STEP + 1.5);
  return h.until(async () => { const l = await h.evaluate(page, LINE); return l?.text === shown(linesOf[lang][i]) && l.words.length ? l : { error: `line “${l?.text}”` }; }, `line ${i} of ${lang} did not show`, 90);
}
const popup = (lang, check, what) => h.until(async () => { const p = await h.evaluate(pageOf(lang), POPUP); return !p.error && check(p) ? p : { error: JSON.stringify(p).slice(0, 500) }; }, what);
async function look(lang, i, word, ready = () => true) {
  await toLine(lang, i);
  await h.until(() => h.evaluate(pageOf(lang), HOVER, word), `no word ${word}`);
  const quick = await popup(lang, (p) => p.gloss !== '', `no quick popup for ${word}`);
  await h.evaluate(pageOf(lang), KEY, { key: 'Enter' });
  const full = await popup(lang, (p) => p.pinned && p.entries && ready(p), `the panel of ${word} is not as expected`);
  assert.equal(full.cut, false, `${word}: a note is cut off`);
  return { quick, full };
}
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
async function axe(page, scope) {
  await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
  const found = await h.evaluate(page, async (scope) => {
    const r = await window.axe.run(scope ? document.querySelector(scope) : document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`);
  }, scope);
  assert.deepEqual(found, [], `axe on ${page}`);
}
const CHARACTER = '/character.html';
const character = async (lang, c) => {
  await h.open(`${h.origin}${CHARACTER}?${new URLSearchParams({ lang, c })}`);
  await h.until(() => h.evaluate(CHARACTER, (c) => (document.querySelector(`.character-body[data-char="${c}"] svg.stroke-svg`) ? 1 : { error: document.body.innerText.slice(0, 200) }), c), `the page of ${c} draws no strokes`, 60);
};
const writing = (check, what) => h.until(async () => { const w = await h.evaluate(CHARACTER, WRITING); return !w.error && check(w) ? w : { error: JSON.stringify(w) }; }, what, 15);
const drill = (check, what) => h.until(async () => { const d = await h.evaluate('/library.html', DRILL); return !d.error && check(d) ? d : { error: JSON.stringify(d).slice(0, 500) }; }, what, 30);

/** Runs a step when asked for; a failed one is reported and the rest still run, as a turn in the queue is dear. */
const failed = [];
async function step(name, run) {
  if (!h.wants(name)) return;
  h.step = name;
  try {
    await run();
  } catch (error) {
    failed.push(name);
    process.exitCode = 1;
    const tabs = await b.tabs().catch(() => []);
    const page = [CHARACTER, '/library.html', '/reader.html', '/manga.html', 'w61-'].find((p) => tabs.some((u) => u.includes(p)));
    if (page) await h.shot(page, `failed-${name}`);
    console.error(`✗ ${name}: ${error.stack ?? error}`);
    onPage = undefined;
  }
}

try {
  await h.closeWelcome();
  await target('ja');

  await step('alike', async () => {
    await character('ja', '未');
    const list = await h.until(() => h.evaluate(CHARACTER, () => { const l = [...document.querySelectorAll('.alike-list li')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()); return l.length > 1 ? l : { error: document.body.innerText.slice(0, 300) }; }), '未 has no look-alikes');
    const end = list.find((x) => x.startsWith('末'));
    assert.ok(end, `末 is not beside 未: ${list}`);
    assert.match(end, /end/i, `末 has no meaning: ${end}`);
    await h.shot(CHARACTER, 'alike');
    await h.evaluate(CHARACTER, CLICK, ['末', '.alike-list']);
    await h.until(() => h.evaluate(CHARACTER, () => (document.querySelector('.character-body[data-char="末"]') ? 1 : null)), '末 did not open');
    h.say('alike', list.join(' | '));
  });

  await step('write', async () => {
    await character('ja', '大');
    await h.evaluate(CHARACTER, CLICK, ['^Write$', '.stroke-mode', '[data-slot="segmented-control-item"]']);
    const start = await writing((w) => w.what === 'start', 'writing practice did not open');
    assert.equal(start.total, 3);
    await axe(CHARACTER);
    await h.evaluate(CHARACTER, DRAW, 'good');
    await writing((w) => w.done === 1 && w.what === 'good', 'a right stroke was not taken');
    await h.evaluate(CHARACTER, DRAW, 'back');
    const back = await writing((w) => w.misses === 1, 'a stroke from the wrong end was not noticed');
    assert.equal(back.what, 'direction');
    assert.equal(back.done, 1);
    assert.equal(back.hint, false, 'the hint came after one miss');
    await h.evaluate(CHARACTER, DRAW, 'bad');
    const hinted = await writing((w) => w.misses === 2 && w.hint, 'no hint after two misses');
    assert.match(hinted.said, /It starts at/);
    await h.shot(CHARACTER, 'write-hint');
    // The rest from the keyboard: the button keeps the focus and works with Enter (a click for a script).
    for (let i = 1; i < 3; i++) {
      await h.evaluate(CHARACTER, () => { const x = [...document.querySelectorAll('.writing button')].find((e) => /Show this stroke/.test(e.textContent)); x.focus(); if (document.activeElement !== x) throw new Error('the button takes no focus'); x.click(); return 1; });
      await writing((w) => w.done === i + 1, `“Show this stroke” did not go on from ${i}`);
    }
    const done = await writing((w) => w.state === 'done', 'the character was not finished');
    assert.match(done.said, /2 strokes were shown/);
    await h.shot(CHARACTER, 'write-done');
    // Again without the outline, in Chinese: the medians of Make Me a Hanzi are another drawing board.
    await character('zh', '大');
    await h.evaluate(CHARACTER, CLICK, ['^Write$', '.stroke-mode', '[data-slot="segmented-control-item"]']);
    for (let i = 0; i < 3; i++) {
      await writing((w) => w.done === i, `stroke ${i} is not due`);
      await h.evaluate(CHARACTER, DRAW, 'good');
    }
    const perfect = await writing((w) => w.state === 'done', '大 was not finished in Chinese');
    assert.equal(perfect.misses, 0);
    h.say('write', `${back.said} / ${hinted.said} / ${done.said} / zh: ${perfect.said}`);
  });

  await step('words', async () => {
    const eat = await look('ja', 0, '召し上がりました', (p) => p.notes.some((n) => /respectful for 食べる/.test(n)));
    assert.match(eat.quick.notes.join(), /食べる/, `the quick look says nothing of 食べる: ${eat.quick.all}`);
    assert.ok(eat.full.marked.every((l) => l === 'ja'), 'the plain verb is not marked as Japanese');
    await h.shot(pageOf('ja'), 'words-keigo');
    const wow = await look('ja', 1, 'すっごーい', (p) => p.notes.some((n) => /すっごい, drawn out/.test(n)));
    await h.shot(pageOf('ja'), 'words-drawn');
    const very = await look('ja', 2, 'めっちゃ', (p) => p.tags.length > 0);
    await target('zh');
    const holiday = await look('zh', 0, '垃圾', (p) => p.notes.some((n) => /in Taiwan: lè\s?sè/.test(n)));
    await h.shot(pageOf('zh'), 'words-taiwan');
    const where = await look('zh', 0, '哪儿', (p) => p.notes.length > 0 || /where/.test(p.all));
    const watch = await look('zh', 3, '看看', (p) => p.notes.some((n) => /看 said twice/.test(n)));
    await h.shot(pageOf('zh'), 'words-twice');
    h.say('words', [eat, wow, holiday, where, watch].map((x) => x.full.notes.join('; ')).concat(very.full.tags.join(', ')).join(' / '));
  });

  await step('tones', async () => {
    await target('zh');
    const debt = await analyze('zh', ZH[1]);
    // The reading of the n-th 还, alone or at the start of a longer word.
    assert.deepEqual(debt.filter((t) => t.text.startsWith('还')).map((t) => t.reading?.split(' ')[0]), ['hái', 'huán'], JSON.stringify(debt.map((t) => [t.text, t.reading])));
    const bath = await analyze('zh', ZH[2]);
    // The verb carries the whole word and the object points back at it.
    const [verb, object] = ['洗', '澡'].map((x) => bath.findIndex((t) => t.text === x));
    assert.ok(bath[verb]?.itemKey === '洗澡' && bath[object]?.partOf === verb, `洗…澡 is not joined: ${JSON.stringify(bath.map((t) => [t.text, t.itemKey, t.partOf]))}`);
    const panel = await look('zh', 2, '澡', (p) => /洗澡/.test(p.all));
    await h.shot(pageOf('zh'), 'tones-separated');
    h.say('tones', `${debt.map((t) => `${t.text} ${t.reading ?? ''}`).join(' ')} / ${panel.quick.all.slice(0, 80)}`);
  });

  await step('ruby', async () => {
    await target('ja');
    const line = await toLine('ja', 3);
    const word = line.words.find((w) => w.text.startsWith('本気'));
    assert.equal(word?.rt, 'まじ', `the file’s reading is not over the word: ${JSON.stringify(line.words)}`);
    await h.shot(pageOf('ja'), 'ruby');
    h.say('ruby', `${word.text} (${word.rt})`);
  });

  await step('spacing', async () => {
    await target('ja');
    const line = await toLine('ja', 5);
    assert.ok(line.spaced && line.words.slice(1).every((w) => w.gap > 1), `the video line has no gaps: ${JSON.stringify(line)}`);

    // The reader: upright, vertical, then in pages.
    const READER_PAGE = '/reader.html';
    const settled = (check, what) => h.until(async () => { const r = await h.evaluate(READER_PAGE, READER); return !r.error && check(r) ? r : { error: JSON.stringify({ ...r, gaps: r.gaps?.slice(0, 8) }) }; }, what);
    await h.open(`${h.origin}${READER_PAGE}`);
    onPage = undefined;
    await h.until(() => h.evaluate(READER_PAGE, () => document.querySelector('textarea') && 1), 'the start screen did not draw');
    await h.evaluate(READER_PAGE, PASTE, READING);
    await sleep(200);
    await h.evaluate(READER_PAGE, CLICK, ['^Read this text$']);
    const shape = (r) => {
      assert.equal(r.text, READING, 'the text changed');
      assert.equal(r.copied, READING, 'copying the text gives something else');
      assert.ok(r.gaps.filter((g) => g > r.font * 0.2).length >= r.gaps.length - 1, `words without a gap: ${r.gaps}`);
    };
    const first = await settled((r) => r.spaced, 'the reader has no gaps');
    shape(first);
    await h.evaluate(READER_PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await h.until(() => h.evaluate(READER_PAGE, () => document.querySelector('.setting') && 1), 'Text settings did not open');
    await h.evaluate(READER_PAGE, SWITCH, 'Vertical text');
    const turned = await settled((r) => r.vertical !== first.vertical && r.spaced, 'Vertical text did not change the text');
    shape(turned);
    if (!turned.vertical) { await h.evaluate(READER_PAGE, SWITCH, 'Vertical text'); await settled((r) => r.vertical, 'the text is not vertical'); }
    await h.evaluate(READER_PAGE, SWITCH, 'Pages');
    const paged = await settled((r) => r.paged && r.vertical && r.spaced, 'no vertical pages');
    shape(paged);
    assert.match(paged.writingMode, /vertical/);
    assert.ok(paged.over <= 1, `the vertical text runs ${paged.over} px out of the page`);
    await h.evaluate(READER_PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await sleep(500);
    await h.shot(READER_PAGE, 'spacing-reader-vertical');

    // The manga text layer: gaps only while the text is shown.
    const MANGA_PAGE = '/manga.html';
    await h.open(`${h.origin}${MANGA_PAGE}`);
    await h.until(() => h.evaluate(MANGA_PAGE, () => document.querySelector('input[type="file"]') && 1), 'the manga library did not draw');
    const [W, H, SIZE] = [800, 1100, 40];
    const lines = ['今日は学校へ', '行きました'];
    const png = await h.evaluate(MANGA_PAGE, PICTURE, [lines, W, H, SIZE]);
    const box = [450, 200, 550, 455];
    const mokuro = { version: '0.2.5', title: 'W61', title_uuid: '00000000-0000-4000-8000-0000000000a1', volume: 'W61', volume_uuid: '00000000-0000-4000-8000-0000000000a2', pages: [{ version: '0.2.5', img_width: W, img_height: H, img_path: '001.png', blocks: [{ box, vertical: true, font_size: SIZE, lines, lines_coords: lines.map((l, i) => { const x = 500 - i * 50; const y = 200 + [...l].length * 42; return [[x, 200], [x + 50, 200], [x + 50, y], [x, y]]; }) }] }] };
    // The text layer always shown, as the switch "Show the text" keeps it.
    await h.evaluate(MANGA_PAGE, async () => {
      const db = await new Promise((res, rej) => { const q = indexedDB.open('mitaii-manga'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      await new Promise((res, rej) => { const tx = db.transaction('meta', 'readwrite'); tx.objectStore('meta').put({ key: 'prefs', value: { showText: true } }); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      db.close();
      return 1;
    });
    await h.evaluate(MANGA_PAGE, PUT_FILES, [['001.png', 'image/png', png], ['W61.mokuro', 'application/json', Buffer.from(JSON.stringify(mokuro)).toString('base64')]]);
    await h.until(() => h.evaluate(MANGA_PAGE, () => { const v = document.querySelector('.volume button'); if (!v) return { error: document.body.innerText.slice(0, 300) }; v.click(); return 1; }), 'the volume did not appear', 60);
    const layer = await h.until(async () => { const m = await h.evaluate(MANGA_PAGE, MANGA); return m.shown && m.blocks[0].spaced ? m : { error: JSON.stringify(m) }; }, 'the text layer did not show');
    const bubble = layer.blocks[0];
    assert.ok(bubble.spaced && bubble.gaps.some((g) => g > 1), `the bubble has no gaps: ${JSON.stringify(bubble)}`);
    assert.match(bubble.mode, /vertical/);
    assert.ok(bubble.over <= bubble.font, `the spaced text runs ${bubble.over} px out of its bubble`);
    await h.shot(MANGA_PAGE, 'spacing-manga');

    const words = (await read('overlayWords')) ?? {};
    await store({ overlayWords: { ...words, wordSpacing: 'off' } });
    await h.until(async () => { const m = await h.evaluate(MANGA_PAGE, MANGA); return !m.error && m.blocks.every((x) => !x.spaced) ? 1 : { error: JSON.stringify(m) }; }, '“Never” leaves gaps in the bubble');
    await store({ overlayWords: { ...words, wordSpacing: 'auto' } });
    h.say('spacing', `video ${line.words.length} words; reader ${first.vertical ? 'vertical' : 'upright'} ${first.gaps.length} words, ${paged.gaps[1]} px; manga ${bubble.text}, over by ${bubble.over} px`);
  });

  await step('kana', async () => {
    await target('ja');
    const keys = [];
    for (const line of [JA[4], JA[5]]) for (const tk of await analyze('ja', line)) if (tk.itemKey) keys.push(tk.itemKey);
    await h.message({ type: 'markItems', lang: 'ja', keys, state: 'known' });
    onPage = undefined;
    const kana = await toLine('ja', 4);
    assert.ok(kana.spaced && kana.words.length > 4, `the kana line lost its gaps: ${JSON.stringify(kana)}`);
    await h.shot(pageOf('ja'), 'kana');
    const mixed = await toLine('ja', 5);
    assert.equal(mixed.spaced, false, `a known line with kanji still has gaps: ${JSON.stringify(mixed)}`);
    h.say('kana', kana.words.map((w) => w.text).join(' / '));
  });

  await step('drill', async () => {
    for (const lang of ['zh', 'ja']) {
      await target(lang);
      await h.open(`${h.origin}/library.html?drill=${lang}#drills`);
      onPage = undefined;
      await h.until(() => h.evaluate('/library.html', () => (document.querySelector('.tone-section') ? 1 : { error: document.body.innerText.slice(0, 300) })), 'no tone drill on the listening page');
      await h.evaluate('/library.html', CLICK, ['^Start$', '.tone-section']);
      const asked = await drill((d) => d.by, 'nothing was played');
      assert.equal(asked.kind, lang === 'zh' ? 'tone' : 'pitch');
      assert.ok(asked.online, 'recordings are used without being asked for');
      assert.equal(asked.fetched, 0, 'something was fetched from Wikimedia without permission');
      assert.notEqual(asked.by, 'person');
      if (lang === 'zh') {
        await h.evaluate('/library.html', KEY, { key: '2', code: 'Digit2' });
        const one = await drill((d) => d.state === 'answered', 'the key 2 was not taken as an answer');
        assert.equal(one.verdict, one.pattern === '2' ? 'right' : 'wrong');
        await h.shot('/library.html', 'drill-tone');
        await axe('/library.html', '.tone-section');
        await h.evaluate('/library.html', CLICK, ['^Two tones$', '.tone-drill', '[data-slot="segmented-control-item"]']);
        await drill((d) => d.kind === 'pair' && d.state === 'asking', 'two tones were not asked for');
        for (const key of ['3', '4']) { await h.evaluate('/library.html', KEY, { key, code: `Digit${key}` }); await sleep(150); }
        const two = await drill((d) => d.state === 'answered', 'two keys did not answer two tones');
        assert.equal(two.verdict, two.pattern === '34' ? 'right' : 'wrong');
        assert.equal(Object.values((await read('toneDrill'))?.zh ?? {}).length >= 1, true, 'the answers were not counted');
      } else {
        assert.ok(asked.choices.length >= 2, `${asked.choices}`);
        await h.evaluate('/library.html', KEY, { key: '1', code: 'Digit1' });
        const one = await drill((d) => d.state === 'answered', 'the key 1 was not taken as an answer');
        await h.shot('/library.html', 'drill-pitch');
        await axe('/library.html', '.tone-section');
        h.note(one.text.slice(0, 200));
      }
      h.note(`${lang}: ${asked.by}, ${asked.voice}`);
    }
    h.say('drill');
  });

  await step('german', async () => {
    await store({ interfaceLanguage: 'de' });
    await target('ja', 'light');
    onPage = undefined;
    const eat = await look('ja', 0, '召し上がりました', (p) => p.notes.some((n) => /食べる/.test(n) && !/respectful/.test(n)));
    await h.shot(pageOf('ja'), 'german-keigo');
    await character('ja', '未');
    await h.evaluate(CHARACTER, CLICK, ['^Schreiben$', '.stroke-mode', '[data-slot="segmented-control-item"]']);
    const w = await writing((x) => x.what === 'start', 'writing practice did not open in German');
    await h.shot(CHARACTER, 'german-write');
    await h.open(`${h.origin}/library.html#drills`);
    const intro = await h.until(() => h.evaluate('/library.html', () => document.querySelector('.tone-section')?.innerText ?? null), 'no drill in German');
    assert.doesNotMatch(intro, /A word is said/);
    await h.shot('/library.html', 'german-drill');
    h.say('german', `${eat.full.notes[0]} / ${w.said} / ${intro.replace(/\s+/g, ' ').slice(0, 80)}`);
  });
  console.log(`\n${h.browserName}: ${h.results.length} steps passed${failed.length ? `, failed: ${failed.join(', ')}` : ''}`);
} catch (error) {
  console.error(`\n✗ start: ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
