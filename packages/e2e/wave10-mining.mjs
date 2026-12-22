// Wave 10, W51: mining and Anki, in a real browser on the local video site.
//
// - mine (MINE-08, MINE-09, MINE-20): a word mined while its line plays keeps the lines before and after
//   as text, their sound, and a short WebM clip with the line (or the reason there is none);
// - saved (SUB-78): B saves the line while it plays; its picture and sound are kept and shown on the cards
//   page; a card made from it later takes them, and the saved line's own copy goes;
// - episode (MINE-13, MINE-14, MINE-18, MINE-22): the video watched to its end shows the end card, whose
//   “Words to learn from this video” opens the after-watching page: words ranked with why and their best
//   scene, cards for the lookups made by themselves (the switch is on) with Undo, three lines ticked and made
//   into cards in one go (a line with a stored moment gets it, the others are text only and flagged);
// - anki (MINE-21, ONB-06): Settings → Cards and Anki connects to a fake AnkiConnect on 127.0.0.1:8765
//   (it checks the extension's Origin as the add-on does), chooses deck and note type, sends the cards
//   with their pictures and sounds, then reads a deck's words as known and learning;
// - a11y: axe-core on the after-watching page and on Settings → Cards and Anki.
//
//   TMPDIR=… node wave10-mining.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only a,b] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setUp, sleep } from './lib/harness.mjs';
import { moveMouse } from './lib/mouse.mjs';
import { firefoxChrome } from './lib/keys.mjs';

// The local site moves to 8764: AnkiConnect's own port (8765) is the fake AnkiConnect's.
const h = await setUp('wave10-mining.mjs', { sitePort: 8764 });
const { b, site } = h;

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
// Lines start at 1 s, 5 s, 9 s… and last 3.5 s each; the video (60 s) ends 20 s after the last line.
const stamp = (ms) => `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const start = (i) => 1000 + i * 4000;
const LINES = [
  'Guten Morgen, wie geht es dir heute?',
  'Ich habe heute leider keine Zeit für einen Kaffee.',
  'Der Hund schläft noch im Garten hinter dem Haus.',
  'Wir müssen jetzt wirklich nach Hause gehen.',
  'Kannst du mir bitte das Buch geben?',
  'Das Wetter ist schön, aber kalt.',
  'Sie trinkt jeden Morgen einen Kaffee.',
  'Die Kinder spielen draußen im Garten.',
  'Er wohnt seit zwei Jahren in Berlin.',
  'Morgen fahren wir mit dem Zug nach München.',
];
fs.writeFileSync(path.join(site.dir, 'w10m.vtt'), 'WEBVTT\n\n' + LINES.map((text, i) => `${stamp(start(i))} --> ${stamp(start(i) + 3500)}\n${text}\n`).join('\n'));
// Not muted: the tapped sound (and the clip's) comes from the element; the browser itself is muted.
fs.writeFileSync(path.join(site.dir, 'w10m.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Mining episode</title><style>body{margin:0;background:#111} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body><video id="v" src="video.mp4" controls playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="w10m.vtt" default></video></body></html>`);
const PAGE = 'w10m.html';

