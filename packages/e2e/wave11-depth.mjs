// Wave 11's German, Japanese and Chinese in depth (W57), on the local video site with a fresh profile
// and the usual test build (the packs in packages/extension/public/packs, built locally):
//
// - case      LANG-24: warten's panel says it takes “auf + acc.”, helfen's “+ dat.” (from Wiktionary,
//             through the German pack).
// - pitch     LANG-34: 箸's popup draws its pitch accent (the pack's, from Wiktionary): high then low.
// - kanji     LANG-35/55: the panel of 生 has a button per character; it opens the character page, which
//             draws the strokes in order (KanjiVG) and plays them; axe finds nothing on the page.
// - spacing   LANG-54: a Japanese line in a fresh profile has thin spaces between its words; “Never”
//             in Settings takes them away.
// - reading   LANG-37: 生 is read なま in 生の魚 and せい in 生と死.
//
// - known     LANG-36: K over 生 marks it known; the progress page then counts the character 生.
// - hanzi     LANG-55: the character page of 学 in Chinese draws its eight strokes (Make Me a Hanzi) and
//             gives its reading.
//
//   node wave11-depth.mjs <chromium|firefox> [--shots dir] [--only case,pitch,kanji,spacing,reading,known,hanzi] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { setUp, sleep } from './lib/harness.mjs';
import { DEPTH_DE_LINES, DEPTH_JA_LINES } from './lib/site.mjs';

const h = await setUp('wave11-depth.mjs');
const { b, site } = h;

// ------------------------------------------------------------------ page-side helpers

const SEEK = async ([s]) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  v.pause();
  return 1;
};

/** The line: its text without readings, whether it is spaced, and each word's text and left margin. */
const LINE = () => {
  const line = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line');
  if (!line) return null;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
  const words = [...line.querySelectorAll('.word')].map((w) => ({ text: base(w), margin: parseFloat(getComputedStyle(w).marginInlineStart || getComputedStyle(w).marginLeft) || 0 }));
  return { text: base(line), spaced: line.classList.contains('mt-spaced'), gap: line.style.getPropertyValue('--mt-word-gap'), words };
};

