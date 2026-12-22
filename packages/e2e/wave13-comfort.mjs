// Wave 13, W70: comfort and reach, in a real browser on the local video site.
//
// - panel      the word panel's order (word, meaning here, the rest), "More" and that it is remembered, and
//              where messages and first-use tips stand: beside or under the panel in every layout, never on it;
// - touch      UX-06, SUB-80: tap = glance, long press = panel with buttons, long press then tap = phrase; on a
//              video, in the reader, on manga and on an ordinary page, with real touches (lib/phone.mjs);
// - pages      every extension page at 360 and 1280 px, English and German, light and dark: nothing wider than
//              the screen, no label cut off;
//
//   packages/e2e/slot.sh wave13-comfort <chromium|firefox> [--shots dir] [--only step,step]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setUp, sleep, CLICK } from './lib/harness.mjs';
import { firefoxChrome, press } from './lib/keys.mjs';
import { CRAMPED } from './lib/cramped.mjs';
import { importMangaVolume } from './lib/manga-volume.mjs';
import { finger, viewport } from './lib/phone.mjs';

// Firefox makes no touch events on a computer without a touch screen unless told to.
const h = await setUp('wave13-comfort.mjs', process.argv[2] === 'firefox' ? { launch: { prefs: { 'dom.w3c_touch_events.enabled': 1 } } } : {});
h.prefix = 'comfort';
const { b, site } = h;
const chromium = b.name === 'chromium';

// ------------------------------------------------------------------ fixtures

