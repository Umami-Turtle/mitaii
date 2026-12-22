// Reviews, listening and progress, wave 12 (W64), on a fresh profile with a prepared database (the cards
// are written as weeks of reviews would have left them; each step starts from its own):
//
// - produce   SRS-07: a mature word card with a translated line is asked from the translation and the
//             picture, typed; with the setting off it never is.
// - rotate    SRS-08: a word met in two videos, a book and a manga volume comes up in a scene of each
//             source in turn, one review after the other, on the review page.
// - retire    SRS-22: words remembered for half a year and met often since (real exposure events) are
//             offered after the session; one is retired, one kept, the retired one brought back.
// - pattern   SRS-27: "Make a pattern card" from the text selected in the line: a text that is not in the
//             line is refused, the card is made with the other line that has the pattern ("Es gab"), and
//             comes up as a pattern question.
// - starter   SRS-28, SRS-32: a deck of 50 words up to level A1 from the cards page; when the example
//             sentences were made (`bun scripts/examples.ts`), cards carry one with its author.
// - dictate   SRS-33: a card with sound asked as a dictation: a slip forgiven, a missed word shown, and
//             the words counted as caught or missed by ear.
// - guess     DICT-13: four meanings before the answer, chosen with a key; Space skips it; off by default.
// - study     DICT-13 over a video: in Study mode an unknown word asks for its meaning (keys 1 to 4), once;
//             a click shows the answer; in Watch mode the meaning shows at once.
// - ear       KNOW-27, LISTEN-02: words missed twice by ear on the progress page, the drill on a line with
//             them, a title's share by ear in the library and on the progress page; the forms and the
//             entry's other actions behind a second level.
//
// - again     DISC-11, DISC-15, DISC-16, LISTEN-07: a video watched twice says which lines are understood now,
//             an episode not started yet how many words are missing, titles how fast they are spoken; the
//             progress page a level, as an estimate.
// - shadow    LISTEN-05: the line said after it with a (fake) microphone, both heard in turn, nothing stored.
// - listen    LISTEN-04, LISTEN-08: a video file in the player: picture off with the line on request, and a
//             sound file of only its lines, decoded again: the silences are gone, the lines are where the
//             subtitle file saved with it says.
//
// - write     OUT-01: after a session, a sentence with a word of it: without AI help only whether the word is
//             there, nothing counted; with it (a stand-in service) corrected, and the word counted once.
//
//   packages/e2e/slot.sh wave12-review <chromium|firefox> [--shots dir] [--only produce,rotate,...]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { CLICK, setUp, sleep } from './lib/harness.mjs';
import { firefoxChrome } from './lib/keys.mjs';

const h = await setUp('wave12-review.mjs', {
  // The browsers' own fake microphone (a beeping tone), allowed without asking.
  launch: process.argv[2] === 'firefox' ? { prefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } } : { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});
const { b } = h;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const REVIEW = '/review.html';
const CARDS = '/cards.html';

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

// ------------------------------------------------------------------ page-side helpers

/** Replaces the learner's cards, answers, media and knowledge with the given ones. */
const SEED = async ({ cards, media }) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const stores = ['cards', 'media', 'reviews', 'knowledge', 'events'];
    const tx = db.transaction(stores, 'readwrite');
    for (const s of stores) tx.objectStore(s).clear();
    for (const c of cards) tx.objectStore('cards').put(c);
    for (const m of media ?? []) tx.objectStore('media').put(m);
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    return cards.length;
  } finally { db.close(); }
};

/** Changes one card (its `memory` fields are merged). */
const PATCH = async ([id, patch]) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const tx = db.transaction('cards', 'readwrite');
    const store = tx.objectStore('cards');
    const card = await new Promise((res, rej) => { const r = store.get(id); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    if (!card) throw new Error(`no card ${id}`);
    store.put({ ...card, ...patch, ...(patch.memory && { memory: { ...card.memory, ...patch.memory } }) });
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    return 1;
  } finally { db.close(); }
};

/** A small picture as a data URL, drawn in the page. */
const PICTURE = () => {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 180;
  const g = c.getContext('2d');
  g.fillStyle = '#345'; g.fillRect(0, 0, 320, 180);
  g.fillStyle = '#fc6'; g.beginPath(); g.arc(160, 90, 50, 0, 7); g.fill();
  return c.toDataURL('image/jpeg', 0.8);
};

/** A second of a quiet tone as a WAV data URL. */
const WAV = () => {
  const rate = 16_000, n = Math.round(rate * 1.2);
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (at, t) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin((i / rate) * 2 * Math.PI * 440) * 3000, true);
  let bin = '';
  for (const x of new Uint8Array(v.buffer)) bin += String.fromCharCode(x);
  return `data:audio/wav;base64,${btoa(bin)}`;
};

/** The page as it is in a window 700 px wide (these pages have no media queries, only a flowing layout). */
const NARROW = () => { document.body.style.width = '700px'; scrollTo(0, 0); return 1; };

const CARD_STATE = () => {
  const card = document.querySelector('article.card');
  if (!card) return null;
  const text = (sel) => card.querySelector(sel)?.innerText.replace(/\s+/g, ' ').trim() ?? null;
  return {
    stage: card.dataset.stage,
    kind: card.dataset.kind,
    prompt: text('.prompt'),
    hint: text('.hint'),
    word: text('.prompt-word'),
    sentence: text('.sentence'),
    marks: [...card.querySelectorAll('.sentence mark')].map((m) => m.textContent),
    picture: card.querySelector('img')?.naturalWidth ?? 0,
    answer: !!card.querySelector('.answer'),
    gloss: text('.answer .gloss'),
    title: text('.scene-title'),
    typedInput: !!card.querySelector('.typed-form input'),
    verdict: card.querySelector('.typed-feedback')?.dataset.verdict ?? null,
    note: text('.note[role="status"]'),
  };
};

