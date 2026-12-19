// Wave 9, W44: the watching tools, in a real browser on the local video site.
//
// - speaker (SUB-20): a WebVTT voice (`<v Maria>`) and a speaker taken off the line (“THOMAS:”) show
//   as a small name above the line, the line without it;
// - sound (SUB-20): a line that is only a sound (“[Musik]”, the cleanup's sound notes turned off) is
//   dimmed, has no words, and the line keys (A/D) step over it;
// - missed (SUB-16): H (“Didn't catch that”) just after a line began goes back to the line before,
//   shows it, and counts a listening miss on its words;
// - bookmark (SUB-18): B bookmarks the line without pausing; the transcript's “Bookmarked” filter
//   shows only it; the cards page's “Bookmarked lines” tab lists it with its moment;
// - listen-first (SUB-08): the line being said is held back (“• • •”) and shows once it has ended;
//   Q shows it at once;
// - hover (UX-05): with a 600 ms delay, a real pointer resting on a word opens it only after the delay;
//   with click-only on, resting does nothing and a click opens it;
// - easy-read (UX-05): the easier-to-read font and spacing on the line;
// - phrase (SUB-17): Shift-drag across “nach Hause” looks the two words up as one, and E saves one card
//   for them with both words marked in the line;
// - a11y: axe-core on the overlay (speaker, sound line, transcript with the filter) and on the cards
//   page's bookmarked lines.
//
//   TMPDIR=… node wave9-watch.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only a,b] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setUp, sleep } from './lib/harness.mjs';
import { moveMouse } from './lib/mouse.mjs';
import { firefoxChrome } from './lib/keys.mjs';

const h = await setUp('wave9-watch.mjs');
const { b, site } = h;

// Firefox has been seen to drop the helper extension page (harness.mjs) while the video page is the only
// other tab, leaving no extension page to reopen it from: open it again from the browser's own window.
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
// Lines start at 1 s, 5 s, 9 s… and last 3.5 s each.
const stamp = (ms) => `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const start = (i) => 1000 + i * 4000;
const LINES = [
  '<v Maria>Ich habe heute leider keine Zeit.',
  '[Musik]',
  'THOMAS: Wir müssen jetzt wirklich nach Hause.',
  'Das Wetter ist schön, aber kalt.',
  'Kannst du mir bitte das Buch geben?',
  'Er wohnt seit zwei Jahren in Berlin.',
  'Sie trinkt jeden Morgen einen Kaffee.',
  'Die Kinder spielen draußen im Garten.',
];
const TEXT = ['Ich habe heute leider keine Zeit.', '[Musik]', 'Wir müssen jetzt wirklich nach Hause.', ...LINES.slice(3)];
fs.writeFileSync(path.join(site.dir, 'w9.vtt'), 'WEBVTT\n\n' + LINES.map((text, i) => `${stamp(start(i))} --> ${stamp(start(i) + 3500)}\n${text}\n`).join('\n'));
fs.writeFileSync(path.join(site.dir, 'w9.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Watching tools</title><style>body{margin:0;background:#111} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body><video id="v" src="video.mp4" controls muted playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="w9.vtt" default></video></body></html>`);
const PAGE = 'w9.html';

