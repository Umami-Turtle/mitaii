// The last P1 items seen working in a real browser (wave 5, W26), on the local video site with a
// fresh profile and the usual test build:
//
// - undo    KNOW-14: an automatic change (an earlier lookup) shows its reason in the pinned panel over
//           a video, and Undo takes it back, with the button and with Z.
// - tiers   LANG-02: the support-tier sentence on the welcome page's language step, under the toolbar
//           popup's language choice, and per pack in Settings → About.
// - german  UX-01: with the interface language set to German in Settings, the overlay, the word popup
//           (quick and pinned), the cheat sheet, the transcript, the explanation panel, toasts and the
//           end card draw in German: no English text of the catalogue is left on screen.
// - clip    MINE-04: a line is mined while it plays; on the review page the card's sound is moved
//           (Start earlier, End later), saved, played from the new start, and still moved after a reload.
// - ai      AI-05: a local stand-in for an OpenAI-compatible service and for Ollama (lib/ai-stub.mjs):
//           the settings are made in Settings → AI help, Test connection, the meaning picked for the
//           line in the popup, and Explain this line (Shift+W). No key, no real service.
// - focus   UX-03: a real Tab-through (real key presses in both browsers, lib/keys.mjs) of the toolbar
//           popup, every settings section and the review page: every control is reached once, in page
//           order, with a visible focus ring, and Tab leaves the page (no trap). Removing a dictionary
//           by keyboard leaves the focus on its neighbour and says so.
//
//   node p1.mjs <chromium|firefox> [--shots dir] [--only undo,tiers,german,clip,ai,focus] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startAiStub, STUB_KEY, OPENAI_MODELS, OLLAMA_MODELS } from './lib/ai-stub.mjs';
import { smallDictionary, SMALL_TITLE } from './lib/fixtures.mjs';
import { CLICK, PUT_FILE, setUp, sleep } from './lib/harness.mjs';
import { press } from './lib/keys.mjs';
import fs from 'node:fs';
import path from 'node:path';

const h = await setUp('p1.mjs');
const { b, site } = h;
const EXTENSION = fileURLToPath(new URL('../extension/', import.meta.url));
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(1)} s`;

// ------------------------------------------------------------------ page-side helpers

const SEEK = async ([s, play]) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return 1;
};

/** The overlay's line and the classes of its words. */
const LINE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const line = r?.querySelector('.line');
  if (!line) return null;
  return { text: line.textContent, words: [...line.querySelectorAll('.word')].map((w) => ({ text: w.textContent, cls: w.className })) };
};

/** Hovers a word of the line (by text); with `pin`, pins it (Enter); then presses `keys`. Returns what the popup and toasts say. */
const WORD = async ({ text, pin = false, keys = [], wait = 900, close = true, clickUndo = false }) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(700);
  const quick = r.querySelector('.popup')?.innerText ?? '';
  if (pin) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); await pause(wait); }
  const popup = () => (r.querySelector('.popup')?.innerText ?? '').replace(/\n+/g, ' | ');
  const undo = r.querySelector('.popup .wp-undo');
  const out = { quick: quick.replace(/\n+/g, ' | '), popup: popup(), undo: undo ? { text: undo.textContent, label: undo.getAttribute('aria-label') } : null, pinned: !!r.querySelector('.popup.pinned') };
  if (clickUndo && undo) { undo.click(); await pause(1500); out.afterClick = popup(); out.undoAfter = !!r.querySelector('.popup .wp-undo'); }
  for (const k of keys) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k.key, code: k.code, shiftKey: !!k.shift, bubbles: true, cancelable: true }));
    await pause(k.wait ?? 600);
  }
  out.after = popup();
  out.undoAfterKeys = !!r.querySelector('.popup .wp-undo');
  out.toast = (r.querySelector('.toast.open')?.innerText ?? '').replace(/\n+/g, ' | ');
  out.cls = word.className;
  if (close) {
    if (pin) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
    await pause(400);
  }
  return out;
};

/** Presses an overlay key on the page (a synthetic keydown, as the overlay listens on the document). */
const KEY = async ({ key, code, shift = false, wait = 700 }) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey: shift, bubbles: true, cancelable: true }));
  await new Promise((res) => setTimeout(res, wait));
  return 1;
};

/** The text of the overlay's open panels and its toast. */
const PANELS = () => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const out = {};
  for (const name of ['cheatsheet', 'transcript', 'explain', 'endcard', 'sweep']) {
    const el = r.querySelector(`.panel.${name}`);
    if (el && !el.hidden && getComputedStyle(el).display !== 'none') out[name] = el.innerText.replace(/\n+/g, ' | ');
  }
  const toast = r.querySelector('.toast.open');
  if (toast) out.toast = toast.innerText.replace(/\n+/g, ' | ');
  out.line = r.querySelector('.line')?.textContent ?? '';
  return out;
};

/** Sets a value on a React-controlled input, as typing would. */
const TYPE = ([selector, value]) => {
  const el = typeof selector === 'string' ? document.querySelector(selector) : selector;
  if (!el) throw new Error(`no input ${selector}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return 1;
};