// ------------------------------------------------------------------ a fake AnkiConnect
// Speaks version 6 as the add-on does; an Origin other than an extension's (or none) gets 403, as with
// the add-on's default `webCorsOriginList`.
const anki = { calls: [], notes: [], media: new Map(), origins: new Set() };
const FIELDS = { 'mitaii Deutsch': ['Wort', 'Satz', 'Bedeutung', 'Bild', 'Ton', 'Quelle'], Basic: ['Front', 'Back'] };
const DECK_CARDS = [
  { cardId: 11, word: 'Hund', interval: 40, type: 2, queue: 2 },
  { cardId: 12, word: 'Kaffee', interval: 4, type: 2, queue: 2 },
  { cardId: 13, word: 'Garten', interval: 0, type: 0, queue: 0 },
];
const ankiServer = http.createServer((req, res) => {
  const origin = req.headers.origin ?? '';
  anki.origins.add(origin || '(none)');
  const allowed = /^(chrome-extension|moz-extension):\/\//.test(origin) || !origin;
  const cors = allowed && origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST' } : {};
  if (req.method === 'OPTIONS') return res.writeHead(allowed ? 200 : 403, cors).end();
  if (!allowed || req.method !== 'POST') return res.writeHead(403).end();
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const reply = (result, error = null) => res.writeHead(200, { 'Content-Type': 'application/json', ...cors }).end(JSON.stringify({ result, error }));
    let call;
    try { call = JSON.parse(body); } catch { return reply(null, 'bad json'); }
    anki.calls.push(call.action);
    if (call.version !== 6) return reply(null, 'unsupported version');
    const p = call.params ?? {};
    switch (call.action) {
      case 'version': return reply(6);
      case 'requestPermission': return reply({ permission: 'granted', requireApikey: false, version: 6 });
      case 'deckNames': return reply(['Default', 'Deutsch::Wörter', 'Mining']);
      case 'modelNames': return reply(Object.keys(FIELDS));
      case 'modelFieldNames': return FIELDS[p.modelName] ? reply(FIELDS[p.modelName]) : reply(null, `model was not found: ${p.modelName}`);
      case 'storeMediaFile': anki.media.set(p.filename, p.data.length); return reply(p.filename);
      case 'addNote': {
        const first = Object.values(p.note.fields)[0];
        if (!p.note.options?.allowDuplicate && anki.notes.some((n) => Object.values(n.fields)[0] === first)) return reply(null, 'cannot create note because it is a duplicate');
        anki.notes.push(p.note);
        return reply(1700000000000 + anki.notes.length);
      }
      case 'findCards': return reply(/Deutsch::Wörter/.test(p.query) ? DECK_CARDS.map((c) => c.cardId) : []);
      case 'cardsInfo': return reply(DECK_CARDS.filter((c) => p.cards.includes(c.cardId)).map((c) => ({ cardId: c.cardId, note: c.cardId, deckName: 'Deutsch::Wörter', modelName: 'Basic', fields: { Front: { value: c.word, order: 0 }, Back: { value: '…', order: 1 } }, interval: c.interval, type: c.type, queue: c.queue })));
      default: return reply(null, `unsupported action: ${call.action}`);
    }
  });
});
await new Promise((ok, fail) => { ankiServer.once('error', fail); ankiServer.listen(8765, '127.0.0.1', ok); });