/** Types into an input as the learner would, so React sees it. */
const TYPE = ([selector, value]) => {
  const input = document.querySelector(selector);
  if (!input) throw new Error(`no ${selector}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
};

const KEY = (key) => {
  const code = key === ' ' ? 'Space' : /^\d$/.test(key) ? `Digit${key}` : key.length === 1 ? `Key${key.toUpperCase()}` : key;
  document.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
  return 1;
};

/** Selects `text` in the first element matching `selector`. */
const SELECT = ([selector, text]) => {
  const root = document.querySelector(selector);
  const at = root.textContent.indexOf(text);
  if (at < 0) throw new Error(`“${text}” is not in ${selector}`);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let seen = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (at >= seen && at <= seen + n.data.length && range.startContainer !== n) { if (at < seen + n.data.length) range.setStart(n, at - seen); }
    if (at + text.length > seen && at + text.length <= seen + n.data.length) { range.setEnd(n, at + text.length - seen); break; }
    seen += n.data.length;
  }
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  return getSelection().toString();
};

/** Opens a ui-sdk select by its accessible name and picks an option by its text. */
const OPEN_SELECT = (name) => {
  const trigger = [...document.querySelectorAll('[data-slot="select-trigger"]')].find((x) => x.getAttribute('aria-label') === name);
  if (!trigger) throw new Error(`no select ${name}`);
  trigger.focus();
  const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', pointerId: 1 };
  trigger.dispatchEvent(new PointerEvent('pointerdown', o));
  trigger.dispatchEvent(new MouseEvent('mousedown', o));
  trigger.dispatchEvent(new PointerEvent('pointerup', o));
  trigger.dispatchEvent(new MouseEvent('mouseup', o));
  trigger.click();
  return 1;
};
const OPTIONS = () => [...document.querySelectorAll('[role="option"]')].filter((x) => x.getBoundingClientRect().height > 0).map((x) => x.textContent.trim());
const PICK = (text) => {
  const option = [...document.querySelectorAll('[role="option"]')].find((x) => x.textContent.trim() === text);
  if (!option) return { error: `no option ${text}` };
  const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', pointerId: 1 };
  option.dispatchEvent(new PointerEvent('pointermove', o));
  option.dispatchEvent(new PointerEvent('pointerdown', o));
  option.dispatchEvent(new MouseEvent('mousedown', o));
  option.dispatchEvent(new PointerEvent('pointerup', o));
  option.dispatchEvent(new MouseEvent('mouseup', o));
  option.click();
  return 1;
};

// ------------------------------------------------------------------ helpers

const storageSet = (items) => h.inExtension(async (x) => { await (globalThis.browser ?? chrome).storage.local.set(x); return 1; }, items);
/** Replaces the cards, once the background has made its database (opening it first would leave an empty one). */
async function seed(cards, media = []) {
  await h.until(() => h.message({ type: 'reviews:queue', lang: 'de' }), 'the background did not answer', 60);
  await h.inExtension(SEED, { cards, media });
  // Firefox's driver gives null for an error thrown in the page, so look whether everything is there.
  assert.equal((await h.records('media')).length, media.length, 'the sound and pictures were not written');
  await h.until(async () => { const n = (await h.records('cards')).length; return n === cards.length ? 1 : { error: `${n} cards in the database, not ${cards.length}` }; }, 'the cards were not written', 10);
  if (cards.length) await h.until(async () => { const q = await h.message({ type: 'reviews:queue', lang: 'de' }); return q.total ? 1 : { error: JSON.stringify(q) }; }, 'the background does not see the cards', 10);
}
/** Each line's words with the keys the engine gives them: `{Garten: 'garten|noun', …}` (by the text in the line). */
async function analyse(lines) {
  const r = await h.until(() => h.message({ type: 'analyze', lang: 'de', lines }).catch((e) => ({ error: e.message })), 'the engine did not analyse the lines', 60);
  return r.lines.map((tokens) => Object.fromEntries(tokens.filter((t) => t.isWord && t.itemKey).map((t) => [t.text, t.itemKey])));
}
const cardById = async (id) => (await h.records('cards')).find((c) => c.id === id);
/** A memory due an hour ago. */
const memory = (stability, reps, lastReview = Date.now() - stability * DAY) => ({ stability, difficulty: 5, stabilityFast: stability, lastReview: Math.round(lastReview), due: Date.now() - HOUR, reps, lapses: 0 });

const SOURCES = {
  video: (n) => ({ site: 'youtube', id: `vid${n}`, title: `Video ${n}`, url: `https://www.youtube.com/watch?v=vid${n}`, startMs: 10_000, endMs: 13_000 }),
  book: () => ({ site: 'reader', id: 'book', title: 'Das Buch', url: `${h.origin}/reader.html?doc=book&ch=0&b=3`, startMs: 0, endMs: 0 }),
  manga: () => ({ site: 'manga', id: 'vol', title: 'Der Comic', url: `${h.origin}/manga.html?v=vol&p=2`, startMs: 0, endMs: 0 }),
};
const scene = (id, sentence, word, over = {}) => {
  const at = word ? sentence.indexOf(word) : -1;
  return { id, sentence, marks: at < 0 ? [] : [[at, at + word.length]], source: SOURCES.video(1), hasFrame: false, at: Date.now() - 60 * DAY, ...over };
};
const wordCard = (headword, gloss, scenes, over = {}) => ({ id: `w:de:${headword.toLowerCase()}|noun`, lang: 'de', kind: 'word', itemKey: `${headword}|noun`, headword, gloss, pos: 'noun', scenes, created: Date.now() - 90 * DAY, introduced: Date.now() - 90 * DAY, status: 'review', due: Date.now() - HOUR, senseConfirmed: true, ...over });

/** The review page, once it asks a card (as `stage` when given). */
async function reviewPage(stage) {
  await h.open(`${h.origin}${REVIEW}`);
  return h.until(async () => {
    const s = await h.evaluate(REVIEW, CARD_STATE);
    return s && (!stage || s.stage === stage) ? s : { error: `card: ${JSON.stringify(s)}` };
  }, `the review page did not ask the card${stage ? ` as ${stage}` : ''}`, 30);
}
const state = (check, what, seconds = 15) => h.until(async () => { const s = await h.evaluate(REVIEW, CARD_STATE); return s && check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
const answered = (id, before) => h.until(async () => { const list = (await h.records('reviews')).filter((r) => r.cardId === id); return list.length > before ? list.at(-1) : null; }, 'the answer was not logged', 15);
async function choose(page, name, option) {
  await h.evaluate(page, OPEN_SELECT, name);
  const options = await h.until(async () => { const o = await h.evaluate(page, OPTIONS); return o.includes(option) ? o : { error: JSON.stringify(o) }; }, `the select “${name}” did not offer ${option}`, 10);
  await h.evaluate(page, PICK, option);
  return options;
}

try {
  await h.extensionOrigin();

  // ------------------------------------------------------------------ produce (SRS-07)
  if (h.wants('produce')) {
    h.step = 'produce';
    const KINO = 'Wir gehen morgen zusammen ins Kino.';
    const picture = await h.inExtension(PICTURE);
    const s = scene('kino#1', KINO, 'Kino', { translation: 'We are going to the cinema together tomorrow.', hasFrame: true });
    const card = wordCard('Kino', 'cinema', [s], { memory: memory(30, 1) });
    const media = [{ id: s.id, cardId: card.id, data: picture }];
    // Off (the default): this repetition asks something else.
    await seed([card], media);
    const off = await reviewPage();
    assert.notEqual(off.stage, 'production', 'asked for production with the setting off');
    await storageSet({ reviewSettings: { production: true, typedLangs: ['de'] } });
    const q = await reviewPage('production');
    assert.equal(q.hint, s.translation);
    assert.equal(q.sentence, null, `the question gives the line away: ${q.sentence}`);
    await state((x) => x.picture > 0, 'the question shows no picture');
    assert.ok(q.typedInput, 'no typing field');
    await h.shot(REVIEW, 'produce');
    await h.evaluate(REVIEW, TYPE, ['.typed-form input', 'kino']);
    await h.evaluate(REVIEW, () => { document.querySelector('.typed-form').requestSubmit(); return 1; });
    const shown = await state((x) => x.verdict, 'the typed word was not checked');
    assert.equal(shown.verdict, 'right');
    assert.equal(shown.sentence, KINO);
    await h.evaluate(REVIEW, KEY, ' ');
    const log = await answered(card.id, 0);
    assert.equal(log.rating, 'good');
    await storageSet({ reviewSettings: {} });
    h.say('produce', `off: asked as “${off.stage}”; on: “${q.prompt}” with “${q.hint}” and the picture, no German before the answer; “kino” typed: ${shown.verdict}, answered ${log.rating}`);
  }

  // ------------------------------------------------------------------ rotate (SRS-08)
  if (h.wants('rotate')) {
    h.step = 'rotate';
    const at = (n) => Date.now() - (60 - n) * DAY;
    const card = wordCard('Garten', 'garden', [
      scene('g1', 'Der Hund schläft im Garten.', 'Garten', { source: SOURCES.video(1), at: at(1) }),
      scene('g2', 'Der Garten ist groß und grün.', 'Garten', { source: SOURCES.video(2), at: at(2) }),
      scene('g3', 'Hinter dem Haus lag ein alter Garten.', 'Garten', { source: SOURCES.book(), at: at(3) }),
      scene('g4', 'Raus aus meinem Garten!', 'Garten', { source: SOURCES.manga(), at: at(4) }),
    ], { memory: memory(3, 0) });
    await seed([card]);
    const seen = [];
    for (let i = 0; i < 5; i++) {
      await reviewPage();
      await h.evaluate(REVIEW, KEY, ' ');
      const a = await state((x) => x.answer, 'Space did not show the answer');
      seen.push(a.title);
      if (i === 2) await h.shot(REVIEW, 'rotate');
      await h.evaluate(REVIEW, KEY, ' ');
      await answered(card.id, i);
      // Its next review day.
      const now = Date.now();
      const m = (await cardById(card.id)).memory;
      await h.inExtension(PATCH, [card.id, { due: now - HOUR, memory: { due: now - HOUR, lastReview: Math.round(now - m.stability * DAY) } }]);
    }
    assert.deepEqual(seen, ['Video 1', 'Das Buch', 'Der Comic', 'Video 2', 'Video 1']);
    h.say('rotate', `five reviews: ${seen.join(' → ')}`);
  }

  // ------------------------------------------------------------------ retire (SRS-22)
  if (h.wants('retire')) {
    h.step = 'retire';
    const old = (word, gloss, stability) => wordCard(word, gloss, [scene(`${word}#1`, `Das ist ${word}.`, word)], { due: Date.now() + 170 * DAY, memory: { ...memory(stability, 9, Date.now() - 30 * DAY), due: Date.now() + 170 * DAY } });
    const cards = [old('Haus', 'house', 260), old('Wasser', 'water', 220), old('Fenster', 'window', 200)];
    await seed(cards);
    // Met 14 times on five days since the last review; „Fenster“ only twice.
    for (const [card, days] of [[cards[0], 5], [cards[1], 5], [cards[2], 1]]) {
      const events = [];
      for (let d = days; d > 0; d--) for (let i = 0; i < (days > 1 ? 3 : 2); i++) events.push({ type: 'exposure', at: Date.now() - d * DAY + i * 60_000 });
      await h.message({ type: 'knowledge:testEvents', lang: 'de', key: card.itemKey, events });
    }
    await h.open(`${h.origin}${REVIEW}`);
    const note = await h.until(() => h.evaluate(REVIEW, () => document.querySelector('.retire-note')?.innerText.replace(/\s+/g, ' ').trim() ?? null), 'the review page offers no cards to retire', 30);
    assert.match(note, /^2 cards look known for good\./);
    await h.shot(REVIEW, 'retire-note');
    await h.open(`${h.origin}${CARDS}#memory`);
    const LIST = () => { const s = document.querySelector('#retire-heading')?.closest('section'); return s ? { rows: [...s.querySelectorAll('.retire-list li')].map((li) => li.innerText.replace(/\s+/g, ' ').trim()), status: s.querySelector('[role="status"]')?.textContent.trim() ?? '' } : null; };
    const list = await h.until(async () => { const l = await h.evaluate(CARDS, LIST); return l?.rows.length === 2 ? l : { error: JSON.stringify(l) }; }, 'the list of cards to retire did not draw', 20);
    assert.match(list.rows[0], /^Haus/);
    assert.match(list.rows[0], /260 days; met 15 times in 5 sessions/);
    await h.shot(CARDS, 'retire-list');
    await h.evaluate(CARDS, CLICK, ['^Retire: Haus$']);
    await h.until(async () => { const l = await h.evaluate(CARDS, LIST); return /1 card retired/.test(l.status) ? 1 : { error: JSON.stringify(l) }; }, 'retiring said nothing', 15);
    const gone = await cardById(cards[0].id);
    assert.equal(gone.status, 'suspended');
    assert.ok(gone.retired && gone.memory.stability === 260, JSON.stringify(gone));
    await h.evaluate(CARDS, CLICK, ['^Keep reviewing: Wasser$']);
    await h.until(async () => ((await cardById(cards[1].id)).retireIgnored ? 1 : null), '“Keep reviewing” did not stick', 10);
    assert.equal((await cardById(cards[1].id)).status, 'review');
    await h.evaluate(CARDS, CLICK, ['^Bring back: Haus$']);
    await h.until(async () => { const l = await h.evaluate(CARDS, LIST); return /is back in your reviews/.test(l.status) && !l.rows.length ? 1 : { error: JSON.stringify(l) }; }, 'bringing back did not empty the lists', 15);
    const back = await cardById(cards[0].id);
    assert.ok(back.status === 'review' && !back.retired && back.memory.stability === 260 && back.due <= Date.now(), JSON.stringify(back));
    h.say('retire', `after the session: “${note}”; “${list.rows[0]}”; Haus retired (suspended, history kept) and brought back, due now; Wasser kept; Fenster (met twice) never offered`);
  }

  // ------------------------------------------------------------------ pattern (SRS-27)
  if (h.wants('pattern')) {
    h.step = 'pattern';
    const milk = wordCard('Milch', 'milk', [scene('m1', 'Es gibt heute keine Milch.', 'Milch')], { memory: memory(3, 1) });
    const later = { due: Date.now() + 9 * DAY, memory: { ...memory(20, 3), due: Date.now() + 9 * DAY } };
    await seed([milk, wordCard('Abend', 'evening', [scene('a1', 'Es gab am Abend nichts zu essen.', 'Abend', { source: SOURCES.video(2) })], later), wordCard('Mann', 'man', [scene('n1', 'Der Mann hat es aufgegeben.', 'Mann')], later)]);
    await reviewPage();
    await h.evaluate(REVIEW, KEY, ' ');
    await state((x) => x.answer, 'Space did not show the answer');
    const selected = await h.evaluate(REVIEW, SELECT, ['article.card .sentence', 'Es gibt']);
    assert.equal(selected, 'Es gibt');
    await h.evaluate(REVIEW, CLICK, ['^More$', 'footer']);
    await h.until(() => h.evaluate(REVIEW, () => [...document.querySelectorAll('[role="menuitem"]')].some((x) => /pattern card/.test(x.textContent))), 'the menu below the card did not open', 10);
    await h.evaluate(REVIEW, CLICK, ['^Make a pattern card$', '[role="menu"]', '[role="menuitem"]']);
    const field = await h.until(() => h.evaluate(REVIEW, () => document.querySelector('.edit-dialog input[name="pattern"], .edit-dialog [data-slot="field"] input')?.value ?? null), 'the dialog did not open', 10);
    assert.equal(field, 'Es gibt', 'the selected text is not in the field');
    await h.shot(REVIEW, 'pattern-dialog');
    const inputs = '.edit-dialog [data-slot="field"]:nth-of-type(1) input';
    await h.evaluate(REVIEW, TYPE, [inputs, 'es war']);
    await h.evaluate(REVIEW, CLICK, ['^Make a pattern card$', '.edit-dialog']);
    await h.until(() => h.evaluate(REVIEW, () => (/not in the line/.test(document.querySelector('.edit-dialog [role="alert"]')?.textContent ?? '') ? 1 : null)), 'a text that is not in the line was not refused', 10);
    await h.evaluate(REVIEW, TYPE, [inputs, 'Es gibt']);
    await h.evaluate(REVIEW, () => { const f = [...document.querySelectorAll('.edit-dialog input')]; const i = f[1]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'there is, there are'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; });
    await h.evaluate(REVIEW, CLICK, ['^Make a pattern card$', '.edit-dialog']);
    const said = await state((x) => x.note, 'making the card said nothing', 20);
    assert.match(said.note, /“Es gibt” made, with 2 lines/);
    const made = (await h.records('cards')).find((c) => c.kind === 'pattern');
    assert.deepEqual(made.scenes.map((s) => s.sentence), ['Es gibt heute keine Milch.', 'Es gab am Abend nichts zu essen.']);
    assert.equal(made.gloss, 'there is, there are');
    // It comes up as a pattern question, the pattern marked in the line.
    await h.inExtension(PATCH, [milk.id, { due: Date.now() + 9 * DAY, status: 'suspended' }]);
    const q = await reviewPage('pattern');
    assert.equal(q.word, 'Es gibt');
    assert.ok(q.marks.length >= 1, JSON.stringify(q));
    await h.shot(REVIEW, 'pattern-question');
    await h.evaluate(REVIEW, KEY, ' ');
    const a = await state((x) => x.answer, 'Space did not show the answer');
    assert.equal(a.gloss, 'there is, there are');
    h.say('pattern', `the selected “${selected}” was in the dialog; “es war” refused; “${said.note}”; asked: “${q.prompt}” in “${q.sentence}” (marked: ${q.marks.join(' … ')}) → “${a.gloss}”`);
  }

  // ------------------------------------------------------------------ starter (SRS-28)
  if (h.wants('starter')) {
    h.step = 'starter';
    await seed([]);
    await h.open(`${h.origin}${CARDS}#memory`);
    await h.until(() => h.evaluate(CARDS, () => (document.querySelector('.starter-form [data-slot="button"]:not([data-disabled]):not([aria-disabled="true"])') ? 1 : null)), 'the starter deck is not ready', 60);
    const levels = await choose(CARDS, 'Level', 'A1');
    await h.until(() => h.evaluate(CARDS, () => (/A1/.test(document.querySelector('.starter-form')?.textContent ?? '') ? 1 : null)), 'the level was not chosen', 5);
    await choose(CARDS, 'Words', '50');
    await h.evaluate(CARDS, CLICK, ['^Add the starter deck$']);
    const status = await h.until(() => h.evaluate(CARDS, () => { const s = document.querySelector('#starter-heading').closest('section'); const text = [...s.querySelectorAll('[role="status"]')].map((x) => x.textContent.trim()).join(' '); return /added/.test(text) ? text : { error: text || 'no status yet' }; }), 'the deck was not added', 60);
    const deck = (await h.records('cards')).filter((c) => c.scenes[0]?.source.id.startsWith('starter:'));
    assert.equal(deck.length, 50, status);
    const known = await h.message({ type: 'reviews:queue', lang: 'de' });
    assert.ok(known.fresh > 0 && known.total === 50, JSON.stringify(known));
    await h.shot(CARDS, 'starter');
    // With the examples made (SRS-32): most cards of so common words carry a sentence, its translation and its author.
    const withLine = deck.filter((c) => c.scenes[0].credit);
    const made = await h.inExtension(async () => { try { return (await fetch('/packs/de/examples.json')).ok; } catch { return false; } });
    if (made) {
      assert.ok(withLine.length >= 40, `only ${withLine.length} of 50 cards have an example: ${status}`);
      for (const c of withLine) assert.ok(c.scenes[0].marks.length && c.scenes[0].credit.author && c.scenes[0].credit.license, JSON.stringify(c.scenes[0]));
    } else h.note('(no example sentences in this build: `bun scripts/examples.ts` was not run)');
    await reviewPage(made ? undefined : 'recognize');
    await h.evaluate(REVIEW, KEY, ' ');
    const q = await state((x) => x.answer, 'Space did not show the answer');
    const credit = await h.evaluate(REVIEW, () => document.querySelector('.scene-credit')?.innerText.replace(/\s+/g, ' ').trim() ?? null);
    if (made) { assert.match(credit ?? '', /Sentence by .+, Tatoeba/); await h.shot(REVIEW, 'starter-example'); }
    h.say('starter', `levels offered: ${levels.join(', ')}; “${status}”; ${deck.slice(0, 6).map((c) => `${c.headword} (${c.gloss})`).join(', ')}…; ${known.fresh} new today; first card: “${q.sentence}” ${credit ?? ''}; ${withLine.length} of 50 with an example`);
  }

  // ------------------------------------------------------------------ dictate (SRS-33)
  if (h.wants('dictate')) {
    h.step = 'dictate';
    const LINE = 'Der Hund schläft heute im Garten.';
    const s = scene('d1', LINE, 'Garten', { hasAudio: true });
    const audio = { data: await h.inExtension(WAV), mime: 'audio/wav', durationMs: 1200, clipStartMs: 100, clipEndMs: 1100, lineStartMs: 100, lineEndMs: 1100, speech: true, gainDb: 0, loudness: -20 };
    const keys = (await analyse([LINE]))[0];
    const card = wordCard('Garten', 'garden', [s], { itemKey: keys.Garten, memory: memory(20, 2) });
    await seed([card], [{ id: s.id, cardId: card.id, audio }]);
    const off = await reviewPage();
    assert.notEqual(off.stage, 'dictation', 'asked as a dictation with the setting off');
    await storageSet({ reviewSettings: { dictation: true } });
    const q = await reviewPage('dictation');
    assert.equal(q.sentence, null, `the question gives the line away: ${q.sentence}`);
    await h.shot(REVIEW, 'dictate');
    // “schlaft” is a slip, “heute” is missing.
    await h.evaluate(REVIEW, TYPE, ['.dictation-form input', 'der hund schlaft im garten']);
    await h.evaluate(REVIEW, () => { document.querySelector('.dictation-form').requestSubmit(); return 1; });
    await state((x) => x.answer, 'the typed line was not checked');
    const words = await h.until(() => h.evaluate(REVIEW, () => { const w = [...document.querySelectorAll('.drill-word')].map((x) => [x.textContent.replace(/\s*\(.*$/, '').trim(), x.dataset.verdict]); return w.length ? w : null; }), 'the line was not compared', 10);
    await h.shot(REVIEW, 'dictate-answer');
    const verdicts = Object.fromEntries(words);
    assert.equal(verdicts.heute, 'missed', JSON.stringify(words));
    assert.match(verdicts['schläft'], /close|right/);
    assert.equal(verdicts.Garten, 'right');
    await h.evaluate(REVIEW, KEY, ' ');
    const log = await answered(card.id, 0);
    const byEar = await h.until(async () => {
      const r = Object.fromEntries((await h.records('knowledge')).map((x) => [x.key, x]));
      return r[keys.heute]?.listenMisses ? { missed: r[keys.heute].listenMisses, caught: r[keys.Hund]?.heard ?? 0 } : { error: JSON.stringify(Object.keys(r)) };
    }, 'the missed word was not counted as missed by ear', 10);
    assert.ok(byEar.caught >= 1, JSON.stringify(byEar));
    await storageSet({ reviewSettings: {} });
    h.say('dictate', `off: asked as “${off.stage}”; on: “${q.prompt}”; “der hund schlaft im garten” → ${words.map(([w, v]) => `${w} ${v}`).join(', ')}; answered ${log.rating}; by ear: heute missed ${byEar.missed}×, Hund caught ${byEar.caught}×`);
  }

  // ------------------------------------------------------------------ guess (DICT-13)
  if (h.wants('guess')) {
    h.step = 'guess';
    const LINE = 'Der Hund schläft heute im Garten.';
    const keys = (await analyse([LINE]))[0];
    const card = wordCard('Garten', 'garden', [scene('q1', LINE, 'Garten')], { itemKey: keys.Garten, memory: memory(3, 3) });
    const GUESS = () => { const g = document.querySelector('.guess'); return g ? { options: [...g.querySelectorAll('.guess-options [data-slot="button"]')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()), answer: !!document.querySelector('.answer') } : null; };
    await seed([card]);
    await reviewPage();
    assert.equal(await h.evaluate(REVIEW, GUESS), null, 'a guess was offered with the setting off');
    await storageSet({ reviewSettings: { guessFirst: true } });
    await reviewPage();
    const offered = await h.until(() => h.evaluate(REVIEW, GUESS), 'no guess was offered', 20);
    assert.equal(offered.answer, false);
    assert.ok(offered.options.length >= 3 && offered.options.length <= 4, JSON.stringify(offered));
    const right = offered.options.findIndex((o) => /garden/i.test(o));
    assert.ok(right >= 0 && offered.options.filter((o) => /garden/i.test(o)).length === 1, JSON.stringify(offered));
    await h.shot(REVIEW, 'guess');
    await h.evaluate(REVIEW, KEY, String(right + 1));
    const result = await h.until(() => h.evaluate(REVIEW, () => { const r = document.querySelector('.guess-result'); return r ? { right: r.dataset.right, text: r.innerText.trim(), answer: !!document.querySelector('.answer') } : null; }), 'the choice showed nothing', 10);
    assert.deepEqual([result.right, result.answer], ['true', true]);
    assert.equal((await h.records('reviews')).length, 0, 'choosing a meaning already answered the card');
    // Space skips the guess and shows the answer.
    await reviewPage();
    await h.until(() => h.evaluate(REVIEW, GUESS), 'no guess was offered the second time', 20);
    await h.evaluate(REVIEW, KEY, ' ');
    await state((x) => x.answer, 'Space did not skip the guess');
    assert.equal(await h.evaluate(REVIEW, () => document.querySelector('.guess-result') !== null), false, 'a skipped guess says it was right or wrong');
    await storageSet({ reviewSettings: {} });
    h.say('guess', `off: none; on: ${offered.options.join(' / ')}; key ${right + 1}: “${result.text}”, the answer shown and nothing logged yet; Space skips it`);
  }

  // ------------------------------------------------------------------ study (DICT-13, over a video)
  if (h.wants('study')) {
    h.step = 'study';
    const VIDEO = 'plain.html';
    const HOVER = (text) => {
      const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
      const word = [...(r?.querySelectorAll('.line .word') ?? [])].find((w) => w.textContent === text);
      if (!word) return null;
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
      word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      return 1;
    };
    const POPUP = () => {
      const p = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.popup');
      if (!p?.classList.contains('open')) return null;
      return { word: p.querySelector('.headword')?.textContent, options: [...p.querySelectorAll('.guess-list li span')].map((x) => x.textContent), waiting: !!p.querySelector('.guess-wait'), gloss: p.querySelector('.gloss:not(.guess-wait)')?.textContent ?? null, verdict: p.querySelector('.guess-verdict')?.textContent ?? null, keys: p.querySelector('.keys')?.textContent, pinned: p.classList.contains('pinned') };
    };
    const popup = (check, what) => h.until(async () => { const p = await h.evaluate(VIDEO, POPUP); return p && check(p) ? p : { error: JSON.stringify(p) }; }, what, 15);
    const open = async () => {
      await h.open(`${h.site.origin}/${VIDEO}`);
      await h.until(() => h.evaluate(VIDEO, () => (document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.line .word') ? 1 : null)), 'no subtitle line over the video', 40);
      await h.evaluate(VIDEO, () => { const v = document.querySelector('video'); v.pause(); v.currentTime = 1; return 1; });
      await h.until(() => h.evaluate(VIDEO, () => (/Zeit/.test(document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line').textContent) ? 1 : null)), 'the first line is not showing', 15);
    };
    // The first question of a session may come too late for its word (the dictionary's word list is read once): ask for it here.
    await h.message({ type: 'reviews:guess', lang: 'de', headword: 'Zeit', gloss: 'time' });
    await storageSet({ watching: { mode: 'study', guessFirst: true } });
    await open();
    await h.until(() => h.evaluate(VIDEO, HOVER, 'Zeit'), 'no word “Zeit” in the line', 10);
    const asked = await popup((p) => p.options.length, 'no meanings were offered in Study mode');
    assert.equal(asked.gloss, null, `the meaning is given away: ${asked.gloss}`);
    const right = asked.options.findIndex((o) => /\btime\b/.test(o));
    assert.ok(right >= 0 && asked.options.length >= 3, JSON.stringify(asked));
    await h.shot(VIDEO, 'study-guess');
    const at = await h.evaluate(VIDEO, () => document.querySelector('video').currentTime);
    const wrong = right === 0 ? 1 : 0;
    await h.evaluate(VIDEO, KEY, String(wrong + 1));
    const told = await popup((p) => p.verdict, 'the choice showed nothing');
    assert.ok(told.verdict.includes(asked.options[wrong]) && /time/.test(told.gloss), JSON.stringify(told));
    assert.equal(await h.evaluate(VIDEO, () => document.querySelector('video').currentTime), at, 'the digit moved the video');
    await h.shot(VIDEO, 'study-answer');
    // Once per word: again shows the meaning; another word asks, and a click shows its answer.
    await h.evaluate(VIDEO, KEY, 'Escape');
    await h.evaluate(VIDEO, HOVER, 'leider');
    await popup((p) => p.options.length && p.word === 'leider', 'the second word asked nothing');
    await h.evaluate(VIDEO, () => { [...document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.line .word')].find((w) => w.textContent === 'leider').dispatchEvent(new MouseEvent('click', { bubbles: true })); return 1; });
    const pinned = await popup((p) => p.pinned && !p.options.length, 'a click did not show the answer');
    // Watch mode never asks.
    await storageSet({ watching: { mode: 'watch', guessFirst: true } });
    await open();
    await h.until(() => h.evaluate(VIDEO, HOVER, 'heute'), 'no word “heute” in the line', 10);
    const watched = await popup((p) => p.gloss, 'no meaning in Watch mode');
    assert.deepEqual([watched.options.length, watched.waiting], [0, false]);
    await storageSet({ watching: { mode: 'watch' } });
    h.say('study', `Study mode: “Zeit” → ${asked.options.join(' / ')} (${asked.keys}); key ${wrong + 1}: “${told.verdict} ${told.gloss}”; a click on “leider” showed its entry (${pinned.word}); Watch mode: “${watched.word}: ${watched.gloss}” at once`);
  }

  // ------------------------------------------------------------------ ear (KNOW-27, LISTEN-02)
  if (h.wants('ear')) {
    h.step = 'ear';
    const LIBRARY = '/library.html';
    const PROGRESS = '/progress.html';
    const LINES = ['Wir gehen heute im See schwimmen.', 'Der Hund schläft noch im Garten.', 'Meine Schwester kommt morgen nach Hause.', 'Das Wasser ist heute sehr kalt.', 'Ich möchte gern schwimmen lernen.', 'Er kauft Brot und Milch im Laden.'];
    await seed([]);
    const keys = Object.assign({}, ...(await analyse(LINES)));
    const at = Date.now() - 2 * HOUR;
    // All words known but two; “schwimmen” missed twice by ear, “Garten” once.
    for (const key of new Set(Object.values(keys))) if (key !== keys.kalt && key !== keys.Laden) await h.message({ type: 'knowledge:testEvents', lang: 'de', key, events: [{ type: 'mark', at: at - DAY, state: 'known' }] });
    await h.message({ type: 'library:drillResult', lang: 'de', caught: [], missed: [keys.schwimmen, keys.Garten] });
    await h.message({ type: 'library:drillResult', lang: 'de', caught: [], missed: [keys.schwimmen] });
    const source = { site: 'youtube', id: 'earvid', title: 'Am See', url: 'https://www.youtube.com/watch?v=earvid' };
    const session = { id: 'ear-1', lang: 'de', title: 'Am See', host: 'www.youtube.com', startedAt: at, endedAt: at + 600_000, watchedMs: 600_000, lines: LINES.length, newWords: [], newCount: 0, nowKnown: [], mined: [], hardLines: [], place: { ...source, atMs: 9_000, durationMs: 60_000 } };
    await h.message({ type: 'mining:saveEpisode', record: { id: 'ear-1', lang: 'de', source, startedAt: at, lines: LINES.map((text, i) => ({ text, startMs: i * 3000, endMs: i * 3000 + 2500 })), lookups: [] } });
    await storageSet({ watchHistory: { sessions: [session], days: {} } });
    await h.until(async () => { const r = await h.message({ type: 'library:index' }); return r.pending ? { error: JSON.stringify(r) } : 1; }, 'the library was not indexed', 60);

    // The library: both shares, one button, the rest behind “More”.
    await h.open(`${h.origin}${LIBRARY}`);
    const entry = await h.until(() => h.evaluate(LIBRARY, () => { const li = [...document.querySelectorAll('.lib-entry')].find((x) => x.querySelector('.lib-entry-title')?.textContent === 'Am See'); const shares = li?.querySelector('.lib-entry-shares')?.textContent; return shares ? { shares, actions: [...li.querySelectorAll('.lib-entry-actions [data-slot]')].map((x) => x.textContent.trim()).filter(Boolean) } : null; }), 'the video shows no shares', 30);
    assert.match(entry.shares, /^You know \d+(\.\d)?% of its words · by ear about \d+% \(estimate\)$/);
    assert.deepEqual(entry.actions, ['Continue', 'More']);
    const [reading, ear] = [...entry.shares.matchAll(/([\d.]+)%/g)].map((m) => Number(m[1]));
    assert.ok(ear < reading, entry.shares);
    await h.shot(LIBRARY, 'library');
    await h.evaluate(LIBRARY, NARROW);
    await h.shot(LIBRARY, 'library-700');

    // The progress page: the word missed twice, not the one missed once.
    await h.open(`${h.origin}${PROGRESS}`);
    const section = await h.until(() => h.evaluate(PROGRESS, () => { const s = document.querySelector('section.ear'); return s ? { words: [...s.querySelectorAll('.ear-words li')].map((x) => x.textContent.trim()), link: s.querySelector('a')?.getAttribute('href') } : null; }), 'the progress page does not list the missed word', 30);
    assert.deepEqual(section.words, ['schwimmen missed 2 times']);
    const show = await h.until(() => h.evaluate(PROGRESS, () => [...document.querySelectorAll('.show p')].map((x) => x.innerText.replace(/\s+/g, ' ')).find((x) => x.includes('Am See')) ?? null), 'the show is not on the progress page', 15);
    assert.match(show, /by ear about \d+% \(estimate\)/);
    assert.equal(await h.evaluate(PROGRESS, () => document.querySelectorAll('.time-form, .goal-form').length), 0, 'the forms are open before they are asked for');
    await h.shot(PROGRESS, 'progress');
    await h.evaluate(PROGRESS, () => { document.querySelector('section.ear').scrollIntoView({ block: 'start' }); return 1; });
    await h.shot(PROGRESS, 'progress-ear');
    await h.evaluate(PROGRESS, NARROW);
    await h.shot(PROGRESS, 'progress-700');

    // The practice: a line with the word, the word left out.
    await h.open(`${h.origin}/${section.link}`);
    const drill = await h.until(() => h.evaluate(LIBRARY, () => { const d = document.querySelector('.drill'); return d?.querySelector('input') && d.querySelector('.drill-gap') ? { line: d.querySelector('.drill-line').textContent, from: d.querySelector('.muted').textContent, chosen: document.querySelector('.lib-drills [data-slot="segmented-control-item"][data-checked], .lib-drills [data-slot="segmented-control-item"][aria-checked="true"]')?.textContent } : null; }), 'no drill for the missed word', 30);
    assert.match(drill.line, /＿/);
    assert.ok(!/schwimmen/.test(drill.line), drill.line);
    await h.shot(LIBRARY, 'ear-drill');
    await h.evaluate(LIBRARY, TYPE, ['.drill-form input', 'schwimmen']);
    await h.evaluate(LIBRARY, () => { document.querySelector('.drill-form').requestSubmit(); return 1; });
    await h.until(() => h.evaluate(LIBRARY, () => (/Right!/.test(document.querySelector('.drill')?.textContent ?? '') ? 1 : null)), 'the right word was not taken', 10);
    const record = await h.until(async () => { const r = (await h.records('knowledge')).find((x) => x.key === keys.schwimmen); return r?.heard ? r : { error: JSON.stringify(r) }; }, 'the word caught was not counted', 10);
    h.say('ear', `library: “${entry.shares}”, buttons ${entry.actions.join(' and ')}; progress page: “${section.words.join(', ')}”, “${show}”; drill: “${drill.line}” (${drill.from}) → right, heard ${record.heard}×`);
  }

  // ------------------------------------------------------------------ again (DISC-11, DISC-15, DISC-16, LISTEN-07)
  if (h.wants('again')) {
    h.step = 'again';
    const LIBRARY = '/library.html';
    const PROGRESS = '/progress.html';
    const LINES = ['Der Hund schläft noch im Garten.', 'Meine Schwester kommt morgen nach Hause.', 'Das Wasser ist heute sehr kalt.', 'Er kauft Brot und Milch im Laden.'];
    await seed([]);
    const keys = Object.assign({}, ...(await analyse(LINES)));
    const first = Date.now() - 20 * DAY;
    // Known before the first watching, but “Schwester” since, and “Laden” not yet.
    for (const key of new Set(Object.values(keys))) if (key !== keys.Laden) await h.message({ type: 'knowledge:testEvents', lang: 'de', key, events: [{ type: 'mark', at: key === keys.Schwester ? first + 5 * DAY : first - DAY, state: 'known' }] });
    // Four titles of 24 lines each, three spoken in 3 s a line and one in 1.6 s.
    const videos = [['Am See', 3000], ['Beim Arzt', 3000], ['Im Zug', 3000], ['Schnell', 1600]];
    const sessions = [];
    for (const [i, [title, lineMs]] of videos.entries()) {
      const source = { site: 'youtube', id: `again${i}`, title, url: `https://www.youtube.com/watch?v=again${i}` };
      // “Laden” is only in the first title, so the fast one is all known.
      const lines = Array.from({ length: 24 }, (_, n) => ({ text: LINES[n % (i === 0 ? 4 : 3)], startMs: n * 5000, endMs: n * 5000 + lineMs }));
      const session = (id, startedAt) => ({ id, lang: 'de', title, host: 'www.youtube.com', startedAt, endedAt: startedAt + 120_000, watchedMs: 118_000, lines: 24, newWords: [], newCount: 0, nowKnown: [], mined: [], hardLines: [], place: { ...source, atMs: 119_000, durationMs: 120_000 } });
      const times = i === 0 ? [Date.now() - HOUR, first] : [Date.now() - (i + 2) * HOUR];
      for (const at of times) { sessions.push(session(`again-${i}-${at}`, at)); await h.message({ type: 'mining:saveEpisode', record: { id: `again-${i}-${at}`, lang: 'de', source, startedAt: at, lines, lookups: [], ended: true } }); }
    }
    await storageSet({ watchHistory: { sessions: sessions.sort((a, b) => b.startedAt - a.startedAt), days: {} } });
    await h.until(async () => { const r = await h.message({ type: 'library:index' }); return r.pending ? { error: JSON.stringify(r) } : 1; }, 'the library was not indexed', 60);
    await h.open(`${h.origin}${LIBRARY}`);
    const ENTRY = (title) => { const li = [...document.querySelectorAll('.lib-entry')].find((x) => x.querySelector('.lib-entry-title')?.textContent === title); return li ? { label: li.querySelector('.difficulty')?.firstChild.textContent, why: li.querySelector('.difficulty')?.title, figures: li.querySelector('.lib-entry-figures').textContent, again: li.querySelector('.lib-again [data-slot="collapsible-trigger"]')?.textContent ?? null } : null; };
    const twice = await h.until(() => h.evaluate(LIBRARY, ENTRY, 'Am See'), 'the video is not in the library', 30);
    assert.match(twice.again ?? '', /you understand 6 lines now that you did not the first time/);
    assert.match(twice.figures, /about 1\d\d words a minute/);
    const fast = await h.evaluate(LIBRARY, ENTRY, 'Schnell');
    assert.equal(fast.label, 'A stretch', JSON.stringify(fast));
    assert.match(fast.figures, /faster than most of what you watch/);
    assert.match(fast.why, /one step harder/);
    const usual = await h.evaluate(LIBRARY, ENTRY, 'Im Zug');
    assert.deepEqual([usual.label, usual.again], ['Comfortable', null], JSON.stringify(usual));
    await h.evaluate(LIBRARY, () => { document.querySelector('.lib-again [data-slot="collapsible-trigger"]').click(); return 1; });
    const lines = await h.until(() => h.evaluate(LIBRARY, () => { const l = [...document.querySelectorAll('.lib-again .lib-hits li')].map((x) => ({ text: x.querySelector('.lib-scene-text').textContent, marks: [...x.querySelectorAll('mark')].map((m) => m.textContent) })); return l.length ? l : null; }), 'the lines understood now did not come', 15);
    assert.equal(lines.length, 6);
    assert.deepEqual([...new Set(lines.map((l) => `${l.text}|${l.marks}`))], ['Meine Schwester kommt morgen nach Hause.|Schwester']);
    await h.shot(LIBRARY, 'again');
    await h.open(`${h.origin}${PROGRESS}`);
    const level = await h.until(() => h.evaluate(PROGRESS, () => document.querySelector('.level-estimate')?.innerText.replace(/\s+/g, ' ') ?? null), 'no level on the progress page', 30);
    assert.match(level, /^On the way to A1 \(estimate\)/);
    await h.evaluate(PROGRESS, () => { document.querySelector('.level-estimate [data-slot="collapsible-trigger"]').click(); return 1; });
    const how = await h.until(() => h.evaluate(PROGRESS, () => (/usual size of each CEFR level.*more words to A1/.exec(document.querySelector('.level-estimate').innerText.replace(/\s+/g, ' '))?.[0] ?? null)), 'the page does not say how the level was made', 10);
    await h.shot(PROGRESS, 'level');
    h.say('again', `“${twice.again}”: ${lines[0].text} (${lines[0].marks}); ${twice.figures}; the fast one: ${fast.label}, “${fast.figures}”; progress page: ${level.split(' How')[0]} … ${how}`);

    // Two texts nobody has read yet: how many words are missing (DISC-15), the nearest first.
    h.step = 'ready';
    const texts = [['Viele neue Wörter', 'Laden'], ['Fast bereit', '']].map(([title, extra], i) => ({ id: `again-book-${i}`, title, text: [...LINES.slice(0, 3), ...LINES.slice(0, 3), ...LINES.slice(0, 3), extra ? 'Brot Brot Milch Milch Laden Laden Laden kauft kauft Käse Käse Wurst Wurst Tisch Tisch Stuhl Stuhl Lampe Lampe.' : 'Im Laden, im Laden, im Laden, im Laden, im Laden, im Laden.'] }));
    await h.inExtension(async (docs) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-reader'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const tx = db.transaction('docs', 'readwrite');
      for (const d of docs) tx.objectStore('docs').put({ id: d.id, title: d.title, lang: 'de', kind: 'text', chars: 400, chapters: [{ title: '', chars: 400 }], toc: [], created: Date.now(), opened: Date.now() });
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      db.close();
      return 1;
    }, texts);
    for (const d of texts) assert.equal(await h.message({ type: 'library:indexBook', doc: d.id, units: d.text.map((text, i) => ({ at: i, text })) }), true);
    await h.open(`${h.origin}${LIBRARY}`);
    const waiting = await h.until(() => h.evaluate(LIBRARY, () => document.querySelector('.lib-waiting [data-slot="collapsible-trigger"]')?.textContent.replace(/\s+/g, ' ').trim() ?? null), 'no line for what is not started yet', 30);
    await h.evaluate(LIBRARY, () => { document.querySelector('.lib-waiting [data-slot="collapsible-trigger"]').click(); return 1; });
    const order = await h.until(() => h.evaluate(LIBRARY, () => { const l = [...document.querySelectorAll('.lib-waiting-list li')].map((x) => [x.querySelector('.lib-waiting-title').textContent, x.querySelector('.muted').textContent]); return l.length ? l : null; }), 'the list did not open', 10);
    assert.deepEqual(order.map(([title]) => title), ['Fast bereit', 'Viele neue Wörter'], JSON.stringify(order));
    assert.match(order[0][1], /^ready when you know 1 more word$/);
    assert.match(order[1][1], /^ready when you know [4-9] more words$/);
    await h.shot(LIBRARY, 'ready');
    await h.evaluate(LIBRARY, NARROW);
    await h.shot(LIBRARY, 'ready-700');
    h.say('ready', `“${waiting}”; ${order.map((o) => o.join(': ')).join('; ')}`);
  }

  // ------------------------------------------------------------------ shadow (LISTEN-05)
  if (h.wants('shadow')) {
    h.step = 'shadow';
    const LIBRARY = '/library.html';
    const wav = await h.inExtension(WAV);
    const spoken = scene('sh1', 'Der Hund schläft im Garten.', 'Garten', { source: SOURCES.video(1), hasAudio: true });
    const card = wordCard('Garten', 'garden', [spoken]);
    await seed([card], [{ id: 'sh1', cardId: card.id, audio: { data: wav, mime: 'audio/wav', durationMs: 1200, lineStartMs: 100, lineEndMs: 1100, clipStartMs: 100, clipEndMs: 1100, speech: true, gainDb: 0, loudness: -20 } }]);
    await h.open(`${h.origin}${LIBRARY}#drills`);
    await h.until(() => h.evaluate(LIBRARY, () => (document.querySelector('.drill') ? 1 : null)), 'no drill for the card’s line', 30);
    await h.evaluate(LIBRARY, () => { window.__played = []; const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { window.__played.push(this.src.slice(0, 5)); return play.call(this); }; return 1; });
    await h.evaluate(LIBRARY, CLICK, ['^Say it after$', '.lib-drills', '[data-slot="segmented-control-item"]']);
    await h.until(() => h.evaluate(LIBRARY, () => (document.querySelector('.drill-shadow') ? 1 : null)), 'no “Say it after”', 10);
    assert.equal(await h.evaluate(LIBRARY, () => /Hund/.test(document.querySelector('.drill').textContent)), false, 'the line’s text shows before it is asked for');
    await h.evaluate(LIBRARY, () => { window.__played = []; return 1; });
    await h.evaluate(LIBRARY, CLICK, ['^Record yourself$', '.drill-shadow']);
    await h.until(() => h.evaluate(LIBRARY, () => (/Say the line now/.test(document.querySelector('.drill-status').textContent) ? 1 : null)), 'the recording did not start', 15);
    await h.shot(LIBRARY, 'shadow-recording');
    await sleep(1500); // what the learner says
    await h.evaluate(LIBRARY, CLICK, ['^Stop$', '.drill-shadow']);
    const heard = await h.until(() => h.evaluate(LIBRARY, () => (window.__played.length >= 2 ? window.__played : null)), 'the line and the recording were not played', 15);
    assert.deepEqual(heard, ['data:', 'blob:'], 'not the line first and then the learner');
    const kept = await h.until(() => h.evaluate(LIBRARY, async () => {
      const a = document.querySelector('.drill-shadow a[download]');
      if (!a) return null;
      const bytes = await (await fetch(a.href)).arrayBuffer();
      const sound = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes);
      const d = sound.getChannelData(0);
      let peak = 0;
      for (const x of d) peak = Math.max(peak, Math.abs(x));
      return { name: a.download, seconds: sound.duration, peak };
    }), 'the recording cannot be saved', 15);
    assert.ok(kept.seconds > 0.8 && kept.seconds < 4 && kept.peak > 0.01, JSON.stringify(kept));
    const media = await h.records('media');
    assert.equal(media.length, 1, 'the recording was stored');
    await h.shot(LIBRARY, 'shadow');
    h.say('shadow', `the line, then the learner; ${kept.name}, ${kept.seconds.toFixed(1)} s, loudest ${kept.peak.toFixed(2)}; nothing stored`);
  }

  // ------------------------------------------------------------------ listen (LISTEN-04, LISTEN-08)
  if (h.wants('listen')) {
    h.step = 'listen';
    const PLAYER = '/player.html';
    const dir = path.join(h.site.dir, 'cdn');
    fs.mkdirSync(dir, { recursive: true });
    // A tone during each line and silence between: five lines of 2 s, 6 s apart.
    const LINES = ['Der Hund schläft noch im Garten.', 'Meine Schwester kommt morgen nach Hause.', 'Das Wasser ist heute sehr kalt.', 'Er kauft Brot und Milch.', 'Wir gehen heute im See schwimmen.'];
    const at = (i) => 1 + i * 6;
    const stamp = (s) => `00:00:${String(s).padStart(2, '0')},000`;
    fs.writeFileSync(path.join(dir, 'pausen.de.srt'), LINES.map((text, i) => `${i + 1}\n${stamp(at(i))} --> ${stamp(at(i) + 2)}\n${text}\n`).join('\n'));
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=32', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*330*t)*gte(t\\,1)*lt(mod(t-1\\,6)\\,2)':s=48000:d=32", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', '32', '-movflags', '+faststart', path.join(dir, 'pausen.mp4')]);
    await h.open(`${h.origin}${PLAYER}?sound=1`);
    await h.until(() => h.evaluate(PLAYER, () => (document.querySelector('.dropzone') ? 1 : null)), 'the player did not open', 20);
    await h.evaluate(PLAYER, async ([base, names]) => {
      const dt = new DataTransfer();
      for (const name of names) dt.items.add(new File([await (await fetch(`${base}/cdn/${name}`)).arrayBuffer()], name));
      document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      return 1;
    }, [h.site.origin, ['pausen.mp4', 'pausen.de.srt']]);
    const LINE = () => { const v = document.querySelector('video'); const l = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.line'); return l && !l.hidden && l.textContent ? { text: l.textContent, masked: getComputedStyle(l).filter !== 'none', off: getComputedStyle(v).objectPosition, controls: v.controls } : null; };
    await h.until(() => h.evaluate(PLAYER, () => (document.querySelector('.listening') ? 1 : null)), 'no “Just listen” in the panel', 30);
    await h.evaluate(PLAYER, () => { const v = document.querySelector('video'); v.pause(); v.currentTime = 7.5; return 1; });
    const hidden = await h.until(async () => { const l = await h.evaluate(PLAYER, LINE); return l?.text === LINES[1] && l.masked ? l : { error: JSON.stringify(l) }; }, 'the second line is not there, hidden', 20);
    assert.match(hidden.off, /^-100000px/, 'the picture is not off');
    await h.shot(PLAYER, 'sound-only');
    const key = await h.evaluate(PLAYER, () => document.querySelector('.sound-only-note kbd').textContent);
    await h.evaluate(PLAYER, KEY, key.toLowerCase());
    await h.until(async () => { const l = await h.evaluate(PLAYER, LINE); return l && !l.masked ? l : { error: JSON.stringify(l) }; }, `${key} did not show the line`, 5);
    await h.shot(PLAYER, 'sound-only-line');
    await h.evaluate(PLAYER, () => { document.querySelector('video').currentTime = 13.5; return 1; });
    await h.until(async () => { const l = await h.evaluate(PLAYER, LINE); return l?.text === LINES[2] && l.masked ? l : { error: JSON.stringify(l) }; }, 'the next line is not hidden again', 10);
    // Back to the picture.
    await h.evaluate(PLAYER, () => { document.querySelector('.listening [data-slot="switch"]').click(); return 1; });
    await h.until(async () => { const l = await h.evaluate(PLAYER, LINE); return l && !l.masked && !/^-1000/.test(l.off) ? l : { error: JSON.stringify(l) }; }, 'the picture and the line did not come back', 10);

    // Only the spoken lines: decoded again and measured against the subtitle file that goes with it.
    await h.evaluate(PLAYER, CLICK, ['^Make it from the whole video$', '.listening']);
    const file = await h.until(() => h.evaluate(PLAYER, async () => {
      const failed = document.querySelector('.listening [role="alert"]')?.textContent;
      if (failed) return { error: failed };
      const [sound, lines] = [...document.querySelectorAll('.condense-done a[download]')];
      if (!sound) return null;
      const bytes = await (await fetch(sound.href)).arrayBuffer();
      const srt = await (await fetch(lines.href)).text();
      const pcm = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes.slice(0));
      const d = pcm.getChannelData(0);
      const loud = (from, to) => { let sum = 0; const a = Math.round(from * 16), b = Math.min(d.length, Math.round(to * 16)); for (let i = a; i < b; i++) sum += d[i] * d[i]; return Math.sqrt(sum / (b - a)); };
      const ms = (t) => { const [h, m, s] = t.replace(',', '.').split(':').map(Number); return (h * 3600 + m * 60 + s) * 1000; };
      const cues = [...srt.matchAll(/(\S+) --> (\S+)\n(.*)/g)].map(([, a, b, text]) => ({ text, start: ms(a), end: ms(b), loud: loud(ms(a) + 150, ms(b) - 150), after: loud(ms(b) + 350, ms(b) + 650) }));
      return { name: sound.download, type: String.fromCharCode(...new Uint8Array(bytes.slice(0, 4))), kb: Math.round(bytes.byteLength / 1024), seconds: pcm.duration, cues, note: document.querySelector('.condense-done [role="status"]').textContent };
    }), 'no sound file was made', 60);
    assert.deepEqual(file.cues.map((c) => c.text), LINES);
    // 5 × (2 s and 0.5 s around it) and 4 pauses of 0.4 s.
    assert.ok(Math.abs(file.seconds - 14.1) < 0.15, `${file.seconds} s instead of 14.1 s`);
    for (const c of file.cues) assert.ok(c.loud > 0.2, `“${c.text}” is not where the subtitles say: ${JSON.stringify(c)}`);
    for (const c of file.cues.slice(0, -1)) assert.ok(c.after < 0.02, `no pause after “${c.text}”: ${JSON.stringify(c)}`);
    await h.shot(PLAYER, 'condensed');
    h.say('listen', `picture off, the line hidden; ${key} shows “${hidden.text}”, the next is hidden again; ${file.name}: ${file.kb} KB ${file.type}, ${file.seconds.toFixed(1)} s of 32 s, every line where its subtitles say; “${file.note}”`);
  }

  // ------------------------------------------------------------------ write (OUT-01)
  if (h.wants('write')) {
    h.step = 'write';
    const WROTE = 'Ich trinke der Milch.';
    const RIGHT = 'Ich trinke die Milch.';
    const asked = [];
    const stub = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        const task = body.response_format?.json_schema?.name;
        if (task) asked.push({ task, user: body.messages.find((m) => m.role === 'user').content });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'stub', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ correct: false, wordRight: true, corrected: RIGHT, note: 'Milch is feminine: die Milch.' }), refusal: null }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
      });
    });
    // Beside this lane's site, clear of the stand-in service of wave11-ai.
    await new Promise((resolve) => stub.listen(process.env.E2E_SITE_PORT ? Number(process.env.E2E_SITE_PORT) + 150 : 8790, '127.0.0.1', resolve));
    try {
      // The card's word as the engine names it, so that finding it in the sentence is the real thing.
      const itemKey = (await analyse([RIGHT]))[0].Milch;
      const card = wordCard('Milch', 'milk', [scene('milch#1', 'Es gibt heute keine Milch.', 'Milch')], { itemKey, memory: memory(5, 3) });
      const met = async () => (await h.records('knowledge')).find((k) => k.lang === 'de' && k.key === itemKey)?.exposures ?? 0;
      const finish = async () => {
        await seed([card]);
        await reviewPage();
        await h.evaluate(REVIEW, KEY, ' ');
        await state((x) => x.answer, 'Space did not show the answer');
        await h.evaluate(REVIEW, KEY, ' ');
        await h.until(() => h.evaluate(REVIEW, () => (document.querySelector('.write-sentence') ? 1 : null)), 'the end of the session offers no sentence to write', 20);
        await h.evaluate(REVIEW, CLICK, ['^Write a sentence', '.write-sentence', '[data-slot="collapsible-trigger"]']);
      };
      const submit = async (label) => {
        await h.until(() => h.evaluate(REVIEW, () => (document.querySelector('.write-sentence form input') ? 1 : null)), 'no field to write in', 10);
        await h.evaluate(REVIEW, TYPE, ['.write-sentence form input', WROTE]);
        await h.until(() => h.evaluate(REVIEW, (name) => { const x = document.querySelector('.write-sentence form [data-slot="button"]'); return x?.textContent === name && x.getAttribute('aria-disabled') !== 'true' && !x.disabled ? 1 : { error: x?.textContent }; }, label), `the button does not say “${label}”`, 10);
        await h.evaluate(REVIEW, () => { document.querySelector('.write-sentence form').requestSubmit(); return 1; });
        return h.until(() => h.evaluate(REVIEW, () => document.querySelector('.write-sentence [role="status"]').innerText.replace(/\s+/g, ' ').trim() || null), 'nothing was said about the sentence', 20);
      };
      await storageSet({ ai: { enabled: false } });
      await finish();
      const before = await met();
      const plain = await submit('Check');
      assert.match(plain, /^The word is in it\./);
      assert.equal(await met(), before, 'counted without anyone checking the sentence');
      assert.equal(asked.length, 0);
      await storageSet({ ai: { enabled: true, provider: 'openai', providers: { openai: { baseUrl: `http://127.0.0.1:${stub.address().port}/v1`, apiKey: 'stub-key-not-a-secret', wordModel: 'stub', explainModel: 'stub' } }, precompute: false, dailyLimit: 0, monthlyCapUsd: 50, prices: { stub: { input: 1, output: 1 } } } });
      await finish();
      const start = await met();
      const said = await submit('Check with AI help');
      assert.ok(said.startsWith('AI You used the word well.') && said.includes(RIGHT) && said.includes('feminine'), said);
      assert.equal(asked.length, 1);
      assert.equal(asked[0].task, 'sentence_check');
      assert.ok(asked[0].user.includes(WROTE), asked[0].user);
      await h.until(async () => ((await met()) === start + 1 ? 1 : { error: `${start} → ${await met()}` }), 'the word used well was not counted', 10);
      await h.shot(REVIEW, 'write');
      await h.evaluate(REVIEW, NARROW);
      await h.shot(REVIEW, 'write-700');
      h.say('write', `off: “${plain}”, nothing counted or sent; on: one request, “${said}”`);
    } finally {
      await storageSet({ ai: { enabled: false } });
      stub.close();
    }
  }

  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(', ')}`);
} catch (error) {
  console.error(`✗ ${h.step}: ${error.stack ?? error}`);
  await h.shot(REVIEW, `failed-${h.step}`).catch(() => {});
  process.exitCode = 1;
} finally {
  await b.close();
  h.site.close();
}