/** Hovers a word, optionally pins it; what the popup shows. `open` clicks the first character button. */
const LOOK = async ([text, pin, open, keep]) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
  const word = [...r.querySelectorAll('.line .word')].find((w) => base(w) === text);
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}”: ${[...r.querySelectorAll('.line .word')].map(base).join(' / ')}` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(900);
  const popup = r.querySelector('.popup');
  const quick = popup?.innerText ?? '';
  const quickAccent = Boolean(popup?.querySelector('.pack-accent'));
  let pinned = '';
  let panel = {};
  if (pin) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    await pause(1500);
    const p = r.querySelector('.popup.pinned');
    pinned = p?.innerText ?? '';
    const buttons = [...(p?.querySelectorAll('button.char-open') ?? [])];
    panel = {
      accent: Boolean(p?.querySelector('.pack-accent, .pitch')),
      governs: [...(p?.querySelectorAll('.governs') ?? [])].map((g) => g.textContent),
      germanMarked: Boolean(p?.querySelector('.governs [lang="de"]')),
      charButtons: buttons.map((b) => b.getAttribute('aria-label')),
      readingChoice: p?.querySelector('.reading-choice')?.textContent ?? '',
    };
    if (open && buttons[0]) buttons[0].click();
    if (!open && !keep) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  }
  if (!keep) r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  await pause(300);
  if (!quick.trim()) return { error: `no popup for ${text}` };
  return { quick: quick.replace(/\n+/g, ' | '), quickAccent, pinned: pinned.replace(/\n+/g, ' | '), ...panel };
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

const look = (pageName, text, pin = false, open = false, keep = false) => h.until(() => h.evaluate(pageName, LOOK, [text, pin, open, keep]), `no popup for ${text}`, 20);

/** Closes a panel `look` left open for a screenshot. */
const CLOSE = () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.stack')?.dispatchEvent(new MouseEvent('mouseleave'));
  return 1;
};

try {
  await sleep(1500);
  await h.extensionOrigin();

  // ------------------------------------------------------------------ LANG-24: governed cases
  if (h.wants('case')) {
    h.step = 'case';
    await target('de');
    await h.open(`${site.origin}/depth-de.html`);
    await lineAt('depth-de.html', 2, DEPTH_DE_LINES[0]);
    const warten = await look('depth-de.html', 'warte', true, false, true);
    assert.ok(warten.governs.some((g) => /auf \+ acc/.test(g)), `warten's panel shows no “auf + acc.”: ${JSON.stringify(warten.governs)} in ${warten.pinned.slice(0, 300)}`);
    assert.ok(warten.germanMarked, 'the preposition is not marked as German');
    await h.shot('depth-de.html', 'case-warten');
    await h.evaluate('depth-de.html', CLOSE);
    h.say('warten auf + acc.', warten.governs.join(', '));
    await lineAt('depth-de.html', 6, DEPTH_DE_LINES[1]);
    const helfen = await look('depth-de.html', 'hilft', true);
    assert.ok(helfen.governs.some((g) => /\+ dat/.test(g)), `helfen's panel shows no “+ dat.”: ${JSON.stringify(helfen.governs)}`);
    h.say('helfen + dat.', helfen.governs.join(', '));
  }

  if (h.wants('pitch') || h.wants('kanji') || h.wants('spacing') || h.wants('reading')) await target('ja');

  // ------------------------------------------------------------------ LANG-54: spaces between words (fresh profile: nothing known)
  if (h.wants('spacing')) {
    h.step = 'spacing';
    await h.open(`${site.origin}/depth-ja.html`);
    const l = await lineAt('depth-ja.html', 10, DEPTH_JA_LINES[2]);
    assert.ok(l.spaced, `the line has no spaces between words: ${JSON.stringify(l)}`);
    assert.ok(l.words.slice(1).some((w) => w.margin > 1), `no word has a gap before it: ${JSON.stringify(l.words)}`);
    await h.shot('depth-ja.html', 'spacing-on');
    h.say('spaced line', `${l.words.map((w) => w.text).join(' / ')}, gap ${l.gap}`);
    const words = (await read('overlayWords')) ?? {};
    await store({ overlayWords: { ...words, wordSpacing: 'off' } });
    await h.open(`${site.origin}/depth-ja.html`);
    const off = await lineAt('depth-ja.html', 10, DEPTH_JA_LINES[2]);
    assert.ok(!off.spaced && off.words.every((w) => w.margin < 1), `“Never” leaves spaces: ${JSON.stringify(off)}`);
    await store({ overlayWords: { ...words, wordSpacing: 'auto' } });
    h.say('spacing off', 'no gaps with “Never”');
  }

  // ------------------------------------------------------------------ LANG-34: pitch accent
  if (h.wants('pitch')) {
    h.step = 'pitch';
    await h.open(`${site.origin}/depth-ja.html`);
    await lineAt('depth-ja.html', 10, DEPTH_JA_LINES[2]);
    const hashi = await look('depth-ja.html', '箸', true, false, true);
    assert.ok(hashi.quickAccent || hashi.accent, `箸's popup has no pitch accent: ${hashi.quick} / ${hashi.pinned.slice(0, 200)}`);
    await h.shot('depth-ja.html', 'pitch-hashi');
    await h.evaluate('depth-ja.html', CLOSE);
    h.say('箸 pitch accent', `quick ${hashi.quickAccent ? 'drawn' : 'none'}, panel ${hashi.accent ? 'drawn' : 'none'}`);
  }

  // ------------------------------------------------------------------ LANG-37: 生 in two places
  if (h.wants('reading')) {
    h.step = 'reading';
    await h.open(`${site.origin}/depth-ja.html`);
    await lineAt('depth-ja.html', 2, DEPTH_JA_LINES[0]);
    const nama = await look('depth-ja.html', '生', true);
    assert.match(nama.quick, /なま/, `生 in 生の魚: ${nama.quick}`);
    await lineAt('depth-ja.html', 6, DEPTH_JA_LINES[1]);
    const sei = await look('depth-ja.html', '生', true);
    assert.match(sei.quick, /せい/, `生 in 生と死: ${sei.quick}`);
    await h.shot('depth-ja.html', 'reading-sei');
    h.say('生 read by context', `生の魚 “${nama.quick.slice(0, 40)}”; 生と死 “${sei.quick.slice(0, 40)}”; ${sei.readingChoice}`);
  }

  // ------------------------------------------------------------------ LANG-35/55: the character page from the popup
  if (h.wants('kanji')) {
    h.step = 'kanji';
    await h.open(`${site.origin}/depth-ja.html`);
    await lineAt('depth-ja.html', 2, DEPTH_JA_LINES[0]);
    const panel = await look('depth-ja.html', '生', true, true);
    assert.ok(panel.charButtons.length >= 1, `生's panel has no character button: ${panel.pinned.slice(0, 300)}`);
    assert.match(panel.charButtons[0], /生/, `the button is named ${panel.charButtons[0]}`);
    const page = await h.until(async () => (await h.b.tabs()).find((u) => u.includes('/character.html')), 'the character page did not open', 20);
    assert.match(decodeURIComponent(page), /c=生/, `the page opened is ${page}`);
    const strokes = await h.until(() => h.evaluate('/character.html', () => {
      const svg = document.querySelector('svg.stroke-svg');
      return svg ? { strokes: Number(svg.dataset.strokes), shown: Number(svg.dataset.shown), paths: svg.querySelectorAll('.guide path').length, credit: document.querySelector('.stroke-order .credit')?.textContent ?? '' } : { error: document.body.innerText.slice(0, 200) };
    }), 'the character page draws no strokes', 30);
    assert.equal(strokes.strokes, 5, `生 has ${strokes.strokes} strokes`);
    assert.match(strokes.credit, /KanjiVG/, `no KanjiVG credit: ${strokes.credit}`);
    // Play from the start: the strokes drawn go up.
    await h.evaluate('/character.html', () => { [...document.querySelectorAll('.stroke-controls button')][2]?.click(); return 1; });
    const played = await h.until(async () => { const n = await h.evaluate('/character.html', () => Number(document.querySelector('svg.stroke-svg')?.dataset.shown)); return n >= 2 ? { n } : { error: `shown ${n}` }; }, 'the strokes do not play', 20);
    await h.shot('/character.html', 'kanji-page');
    // The page passes axe (WCAG 2.2 AA) in the browser's theme, as a11y.mjs checks every page.
    const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
    await h.evaluate('/character.html', `() => { ${AXE}\n; return 1; }`);
    const violations = await h.evaluate('/character.html', async () => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] });
      return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`);
    });
    assert.deepEqual(violations, [], `the character page has axe violations: ${violations.join('; ')}`);
    h.say('character page', `${strokes.strokes} strokes (${strokes.credit.trim().slice(0, 60)}), played to ${played.n}`);
  }

  // ------------------------------------------------------------------ LANG-36: known characters from known words
  if (h.wants('known')) {
    h.step = 'known';
    await target('ja');
    await h.open(`${site.origin}/depth-ja.html`);
    await lineAt('depth-ja.html', 2, DEPTH_JA_LINES[0]);
    // K over 生 marks it known (the overlay's own key, as a learner does).
    const marked = await h.evaluate('depth-ja.html', async () => {
      const pause = (ms) => new Promise((res) => setTimeout(res, ms));
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
      const word = [...r.querySelectorAll('.line .word')].find((w) => base(w) === '生');
      if (!word) return { error: 'no 生' };
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
      word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await pause(900);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', bubbles: true }));
      await pause(1200);
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
      return { classes: word.className };
    });
    assert.ok(!marked.error, marked.error);
    const origin = await h.extensionOrigin();
    await h.open(`${origin}/progress.html`);
    const line = await h.until(() => h.evaluate('/progress.html', () => {
      const p = document.querySelector('.known-chars');
      return p && Number(p.dataset.count) >= 1 ? { count: Number(p.dataset.count), text: p.textContent } : { error: p?.textContent ?? 'no known-characters line' };
    }), 'the progress page does not count 生 as a known character', 40);
    assert.match(line.text, /生/, `the line does not show 生: ${line.text}`);
    await h.shot('/progress.html', 'known-chars');
    h.say('known characters', `${line.text.trim().slice(0, 100)} (after K over 生)`);
  }

  // ------------------------------------------------------------------ LANG-55: a Chinese character's page (Make Me a Hanzi)
  if (h.wants('hanzi')) {
    h.step = 'hanzi';
    await target('zh');
    const origin = await h.extensionOrigin();
    await h.open(`${origin}/character.html?lang=zh&c=${encodeURIComponent('学')}`);
    const hanzi = await h.until(() => h.evaluate('/character.html', () => {
      const svg = document.querySelector('svg.stroke-svg');
      return svg ? { strokes: Number(svg.dataset.strokes), credit: document.querySelector('.stroke-order .credit')?.textContent ?? '', text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 400) } : { error: document.body.innerText.slice(0, 200) };
    }), 'the Chinese character page draws no strokes (the zh pack may still be loading)', 90);
    assert.equal(hanzi.strokes, 8, `学 has ${hanzi.strokes} strokes`);
    assert.match(hanzi.credit, /Make Me a Hanzi/, `no Make Me a Hanzi credit: ${hanzi.credit}`);
    assert.match(hanzi.text, /xué/, `学's reading is not shown: ${hanzi.text}`);
    const words = await h.evaluate('/character.html', () => document.body.innerText);
    assert.doesNotMatch(words, /Great Learning/, 'a title (CC-CEDICT’s capitalised 大学) is listed among the common words');
    await h.shot('/character.html', 'hanzi-page');
    h.say('Chinese character page', `学: ${hanzi.strokes} strokes, ${hanzi.credit.trim().slice(0, 80)}`);
  }

  console.log(`\nAll wave 11 depth checks passed in ${b.version} (${h.results.length}).`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