// ------------------------------------------------------------------ helpers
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
    message: r?.querySelector('.message:not([hidden])')?.textContent ?? '',
    toast: r?.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '',
    popup: !!popup && popup.classList.contains('open'),
    classes: line ? [...line.classList] : [],
  };
};
const state = () => h.evaluate(PAGE, STATE);
const until = (check, what, seconds = 15) => h.until(async () => { const s = await state(); return check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
const seek = (s, play, rate = 1) => h.evaluate(PAGE, async ([s, play, rate]) => {
  const v = document.querySelector('video');
  v.playbackRate = rate;
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return v.paused ? 'paused' : 'playing';
}, [s, play, rate]);
const play = () => h.evaluate(PAGE, async () => { await document.querySelector('video').play().catch(() => {}); return 1; });
const key = (k, extra = {}) => h.evaluate(PAGE, ([k, extra]) => {
  const code = /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...extra }));
  return 1;
}, [k, extra]);
/** Clicks a word of the line (a lookup). */
const clickWord = (text) => h.evaluate(PAGE, (text) => {
  const word = [...document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.line .word')].find((w) => w.textContent === text);
  if (!word) throw new Error(`no word ${text}`);
  word.click();
  return 1;
}, text);
const storage = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
/** A media record, its files summarised (they cannot cross to the test). */
const mediaOf = (id) => h.inExtension(async (id) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const row = await new Promise((res, rej) => { const r = db.transaction('media').objectStore('media').get(id); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    if (!row) return null;
    return { frame: row.frame instanceof Blob ? row.frame.size : row.data ? row.data.length : 0, audio: row.audio ? row.audio.data.length : 0, around: row.aroundAudio ? { bytes: row.aroundAudio.data.length, ms: row.aroundAudio.durationMs } : null, clip: row.clip instanceof Blob ? { bytes: row.clip.size, type: row.clip.type, lineStartMs: row.clipLineStartMs, ms: row.clipDurationMs } : null };
  } finally { db.close(); }
}, id);
/** Page-side: whether a clip plays (its first frame decodes) and how long it is. */
const CLIP_PLAYS = async (sceneId) => {
  const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
  const row = await new Promise((res) => { const r = db.transaction('media').objectStore('media').get(sceneId); r.onsuccess = () => res(r.result); });
  db.close();
  const v = document.createElement('video');
  v.muted = true;
  v.src = URL.createObjectURL(row.clip);
  const ok = await new Promise((res) => { v.onloadeddata = () => res(true); v.onerror = () => res(false); setTimeout(() => res(false), 8000); });
  return { ok, width: v.videoWidth, height: v.videoHeight };
};
/** Page-side: clicks the ui-sdk control whose text or name matches. */
const PRESS = ([pattern, selector = '[data-slot="button"], button, [role="checkbox"], [data-slot="collapsible-trigger"]']) => {
  const re = new RegExp(pattern);
  const el = [...document.querySelectorAll(selector)].find((x) => re.test(x.getAttribute('aria-label') ?? '') || re.test(x.textContent));
  if (!el) throw new Error(`nothing matches /${pattern}/`);
  if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('data-disabled')) throw new Error(`/${pattern}/ is disabled`);
  el.click();
  return el.getAttribute('aria-label') ?? el.textContent;
};
/** Page-side: picks `option` in the select labelled `label`. */
const CHOOSE = async ([label, option]) => {
  const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => f.querySelector('[data-slot="field-label"]')?.textContent.trim() === label);
  if (!field) throw new Error(`no field ${label}`);
  const trigger = field.querySelector('[data-slot="select-trigger"]');
  trigger.click();
  let item;
  for (let i = 0; i < 20 && !item; i++) {
    await new Promise((r) => setTimeout(r, 100));
    item = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.trim() === option);
  }
  if (!item) throw new Error(`no option ${option} in ${label}`);
  item.click();
  await new Promise((r) => setTimeout(r, 300));
  return trigger.textContent;
};

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
async function axe(page, include) {
  if (!(await h.evaluate(page, () => typeof window.axe === 'object'))) await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
  return h.evaluate(page, async ([include, tags]) => {
    const r = await window.axe.run(include ? { include: [[include]] } : document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.flat().join(' » ')).slice(0, 3).join(', ')}`);
  }, [include, AXE_TAGS]);
}

const facts = {};
try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  // Lines around with their sound, clips, saved lines' media, and cards for lookups when the video ends.
  await storage({ capture: { aroundAudio: true, clip: true, momentMedia: true }, mining: { autoMineLookups: true, readerVoice: true, readerCover: true } });
  await h.open(`${site.origin}/${PAGE}`);
  await h.until(() => state().then((s) => (s.has ? s : null)), 'no overlay on the page');
  await moveMouse(b, PAGE, 5, 5);
  await seek(0.2, false);

  // ---------------------------------------------------------------- mine: lines around and a clip
  if (h.wants('mine')) {
    h.step = 'mine';
    // Played from before line 2 (the line before line 3), so the sound of the lines around and the clip
    // can hold them from their start; the word is opened and saved while line 3 plays, and line 4 (the
    // line after) plays to its end.
    // Two seconds of lead: on a busy machine the recorders need a moment to start.
    await seek(Math.max(0, start(1) / 1000 - 2), true);
    await until((s) => s.line === LINES[2] && s.t > start(2) / 1000 + 0.3, 'line 3 is not playing', 15);
    await clickWord('Garten');
    await until((s) => s.popup, 'the word did not open', 5);
    await key('e');
    const saved = await until((s) => /saved|gespeichert/i.test(s.toast), 'E did not save the word', 8);
    await key('Escape', { code: 'Escape' });
    await play();
    await until((s) => s.t > (start(3) + 3500) / 1000 + 1, 'the line after did not play to its end', 20);
    const card = await h.until(async () => {
      const c = (await h.records('cards')).find((x) => x.kind === 'word' && /garten/i.test(x.headword));
      const scene = c?.scenes[0];
      return scene?.hasAudio && (scene.hasClip || scene.clipMissing) && scene.hasAroundAudio ? c : { error: JSON.stringify(scene ?? 'no card') };
    }, 'the card did not get its sound, clip and lines around', 30);
    const scene = card.scenes[0];
    assert.deepEqual(scene.around, { before: LINES[1], after: LINES[3] }, `lines around: ${JSON.stringify(scene.around)}`);
    const media = await mediaOf(scene.id);
    assert.ok(media.audio > 0 && media.around?.bytes > 0, `media: ${JSON.stringify(media)}`);
    if (!scene.hasClip) throw new Error(`no clip: ${scene.clipMissing}`);
    assert.ok(media.clip.bytes > 10_000 && /webm/.test(media.clip.type), `clip: ${JSON.stringify(media.clip)}`);
    assert.ok(media.clip.lineStartMs >= 0 && media.clip.lineStartMs < 1500 && media.clip.ms > 3000, `clip timing: ${JSON.stringify(media.clip)}`);
    // The review page shows the clip and, behind a tap, the lines around.
    await h.open(`${origin}/review.html`);
    const plays = await h.evaluate('review.html', CLIP_PLAYS, scene.id);
    assert.ok(plays.ok && plays.width > 0 && plays.width <= 480, `the clip does not play: ${JSON.stringify(plays)}`);
    facts.mine = { toast: saved.toast, around: scene.around, media, clip: plays };
    h.say('mine', `“Garten” in “${scene.sentence}”: before “${scene.around.before.slice(0, 20)}…”, after “${scene.around.after.slice(0, 20)}…”; sound ${media.audio} B, lines-around sound ${media.around.ms} ms; clip ${media.clip.bytes} B ${media.clip.type} ${plays.width}×${plays.height}, ${media.clip.ms} ms, line at ${media.clip.lineStartMs} ms`);
    await h.open(`${site.origin}/${PAGE}`);
    await h.until(() => state().then((s) => (s.has ? s : null)), 'no overlay on the page again');
    await moveMouse(b, PAGE, 5, 5);
  }

  // ---------------------------------------------------------------- saved: B now, a card later
  if (h.wants('saved')) {
    h.step = 'saved';
    // From 1 s before the line: the sound is cut with 0.7 s of lead-in, which must have been heard.
    await seek(start(4) / 1000 - 1, true);
    await until((s) => s.line === LINES[4] && !s.paused && s.t > start(4) / 1000 + 0.2, 'line 5 is not playing', 10);
    await key('b');
    const marked = await until((s) => s.classes.includes('bookmarked'), 'B did not save the line', 5);
    assert.equal(marked.paused, false, 'saving the line paused the video');
    await until((s) => s.t > start(5) / 1000 + 1, 'the saved line did not play to its end', 15);
    await h.evaluate(PAGE, () => { document.querySelector('video').pause(); return 1; });
    const [bookmark] = await h.message({ type: 'overlay:bookmarks', lang: 'de' });
    assert.equal(bookmark.text, LINES[4]);
    assert.deepEqual(bookmark.around, { before: LINES[3], after: LINES[5] });
    const moment = await h.until(async () => { const m = (await h.message({ type: 'mining:moments', lang: 'de' }))[bookmark.id]; return m?.frame && m?.audio ? m : { error: JSON.stringify(m ?? null) }; }, 'the saved line kept no picture and sound', 20);
    await h.open(`${origin}/cards.html#saved`);
    const shown = await h.until(() => h.evaluate('cards.html', () => {
      const img = document.querySelector('.saved-moment img');
      const storage = document.querySelector('.saved-storage')?.textContent ?? '';
      return img?.complete && img.naturalWidth ? { width: img.naturalWidth, storage, play: [...document.querySelectorAll('.saved-moment [data-slot="button"]')].map((x) => x.getAttribute('aria-label') ?? x.textContent) } : null;
    }), 'the cards page does not show the saved line’s picture', 15);
    await h.shot('cards.html', 'saved-line');
    await h.evaluate('cards.html', PRESS, ['Make a card from a word of']);
    await h.until(() => h.evaluate('cards.html', PRESS, ['Save a card for “Buch”']), 'no word buttons for the saved line', 10);
    const card = await h.until(async () => {
      const c = (await h.records('cards')).find((x) => /buch/i.test(x.headword));
      return c?.scenes[0]?.hasFrame && c.scenes[0].hasAudio ? c : { error: JSON.stringify(c?.scenes[0] ?? 'no card') };
    }, 'the card from the saved line has no picture and sound', 15);
    assert.deepEqual(card.scenes[0].around, { before: LINES[3], after: LINES[5] });
    const after = await h.message({ type: 'mining:moments', lang: 'de' });
    assert.equal(after[bookmark.id], undefined, 'the saved line still keeps its own copy of the media');
    facts.saved = { moment, shown, card: card.headword };
    h.say('saved', `B kept “${bookmark.text}” playing; its picture and sound (${moment.bytes} B) shown on the cards page (${shown.width} px, “${shown.storage}”); the “Buch” card made later took them`);
    await h.open(`${site.origin}/${PAGE}`);
    await h.until(() => state().then((s) => (s.has ? s : null)), 'no overlay on the page again');
    await moveMouse(b, PAGE, 5, 5);
  }

  // ---------------------------------------------------------------- episode: end card → after watching → three lines in one go
  if (h.wants('episode')) {
    h.step = 'episode';
    // A word looked up and not mined: the switch makes its card when the video ends.
    await seek(start(8) / 1000 + 0.5, false);
    await until((s) => s.line === LINES[8] && s.words > 3, 'line 9 has no words', 10);
    await clickWord('Berlin');
    await until((s) => s.popup, 'the word did not open', 5);
    await key('Escape', { code: 'Escape' });
    await moveMouse(b, PAGE, 5, 5);
    // Watch it all at four times the speed and let it end.
    await seek(0, true, 4);
    const end = await h.until(() => h.evaluate(PAGE, () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const card = r.querySelector('.panel.endcard');
      const button = r.querySelector('.endcard-episode');
      return card && !card.hidden && button ? { text: card.innerText.replace(/\n+/g, ' | '), button: button.textContent, toast: r.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '' } : null;
    }), 'no end card with “Words to learn from this video”', 60);
    const toast = await h.until(() => state().then((s) => (/looked up/.test(s.toast) ? s.toast : null)), 'no note about the cards made for the lookups', 15).catch(() => '');
    await h.shot(PAGE, 'endcard');
    await h.evaluate(PAGE, () => { document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.endcard-episode').click(); return 1; });
    await h.until(async () => (await b.tabs()).find((u) => u.includes('/episode.html#')), 'the end card did not open the after-watching page');
    const words = await h.until(() => h.evaluate('episode.html', () => {
      const rows = [...document.querySelectorAll('.episode-words li')];
      const auto = document.querySelector('.episode-lookups')?.textContent ?? '';
      return rows.length && /made for/.test(auto) ? { title: document.querySelector('h1')?.textContent, source: document.querySelector('.episode-source')?.textContent, words: rows.slice(0, 5).map((li) => `${li.querySelector('.episode-headword')?.textContent} — ${li.querySelector('.episode-why')?.textContent}`), scene: rows[0].querySelector('.episode-scene')?.textContent, mark: rows[0].querySelector('mark')?.textContent, lang: rows[0].querySelector('.episode-headword')?.getAttribute('lang'), auto: document.querySelector('.episode-lookups')?.textContent } : null;
    }), 'the after-watching page lists no words, or not the card made for the lookup', 30);
    assert.equal(words.lang, 'de');
    assert.match(words.words[0], /Value \d+/);
    assert.ok(words.mark && words.scene.includes(words.mark), JSON.stringify(words));
    assert.match(words.auto, /Cards were made for the word you looked up|Cards were made for the \d+ words you looked up|card was made/i, `lookups: ${words.auto}`);
    await h.shot('episode.html', 'episode-words');
    // Three lines: line 5 (its card from the saved line has picture and sound), lines 7 and 8 (text only).
    await h.evaluate('episode.html', PRESS, ['Show all \\d+ lines']);
    for (const i of [4, 6, 7]) await h.until(() => h.evaluate('episode.html', PRESS, [`^Make a card for “${LINES[i].slice(0, 12)}`, '[role="checkbox"]']), `no checkbox for line ${i + 1}`, 10);
    const before = (await h.records('cards')).length;
    await h.evaluate('episode.html', PRESS, ['^Make 3 cards$']);
    const status = await h.until(() => h.evaluate('episode.html', () => { const s = document.querySelector('.episode-bar [role="status"]')?.textContent ?? ''; return /Made/.test(s) ? s : null; }), 'making the cards said nothing', 20);
    const cards = await h.records('cards');
    assert.equal(cards.length, before + 3, `cards: ${cards.length} after ${before}`);
    const made = [4, 6, 7].map((i) => cards.find((c) => c.kind === 'sentence' && c.headword === LINES[i]));
    assert.ok(made.every(Boolean), 'not every line became a sentence card');
    assert.ok(made[0].scenes[0].hasFrame || made[0].scenes[0].hasAudio, 'the line with a stored moment got no picture or sound');
    assert.equal(made[1].scenes[0].audioMissing, 'textOnly');
    assert.deepEqual(made[1].scenes[0].around, { before: LINES[5], after: LINES[7] });
    assert.match(status, /Made 3 cards \(1 with picture or sound, 2 text only\)/, status);
    await h.shot('episode.html', 'episode-made');
    if (h.wants('a11y')) {
      const v = await axe('episode.html');
      assert.deepEqual(v, [], `axe on the after-watching page: ${v.join('; ')}`);
    }
    // One Undo takes the three back.
    await h.evaluate('episode.html', PRESS, ['^Undo$', '.episode-bar [data-slot="button"]']);
    await h.until(async () => ((await h.records('cards')).length === before ? 1 : null), 'Undo did not take the three cards back', 10);
    facts.episode = { end, toast, words, status };
    h.say('episode', `end card “${end.button}”; ${toast ? `“${toast}”; ` : ''}page “${words.title}” for “${words.source}”: ${words.words.slice(0, 3).join(' / ')}; ${status}; Undo took them back`);
  }

  // ---------------------------------------------------------------- anki: send to a fake AnkiConnect and read its words
  if (h.wants('anki')) {
    h.step = 'anki';
    await h.open(`${origin}/options.html#mining`);
    // The test build may already reach 127.0.0.1 (WXT_E2E_HOSTS): the panel then connects by itself; the
    // browser's permission prompt behind “Connect to Anki” needs a person's click and is not part of this run.
    await sleep(1500);
    const asked = await h.evaluate('options.html#mining', PRESS, ['^Connect to Anki$']).catch(() => null);
    if (asked) h.note('pressed “Connect to Anki”');
    const connected = await h.until(() => h.evaluate('options.html#mining', () => { const s = [...document.querySelectorAll('.anki-panel [role="status"]')].map((x) => x.textContent).join(' '); return /Connected/.test(s) ? s : { error: s }; }), 'Settings did not connect to the fake AnkiConnect', 15);
    await h.evaluate('options.html#mining', CHOOSE, ['Deck', 'Mining']);
    await h.evaluate('options.html#mining', CHOOSE, ['Note type', 'mitaii Deutsch']);
    const mapping = await h.until(() => h.evaluate('options.html#mining', () => { const f = document.querySelector('.anki-fields'); return f ? [...f.querySelectorAll('[data-slot="field"]')].map((x) => `${x.querySelector('[data-slot="field-label"]').textContent}=${x.querySelector('[data-slot="select-trigger"]').textContent}`) : null; }), 'no field mapping after choosing the note type', 10);
    assert.deepEqual(mapping, ['Wort=Word', 'Satz=Sentence, word in bold', 'Bedeutung=Meaning', 'Bild=Picture', 'Ton=Sound', 'Quelle=Where it’s from']);
    await h.shot('options.html#mining', 'anki-settings');
    await h.evaluate('options.html#mining', PRESS, ['^Send cards not in Anki yet$']);
    const sent = await h.until(() => h.evaluate('options.html#mining', () => { const s = [...document.querySelectorAll('.anki-panel [role="status"]')].map((x) => x.textContent).join(' '); return /Sent/.test(s) ? s : null; }), 'sending said nothing', 20);
    assert.ok(anki.notes.length >= 2, `notes: ${anki.notes.length}`);
    const garten = anki.notes.find((n) => /Garten/.test(n.fields.Wort));
    assert.ok(garten, `no note for Garten: ${JSON.stringify(anki.notes.map((n) => n.fields.Wort))}`);
    assert.match(garten.fields.Wort, /^der Garten$|^Garten$/);
    assert.match(garten.fields.Satz, /<b>Garten<\/b>/);
    assert.match(garten.fields.Ton, /^\[sound:mitaii-.*-sound\.\w+\]$/);
    assert.equal(garten.deckName, 'Mining');
    assert.ok([...anki.media.keys()].some((f) => /-sound\./.test(f)), `media: ${[...anki.media.keys()]}`);
    const notesBefore = anki.notes.length;
    await h.evaluate('options.html#mining', PRESS, ['^Send cards not in Anki yet$']);
    await sleep(1500);
    assert.equal(anki.notes.length, notesBefore, 'cards were sent twice');
    // Reading the words of a deck.
    await h.evaluate('options.html#mining', PRESS, ['^✓?Deutsch::Wörter$', '.anki-decks label']);
    await h.until(() => h.evaluate('options.html#mining', CHOOSE, ['Field with the word', 'Front']), 'no field to read the word from', 10);
    await h.evaluate('options.html#mining', PRESS, ['^Read the words now$']);
    const read = await h.until(() => h.evaluate('options.html#mining', () => { const s = [...document.querySelectorAll('.anki-panel [role="status"]')].map((x) => x.textContent).join(' '); return /Done:/.test(s) ? s : null; }), 'reading the deck said nothing', 20);
    assert.match(read, /1 known, 1 learning/, read);
    const records = (await h.records('knowledge')).filter((r) => r.lang === 'de');
    const hund = records.find((r) => /^hund\b/i.test(r.key));
    const kaffee = records.find((r) => /^kaffee\b/i.test(r.key));
    assert.equal(hund?.state, 'known', `Hund: ${JSON.stringify(hund)}`);
    assert.ok(['learning', 'known'].includes(kaffee?.state), `Kaffee: ${JSON.stringify(kaffee)}`);
    assert.ok(!anki.calls.some((c) => /update|delete|answer|forget|suspend/i.test(c)), `wrote to Anki: ${anki.calls}`);
    assert.ok([...anki.origins].every((o) => /^(chrome|moz)-extension:\/\/|^\(none\)$/.test(o)), `origins: ${[...anki.origins]}`);
    await h.shot('options.html#mining', 'anki-read');
    if (h.wants('a11y')) {
      const v = await axe('options.html#mining', '.mining-settings');
      assert.deepEqual(v, [], `axe on Settings → Cards and Anki: ${v.join('; ')}`);
    }
    facts.anki = { connected, sent, read, notes: anki.notes.length, media: [...anki.media.keys()].length, origins: [...anki.origins] };
    h.say('anki', `${connected}; ${sent} (${anki.media.size} media files; again: nothing sent twice); ${read}; Hund ${hund.state}, Kaffee ${kaffee.state}; origins ${[...anki.origins].join(', ')}`);
  }

  if (h.shots) fs.writeFileSync(path.join(h.shots, `wave10-mining-${h.browserName}.json`), JSON.stringify(facts, null, 1));
  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nMining checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll mining checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
  ankiServer.close();
}