// ------------------------------------------------------------------ helpers
const STATE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  const line = r?.querySelector('.line');
  const speaker = r?.querySelector('.speaker');
  const popup = r?.querySelector('.popup');
  return {
    has: !!r,
    t: v?.currentTime ?? 0,
    paused: v?.paused ?? true,
    line: line && !line.hidden ? line.textContent : '',
    classes: line ? [...line.classList] : [],
    words: line ? line.querySelectorAll('.word').length : 0,
    speaker: speaker && !speaker.hidden ? speaker.textContent : '',
    held: !!r?.querySelector('.held:not([hidden])'),
    message: r?.querySelector('.message:not([hidden])')?.textContent ?? '',
    popup: !!popup && popup.classList.contains('open'),
    popupText: popup?.innerText?.split('\n').slice(0, 2).join(' | ') ?? '',
  };
};
const state = () => h.evaluate(PAGE, STATE);
const until = (check, what, seconds = 15) => h.until(async () => { const s = await state(); return check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
/** Pauses the video at `s` seconds. */
const pauseAt = (s) => h.evaluate(PAGE, async (s) => {
  const v = document.querySelector('video');
  v.pause();
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  return v.currentTime;
}, s);
const playFrom = (s) => h.evaluate(PAGE, async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  await v.play().catch(() => {});
  return v.paused ? 'paused' : 'playing';
}, s);
/** A key press, as the overlay hears it (its listener is on the window). */
const key = (k, extra = {}) => h.evaluate(PAGE, ([k, extra]) => {
  const code = /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...extra }));
  return 1;
}, [k, extra]);
const setWatching = (patch) => h.inExtension(async (patch) => {
  const api = globalThis.browser ?? chrome;
  const { watching = {} } = await api.storage.local.get('watching');
  await api.storage.local.set({ watching: { ...watching, ...patch, line: { ...watching.line, ...patch.line } } });
  return 1;
}, patch);
/** The middle of a word of the line, in the page's viewport. */
const wordAt = (n) => h.evaluate(PAGE, (n) => {
  const el = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.line .word')[n];
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: el.textContent };
}, n);

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
async function axe(page, include) {
  if (!(await h.evaluate(page, () => typeof window.axe === 'object'))) await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
  return h.evaluate(page, async ([include, tags]) => {
    const r = await window.axe.run(include ? { include: [[include]] } : document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    // Text over the video: axe cannot know the picture behind it (checked by eye in the screenshots).
    return r.violations.filter((v) => v.id !== 'color-contrast' || v.nodes.some((n) => !/overlay/.test(String(n.target)))).map((v) => `${v.id}: ${v.nodes.map((n) => n.target.flat().join(' » ')).slice(0, 3).join(', ')}`);
  }, [include, AXE_TAGS]);
}

try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  // Sound notes kept (SUB-72's default would drop “[Musik]”), speaker names taken off.
  await h.inExtension(async () => {
    await (globalThis.browser ?? chrome).storage.local.set({ subtitleCleanup: { subtitles: { hearingImpaired: false, speakers: true, music: true }, translation: { hearingImpaired: false, speakers: false, music: false } } });
    return 1;
  });
  await h.open(`${site.origin}/${PAGE}`);
  await h.until(() => state().then((s) => (s.has ? s : null)), 'no overlay on the page');
  await pauseAt(1.5);
  await until((s) => s.words > 3, 'the first line has no words', 20);

  // ---------------------------------------------------------------- speaker names
  if (h.wants('speaker')) {
    h.step = 'speaker';
    const maria = await until((s) => s.speaker === 'Maria:' && s.line === TEXT[0], 'Maria’s name (a WebVTT voice) is not above the first line');
    await pauseAt(9.5);
    const thomas = await until((s) => s.speaker === 'Thomas:' && s.line === TEXT[2], 'Thomas’s name (taken off “THOMAS:”) is not above the third line');
    await h.shot(PAGE, 'speaker');
    h.say('speaker', `“${maria.speaker} ${maria.line}”, “${thomas.speaker} ${thomas.line}”`);
  }

  // ---------------------------------------------------------------- sound-only lines
  if (h.wants('sound')) {
    h.step = 'sound';
    await pauseAt(5.5);
    const sound = await until((s) => s.line === '[Musik]', 'the [Musik] line does not show with the sound notes on');
    assert.ok(sound.classes.includes('sound') && sound.words === 0, `the sound line is not plain and dimmed: ${JSON.stringify(sound)}`);
    await h.shot(PAGE, 'sound');
    await pauseAt(1.5);
    await until((s) => s.line === TEXT[0], 'back on the first line');
    await key('d');
    const next = await until((s) => s.line === TEXT[2], 'D did not step over the [Musik] line', 8);
    await key('a');
    const back = await until((s) => s.line === TEXT[0], 'A did not step back over the [Musik] line', 8);
    await h.evaluate(PAGE, () => { document.querySelector('video').pause(); return 1; });
    h.say('sound', `“[Musik]” dimmed with no words; D went ${TEXT[0].slice(0, 8)}… → ${next.t.toFixed(1)} s, A back to ${back.t.toFixed(1)} s`);
  }

  // ---------------------------------------------------------------- Didn't catch that
  if (h.wants('missed')) {
    h.step = 'missed';
    const before = (await h.records('knowledge')).filter((r) => r.lang === 'de' && r.listenMisses).length;
    // Line 3 (“Das Wetter…”) began 0.3 s ago: the line just heard is “Wir müssen jetzt…”.
    await pauseAt(start(3) / 1000 + 0.3);
    await until((s) => s.line === TEXT[3], 'the fourth line is not showing');
    await key('h');
    const shown = await until((s) => s.line === TEXT[2] && Math.abs(s.t - start(2) / 1000) < 1.5, 'H did not go back to the line just heard', 8);
    const missed = await h.until(async () => {
      const recs = (await h.records('knowledge')).filter((r) => r.lang === 'de' && r.listenMisses);
      return recs.length > before ? recs : null;
    }, 'no listening miss was counted', 10);
    await h.shot(PAGE, 'missed');
    h.say('missed', `back to “${shown.line}” at ${shown.t.toFixed(1)} s; listening misses on ${missed.map((r) => r.key).join(', ')}`);
    await h.evaluate(PAGE, () => { document.querySelector('video').pause(); return 1; });
  }

  // ---------------------------------------------------------------- bookmarks
  if (h.wants('bookmark')) {
    h.step = 'bookmark';
    await moveMouse(b, PAGE, 5, 5);
    await playFrom(start(3) / 1000 + 0.5);
    await until((s) => s.line === TEXT[3] && !s.paused, 'the fourth line is not playing');
    await key('b');
    const marked = await until((s) => s.classes.includes('bookmarked') && /bookmarked/i.test(s.message), 'B did not bookmark the line', 5);
    assert.equal(marked.paused, false, 'bookmarking paused the video');
    await h.evaluate(PAGE, () => { document.querySelector('video').pause(); return 1; });
    const list = await h.message({ type: 'overlay:bookmarks', lang: 'de' });
    assert.equal(list.length, 1, `bookmarks: ${JSON.stringify(list)}`);
    assert.equal(list[0].text, TEXT[3]);
    // The transcript, filtered to bookmarked lines.
    await key('T', { shiftKey: true, code: 'KeyT' });
    const rows = await h.until(() => h.evaluate(PAGE, async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const button = r.querySelector('.transcript-saved');
      if (!button || button.closest('[hidden]')) return null;
      if (button.getAttribute('aria-pressed') !== 'true') button.click();
      await new Promise((res) => setTimeout(res, 300));
      return { name: button.textContent, pressed: button.getAttribute('aria-pressed'), rows: [...r.querySelectorAll('.transcript-list li:not([hidden])')].map((li) => li.textContent) };
    }), 'the transcript has no bookmarked filter', 8);
    assert.equal(rows.pressed, 'true');
    assert.equal(rows.rows.length, 1, `rows shown: ${JSON.stringify(rows.rows)}`);
    assert.match(rows.rows[0], /Das Wetter ist schön/);
    await h.shot(PAGE, 'transcript-bookmarked');
    if (h.wants('a11y')) {
      const v = await axe(PAGE, '[data-mitaii="overlay"]');
      assert.deepEqual(v, [], `axe on the overlay with the transcript: ${v.join('; ')}`);
    }
    await key('T', { shiftKey: true, code: 'KeyT' });
    // The cards page lists it.
    await h.open(`${origin}/cards.html#saved`);
    const page = await h.until(() => h.evaluate('cards.html', () => {
      const panel = document.querySelector('.bookmarks');
      if (!panel) return null;
      const line = panel.querySelector('.bookmark-line');
      const open = panel.querySelector('a[href]');
      return { line: line?.textContent, lang: line?.getAttribute('lang'), when: panel.querySelector('.bookmark-when')?.textContent, href: open?.getAttribute('href'), name: open?.getAttribute('aria-label'), buttons: [...panel.querySelectorAll('[data-slot="button"], button')].map((x) => x.getAttribute('aria-label') ?? x.textContent) };
    }), 'the cards page shows no bookmarked lines', 15);
    assert.equal(page.line, TEXT[3]);
    assert.equal(page.lang, 'de');
    assert.match(page.href, /w9\.html/);
    assert.ok(page.buttons.some((x) => /Remove the bookmark/.test(x)) && page.buttons.some((x) => /Make a card/.test(x)), `buttons: ${page.buttons}`);
    await h.shot('cards.html', 'cards-bookmarked');
    if (h.wants('a11y')) {
      const v = await axe('cards.html', '.bookmarks');
      assert.deepEqual(v, [], `axe on the bookmarked lines: ${v.join('; ')}`);
    }
    h.say('bookmark', `“${list[0].text}” bookmarked while playing; transcript filter shows 1 row; cards page: ${page.when}, ${page.buttons.length} buttons`);
    await h.open(`${site.origin}/${PAGE}`);
    await h.until(() => state().then((s) => (s.has ? s : null)), 'no overlay on the page again');
  }

  // ---------------------------------------------------------------- listen-first
  if (h.wants('listen-first')) {
    h.step = 'listen-first';
    // A pointer resting on the line would pause playback (hover pause): keep it in a corner.
    await moveMouse(b, PAGE, 5, 5);
    await setWatching({ listenFirst: true });
    await pauseAt(start(4) / 1000 + 1);
    const held = await until((s) => s.held && s.line === TEXT[3], 'listen-first did not hold the line being said back', 8);
    await h.shot(PAGE, 'listen-first-held');
    await playFrom(start(4) / 1000 + 2.9);
    const heard = await until((s) => s.line === TEXT[4], 'the line did not show once it had been said', 8);
    await pauseAt(start(5) / 1000 + 1);
    await until((s) => s.held, 'the next line is not held back');
    await key('q');
    const asked = await until((s) => s.line === TEXT[5] && !s.held, 'Q did not show the line held back', 5);
    await setWatching({ listenFirst: false });
    h.say('listen-first', `held at ${held.t.toFixed(1)} s (still “${held.line.slice(0, 12)}…”), shown at ${heard.t.toFixed(1)} s, Q showed “${asked.line.slice(0, 12)}…”`);
  }

  // ---------------------------------------------------------------- hover delay and click-only
  if (h.wants('hover')) {
    h.step = 'hover';
    await setWatching({ hoverDelayMs: 600, clickOnly: false });
    await pauseAt(start(3) / 1000 + 1);
    await until((s) => s.line === TEXT[3] && s.words > 3 && !s.popup, 'the line is not ready for the pointer');
    await moveMouse(b, PAGE, 5, 5);
    await sleep(300);
    const w = await wordAt(1);
    await moveMouse(b, PAGE, w.x, w.y);
    await sleep(250);
    const early = await state();
    assert.equal(early.popup, false, 'the word opened before the 600 ms delay');
    const late = await until((s) => s.popup, `resting on “${w.text}” did not open it after the delay`, 5);
    await moveMouse(b, PAGE, 5, 5);
    await until((s) => !s.popup, 'the popup did not close when the pointer left', 5);
    await setWatching({ hoverDelayMs: 0, clickOnly: true });
    await sleep(500);
    const w2 = await wordAt(2);
    await moveMouse(b, PAGE, w2.x, w2.y);
    await sleep(900);
    assert.equal((await state()).popup, false, 'resting opened a word with click-only on');
    await h.evaluate(PAGE, () => { document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.line .word')[2].click(); return 1; });
    const clicked = await until((s) => s.popup, 'a click did not open the word with click-only on', 5);
    await h.shot(PAGE, 'click-only');
    await key('Escape', { code: 'Escape' });
    await moveMouse(b, PAGE, 5, 5);
    await setWatching({ hoverDelayMs: 150, clickOnly: false });
    h.say('hover', `600 ms: closed at 250 ms, open after (“${late.popupText.slice(0, 30)}”); click-only: resting did nothing, a click opened “${clicked.popupText.slice(0, 30)}”`);
  }

  // ---------------------------------------------------------------- easier-to-read font
  if (h.wants('easy-read')) {
    h.step = 'easy-read';
    await setWatching({ line: { font: 'easyRead' } });
    const font = await h.until(() => h.evaluate(PAGE, () => {
      const host = document.querySelector('[data-mitaii="overlay"]');
      const line = host.shadowRoot.querySelector('.line');
      const css = getComputedStyle(line);
      return host.dataset.easyRead === 'true' ? { family: css.fontFamily, letters: css.letterSpacing, words: css.wordSpacing } : null;
    }), 'the easier-to-read font did not apply', 8);
    assert.match(font.family, /Verdana|OpenDyslexic|Atkinson/);
    await h.shot(PAGE, 'easy-read');
    await setWatching({ line: { font: 'system' } });
    h.say('easy-read', `${font.family.split(',').slice(0, 3).join(',')}…; letter spacing ${font.letters}, word spacing ${font.words}`);
  }

  // ---------------------------------------------------------------- Shift-drag phrase, mined
  if (h.wants('phrase')) {
    h.step = 'phrase';
    await pauseAt(start(2) / 1000 + 1);
    await until((s) => s.line === TEXT[2] && s.words > 4, 'the “nach Hause” line has no words');
    const cardsBefore = (await h.records('cards')).length;
    const picked = await h.evaluate(PAGE, async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const words = [...r.querySelectorAll('.line .word')];
      const nach = words.find((w) => w.textContent === 'nach');
      const hause = words.find((w) => w.textContent === 'Hause');
      const at = (el) => { const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
      const fire = (type, el, [x, y]) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, shiftKey: true, pointerType: 'mouse', isPrimary: true, pointerId: 1 }));
      fire('pointerdown', nach, at(nach));
      fire('pointermove', hause, at(hause));
      const during = r.querySelector('.message:not([hidden])')?.textContent ?? '';
      fire('pointerup', hause, at(hause));
      return during;
    });
    assert.match(picked, /nach Hause/, `no “let go” note while dragging: “${picked}”`);
    const open = await until((s) => s.popup && /nach Hause/i.test(s.popupText), 'the phrase did not open in the word panel', 10);
    await h.shot(PAGE, 'phrase');
    await key('e');
    const card = await h.until(async () => (await h.records('cards')).find((c) => /nach hause/i.test(c.headword ?? '')) ?? null, 'E saved no card for “nach Hause”', 15);
    const marks = card.scenes?.[0]?.marks ?? card.scene?.marks;
    assert.equal((await h.records('cards')).length, cardsBefore + 1, 'more than one card was saved');
    h.say('phrase', `“${open.popupText.slice(0, 40)}”; card ${card.itemKey ?? card.id} with marks ${JSON.stringify(marks)}`);
  }

  // ---------------------------------------------------------------- a11y of the overlay's new parts
  if (h.wants('a11y')) {
    h.step = 'a11y';
    await pauseAt(1.5);
    await until((s) => s.speaker === 'Maria:', 'Maria’s line again');
    const v1 = await axe(PAGE, '[data-mitaii="overlay"]');
    await pauseAt(5.5);
    await until((s) => s.line === '[Musik]', 'the sound line again');
    const v2 = await axe(PAGE, '[data-mitaii="overlay"]');
    assert.deepEqual([...v1, ...v2], [], `axe: ${[...v1, ...v2].join('; ')}`);
    h.say('a11y', 'axe: no violations on the speaker line and the sound line');
  }

  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nWatching-tools checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll watching-tools checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
