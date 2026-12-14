// End-to-end check of the learner-facing features of wave 2, on the local video site:
// the welcome page on install and the vocabulary check seeding known words (ONB-01/02, KNOW-24),
// the word popup's explanation (KNOW-14), expressions and the single-word key (MINE-12), the
// meaning key (MINE-23), plain names and numbers (KNOW-18), compound parts (LANG-22), the light
// theme (UX-02), the interface in German (UX-01), and Chinese re-splitting and Zhuyin (LANG-50/52).
//
//   node learner.mjs <chromium|firefox> [--shots <dir>] [--visible]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchChromium, launchFirefox } from './lib/browsers.mjs';
import { startSite } from './lib/site.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const browserName = args[0];
if (!['chromium', 'firefox'].includes(browserName)) { console.error('usage: node learner.mjs <chromium|firefox> [--shots dir] [--visible]'); process.exit(2); }
const shots = flag('shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXTENSION = fileURLToPath(new URL('../extension/', import.meta.url));
let step = 'start';
const say = (name, detail = '') => { step = name; console.log(`✓ ${name}${detail ? `: ${detail}` : ''}`); };

execFileSync('bunx', ['wxt', 'build', ...(browserName === 'firefox' ? ['-b', 'firefox'] : [])], { cwd: EXTENSION, stdio: 'ignore', env: { ...process.env, WXT_DEFAULT_TARGET: 'de', WXT_E2E_HOSTS: '1' } });
const site = await startSite();
const b = await (browserName === 'firefox' ? launchFirefox : launchChromium)({ hidden: !args.includes('--visible') });
console.log(`${b.version}, local site ${site.origin}`);
const shot = async (tab, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await b.screenshot(tab, `${shots}/learner-${browserName}-${name}.png`).catch((e) => console.log(`  (no screenshot ${name}: ${e.message})`)); } };

async function until(check, what, seconds = 30) {
  let last;
  for (let i = 0; i < seconds * 2; i++) {
    last = await check().catch((e) => ({ error: e.message }));
    if (last && !last.error) return last;
    await sleep(500);
  }
  throw new Error(`${what} (last: ${JSON.stringify(last)})`);
}

async function open(url) {
  await b.goto(url);
  const part = url.replace(/^[a-z-]+:\/\/[^/]+/, '').replace(/[?#].*/, '');
  await until(async () => (await b.tabs()).some((u) => u.includes(part)) && (await b.evaluate(part, () => document.readyState === 'complete')), `${url} did not load`);
  await sleep(300);
}

const seek = (page, seconds) => b.evaluate(page, async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  v.pause();
  return 1;
}, seconds);

/** Words of the overlay's line, with their classes. */
const lineWords = (page) => b.evaluate(page, () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const line = r?.querySelector('.line');
  if (!line) return null;
  return { faded: line.classList.contains('faded'), text: line.textContent, words: [...line.querySelectorAll('.word')].map((w) => ({ text: w.textContent, cls: w.className, parts: [...w.querySelectorAll('.cpart')].map((p) => `${p.textContent}:${p.className}`), rt: w.querySelector('rt')?.textContent ?? '' })) };
});