const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23);
const LINES = ['Auf jeden Fall bleibe ich zu Hause.', 'Das Wetter ist schön, aber kalt.', 'Kannst du mir bitte das Buch geben?', 'Er wohnt seit zwei Jahren in Berlin.'];
const START = (i) => 2 + i * 6;
fs.writeFileSync(path.join(site.dir, 'w70.vtt'), `WEBVTT\n\n${LINES.map((l, i) => `${stamp(START(i))} --> ${stamp(START(i) + 5)}\n${l}\n`).join('\n')}`);
/** A bright, striped picture: the hardest one to read a panel on. */
const video = (title, css) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>body{margin:0;background:#fff;color:#111;font-family:sans-serif} video{display:block;${css}} p{font-size:18px;margin:20px}</style></head>
<body><video src="video.mp4" controls muted playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="w70.vtt" default></video><p id="text">Die Katze schläft auf dem warmen Dach.</p><p><a id="link" href="#x">Der Hund ist ein Link.</a></p></body></html>`;
fs.writeFileSync(path.join(site.dir, 'w70wide.html'), video('Wide', 'width:900px;height:506px'));
fs.writeFileSync(path.join(site.dir, 'w70full.html'), video('Full', 'width:100vw;height:100vh;object-fit:cover'));
fs.writeFileSync(path.join(site.dir, 'w70small.html'), video('Small', 'width:560px;height:315px'));
fs.writeFileSync(path.join(site.dir, 'w70phone.html'), video('Phone', 'width:100vw;aspect-ratio:16/9'));

// SUB-19: one line of these is said very fast.
const FAST = 'Und dann sagte er mir ganz schnell noch zwanzig andere Dinge über das alte Haus.';
fs.writeFileSync(path.join(site.dir, 'w70pace.vtt'), `WEBVTT\n\n${[...LINES.slice(0, 2), FAST, LINES[2]].map((l, i) => `${stamp(START(i))} --> ${stamp(START(i) + (i === 2 ? 2 : 5) - (i === 2 ? 0 : 0.5))}\n${l}\n`).join('\n')}`);
fs.writeFileSync(path.join(site.dir, 'w70pace.html'), video('Pace', 'width:900px;height:506px').replace('w70.vtt', 'w70pace.vtt'));
// PLAT-14: a player with a theatre mode.
fs.writeFileSync(path.join(site.dir, 'w70theatre.html'), video('Theatre', 'width:640px;height:360px').replace('</style>', '.theatre video{width:1200px;height:600px}</style>'));

// ------------------------------------------------------------------ helpers

const store = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);
const merge = async (key, patch) => store({ [key]: { ...((await read(key)) ?? {}), ...patch } });

const SEEK = async (s) => {
  const v = document.querySelector('video');
  v.pause();
  if (!v.readyState) await new Promise((done) => { v.addEventListener('loadedmetadata', done, { once: true }); setTimeout(done, 8000); });
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  return 1;
};
const LINE = () => {
  const line = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line:not(.other)');
  return line?.querySelectorAll('.word').length > 2 ? line.textContent : null;
};
/** Boxes of what is on screen, in the viewport. */
const SCREEN = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  if (!r) return { error: 'no overlay' };
  const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); const s = getComputedStyle(el); return b.width && b.height && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0 ? { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom) } : null; };
  const popup = r.querySelector('.popup.open');
  const toast = r.querySelector('.toast.open');
  const pick = (sel) => box(popup?.querySelector(sel));
  return {
    popup: box(popup), pinned: Boolean(popup?.classList.contains('pinned')), word: popup?.querySelector('.headword')?.textContent ?? '',
    toast: box(toast), toastText: toast?.textContent ?? '', coach: box(r.querySelector('.coach:not([hidden])')), message: r.querySelector('.message:not([hidden])')?.textContent ?? '',
    line: box(r.querySelector('.line:not(.other)')), head: pick('.head'), here: pick('.gloss.here'), foot: pick('.foot'), more: popup?.querySelector('.panel-more-toggle')?.getAttribute('aria-expanded') ?? null,
    buttons: [...(popup?.querySelectorAll('.panel-action') ?? [])].map((e) => e.textContent), keys: popup?.querySelector('.keys')?.textContent ?? '',
    linked: r.querySelectorAll('.line .word.linked').length, paused: document.querySelector('video').paused,
    view: { w: innerWidth, h: innerHeight }, wide: popup ? popup.scrollWidth > popup.clientWidth + 1 : false,
  };
};
const overlap = (a, c) => Boolean(a && c && a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1);
const KEY = (key) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true })); return 1; };
const HOVER = (text) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const word = [...r.querySelectorAll('.line .word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text}` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  return 1;
};
const LEAVE = () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave')); return 1; };
const MIDDLE = ([text, where]) => {
  const root = where === 'overlay' ? document.querySelector('[data-mitaii="overlay"]')?.shadowRoot : document;
  const el = [...(root?.querySelectorAll(where === 'overlay' ? '.line .word' : where) ?? [])].find((w) => { const c = w.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent === text; });
  if (!el) return { error: `no ${text} in ${where}` };
  const r = (el.getClientRects()[0] ?? el.getBoundingClientRect());
  return { at: [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)] };
};
const screen = (p) => h.evaluate(p, SCREEN);
const shown = (p, check, what, seconds = 12) => h.until(async () => { const s = await screen(p); return check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
async function watch(p, line = 0) {
  await h.open(`${site.origin}/${p}`);
  await h.evaluate(p, SEEK, START(line) + 1);
  await h.until(() => h.evaluate(p, LINE), `no line on ${p}`, 40);
}
/** One finger, sent again when the browser lost it: Firefox now and then does not hand a made-up touch to the page. */
async function touchAt(p, points, ms = 60) {
  await h.evaluate(p, () => { if (window.__downs === undefined) { window.__downs = 0; window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') window.__downs++; }, true); } return 1; });
  const downs = () => h.evaluate(p, () => window.__downs);
  const before = await downs();
  for (let n = 0; n < 6; n++) {
    await finger(b, p, points, ms);
    if ((await downs()) > before) return;
    await sleep(150);
    if ((await downs()) > before) return;
    lost++;
  }
  throw new Error('the browser hands no touch to the page');
}
let lost = 0;
const middle = async (p, text, where = 'overlay') => (await h.until(() => h.evaluate(p, MIDDLE, [text, where]), `${text} is not there`)).at;

// ------------------------------------------------------------------ the steps

async function panel() {
  await store({ dictionaries: { ...((await read('dictionaries')) ?? {}), moreOpen: false } });
  const LAYOUTS = [['w70full.html', { width: 1280, height: 720 }, 'over the picture'], ['w70wide.html', { width: 1280, height: 720 }, 'beside the picture'], ['w70small.html', { width: 1000, height: 700 }, 'small picture'], ['w70phone.html', { width: 360, height: 740 }, 'narrow']];
  for (const [p, size, name] of LAYOUTS) {
    await h.open(`${site.origin}/${p}`);
    await viewport(b, p, size);
    await watch(p);
    // Quick popup, floating: with the first-use tip up, nothing covers it.
    await h.evaluate(p, HOVER, 'Hause');
    let s = await shown(p, (x) => x.popup && !x.pinned, `${name}: no quick popup`);
    assert.ok(!overlap(s.popup, s.coach), `${name}: the tip covers the quick popup ${JSON.stringify(s)}`);
    await h.evaluate(p, KEY, 'Enter');
    s = await shown(p, (x) => x.pinned && x.here, `${name}: no panel with a meaning`);
    assert.ok(s.head.top <= s.here.top, `${name}: the meaning comes before the word`);
    assert.ok(!s.wide, `${name}: the panel is wider than its box`);
    await h.evaluate(p, KEY, 'e');
    s = await shown(p, (x) => x.toast, `${name}: no "card added" message`, 20);
    await sleep(400);
    s = await screen(p);
    await h.shot(p, `panel-${name.replace(/\s+/g, '-')}`);
    assert.ok(s.foot.bottom <= s.popup.bottom + 1, `${name}: the state and the keys are out of sight ${JSON.stringify(s)}`);
    assert.ok(!overlap(s.toast, s.popup), `${name}: the message covers the panel ${JSON.stringify(s)}`);
    assert.ok(!overlap(s.toast, s.coach), `${name}: the message and the tip cover each other ${JSON.stringify(s)}`);
    assert.ok(!overlap(s.coach, s.popup), `${name}: the tip covers the panel ${JSON.stringify(s)}`);
    for (const k of ['popup', 'toast', 'coach']) if (s[k]) assert.ok(s[k].left >= -1 && s[k].right <= s.view.w + 1 && s[k].top >= -1, `${name}: ${k} is off the screen ${JSON.stringify(s)}`);
    h.say(`panel ${name}`, `panel ${JSON.stringify(s.popup)}, message ${JSON.stringify(s.toast)}${s.coach ? `, tip ${JSON.stringify(s.coach)}` : ''}`);
    await h.evaluate(p, LEAVE);
    await viewport(b, p);
  }
  const p = 'w70wide.html';
  await viewport(b, 'w70phone.html');
  await watch(p);
  const openPanel = async () => { await h.evaluate(p, HOVER, 'Hause'); await shown(p, (x) => x.popup, 'no popup'); await h.evaluate(p, KEY, 'Enter'); return shown(p, (x) => x.pinned && x.more !== null, 'no panel with "More"'); };
  let s = await openPanel();
  assert.equal(s.more, 'false', 'closed at first');
  await h.evaluate(p, () => { document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.panel-more-toggle').click(); return 1; });
  await shown(p, (x) => x.more === 'true', '"More" did not open');
  await h.shot(p, 'panel-more-open');
  await h.evaluate(p, LEAVE);
  await sleep(500);
  await h.open(`${site.origin}/${p}`);
  await watch(p);
  s = await openPanel();
  assert.equal(s.more, 'true', '"More" was not remembered');
  await merge('dictionaries', { moreOpen: false });
  h.say('panel more', 'closed at first; opened, it stays open on the next page');
}

async function touch() {
  const p = 'w70phone.html';
  await h.open(`${site.origin}/${p}`);
  await viewport(b, p, { width: 360, height: 740, touch: true });
  await watch(p);
  const tap = async (text, ms) => touchAt(p, [await middle(p, text)], ms);
  await tap('Hause', 60);
  let s = await shown(p, (x) => x.popup, 'a tap opened nothing');
  await sleep(700); // the made-up mouse events of a tap would have pinned it by now
  s = await screen(p);
  assert.ok(s.popup && s.popup.bottom - s.popup.top > 80 && s.popup.bottom <= s.view.h, `the glance fits ${JSON.stringify(s)}`);
  assert.ok(s.popup && !s.pinned, `a tap is a glance ${JSON.stringify(s)}`);
  await h.shot(p, 'touch-glance');
  await tap('Hause', 60);
  await shown(p, (x) => !x.popup, 'a second tap did not put it away');
  await tap('jeden', 650);
  s = await shown(p, (x) => x.pinned && x.buttons.length > 2, 'a long press opened no panel');
  await sleep(500);
  s = await screen(p);
  await h.shot(p, 'touch-panel');
  assert.ok(s.popup.left >= 0 && s.popup.right <= s.view.w && !s.wide, `the panel fits the phone ${JSON.stringify(s)}`);
  assert.ok(!overlap(s.popup, s.line), `the panel leaves the line free to tap ${JSON.stringify(s)}`);
  assert.ok(s.foot.bottom <= s.view.h, `the buttons are on the screen ${JSON.stringify(s)}`);
  h.say('touch video', `glance, then the panel with ${s.buttons.join(', ')}`);
  await tap('bleibe', 60);
  s = await shown(p, (x) => x.pinned && /jeden Fall bleibe/.test(x.word), 'no phrase');
  await h.shot(p, 'touch-phrase');
  h.say('touch phrase', s.word);
  await h.evaluate(p, () => { [...document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.panel-action')].at(-1).click(); return 1; });
  await shown(p, (x) => !x.popup, 'Close did not close');
  // Dragging on after a long press picks the phrase too.
  const [from, to] = [await middle(p, 'bleibe'), await middle(p, 'Hause')];
  await touchAt(p, [from, [(from[0] + to[0]) / 2, to[1]], to], 650);
  s = await shown(p, (x) => x.pinned && /bleibe ich zu Hause/.test(x.word), 'dragging picked no phrase');
  h.say('touch drag', s.word);
  await touchAt(p, [[180, 420]], 60); // between the picture and the panel
  await shown(p, (x) => !x.popup, 'a tap elsewhere did not put it away');

  // An ordinary page: the paragraph under the video.
  const LOOKUP = () => { const popup = document.querySelector('[data-mitaii="lookup"]')?.shadowRoot?.querySelector('.popup.open'); return popup ? { word: popup.querySelector('.headword')?.textContent, pinned: popup.classList.contains('pinned'), buttons: [...popup.querySelectorAll('.panel-action')].map((e) => e.textContent) } : { none: true }; };
  const PLACE = (id) => { const el = document.getElementById(id); el.scrollIntoView({ block: 'center' }); const r = document.createRange(); const n = el.firstChild; const i = n.data.search(/Katze|Hund/); r.setStart(n, i); r.setEnd(n, i + 4); const x = r.getBoundingClientRect(); return { at: [Math.round(x.left + x.width / 2), Math.round(x.top + x.height / 2)] }; };
  const word = (await h.evaluate(p, PLACE, 'text')).at;
  const look = (check, what) => h.until(async () => { const s = await h.evaluate(p, LOOKUP); return check(s) ? s : { error: JSON.stringify(s) }; }, what, 15);
  await touchAt(p, [word], 60);
  await look((x) => /Katze/.test(x.word ?? '') && !x.pinned, 'a tap on a page opened no glance');
  await h.shot(p, 'touch-page-glance');
  await touchAt(p, [word], 60);
  await look((x) => x.none, 'a second tap on the page did not put it away');
  await touchAt(p, [word], 650);
  const page = await look((x) => x.pinned && x.buttons.length > 1, 'a long press on a page opened no panel');
  await h.shot(p, 'touch-page-panel');
  // The panel lies over the link on a screen this small: a tap beside the text puts it away, then the link is a link.
  await touchAt(p, [[352, 700]], 60);
  await look((x) => x.none, 'a tap beside the text did not put the panel away');
  const link = (await h.evaluate(p, PLACE, 'link')).at;
  await touchAt(p, [link], 60);
  await sleep(1200);
  await look((x) => x.none, 'a tap on a link opened a word');
  h.say('touch page', `${page.word}: ${page.buttons.join(', ')}; a link stays a link`);
  await viewport(b, p);

  // The reader.
  const origin = await h.extensionOrigin();
  const R = '/reader.html';
  await h.open(`${origin}${R}`);
  await viewport(b, R, { width: 360, height: 740, touch: true });
  await h.until(() => h.evaluate(R, () => (document.querySelector('textarea') ? 1 : null)), 'the reader did not draw');
  await h.evaluate(R, (text) => { const a = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(a, text); a.dispatchEvent(new Event('input', { bubbles: true })); return 1; }, 'Am Morgen sitzt die Katze auf dem Dach. Der Hund schläft noch im Garten.\n\nSpäter kommt der Briefträger und bringt einen Brief.');
  await sleep(300);
  await h.evaluate(R, CLICK, ['^Read this text$']);
  await h.until(() => h.evaluate(R, () => (document.querySelectorAll('.reader-content span.w').length > 5 ? 1 : null)), 'the reader did not show the text', 40);
  await sleep(600);
  const READER = () => { const popup = document.querySelector('[data-mitaii="reader-popup"]')?.shadowRoot?.querySelector('.popup.open'); return popup ? { word: popup.querySelector('.headword')?.textContent, pinned: popup.classList.contains('pinned'), buttons: [...popup.querySelectorAll('.panel-action')].map((e) => e.textContent) } : { none: true }; };
  const inReader = (check, what) => h.until(async () => { const s = await h.evaluate(R, READER); return check(s) ? s : { error: JSON.stringify(s) }; }, what, 15);
  const katze = await middle(R, 'Katze', '.reader-content span.w');
  await touchAt(R, [katze], 60);
  await inReader((x) => x.word === 'Katze' && !x.pinned, 'a tap in the reader opened no glance');
  await h.shot(R, 'touch-reader-glance');
  await touchAt(R, [katze], 60); // away again: its card lies over the next line
  await inReader((x) => x.none, 'a second tap in the reader did not put it away');
  await touchAt(R, [await middle(R, 'Hund', '.reader-content span.w')], 650);
  const held = await inReader((x) => x.word === 'Hund' && x.pinned && x.buttons.length > 2, 'a long press in the reader opened no panel');
  await sleep(400);
  await h.shot(R, 'touch-reader-panel');
  h.say('touch reader', `${held.word}: ${held.buttons.join(', ')}`);
  await viewport(b, R);
}

async function manga() {
  // UX-06 on a manga page: the words lie invisibly over the lettering.
  const M = '/manga.html';
  const origin = await h.extensionOrigin();
  await h.open(`${origin}${M}`);
  await h.until(() => h.evaluate(M, () => document.querySelector('input[type="file"]') && 1), 'the manga library did not draw');
  const id = await importMangaVolume(h, M);
  await h.open(`${origin}${M}?v=${encodeURIComponent(id)}&p=1`);
  await viewport(b, M, { width: 360, height: 740, touch: true });
  await h.until(() => h.evaluate(M, () => (document.querySelectorAll('.mpage .mblock .w').length > 3 ? 1 : null)), 'no words on the manga page', 60);
  await sleep(800);
  const place = () => h.evaluate(M, () => { const words = [...document.querySelectorAll('.mpage .mblock .w')].filter((w) => { const r = w.getBoundingClientRect(); return r.width > 4 && r.height > 4 && r.top > 60 && r.bottom < innerHeight - 60 && w.textContent.length > 1; }); const r = words[0]?.getBoundingClientRect(); return r ? { at: [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)], text: words[0].textContent } : { error: 'no word in sight' }; });
  const POPUP = () => { const popup = [...document.querySelectorAll('[data-mitaii]')].map((e) => e.shadowRoot?.querySelector('.popup.open')).find(Boolean); return popup ? { word: popup.querySelector('.headword')?.textContent, pinned: popup.classList.contains('pinned'), buttons: [...popup.querySelectorAll('.panel-action')].map((e) => e.textContent) } : { none: true }; };
  const look = (check, what) => h.until(async () => { const s = await h.evaluate(M, POPUP); return check(s) ? s : { error: JSON.stringify(s) }; }, what, 15);
  const word = await h.until(place, 'no word to tap');
  await touchAt(M, [word.at], 60);
  await look((x) => x.word && !x.pinned, 'a tap on manga opened no glance');
  await h.shot(M, 'touch-manga-glance');
  await touchAt(M, [word.at], 60);
  await look((x) => x.none, 'a second tap did not put it away');
  await touchAt(M, [(await place()).at], 650);
  const held = await look((x) => x.pinned && x.buttons.length > 2, 'a long press on manga opened no panel');
  await sleep(400);
  await h.shot(M, 'touch-manga-panel');
  h.say('touch manga', `${held.word}: ${held.buttons.join(', ')}`);
  await viewport(b, M);
}

async function language() {
  // UX-13: values for one language only; UX-12: the bundled font, in a page that is not ours.
  const p = 'w70wide.html';
  await merge('watching', { line: { ...((await read('watching'))?.line ?? {}), font: 'system' }, hoverDelayMs: 150, languages: { de: { font: 'easyRead', size: 1.5, hoverDelayMs: 900 }, ja: { font: 'serif', size: 2 } } });
  await h.open(`${site.origin}/${p}`);
  await viewport(b, p, { width: 1280, height: 720 });
  await watch(p);
  const LOOK = () => { const host = document.querySelector('[data-mitaii="overlay"]'); const line = host.shadowRoot.querySelector('.line:not(.other)'); const s = getComputedStyle(line); return { family: s.fontFamily, size: parseFloat(s.fontSize), faces: [...document.fonts].filter((f) => f.family.includes('mitaii Easy Read') && f.status === 'loaded').length }; };
  const own = await h.until(async () => { const x = await h.evaluate(p, LOOK); return /mitaii Easy Read/.test(x.family) && x.faces === 2 ? x : { error: JSON.stringify(x) }; }, 'the font for German is not used, or not loaded');
  // Width tells whether the letters are really drawn with it.
  const drawn = await h.evaluate(p, () => { const c = document.createElement('canvas').getContext('2d'); const w = (f) => { c.font = `40px ${f}`; return c.measureText('Illegible 1Il0O').width; }; return { easy: w('"mitaii Easy Read"'), other: w('"no such font"') }; });
  assert.notEqual(Math.round(drawn.easy), Math.round(drawn.other), 'the letters are not drawn with the bundled font');
  await h.shot(p, 'language-german-font');
  const t0 = Date.now();
  await h.evaluate(p, HOVER, 'Hause');
  await shown(p, (x) => x.popup, 'no popup with the longer wait');
  const waited = Date.now() - t0;
  assert.ok(waited >= 850, `the word opened after ${waited} ms, not 900`);
  await h.evaluate(p, LEAVE);
  await merge('watching', { languages: { ja: { font: 'serif', size: 2 } } });
  const same = await h.until(async () => { const x = await h.evaluate(p, LOOK); return /mitaii Easy Read/.test(x.family) ? { error: JSON.stringify(x) } : x; }, 'without its own values German did not go back');
  assert.ok(Math.abs(own.size / same.size - 1.5) < 0.05, `size for German ${own.size} against ${same.size}`);
  await merge('watching', { languages: {} });
  // The settings page writes the same values.
  const origin = await h.extensionOrigin();
  const O = '/options.html';
  await h.open(`${origin}${O}#general`);
  await h.until(() => h.evaluate(O, () => (document.querySelector('.per-language [data-slot="select-trigger"]') ? 1 : null)), 'no choice of language in Settings', 30);
  await h.evaluate(O, async () => {
    const trigger = document.querySelector('.per-language [data-slot="select-trigger"]');
    if (trigger.textContent.includes('German')) return 1;
    trigger.click();
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const item = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.trim() === 'German');
      if (item) { item.click(); return 1; }
    }
    throw new Error('German is not in the list');
  });
  const row = await h.until(() => h.evaluate(O, () => { const el = document.querySelector('.font-sample'); if (!el) return null; el.scrollIntoView({ block: 'center' }); return { lang: el.lang, family: getComputedStyle(el).fontFamily }; }), 'no sample of the language\'s font in Settings');
  assert.equal(row.lang, 'de');
  await sleep(300);
  await h.shot(O, 'language-settings');
  const beside = await h.evaluate(O, () => document.querySelector('.font-name').closest('[data-slot="field"]').querySelector('[data-slot="field-description"]').getBoundingClientRect().width);
  assert.ok(beside > 220, `the font's description has only ${beside} px`);
  h.say('language', `German alone: ${own.size} px against ${same.size} px, bundled font drawn (${drawn.easy} against ${drawn.other}), a word opens after ${waited} ms`);
}

async function pace() {
  // SUB-19: only the fast line plays slower, and the speed comes back after it. SUB-09: a line of known words hides.
  const p = 'w70pace.html';
  await merge('subtitleTools', { slowDense: true, hideKnown: false });
  await h.open(`${site.origin}/${p}`);
  await viewport(b, p, { width: 1280, height: 720 });
  await watch(p);
  const RATES = async () => {
    const v = document.querySelector('video');
    v.muted = true;
    v.currentTime = 13;
    await v.play();
    const seen = {};
    while (v.currentTime < 21.6) { const at = v.currentTime; const k = at < 13.9 ? 'before' : at > 14.6 && at < 15.7 ? 'fast' : at > 17 && at < 19.7 ? 'after' : at > 20.8 ? 'dense' : ''; if (k) seen[k] = v.playbackRate; await new Promise((r) => setTimeout(r, 100)); }
    v.pause();
    return seen;
  };
  const rates = await h.evaluate(p, RATES);
  assert.equal(rates.before, 1, JSON.stringify(rates));
  assert.ok(rates.fast >= 0.84 && rates.fast <= 0.9, `the fast line plays at ${JSON.stringify(rates)}`);
  assert.equal(rates.after, 1, JSON.stringify(rates));
  assert.equal(rates.dense, 0.88, `the line full of new words ${JSON.stringify(rates)}`);
  await merge('subtitleTools', { slowDense: false });
  const off = await h.evaluate(p, RATES);
  assert.ok(off.fast === 1 && off.dense === 1, `switched off, still slower ${JSON.stringify(off)}`);
  h.say('pace', `fast and full of new words ${rates.fast}, only full of new words ${rates.dense}, between them 1; off: 1`);

  const [tokens] = (await h.message({ type: 'analyze', lang: 'de', lines: [LINES[1]] })).lines;
  const now = Date.now();
  for (const key of new Set(tokens.filter((t) => t.isWord && t.itemKey).map((t) => t.itemKey))) await h.message({ type: 'knowledge:testEvents', lang: 'de', key, events: [{ type: 'mark', at: now - 9e8, state: 'known' }, ...[8, 7, 6, 5, 4].map((d) => ({ type: 'earReview', at: now - d * 1e8, passed: true }))] });
  const HIDDEN = () => { const l = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line:not(.other)'); return { masked: l.classList.contains('masked'), text: l.textContent }; };
  await watch(p, 1);
  assert.equal((await h.evaluate(p, HIDDEN)).masked, false, 'off by default: nothing hides');
  await merge('subtitleTools', { hideKnown: true });
  await h.open(`${site.origin}/${p}`);
  await watch(p, 0);
  assert.equal((await h.evaluate(p, HIDDEN)).masked, false, 'a line with unknown words stays');
  await sleep(1200); // the figures of the next lines are asked for ahead
  await h.evaluate(p, SEEK, START(1) + 1);
  await h.until(async () => { const x = await h.evaluate(p, HIDDEN); return x.masked && x.text.includes('Wetter') ? 1 : { error: JSON.stringify(x) }; }, 'the known line did not hide');
  await sleep(300);
  await h.shot(p, 'hide-known');
  await h.evaluate(p, KEY, 'q');
  await h.until(async () => ((await h.evaluate(p, HIDDEN)).masked ? null : 1), 'Q did not show the line');
  await merge('subtitleTools', { hideKnown: false });
  h.say('hide', `“${LINES[1]}” hid with its words known by ear; Q shows it`);
}

async function screens() {
  // PLAT-14: the site's fullscreen, a theatre mode, and the small window on top.
  const p = 'w70theatre.html';
  await h.open(`${site.origin}/${p}`);
  await viewport(b, p, { width: 1280, height: 720 });
  await watch(p);
  const FIT = () => { const v = document.querySelector('video').getBoundingClientRect(); const l = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line:not(.other)').getBoundingClientRect(); return { width: Math.round(v.width), inside: l.width > 0 && l.left >= v.left - 1 && l.right <= v.right + 1 && l.top >= v.top - 1 && l.bottom <= v.bottom + 1, middle: Math.round(l.left + l.width / 2 - v.left - v.width / 2) }; };
  const fits = (width, what) => h.until(async () => { const x = await h.evaluate(p, FIT); return x.inside && Math.abs(x.middle) < 4 && (!width || x.width === width) ? x : { error: JSON.stringify(x) }; }, `${what}: the line is not on the picture`, 15);
  const normal = await fits(0, 'as it is');
  await h.evaluate(p, () => { document.body.classList.toggle('theatre'); return 1; });
  const theatre = await fits(0, 'theatre');
  assert.ok(theatre.width > normal.width * 1.3, 'the picture did not grow');
  await h.evaluate(p, () => { document.body.classList.toggle('theatre'); return 1; });
  await fits(normal.width, 'back from theatre');
  h.say('screens theatre', `the line follows from ${normal.width} to ${theatre.width} px and back`);

  const small = () => h.evaluate(p, () => { const w = window.documentPictureInPicture?.window; const video = w?.document.querySelector('video'); const r = w?.document.querySelector('[data-mitaii="overlay"]')?.shadowRoot; const line = r?.querySelector('.line:not(.other)'); return { possible: 'documentPictureInPicture' in window, open: Boolean(w), video: Boolean(video), playing: video ? !video.paused : null, line: line?.textContent ?? '', width: w?.innerWidth ?? 0, popup: r?.querySelector('.popup.open .headword')?.textContent ?? '', message: document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.message:not([hidden])')?.textContent ?? '', place: Boolean(document.querySelector('[data-mitaii="place"]')) }; });
  await press(b, p, 'KeyO', { shift: true });
  if (!(await small()).possible) {
    const s = await h.until(async () => { const x = await small(); return /small window/.test(x.message) ? x : { error: JSON.stringify(x) }; }, 'nothing said that this browser has no such window', 8);
    return h.say('screens small window', `not in this browser, said so: “${s.message}”`);
  }
  let s = await h.until(async () => { const x = await small(); return x.open && x.video && x.line ? x : { error: JSON.stringify(x) }; }, 'the small window did not open with the video and the line', 15);
  // A key pressed in the small window works as in the page: the next line.
  const inSmall = (key) => h.evaluate(p, (key) => { const w = window.documentPictureInPicture.window; w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true })); return 1; }, key);
  const before = s.line;
  await inSmall('d');
  s = await h.until(async () => { const x = await small(); return x.line && x.line !== before ? x : { error: JSON.stringify(x) }; }, 'D in the small window did not go to the next line', 10);
  await h.evaluate(p, () => { const w = window.documentPictureInPicture.window; const r = w.document.querySelector('[data-mitaii="overlay"]').shadowRoot; r.querySelector('.stack').dispatchEvent(new w.MouseEvent('mouseenter')); r.querySelectorAll('.line .word')[1].dispatchEvent(new w.MouseEvent('mouseover', { bubbles: true })); return 1; });
  s = await h.until(async () => { const x = await small(); return x.popup ? x : { error: JSON.stringify(x) }; }, 'no word opens in the small window', 10);
  const box = await h.evaluate(p, () => { const w = window.documentPictureInPicture.window; const r = w.document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup.open').getBoundingClientRect(); return { left: r.left, top: r.top, right: w.innerWidth - r.right, bottom: w.innerHeight - r.bottom }; });
  assert.ok(Object.values(box).every((d) => d >= -1), `the word sticks out of the small window ${JSON.stringify(box)}`);
  await h.evaluate(p, () => { window.documentPictureInPicture.window.close(); return 1; });
  const back = await h.until(async () => { const x = await small(); const home = await h.evaluate(p, FIT).catch((e) => ({ error: e.message })); return !x.open && !x.place && home.inside ? home : { error: JSON.stringify({ x, home }) }; }, 'the video did not come back', 15);
  h.say('screens small window', `${s.width} px wide, “${s.popup}” opened in it, D works, closing it puts the video back (${back.width} px)`);
}

async function access() {
  // PLAT-20: YouTube's access switched off in the browser's own settings.
  const state = () => h.inExtension(async () => { const api = globalThis.browser ?? chrome; return { has: await api.permissions.contains({ origins: ['*://*.youtube.com/*'] }), popup: await api.action.getPopup({}), badge: await api.action.getBadgeText({}) }; });
  const until = (check, what) => h.until(async () => { const s = await state(); return check(s) ? s : { error: JSON.stringify(s) }; }, what, 15);
  await until((s) => s.has && /popup\.html$/.test(s.popup), 'at first the popup opens');
  const id = new URL(await h.extensionOrigin()).host;
  let site; // Chromium's own switch: chrome://extensions, "Site access"
  if (chromium) {
    site = await b.browser.newPage();
    await site.goto('chrome://extensions/');
    await site.evaluate((id) => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, hostAccess: 'ON_CLICK' }), id);
  } else await h.inExtension(async () => { await browser.permissions.remove({ origins: ['*://*.youtube.com/*'] }); return 1; });
  await until((s) => !s.has && /access\.html$/.test(s.popup) && s.badge === '!', 'nothing noticed that the access is gone');
  const A = '/access.html';
  const origin = await h.extensionOrigin();
  await h.open(`${origin}${A}`);
  const said = await h.until(() => h.evaluate(A, () => { const li = document.querySelector('li'); const all = [...document.querySelectorAll('[data-slot="button"]')].map((x) => x.textContent); return li && all.length === 2 ? { site: li.textContent, all } : null; }), 'the page does not ask');
  assert.equal(said.site, 'youtube.com');
  await h.shot(A, 'access');
  if (chromium) await site.evaluate((id) => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, hostAccess: 'ON_ALL_SITES' }), id);
  else {
    // The browser's own question cannot be clicked here; Firefox can be told to answer it with yes.
    await firefoxChrome(b.rdp, `Services.prefs.setBoolPref('extensions.webextOptionalPermissionPrompts', false); return 1;`);
    await h.evaluate(A, () => { document.querySelector('[data-slot="button"]').focus(); return 1; });
    await press(b, A, 'Enter');
  }
  await until((s) => s.has && /popup\.html$/.test(s.popup) && s.badge !== '!', 'the access is back, the popup is not');
  h.say('access', `${said.site}: “${said.all.join('”, “')}”; ${chromium ? 'given back in the browser’s settings (its question cannot be clicked here)' : 'one press gave it back'}`);
  // "Leave it off" is remembered.
  if (chromium) await site.evaluate((id) => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, hostAccess: 'ON_CLICK' }), id);
  else await h.inExtension(async () => { await browser.permissions.remove({ origins: ['*://*.youtube.com/*'] }); return 1; });
  await until((s) => /access\.html$/.test(s.popup), 'the second time it was not noticed');
  await h.open(`${origin}${A}`);
  await h.until(() => h.evaluate(A, CLICK, ['^Leave it off$']), 'no "Leave it off"');
  await until((s) => !s.has && /popup\.html$/.test(s.popup) && s.badge !== '!', '"Leave it off" was not kept');
  if (chromium) { await site.evaluate((id) => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, hostAccess: 'ON_ALL_SITES' }), id); await site.close(); }
  h.say('access left off', 'the popup is back and stays');
}

const PAGES = [
  ['/popup.html', 'popup'], ...['general', 'level', 'review', 'mining', 'dictionaries', 'picture', 'ai', 'data', 'about'].map((s) => [`/options.html#${s}`, `settings-${s}`]),
  ['/onboarding.html', 'welcome'], ['/reader.html', 'reader'], ['/dictionary.html?lang=de&q=Hund', 'dictionary'], ['/player.html', 'video'], ['/library.html', 'library'], ['/library.html#search=Hund', 'library-search'], ['/library.html#drills', 'library-drills'],
  ['/manga.html', 'manga'], ['/cards.html', 'cards'], ['/cards.html#memory', 'cards-memory'], ['/progress.html', 'progress'], ['/review.html', 'review'], ['/subtitles.html', 'subtitles'], ['/episode.html', 'episode'], ['/write.html', 'write'],
  ['/character.html?lang=ja&c=%E7%94%9F', 'character'], ['/report.html', 'report'], ['/moment.html', 'moment'],
];
async function pages() {
  const origin = await h.extensionOrigin();
  const bad = [];
  for (const [width, height, ui, theme] of [[360, 740, 'en', 'light'], [360, 740, 'de', 'dark'], [1280, 800, 'en', 'dark'], [1280, 800, 'de', 'light']]) {
    await store({ interfaceLanguage: ui });
    for (const [at, name] of PAGES) {
      const part = at.replace(/#.*/, '');
      await h.open(`${origin}${at}`);
      await viewport(b, part, { width, height, touch: width < 500 });
      if (chromium) await (await b.browser.pages()).find((x) => x.url().includes(part)).emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
      await h.until(() => h.evaluate(part, () => (document.querySelector('[data-slot], main, h1') ? 1 : null)), `${name} did not draw`);
      await sleep(700);
      const found = await h.evaluate(part, CRAMPED);
      if (found.length) bad.push(`${name} ${width} ${ui}: ${found.join('; ')}`);
      await h.shot(part, `page-${width}-${ui}-${theme}-${name}`);
    }
    h.say(`pages ${width} px, ${ui}, ${chromium ? theme : 'light'}`, `${PAGES.length} pages`);
  }
  await store({ interfaceLanguage: 'en' });
  await viewport(b, '/moment.html');
  for (const line of bad) h.note(line);
  assert.equal(bad.length, 0, `${bad.length} page(s) are cramped or cut`);
}

// `screens` and `access` press real keys: after made-up touches Firefox's window no longer takes them, so they come first.
const STEPS = { screens, access, panel, touch, manga, language, pace, pages };
try {
  await h.extensionOrigin();
  await h.closeWelcome();
  await store({ interfaceLanguage: 'en' });
  await merge('settings', { targetLang: 'de' });
  const failed = [];
  for (const [name, run] of Object.entries(STEPS)) {
    if (!h.wants(name)) continue;
    h.step = name;
    try {
      await run();
    } catch (e) {
      failed.push(name);
      console.error(`✗ ${h.step} (${name}): ${process.env.E2E_DEBUG ? e.stack : e.message}`);
    }
  }
  if (lost) h.note(`touches the browser lost and the check sent again: ${lost}`);
  if (failed.length) throw new Error(`failed: ${failed.join(', ')}`);
  console.log(`\nAll comfort checks passed in ${b.version}.`);
} catch (e) {
  console.error(`\n✗ ${e.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