/** Finds the input of the settings field whose label reads `label`, and types `value` into it. */
const FIELD = ([label, value]) => {
  const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => f.querySelector('[data-slot="field-label"], label')?.textContent.trim() === label);
  const input = field?.querySelector('input');
  if (!input) throw new Error(`no field “${label}”`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return input.value;
};

/** What has the focus: a short description and how its focus is drawn. Page-side. */
const FOCUSED = () => {
  let a = document.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  if (!a || a === document.body || a === document.documentElement) return { none: true };
  const s = getComputedStyle(a);
  const label = (a.getAttribute('aria-label') || a.getAttribute('aria-labelledby') && document.getElementById(a.getAttribute('aria-labelledby'))?.textContent || a.labels?.[0]?.textContent || a.textContent || a.getAttribute('placeholder') || a.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!a.dataset.e2eId) a.dataset.e2eId = String((window.__e2eId = (window.__e2eId ?? 0) + 1));
  const drawn = (st) => (st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0) || (st.boxShadow && st.boxShadow !== 'none');
  // Inputs built from parts (ui-sdk's password input, input groups) draw the ring on their box,
  // through `:has(:focus-visible)`, not on the inner <input>.
  let wrapper = a.parentElement;
  for (let i = 0; i < 3 && wrapper && !(wrapper.matches(':has(:focus-visible)') && drawn(getComputedStyle(wrapper))); i++) wrapper = wrapper.parentElement;
  const ring = drawn(s) || Boolean(wrapper && wrapper.matches(':has(:focus-visible)') && drawn(getComputedStyle(wrapper)));
  const box = a.getBoundingClientRect();
  return { id: a.dataset.e2eId, tag: a.tagName.toLowerCase(), role: a.getAttribute('role') ?? '', slot: a.dataset.slot ?? '', label, ring, outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, shadow: s.boxShadow === 'none' ? '' : s.boxShadow.slice(0, 60), visible: box.width > 0 && box.height > 0, y: Math.round(box.top + scrollY), x: Math.round(box.left) };
};

/** Every element Tab should reach, in document order (tabindex ≥ 0, not disabled, shown). Page-side. */
const TABBABLES = () => {
  const out = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) walk(el.shadowRoot);
      const focusable = el.matches('a[href], button, input:not([type="hidden"]), select, textarea, [tabindex], summary, [contenteditable="true"]');
      if (!focusable || el.tabIndex < 0 || el.disabled || el.closest('[inert], [hidden]')) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || !el.getClientRects().length) continue;
      // A radio group is one stop: only its checked (or first) radio is reached by Tab.
      if (el.getAttribute('role') === 'radio' && el.tabIndex < 0) continue;
      if (!el.dataset.e2eId) el.dataset.e2eId = String((window.__e2eId = (window.__e2eId ?? 0) + 1));
      out.push({ id: el.dataset.e2eId, label: (el.getAttribute('aria-label') || el.textContent || el.value || '').trim().replace(/\s+/g, ' ').slice(0, 40) });
    }
  };
  walk(document);
  return out;
};

// ------------------------------------------------------------------ the German catalogue, to find English left on screen