/** Hover word `n` of the line (by text), optionally pin it with Enter, and run keys; returns the popup text and the toast. */
const withWord = (page, text, { pin = false, keys = [], wait = 900 } = {}) => b.evaluate(page, async ({ text, pin, keys, wait }) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text}` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(700);
  if (pin) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); await pause(wait); }
  const before = r.querySelector('.popup')?.innerText ?? '';
  for (const k of keys) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k.key, code: k.code, shiftKey: !!k.shift, bubbles: true, cancelable: true }));
    await pause(k.wait ?? 500);
  }
  const out = { popup: before.replace(/\n+/g, ' | '), after: (r.querySelector('.popup')?.innerText ?? '').replace(/\n+/g, ' | '), toast: (r.querySelector('.toast.open')?.innerText ?? '').replace(/\n+/g, ' | '), pinned: !!r.querySelector('.popup.pinned') };
  if (pin) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  await pause(300);
  return out;
}, { text, pin, keys, wait });

/** Sets extension storage from an extension page. */
let origin;
/** Runs `fn` in an extension page (the settings page, opened in the one tab the driver controls). */
async function inExtension(fn, arg) {
  if (!(await b.tabs()).some((u) => u.startsWith(origin))) {
    await open(`${origin}/options.html`);
  }
  const part = (await b.tabs()).find((u) => u.startsWith(origin)).replace(/^[a-z-]+:\/\/[^/]+/, '').replace(/[?#].*/, '');
  return b.evaluate(part, fn, arg);
}
const store = (_page, values) => inExtension(async (values) => { await (globalThis.browser ?? chrome).storage.local.set(values); return 1; }, values);
const read = (_page, key) => inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);

try {
  // ---- install opens the welcome page
  step = 'onboarding';
  const welcome = await until(async () => (await b.tabs()).find((u) => u.includes('/onboarding.html')), 'the welcome page did not open on install', 20);
  origin = welcome.slice(0, welcome.indexOf('/onboarding.html'));
  const heading = await until(() => b.evaluate('/onboarding.html', () => document.querySelector('h2')?.textContent || null), 'the welcome page did not draw');
  say('onboarding', `welcome page opened on install: “${heading}”`);

  // ---- the interface in German: the settings page follows the interface-language setting
  step = 'german';
  await store('/onboarding.html', { interfaceLanguage: 'de' });
  await open(`${origin}/options.html`);
  const german = await until(() => b.evaluate('/options.html', () => {
    const h1 = document.querySelector('h1')?.textContent;
    return h1 && h1 !== 'mitaii settings' ? { h1, tabs: [...document.querySelectorAll('[role="tab"]')].map((t) => t.textContent).join(', '), lang: document.documentElement.lang } : null;
  }), 'the settings page did not switch to German');
  assert.equal(german.lang, 'de');
  say('german', `${german.h1} · ${german.tabs}`);
  await shot('/options.html', 'settings-de');
  await store('/options.html', { interfaceLanguage: '' });

  // ---- the vocabulary check: answer yes to dictionary words and no to made-up ones
  step = 'check';
  await open(`${origin}/onboarding.html?step=check`);
  await until(() => b.evaluate('/onboarding.html', () => { const start = [...document.querySelectorAll('button')].find((x) => /start the check/i.test(x.textContent)); start?.click(); return start ? 1 : null; }), 'no “Start the check” button');
  let answered = 0;
  const said = { yes: 0, no: 0 };
  for (let i = 0; i < 120; i++) {
    const state = await b.evaluate('/onboarding.html', () => ({ word: document.querySelector('.test-word')?.textContent ?? null, result: document.querySelector('#result-title')?.textContent ?? null, busy: document.querySelector('.muted')?.textContent ?? '' }));
    if (state.result) break;
    if (!state.word) { await sleep(500); continue; }
    const real = await b.evaluate('/onboarding.html', async (word) => {
      const reply = await (globalThis.browser ?? chrome).runtime.sendMessage({ type: 'analyze', lang: 'de', lines: [word] });
      return JSON.stringify(reply?.value ?? '').includes('"entryIds":[');
    }, state.word);
    said[real ? 'yes' : 'no']++;
    await b.evaluate('/onboarding.html', async (k) => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
      return 1;
    }, real ? 'y' : 'n');
    answered++;
    // Wait for the next word (or the result).
    await until(async () => { const s = await b.evaluate('/onboarding.html', () => ({ word: document.querySelector('.test-word')?.textContent ?? null, result: !!document.querySelector('#result-title') })); return s.result || s.word !== state.word ? 1 : null; }, `the check did not move on after “${state.word}”`, 10).catch(() => {});
  }
  if (answered < 5) console.log('  check page:', await b.evaluate('/onboarding.html', () => document.body.innerText.slice(0, 400)), answered);
  const result = await until(() => b.evaluate('/onboarding.html', () => document.querySelector('#result-title') ? [...document.querySelectorAll('.panel p')].map((p) => p.textContent).join(' | ') : null), 'the vocabulary check never showed a result', 20);
  assert.ok(answered >= 30, `only ${answered} words were asked`);
  say('check', `${answered} answers (${said.yes} yes, ${said.no} no) → ${result.slice(0, 140)}`);
  await shot('/onboarding.html', 'result');

  // ---- seeded words read as known, with the reason, on a video
  step = 'seeded';
  const reason = await b.evaluate('/onboarding.html', async () => {
    const api = globalThis.browser ?? chrome;
    const reply = await api.runtime.sendMessage({ type: 'analyze', lang: 'de', lines: ['Auf jeden Fall bleibe ich zu Hause.'] });
    const found = [];
    JSON.stringify(reply.value, (k, v) => { if (v && typeof v === 'object' && v.text === 'Hause' && v.itemKey) found.push(v.itemKey); return v; });
    const explained = await api.runtime.sendMessage({ type: 'knowledge:explain', lang: 'de', key: found[0] });
    return { key: found[0], text: explained?.value?.text, undoOf: explained?.value?.undoOf };
  });
  await open(`${site.origin}/words.html`);
  await seek('words.html', 2);
  let line = await until(async () => { const l = await lineWords('words.html'); return l?.words.length > 3 && l.text.startsWith('Auf') ? l : null; }, 'no subtitle line on the learner page');
  const bleibe = line.words.find((w) => w.text === 'bleibe');
  assert.match(bleibe.cls, /known/, `a very common word was not seeded as known: ${JSON.stringify(bleibe)}`);
  assert.match(reason.text ?? '', /vocabulary check/i, `the explanation of a seeded word: ${JSON.stringify(reason)}`);
  const why = await withWord('words.html', 'bleibe', { pin: true, wait: 1500 });
  assert.match(why.popup, /taken as known, but you (checked|looked)/i, `looking at a seeded word should drop the assumption and say so: ${why.popup}`);
  say('seeded', `“bleibe” drawn as ${bleibe.cls.replace('word ', '')}; ${reason.key}: “${reason.text}” (undoable: ${reason.undoOf !== undefined}); after a look: “${why.popup.match(/It was taken[^|]*/)?.[0].trim()}”`);

  // ---- expressions: underlined together; E saves the expression, Shift+E the word alone
  step = 'expression';
  line = await lineWords('words.html');
  const expr = line.words.filter((w) => /\bexpr\b/.test(w.cls)).map((w) => w.text);
  assert.deepEqual(expr, ['Auf', 'jeden', 'Fall'], `the expression underline: ${JSON.stringify(line.words)}`);
  const hint = await withWord('words.html', 'jeden');
  assert.match(hint.popup, /auf jeden Fall/i, `the popup's key hint does not offer the expression: ${hint.popup}`);
  const both = await withWord('words.html', 'jeden', { keys: [{ key: 'e', code: 'KeyE', wait: 1200 }, { key: 'z', code: 'KeyZ', wait: 800 }, { key: 'E', code: 'KeyE', shift: true, wait: 1200 }] });
  say('expression', `underlined ${expr.join(' ')}; hint “${hint.popup.match(/E save[^|]*/)?.[0] ?? ''}”; after Shift+E: ${both.toast.slice(0, 50)}`);
  await withWord('words.html', 'jeden', { keys: [{ key: 'z', code: 'KeyZ' }] });

  // ---- the meaning key: N cycles the sense the card will use
  step = 'sense';
  const sense = await withWord('words.html', 'Hause', { pin: true, wait: 1500, keys: [{ key: 'n', code: 'KeyN', wait: 600 }] });
  assert.notEqual(sense.after, sense.popup, `N did not change the pinned popup: ${sense.after}`);
  say('sense', (sense.after.match(/meaning \d+ of \d+[^|]*/i)?.[0] ?? sense.after.slice(0, 80)).trim());

  // ---- names and numbers are plain text; compounds show their parts; a hard line fades
  step = 'plain';
  await seek('words.html', 6);
  line = await until(async () => { const l = await lineWords('words.html'); return l?.text.startsWith('Herr') ? l : null; }, 'line 2 did not show');
  const name = line.words.find((w) => w.text === 'Kowalski'), number = line.words.find((w) => w.text === '15');
  assert.ok(name && !/\b(new|seen|lookedUp)\b/.test(name.cls), `the name is underlined: ${JSON.stringify(name)}`);
  assert.ok(!number || !/\b(new|seen|lookedUp)\b/.test(number.cls), `the number is underlined: ${JSON.stringify(number)}`);
  say('plain', `Kowalski “${name.cls}”, 15 “${number?.cls ?? 'not a word'}”`);

  step = 'compound';
  await seek('words.html', 10);
  line = await until(async () => { const l = await lineWords('words.html'); return l?.text.includes('Krankenversicherungskarte') ? l : null; }, 'line 3 did not show');
  const compound = line.words.find((w) => w.text === 'Krankenversicherungskarte');
  assert.ok(compound.parts.length >= 2, `the compound is not split into parts: ${JSON.stringify(compound)}`);
  say('compound', compound.parts.join(' · '));

  step = 'fading';
  await seek('words.html', 14);
  line = await until(async () => { const l = await lineWords('words.html'); return l?.text.includes('Quanten') ? l : null; }, 'line 4 did not show');
  assert.ok(line.faded, `a line of mostly unknown words did not fade: ${JSON.stringify(line)}`);
  say('fading', 'a line of mostly unknown words is faded');

  // ---- light theme: the popup follows the setting and stays readable
  step = 'theme';
  const watching = (await read('/onboarding.html', 'watching')) ?? {};
  await store('/onboarding.html', { watching: { ...watching, theme: 'light' } });
  await open(`${site.origin}/words.html`);
  await seek('words.html', 2);
  await sleep(800);
  const light = await b.evaluate('words.html', async () => {
    const host = document.querySelector('[data-mitaii="overlay"]');
    const r = host.shadowRoot;
    const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === 'Hause');
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
    word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 800));
    const p = r.querySelector('.popup');
    const out = { theme: host.dataset.theme, bg: getComputedStyle(p).backgroundColor, color: getComputedStyle(p).color };
    return out;
  });
  await shot('words.html', 'light-popup');
  await b.evaluate('words.html', () => { document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave')); return 1; });
  assert.equal(light.theme, 'light', `the overlay host did not take the light theme: ${JSON.stringify(light)}`);
  const lum = (c) => { const [r, g, bl] = c.match(/[\d.]+/g).map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  assert.ok(lum(light.bg) > lum(light.color), `light popup is not dark text on a light backdrop: ${JSON.stringify(light)}`);
  say('theme', `light popup: ${light.bg} behind ${light.color}`);

  // ---- card timing after the lookahead (MINE-02)
  step = 'timing';
  // Watch a few lines first, as a learner would, so the lookahead has run; then save the word under the cursor.
  await b.evaluate('words.html', async () => {
    const v = document.querySelector('video');
    v.currentTime = 0.5; await v.play().catch(() => {});
    await new Promise((res) => setTimeout(res, 3200));
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const w = [...r.querySelectorAll('.word')].find((x) => x.textContent === 'Hause');
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
    w.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 700));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
    await new Promise((res) => setTimeout(res, 1200));
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
    return 1;
  });
  const perf = await b.evaluate('words.html', () => document.documentElement.dataset.mitaiiPerf ?? '{}');
  const mine = JSON.parse(perf).mine;
  say('timing', `card ${mine ? JSON.stringify(mine) : 'not measured'}`);

  // ---- Chinese: Zhuyin readings in study mode, and dragging across characters makes one word
  step = 'chinese';
  const settings = (await read('/onboarding.html', 'settings')) ?? {};
  await store('/onboarding.html', { settings: { ...settings, targetLang: 'zh' }, watching: { ...watching, theme: 'dark', mode: 'study' }, overlayWords: { chineseReading: 'zhuyin' } });
  await open(`${site.origin}/zh.html`);
  await seek('zh.html', 2);
  line = await until(async () => { const l = await lineWords('zh.html'); return l?.words.length > 2 ? l : null; }, 'no Chinese line (the Chinese pack may still be loading)', 60);
  const rt = line.words.map((w) => w.rt).filter(Boolean);
  assert.ok(rt.some((r) => /[ㄅ-ㄯ]/.test(r)), `no Zhuyin readings: ${JSON.stringify(line.words)}`);
  say('zhuyin', `${line.words.map((w) => w.text).join(' ')} · ${rt.slice(0, 3).join(' ')}`);

  step = 'resplit';
  const before = line.words.map((w) => w.text);
  const dragged = await b.evaluate('zh.html', async () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const line = r.querySelector('.line');
    // The boxes of the first two characters of 马马虎虎 (readings left out).
    const boxes = [];
    for (const el of line.querySelectorAll('[data-start]')) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.parentElement.closest('rt')) continue;
        for (let i = 0; i < n.length; i++) {
          if (n.data[i] !== '马') continue;
          const range = document.createRange(); range.setStart(n, i); range.setEnd(n, i + 1);
          boxes.push(range.getBoundingClientRect());
        }
      }
    }
    if (boxes.length < 2) return { error: `found ${boxes.length} 马` };
    const at = (box) => ({ clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, bubbles: true, composed: true, pointerId: 1, isPrimary: true, button: 0 });
    const target = (box) => r.elementFromPoint?.(box.left + box.width / 2, box.top + box.height / 2) ?? line;
    target(boxes[0]).dispatchEvent(new PointerEvent('pointerdown', { ...at(boxes[0]), buttons: 1 }));
    for (let k = 1; k <= 6; k++) {
      const x = boxes[0].left + boxes[0].width / 2 + (boxes[1].left - boxes[0].left) * (k / 6);
      target(boxes[1]).dispatchEvent(new PointerEvent('pointermove', { ...at(boxes[1]), clientX: x, buttons: 1 }));
      await new Promise((res) => setTimeout(res, 30));
    }
    target(boxes[1]).dispatchEvent(new PointerEvent('pointerup', { ...at(boxes[1]), buttons: 0 }));
    await new Promise((res) => setTimeout(res, 1500));
    return { words: [...line.querySelectorAll('.word')].map((w) => w.querySelector('ruby')?.firstChild?.textContent ?? w.textContent), message: r.querySelector('.message:not([hidden])')?.textContent ?? '', pinned: !!r.querySelector('.popup.pinned') };
  });
  assert.ok(!dragged.error, dragged.error);
  assert.ok(dragged.words.includes('马马'), `dragging across 马马 did not make it one word: before ${before.join(' ')}, after ${dragged.words.join(' ')} (${dragged.message})`);
  assert.ok(!dragged.pinned, 'the drag pinned a word');
  const stored = await read('/onboarding.html', 'userWords:zh');
  say('resplit', `${before.join(' ')} → ${dragged.words.join(' ')}; stored ${JSON.stringify(stored)}`);
  await shot('zh.html', 'resplit');

  console.log(`\nAll learner checks passed in ${b.version}.`);
} catch (e) {
  console.error(`\n✗ ${step}: ${e.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