let catalogue;
function englishLeft(text) {
  const parts = new Set(text.split(' | '));
  catalogue ??= JSON.parse(execFileSync('bun', ['-e', "import {en} from './lib/i18n/en/index.ts'; import de from './lib/i18n/locales/de/index.ts'; console.log(JSON.stringify({en, de}))"], { cwd: EXTENSION, encoding: 'utf8' }));
  const found = [];
  for (const [key, value] of Object.entries(catalogue.en)) {
    if (typeof value !== 'string' || /[{<]/.test(value) || value.length < 10) continue;
    if (catalogue.de[key] === value) continue;
    // The dictionary explains in English (*Fall*: “case (nominative, accusative …)”): a small label counts only on its own.
    if (/^\p{Ll}/u.test(value) && !parts.has(value)) continue;
    if (text.includes(value)) found.push(`${key}: “${value}”`);
  }
  return found;
}
function germanFound(text) {
  catalogue ??= JSON.parse(execFileSync('bun', ['-e', "import {en} from './lib/i18n/en/index.ts'; import de from './lib/i18n/locales/de/index.ts'; console.log(JSON.stringify({en, de}))"], { cwd: EXTENSION, encoding: 'utf8' }));
  return Object.entries(catalogue.de).filter(([key, v]) => typeof v === 'string' && !/[{<]/.test(v) && v.length >= 6 && v !== catalogue.en[key] && text.includes(v)).map(([, v]) => v);
}

const store = (values) => h.inExtension(async (values) => { await (globalThis.browser ?? chrome).storage.local.set(values); return 1; }, values);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);

let stub;
try {
  await sleep(1500);
  const origin = await h.extensionOrigin();

  // ------------------------------------------------------------------ KNOW-14: Undo over a video
  if (h.wants('undo')) {
    h.step = 'undo';
    const t0 = Date.now();
    await h.open(`${site.origin}/words.html`);
    await h.evaluate('words.html', SEEK, [2, false]);
    await h.until(async () => { const l = await h.evaluate('words.html', LINE); return l?.text.startsWith('Auf') && l.words.length > 3 ? l : null; }, 'no line on the learner page');
    // An earlier look: pinning the word records a lookup (an automatic change of its state).
    const first = await h.evaluate('words.html', WORD, { text: 'Hause', pin: true, wait: 1500 });
    assert.ok(first.pinned, `the word did not pin: ${JSON.stringify(first)}`);
    assert.equal(first.undo, null, `the popup offered to undo its own lookup: ${first.popup}`);
    await sleep(1200);
    // Later the learner pins it again: now that lookup is an earlier automatic change, with its reason and an Undo.
    const again = await h.evaluate('words.html', WORD, { text: 'Hause', pin: true, wait: 1800, clickUndo: true });
    assert.ok(again.undo, `no Undo in the pinned panel for an earlier lookup: ${again.popup}`);
    // The reason is the line just before the Undo button: "Looked up twice." A hover long enough to
    // count as a glance, then the pin, is one look per visit (KNOW-14, W32: it was "4 times" before).
    const reasonOf = (text) => text.split(' | ').find((x, i, all) => all[i + 1] === 'Undo' || /^(Looked up|Seen|You took|You have not)/.test(x))?.trim() ?? '';
    const looks = (text) => Number(/Looked up (\d+) times/.exec(text)?.[1] ?? (/Looked up twice/.test(text) ? 2 : /Looked up once/.test(text) ? 1 : 0));
    const reason = reasonOf(again.popup);
    const reasonAfter = reasonOf(again.afterClick ?? '');
    assert.equal(looks(reason), 2, `two visits (each a hover, then a pin) should be two looks: “${reason}”`);
    assert.ok(again.afterClick && reasonAfter !== reason, `Undo (button) changed nothing: “${reason}” → “${reasonAfter}”`);
    assert.ok(/took back|not met/i.test(reasonAfter) || looks(reasonAfter) === looks(reason) - 1, `after Undo the reason should count one look fewer: “${reason}” → “${reasonAfter}”`);
    const restyled = (await h.evaluate('words.html', LINE)).words.find((w) => w.text === 'Hause');
    h.say('undo (button)', `reason “${reason}”, button “${again.undo.text}” (${again.undo.label}); after the click: “${reasonAfter}” (Undo still offered: ${again.undoAfter}); word “${restyled.cls}”`);
    await h.shot('words.html', 'undo');

    // The same with the key: Z while the panel is pinned.
    await h.evaluate('words.html', WORD, { text: 'bleibe', pin: true, wait: 1500 });
    await sleep(1200);
    const z = await h.evaluate('words.html', WORD, { text: 'bleibe', pin: true, wait: 1800, keys: [{ key: 'z', code: 'KeyZ', wait: 1500 }] });
    assert.ok(z.undo, `no Undo offered for “bleibe”: ${z.popup}`);
    assert.match(z.undo.text, /Z/, `the Undo button does not show its key: ${z.undo.text}`);
    const zBefore = reasonOf(z.popup), zAfter = reasonOf(z.after);
    assert.ok(/took back|not met/i.test(zAfter) || looks(zAfter) === looks(zBefore) - 1, `Z did not undo: “${zBefore}” → “${zAfter}”`);
    // Z again and again in one pinned view takes back every earlier look; this visit's own look (its
    // glance and pin count once) is never offered, so it ends there.
    const z6 = await h.evaluate('words.html', WORD, { text: 'bleibe', pin: true, wait: 1500, keys: Array.from({ length: 8 }, () => ({ key: 'z', code: 'KeyZ', wait: 1000 })) });
    const last = reasonOf(z6.after);
    assert.equal(z6.undoAfterKeys, false, `Undo still offered after pressing Z eight times: ${z6.after}`);
    // Z took back the word's change, not a card: no card was made.
    const cards = await h.records('cards');
    h.say('undo (Z)', `“${zBefore}” → “${zAfter}”; on a later visit (which itself adds one look) Z pressed until nothing is left to undo: “${reasonOf(z6.popup)}” → “${last}”; cards: ${cards.length} (${seconds(t0)})`);
  }

  // ------------------------------------------------------------------ LANG-02: support tiers on the pages
  if (h.wants('tiers')) {
    h.step = 'tiers';
    const t0 = Date.now();
    const tierOf = (page) => h.until(() => h.evaluate(page, () => { const n = document.querySelector('.tier-note'); return n?.textContent ? { text: n.textContent, tier: n.dataset.tier } : null; }), `no tier sentence on ${page}`, 20);
    await h.closeWelcome();
    const seen = {};
    for (const lang of ['de', 'ja', 'zh']) {
      await h.open(`${origin}/onboarding.html?lang=${lang}`);
      seen[`welcome ${lang}`] = await tierOf(`/onboarding.html?lang=${lang}`);
      assert.match(seen[`welcome ${lang}`].text, /Full support/, `the welcome page's sentence for ${lang}: ${JSON.stringify(seen[`welcome ${lang}`])}`);
    }
    h.say('tiers (welcome page)', Object.entries(seen).map(([k, v]) => `${k}: ${v.tier}`).join(', ') + ` · “${seen['welcome de'].text.slice(0, 110)}…”`);
    await h.shot('/onboarding.html', 'tiers-welcome');
    // The toolbar popup: each language's tier in its list of languages.
    await h.open(`${origin}/popup.html`);
    const listed = await h.until(() => h.evaluate('/popup.html', () => {
      const trigger = document.querySelector('.popup-head [data-slot="select-trigger"]');
      if (trigger && !document.querySelector('[data-slot="select-item"]')) trigger.click();
      const items = [...document.querySelectorAll('[data-slot="select-item"]')].map((x) => x.textContent);
      return items.some((x) => /·/.test(x)) ? items : null;
    }), 'the popup’s language list shows no tiers', 20);
    for (const name of ['German', 'Japanese', 'Chinese']) assert.ok(listed.some((x) => new RegExp(`^${name}.* · Full support`).test(x)), `${name} in the popup’s list: ${listed.slice(0, 8).join(' | ')}`);
    h.say('tiers (popup)', listed.slice(0, 4).join(' | '));
    await h.shot('/popup.html', 'tiers-popup');
    // Settings → Dictionaries: one sentence per pack.
    await h.open(`${origin}/options.html#dictionaries`);
    const about = await h.until(() => h.evaluate('/options.html', () => { const rows = [...document.querySelectorAll('.pack-row')].map((r) => ({ name: r.querySelector('strong')?.textContent, tier: r.querySelector('.tier-note')?.dataset.tier, text: r.querySelector('.tier-note')?.textContent })); return rows.length >= 3 && rows.every((r) => r.text) ? rows : { error: JSON.stringify({ url: location.href, rows }) }; }), 'Settings → Dictionaries shows no tier per pack', 20);
    h.say('tiers (Settings)', about.map((r) => `${r.name}: ${r.tier}`).join(', ') + ` (${seconds(t0)})`);
    await h.shot('/options.html', 'tiers-settings');
  }

  // ------------------------------------------------------------------ UX-01: the overlay in German
  if (h.wants('german')) {
    h.step = 'german';
    const t0 = Date.now();
    // Switched the way a learner does: the interface-language setting in Settings → General.
    await h.open(`${origin}/options.html#general`);
    await store({ interfaceLanguage: 'de' });
    await h.until(() => h.evaluate('/options.html', () => (document.documentElement.lang === 'de' ? 1 : null)), 'the settings page did not switch to German');
    await h.open(`${site.origin}/words.html`);
    await h.evaluate('words.html', SEEK, [2, false]);
    await h.until(async () => { const l = await h.evaluate('words.html', LINE); return l?.text.startsWith('Auf') ? l : null; }, 'no line');
    const texts = {};
    const quick = await h.evaluate('words.html', WORD, { text: 'Fall' });
    texts['quick popup'] = quick.quick;
    const pinned = await h.evaluate('words.html', WORD, { text: 'Fall', pin: true, wait: 1500 });
    texts['pinned panel'] = pinned.popup;
    await h.evaluate('words.html', KEY, { key: '?', code: 'Slash', shift: true });
    texts['cheat sheet'] = (await h.evaluate('words.html', PANELS)).cheatsheet;
    await h.shot('words.html', 'german-cheatsheet');
    await h.evaluate('words.html', KEY, { key: 'Escape', code: 'Escape' });
    await h.evaluate('words.html', KEY, { key: 'T', code: 'KeyT', shift: true });
    texts.transcript = (await h.evaluate('words.html', PANELS)).transcript;
    await h.shot('words.html', 'german-transcript');
    await h.evaluate('words.html', KEY, { key: 'T', code: 'KeyT', shift: true });
    await h.evaluate('words.html', KEY, { key: 'W', code: 'KeyW', shift: true, wait: 1500 });
    texts['explain panel'] = (await h.evaluate('words.html', PANELS)).explain;
    await h.evaluate('words.html', KEY, { key: 'Escape', code: 'Escape' });
    // A card saved and taken back: both toasts.
    const mined = await h.evaluate('words.html', WORD, { text: 'Hause', keys: [{ key: 'e', code: 'KeyE', wait: 1400 }], close: false });
    texts['toast (saved)'] = mined.toast;
    await h.evaluate('words.html', KEY, { key: 'z', code: 'KeyZ', wait: 1200 });
    texts['toast (undone)'] = (await h.evaluate('words.html', PANELS)).toast;
    await h.evaluate('words.html', () => { const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave')); return 1; });
    // Watch the whole (short) episode at double speed, then pause after the last line: the end card.
    await h.evaluate('words.html', async () => { const v = document.querySelector('video'); v.currentTime = 0; v.playbackRate = 2; await v.play().catch(() => {}); return 1; });
    await h.until(() => h.evaluate('words.html', () => (document.querySelector('video').currentTime > 17.2 ? 1 : null)), 'the video did not play past the last line', 30);
    await h.evaluate('words.html', () => { const v = document.querySelector('video'); v.pause(); v.playbackRate = 1; return 1; });
    const end = await h.until(async () => { const p = await h.evaluate('words.html', PANELS); return p.endcard ? p : null; }, 'no end card after watching the video', 15);
    texts['end card'] = end.endcard;
    if (end.sweep) texts.sweep = end.sweep;
    await h.shot('words.html', 'german-endcard');
    const report = [];
    for (const [name, text] of Object.entries(texts)) {
      assert.ok(text, `${name}: nothing shown`);
      const english = englishLeft(text);
      assert.deepEqual(english, [], `${name} still shows English: ${english.join('; ')} — in “${text.slice(0, 300)}”`);
      const german = germanFound(text);
      report.push(`${name}: “${text.slice(0, 70)}…” (${german.length} German texts)`);
    }
    h.say('german overlay', report.join('\n    '));
    await store({ interfaceLanguage: '' });
    h.note(`(${seconds(t0)})`);
  }

  // ------------------------------------------------------------------ MINE-04: adjusting a card's sound on the review page
  if (h.wants('clip')) {
    h.step = 'clip';
    const t0 = Date.now();
    await h.open(`${site.origin}/plain.html`);
    await h.until(() => h.evaluate('plain.html', LINE).then((l) => l), 'no line on the plain video');
    await h.evaluate('plain.html', SEEK, [3, true]);
    await h.until(() => h.evaluate('plain.html', () => (document.querySelector('video').currentTime > 6.9 ? 1 : null)), 'the video did not play to line 2', 20);
    const line = await h.evaluate('plain.html', async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const text = r.querySelector('.line').textContent;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
      return text;
    });
    await h.until(() => h.evaluate('plain.html', () => (document.querySelector('video').currentTime > 11 ? 1 : null)), 'the video stopped before the line ended', 20);
    const card = await h.until(async () => { const c = (await h.records('cards')).find((x) => x.kind === 'sentence' && x.headword === line); return c?.scenes[0]?.hasAudio ? c : null; }, `the mined card “${line}” got no sound`, 30);
    const sceneId = card.scenes[0].id;
    const stored = async () => (await h.records('media')).find((m) => m.id === sceneId)?.audio;
    const before = await stored();
    await h.open(`${origin}/review.html`);
    await h.until(() => h.evaluate('/review.html', () => document.querySelector('.sentence')?.textContent || null), 'the review page shows no card');
    // Reveal the answer (Space), watching what plays.
    const PLAYS = () => {
      if (!window.__plays) {
        window.__plays = [];
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () { window.__plays.push({ from: this.currentTime, src: this.src.slice(0, 24) }); return play.call(this); };
      }
      return 1;
    };
    await h.evaluate('/review.html', PLAYS);
    await h.evaluate('/review.html', async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 1200)); return 1; });
    await h.evaluate('/review.html', CLICK, ['^Adjust the sound$', '.clip-adjust-more', '[data-slot="collapsible-trigger"]']); // W64: behind a tap since wave 12
    const group = await h.until(() => h.evaluate('/review.html', () => { const g = document.querySelector('[role="group"][aria-label="Adjust the sound"]'); return g ? { buttons: [...g.querySelectorAll('[data-slot="button"]')].map((x) => x.textContent), status: g.querySelector('[role="status"]').textContent } : null; }), 'no “Adjust the sound” on the answer', 10);
    const adjust = async (label) => {
      const n = await h.evaluate('/review.html', () => window.__plays.length);
      await h.evaluate('/review.html', CLICK, [`^${label}$`, '[aria-label="Adjust the sound"]']);
      return h.until(() => h.evaluate('/review.html', (n) => { const s = document.querySelector('[aria-label="Adjust the sound"] [role="status"]').textContent; return /^Saved/.test(s) && window.__plays.length > n ? { status: s, played: window.__plays[window.__plays.length - 1] } : null; }, n), `${label}: not saved or not played`, 10);
    };
    const a1 = await adjust('Start earlier');
    const a2 = await adjust('Start earlier');
    const a3 = await adjust('End later');
    const after = await stored();
    assert.equal(after.clipStartMs, Math.max(0, before.clipStartMs - 400), `the start was not moved 400 ms earlier: ${before.clipStartMs} → ${after.clipStartMs}`);
    assert.equal(after.clipEndMs, Math.min(before.durationMs, before.clipEndMs + 200), `the end was not moved 200 ms later: ${before.clipEndMs} → ${after.clipEndMs}`);
    // Played from the new start (the element's position when play() was called, within a frame).
    await sleep(300);
    const lastPlay = await h.evaluate('/review.html', () => window.__plays[window.__plays.length - 1]);
    assert.ok(Math.abs(a3.played.from * 1000 - after.clipStartMs) < 120 || Math.abs(lastPlay.from * 1000 - after.clipStartMs) < 120, `the new range did not play from its start: ${JSON.stringify(a3.played)} vs ${after.clipStartMs} ms`);
    await h.shot('/review.html', 'clip-adjust');
    // After a reload the card plays the moved range.
    await h.open(`${origin}/review.html`);
    await h.until(() => h.evaluate('/review.html', () => document.querySelector('.sentence')?.textContent || null), 'the review page shows no card after a reload');
    await h.evaluate('/review.html', PLAYS);
    await h.evaluate('/review.html', async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 1500)); return 1; });
    const reloaded = await h.evaluate('/review.html', () => ({ status: document.querySelector('[aria-label="Adjust the sound"] [role="status"]')?.textContent, plays: window.__plays }));
    assert.ok(reloaded.plays.length, `nothing played after the reload: ${JSON.stringify(reloaded)}`);
    assert.ok(Math.abs(reloaded.plays[0].from * 1000 - after.clipStartMs) < 120, `after the reload it played from ${reloaded.plays[0].from} s, not ${after.clipStartMs} ms`);
    h.say('clip adjust', `“${line}”: buttons ${group.buttons.join(', ')}; ${before.clipStartMs}–${before.clipEndMs} ms of ${before.durationMs} → ${after.clipStartMs}–${after.clipEndMs} ms, saved; “${a3.status}”; played from ${a3.played.from.toFixed(2)} s; after a reload “${reloaded.status}”, played from ${reloaded.plays[0].from.toFixed(2)} s (${seconds(t0)})`);
  }

  // ------------------------------------------------------------------ AI-05: an OpenAI-compatible service and Ollama, stand-ins
  if (h.wants('ai')) {
    h.step = 'ai';
    stub = await startAiStub(process.env.E2E_SITE_PORT ? Number(process.env.E2E_SITE_PORT) + 110 : undefined);
    for (const which of ['openai', 'ollama']) {
      const t0 = Date.now();
      h.step = `ai ${which}`;
      stub.state.requests.length = 0;
      // Fresh settings and an empty cache, so both services answer.
      await store({ ai: null, aiCache: null });
      await h.message({ type: 'ai:clearCache' }).catch(() => {});
      await h.open(`${origin}/options.html#ai`);
      await h.until(() => h.evaluate('/options.html', () => (document.querySelector('[role="switch"]') ? 1 : null)), 'the AI settings did not draw');
      const name = which === 'openai' ? 'OpenAI-compatible' : 'Ollama (on this computer)';
      // Turn AI help on and pick the service, as the learner would.
      await h.evaluate('/options.html', () => { const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => /Use AI help/.test(f.textContent)); field.querySelector('[role="switch"]').click(); return 1; });
      await h.evaluate('/options.html', (name) => { const label = [...document.querySelectorAll('label')].find((l) => l.textContent.trim() === name); label.querySelector('[role="radio"], button').click(); return 1; }, name);
      await h.until(() => h.evaluate('/options.html', () => ([...document.querySelectorAll('[data-slot="field-label"], label')].some((l) => l.textContent.trim() === 'Address') ? 1 : null)), 'no Address field for the service');
      if (which === 'openai') {
        await h.evaluate('/options.html', FIELD, ['Address', `${stub.origin}/v1`]);
        await h.evaluate('/options.html', () => { const input = document.querySelector('[data-slot="password-input"] input, input[type="password"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'wrong-key'); input.dispatchEvent(new Event('input', { bubbles: true })); return 1; });
        await h.evaluate('/options.html', FIELD, ['Model for word meanings', OPENAI_MODELS[0]]);
        await h.evaluate('/options.html', FIELD, ['Model for explaining lines', OPENAI_MODELS[1]]);
      } else {
        stub.state.ollamaOrigins = false;
        await h.evaluate('/options.html', FIELD, ['Address', stub.origin]);
        await h.evaluate('/options.html', FIELD, ['Model for word meanings', OLLAMA_MODELS[0].replace(':latest', '')]);
        await h.evaluate('/options.html', FIELD, ['Model for explaining lines', OLLAMA_MODELS[1]]);
      }
      await sleep(600);
      const test = async () => {
        // Waits for the stand-in to answer the new test, so an earlier result is not read again.
        const before = stub.state.requests.length;
        await h.evaluate('/options.html', CLICK, ['^Test connection$']);
        await h.until(async () => (stub.state.requests.length > before ? 1 : null), 'Test connection sent nothing', 15);
        await sleep(800);
        return h.until(() => h.evaluate('/options.html', () => { const s = [...document.querySelectorAll('[role="status"]')].map((x) => x.textContent).find((x) => /Connected|key|refused|reach|model|Ollama/.test(x)); return s || null; }), 'Test connection said nothing', 15);
      };
      const first = await test();
      let second;
      if (which === 'openai') {
        assert.match(first, /key/i, `a wrong key should be reported: ${first}`);
        await h.evaluate('/options.html', () => { const input = document.querySelector('[data-slot="password-input"] input, input[type="password"]'); return input ? 1 : null; });
        await h.evaluate('/options.html', (key) => { const input = document.querySelector('[data-slot="password-input"] input, input[type="password"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, key); input.dispatchEvent(new Event('input', { bubbles: true })); return 1; }, STUB_KEY);
      } else {
        assert.match(first, /OLLAMA_ORIGINS/, `Ollama refusing the browser should say how to fix it: ${first}`);
        stub.state.ollamaOrigins = true;
      }
      await sleep(600);
      second = await test();
      assert.match(second, /Connected\. 2 models available/, `Test connection: ${second}`);
      const listed = stub.state.requests.filter((r) => r.method === 'GET');
      if (which === 'openai') assert.ok(listed.some((r) => r.path === '/v1/models' && r.auth === `Bearer ${STUB_KEY}`), `no GET /v1/models with the key: ${JSON.stringify(listed.map((r) => [r.path, r.auth ? 'auth' : '']))}`);
      else {
        // Chromium sends no Origin on the extension's GET, so the refusal only shows on the POST /api/show.
        assert.ok(listed.some((r) => r.path === '/api/tags'), `no GET /api/tags: ${JSON.stringify(listed.map((r) => r.path))}`);
        const shown = stub.state.requests.filter((r) => r.method === 'POST' && r.path === '/api/show');
        assert.ok(shown.length >= 2 && shown.every((r) => /^(chrome|moz)-extension:/.test(r.origin) && r.body.model === OLLAMA_MODELS[0].replace(':latest', '')), `POST /api/show: ${JSON.stringify(shown.map((r) => [r.origin, r.body]))}`);
      }
      const status = await h.message({ type: 'ai:status' });
      assert.ok(status.enabled && !status.problem, `AI is not ready: ${JSON.stringify(status)}`);
      const stored = await read('ai');
      h.say(`${which}: settings and Test connection`, `${name}, ${stored.providers[which].baseUrl}; first “${first}”; then “${second}”`);
      await h.shot('/options.html', `ai-${which}-settings`);

      // The meaning picked for the line, worked out while the video plays, shown in the popup.
      await h.open(`${site.origin}/words.html`);
      await h.evaluate('words.html', SEEK, [0.5, true]);
      await sleep(2500);
      const pick = await h.until(async () => {
        const p = await h.evaluate('words.html', WORD, { text: 'Hause' });
        return /AI/.test(p.quick) ? p.quick : null;
      }, `no AI pick in the popup (requests: ${JSON.stringify(stub.state.requests.map((r) => `${r.method} ${r.path} ${r.task ?? ''}`))})`, 30);
      const senses = stub.state.requests.find((r) => r.task === 'word_senses');
      assert.ok(senses, 'no word-senses request reached the service');
      if (which === 'openai') {
        assert.equal(senses.body.model, OPENAI_MODELS[0]);
        assert.equal(senses.body.response_format?.type, 'json_schema');
        assert.equal(senses.body.response_format?.json_schema?.strict, true);
        assert.equal(senses.auth, `Bearer ${STUB_KEY}`);
      } else {
        assert.equal(senses.body.model, OLLAMA_MODELS[0].replace(':latest', ''));
        assert.equal(senses.body.stream, false);
        assert.equal(senses.body.format?.type, 'object');
        assert.equal(senses.auth, '', 'a key was sent to Ollama');
      }
      h.say(`${which}: meaning for the line`, `${pick.match(/[^|]*AI[^|]*/)?.[0].trim().slice(0, 100)} (request: ${senses.body.model}, ${senses.body.messages.length} messages)`);

      // Explain this line (Shift+W).
      await h.evaluate('words.html', SEEK, [2, false]);
      await h.evaluate('words.html', KEY, { key: 'W', code: 'KeyW', shift: true, wait: 300 });
      const explained = await h.until(async () => { const p = await h.evaluate('words.html', PANELS); return /STUB EXPLANATION/.test(p.explain ?? '') ? p.explain : null; }, 'the explanation panel did not show the answer', 20);
      const explain = stub.state.requests.find((r) => r.task === 'line_explanation');
      assert.equal(explain.body.model, which === 'openai' ? OPENAI_MODELS[1] : OLLAMA_MODELS[1]);
      await h.shot('words.html', `ai-${which}-explain`);
      await h.evaluate('words.html', KEY, { key: 'Escape', code: 'Escape' });
      const usage = await read('aiUsage');
      h.say(`${which}: explain this line`, `“${explained.slice(0, 90)}”; ${stub.state.requests.length} requests to the stand-in; usage ${JSON.stringify(usage)} (${seconds(t0)})`);
    }
    await store({ ai: null });
  }

  // ------------------------------------------------------------------ UX-03: a real Tab-through, focus rings, focus after a removal
  if (h.wants('focus')) {
    h.step = 'focus';
    const t0 = Date.now();
    /** Tabs through the page until the focus leaves it (or 200 presses); checks each stop. */
    const tabThrough = async (page, name) => {
      // Start from the top of the page. Firefox keeps the sequential-focus starting point where the
      // focus last was, even after blur() and a hash change, so the body takes the focus for a moment.
      await h.evaluate(page, () => { document.activeElement?.blur?.(); window.scrollTo(0, 0); document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex'); return 1; });
      const expected = await h.evaluate(page, TABBABLES);
      const stops = [];
      let left = false;
      for (let i = 0; i < 200; i++) {
        await press(b, page, 'Tab');
        await sleep(60);
        const f = await h.evaluate(page, FOCUSED);
        if (f.none) { if (stops.length) { left = true; break; } continue; }
        if (stops.length && f.id === stops[0].id) { left = true; break; }
        if (stops.some((s) => s.id === f.id)) throw new Error(`${name}: the focus came back to “${f.label}” before leaving the page (a trap?) after ${stops.map((s) => s.label).join(' → ')}`);
        stops.push(f);
        if (stops.length === 3 && h.shots) await h.shot(page, `focus-${name}`);
      }
      assert.ok(left, `${name}: Tab never left the page after ${stops.length} stops`);
      const noRing = stops.filter((s) => !s.ring);
      assert.deepEqual(noRing.map((s) => s.label), [], `${name}: no visible focus ring on ${noRing.map((s) => `${s.tag}[${s.slot}] “${s.label}” (${s.outline})`).join(', ')}`);
      const missed = expected.filter((e) => !stops.some((s) => s.id === e.id));
      const order = stops.map((s) => expected.findIndex((e) => e.id === s.id)).filter((i) => i >= 0);
      const outOfOrder = order.filter((v, i) => i && v < order[i - 1]).length;
      assert.equal(outOfOrder, 0, `${name}: Tab order differs from the page order: ${stops.map((s) => s.label).join(' → ')}`);
      assert.deepEqual(missed.map((m) => m.label), [], `${name}: Tab never reached ${missed.map((m) => `“${m.label}”`).join(', ')}`);
      return { stops, rings: [...new Set(stops.map((s) => (s.shadow ? `shadow ${s.shadow.slice(0, 30)}` : `outline ${s.outline}`)))] };
    };
    const results = [];
    // The toolbar popup, opened as a page.
    await h.open(`${origin}/popup.html`);
    await h.until(() => h.evaluate('/popup.html', () => (document.querySelector('[data-slot="button"]') ? 1 : null)), 'the popup did not draw');
    await sleep(800);
    let r = await tabThrough('/popup.html', 'popup');
    results.push(`popup: ${r.stops.length} stops`);
    // Every settings section.
    for (const section of ['general', 'review', 'dictionaries', 'ai', 'data', 'about']) {
      await h.open(`${origin}/options.html#${section}`);
      await sleep(1200);
      r = await tabThrough('/options.html', `settings-${section}`);
      results.push(`settings ${section}: ${r.stops.length}`);
    }
    // The review page (with the card from `clip`, if it ran; else the empty state).
    await h.open(`${origin}/review.html`);
    await sleep(1500);
    r = await tabThrough('/review.html', 'review');
    results.push(`review: ${r.stops.length}`);
    h.say('tab-through', `${results.join(', ')}; rings: ${r.rings.join(' / ')}`);

    // Removing a dictionary by keyboard: the focus lands on its neighbour and the removal is said.
    await h.open(`${origin}/options.html#dictionaries`);
    await h.until(() => h.evaluate('/options.html', () => (document.querySelector('input[type="file"]') ? 1 : null)), 'no dictionary file input');
    const dir = fs.mkdtempSync(path.join(site.dir, 'dict-'));
    fs.writeFileSync(path.join(dir, 'small.zip'), smallDictionary());
    await h.evaluate('/options.html', PUT_FILE, ['input[type="file"]', `${site.origin}/${path.basename(dir)}/small.zip`, 'small.zip']);
    await h.until(() => h.evaluate('/options.html', (title) => ([...document.querySelectorAll('.dictionary-row b')].some((x) => x.textContent === title) ? 1 : null), SMALL_TITLE), 'the dictionary was not imported', 30);
    await h.evaluate('/options.html', (title) => { const b = [...document.querySelectorAll('[data-slot="button"]')].find((x) => x.getAttribute('aria-label')?.includes(title) && /^Remove/.test(x.getAttribute('aria-label'))); b.focus(); return 1; }, SMALL_TITLE);
    await press(b, '/options.html', 'Enter');
    const landed = await h.until(async () => { const f = await h.evaluate('/options.html', FOCUSED); const said = await h.evaluate('/options.html', () => [...document.querySelectorAll('.removed-note')].map((x) => x.textContent).join('')); const moved = !f.none && !(f.label.includes(SMALL_TITLE) && /Remove/.test(f.label)); return said && moved ? { f, said } : { error: `${said} ${JSON.stringify(f)}` }; }, 'focus did not leave the removed row, or nothing was said', 10);
    assert.match(landed.said, /was removed/);
    assert.ok(!/Remove/.test(landed.f.label) || !landed.f.label.includes(SMALL_TITLE), `focus stayed on the removed row: ${JSON.stringify(landed.f)}`);
    assert.ok(landed.f.ring, `the focused neighbour shows no ring: ${JSON.stringify(landed.f)}`);
    await h.shot('/options.html', 'focus-after-remove');
    h.say('focus after removing a dictionary', `“${landed.said}”; focus on ${landed.f.role || landed.f.tag} “${landed.f.label}” (${seconds(t0)})`);
  }

  console.log(`\nAll P1 checks passed in ${b.version}.`);
} catch (e) {
  console.error(`\n✗ ${h.step}: ${e.message}`);
  if (process.env.E2E_DEBUG) console.error(e.stack);
  process.exitCode = 1;
} finally {
  stub?.close();
  await b.close();
  site.close();
}
