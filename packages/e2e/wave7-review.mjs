// Reviews at scale (wave 7, W36), on the local video site with a fresh profile and the usual test
// build:
//
// - start     MINE-25: the move of old frames into files ran once at start-up (nothing to move yet).
// - toast     MINE-24: E on two lines of the video; the mining toast counts the cards saved while
//             watching and its Review button opens the review page; the new card's frame is stored as
//             a Blob with its SHA-256.
// - seed      A few thousand cards written straight into the database the way version 0.1.0 stored
//             them (every frame a data URL in its media record): new cards, reviews due and not due, a
//             pair from the same line. The time to the first card on the review page, the time to the
//             first rows on the cards page, and the storage the browser reports are measured.
// - migrate   MINE-25: the move runs (`reviews:frames` with `run`); every frame is still there, as a
//             Blob whose SHA-256 is the one of the bytes seeded; no data URL is left; the same
//             measurements again.
// - browse    SRS-25: the cards page draws only the rows in view; search, select, suspend; delete one
//             card after the confirmation and undo it (its picture comes back as a file).
// - badge     SRS-31: the toolbar icon's text is the language's due count kept in storage.
// - siblings  SRS-21: of two cards from one line, due the same day, one is held back.
// - leech     SRS-13: a card forgotten six times is a leech, in the inbox; parking it suspends it.
// - workload  SRS-23: the forecast tab draws a bar a day for 30 days.
// - export    MINE-25: "Download everything" still holds the pictures: the .apkg's media list has one
//             per frame, and a picture's bytes hash to a seeded frame's.
//
//   node wave7-review.mjs <chromium|firefox> [--shots dir] [--only start,toast,seed,...] [--no-build] [--cards 3000] [--frames 600]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATCH_DOWNLOADS, CLICK, setUp, sleep } from './lib/harness.mjs';

const h = await setUp('wave7-review.mjs');
const { b, site } = h;
const argv = process.argv.slice(2);
const num = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : Number(argv[i + 1]); };
const CARDS = num('cards', 3000);
const FRAMES = num('frames', 600);
const FRAME_BYTES = 16_000;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mitaii-wave7-review-'));
const facts = {};

// ------------------------------------------------------------------ page-side helpers

/** Writes cards as 0.1.0 stored them, a batch at a time; returns the SHA-256 of every frame written. */
const SEED = async ({ from, to, frames, frameBytes, now }) => {
  const DAY = 86_400_000;
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const hashes = {};
  try {
    // A small deterministic generator, so every frame differs and none compresses.
    let s = 0x9e3779b9 ^ from;
    const next = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s >>> 0; };
    const rows = [];
    for (let i = from; i < to; i++) {
      const id = `w:de:e2e${String(i).padStart(5, '0')}`;
      const word = `Wort${String(i).padStart(5, '0')}`;
      const sentence = i < 2 ? 'Die beiden kommen aus derselben Zeile.' : `${word} steht in Zeile ${i}.`;
      const scene = { id: `${id}#1`, sentence, marks: [[0, word.length]], translation: `Line ${i}`, source: { site: 'youtube', id: 'e2e', title: i % 3 ? 'Ein Video' : 'Noch ein Video', url: 'https://www.youtube.com/watch?v=e2e', startMs: i * 1000, endMs: i * 1000 + 2500 }, hasFrame: i < frames, at: now - 40 * DAY };
      const fresh = i % 3 === 2;
      const due = i < 2 ? now - DAY : i % 10 === 0 ? now - (i % 7) * DAY - 1000 : now + ((i % 30) + 1) * DAY;
      const card = fresh && i >= 2
        ? { id, lang: 'de', kind: 'word', itemKey: `e2e${i}|x`, headword: word, gloss: `word ${i}`, scenes: [scene], created: now - 40 * DAY + i, status: 'new', due: now - 40 * DAY + i }
        : { id, lang: 'de', kind: 'word', itemKey: `e2e${i}|x`, headword: word, gloss: `word ${i}`, scenes: [scene], created: now - 40 * DAY + i, status: 'review', due, introduced: now - 30 * DAY,
            memory: { stability: 4 + (i % 50), difficulty: 5, stabilityFast: 4 + (i % 50), lastReview: due - 5 * DAY, due, reps: 3, lapses: i % 13 === 0 ? 2 : 0 } };
      let media;
      if (i < frames) {
        const bytes = new Uint8Array(frameBytes);
        bytes.set([0xff, 0xd8, 0xff, 0xe0]);
        for (let k = 4; k < bytes.length; k += 4) { const v = next(); bytes[k] = v; bytes[k + 1] = v >>> 8; bytes[k + 2] = v >>> 16; bytes[k + 3] = v >>> 24; }
        let text = '';
        for (let k = 0; k < bytes.length; k += 0x8000) text += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
        media = { id: scene.id, cardId: id, data: `data:image/jpeg;base64,${btoa(text)}` };
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        hashes[scene.id] = Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('');
      }
      rows.push({ card, media });
    }
    const tx = db.transaction(['cards', 'media'], 'readwrite');
    for (const { card, media } of rows) {
      tx.objectStore('cards').put(card);
      if (media) tx.objectStore('media').put(media);
    }
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
    return hashes;
  } finally { db.close(); }
};

/** The media records' frames: how many are Blobs or data URLs, and the SHA-256 of every Blob. */
const FRAMES_NOW = async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const rows = await new Promise((res, rej) => { const r = db.transaction('media').objectStore('media').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const out = { rows: rows.length, blobs: 0, dataUrls: 0, hashOk: 0, hashBad: [], hashes: {} };
    for (const row of rows) {
      if (typeof row.data === 'string') out.dataUrls++;
      if (row.frame instanceof Blob) {
        out.blobs++;
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await row.frame.arrayBuffer()));
        const hex = Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('');
        out.hashes[row.id] = hex;
        if (hex === row.frameHash) out.hashOk++; else out.hashBad.push(row.id);
      }
    }
    return out;
  } finally { db.close(); }
};

const ESTIMATE = async () => { const e = await navigator.storage.estimate(); return { usage: e.usage, details: e.usageDetails ?? null }; };

/** Waits in the page for `selector`, then says when it appeared (ms after the page started loading). */
const APPEARED = async (selector) => {
  if (document.querySelector(selector)) return { ms: Math.round(performance.now()), already: true };
  return new Promise((res) => {
    const tick = () => (document.querySelector(selector) ? res({ ms: Math.round(performance.now()), already: false }) : requestAnimationFrame(tick));
    tick();
    setTimeout(() => res({ error: `no ${selector} after 20 s` }), 20_000);
  });
};

/** Types into a React-controlled input as a learner would (the value setter, then an input event). */
const TYPE = ([selector, value]) => {
  const input = document.querySelector(selector);
  if (!input) throw new Error(`no ${selector}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
};

const CARDS_PAGE = () => ({
  options: document.querySelectorAll('[role="listbox"] [role="option"]').length,
  setsize: document.querySelector('[role="option"]')?.getAttribute('aria-setsize') ?? null,
  counts: document.querySelector('.counts')?.textContent ?? null,
  status: document.querySelector('.browser-status')?.innerText.replace(/\n+/g, ' | ') ?? null,
  dialog: document.querySelector('[role="alertdialog"]')?.innerText.replace(/\n+/g, ' | ') ?? null,
});

const LINE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const line = r?.querySelector('.line');
  return line && !line.hidden ? line.textContent : null;
};

const SEEK = async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  v.pause();
  return 1;
};

/** E with a line up; waits for the toast; returns its parts. */
const MINE = async () => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const before = r.querySelector('.toast .toast-note')?.textContent ?? '';
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
  for (let i = 0; i < 80; i++) {
    await new Promise((res) => setTimeout(res, 100));
    const note = r.querySelector('.toast.open .toast-note')?.textContent ?? '';
    if (note && note !== before) return { text: r.querySelector('.toast.open').innerText.replace(/\n+/g, ' | '), note, link: r.querySelector('.toast-link')?.getAttribute('aria-label') ?? null };
  }
  return { error: `no new toast (before: “${before}”)` };
};

// ------------------------------------------------------------------ helpers

const origin = async () => h.extensionOrigin();
const DUE_KEY = 'dueCounts';
const storageGet = (key) => h.inExtension(async (k) => (await (globalThis.browser ?? chrome).storage.local.get(k))[k] ?? null, key);
const badge = () => h.inExtension(async () => (globalThis.browser ?? chrome).action.getBadgeText({}));

/** Opens an extension page in the driver's tab and measures the time until `selector` shows. */
async function timeTo(page, selector, what) {
  await b.goto(`${await origin()}/${page}`);
  const part = `/${page.replace(/[?#].*/, '')}`;
  await h.until(async () => ((await b.tabs()).some((u) => u.includes(part)) ? 1 : null), `${page} did not open`, 30);
  const t = await h.until(() => h.evaluate(part, APPEARED, selector), what, 40);
  return t;
}

const seeded = {}; // scene id → SHA-256 of the seeded bytes

try {
  // The welcome page stays open: Chromium may have opened it in the driver's own tab, which
  // closing it would take away.
  await h.extensionOrigin();

  // ------------------------------------------------------------------ start

  if (h.wants('start')) {
    const state = await h.until(async () => { const s = await h.message({ type: 'reviews:frames' }); return s?.done ? s : null; }, 'the frame move did not run at start-up', 30);
    h.say('start', `the move of frames into files ran at start-up: done, ${state.report?.before ?? 0} frames before, ${state.report?.moved ?? 0} moved`);
  }

  // ------------------------------------------------------------------ toast

  if (h.wants('toast')) {
    await h.open(`${site.origin}/plain.html`);
    await h.until(() => h.evaluate('plain.html', LINE), 'no subtitle line over the video', 30);
    await h.evaluate('plain.html', SEEK, 2);
    await h.until(() => h.evaluate('plain.html', LINE), 'no line at 2 s', 10);
    const first = await h.until(() => h.evaluate('plain.html', MINE), 'the first card was not saved', 20);
    assert.match(first.note, /^1 card saved while watching$/, JSON.stringify(first));
    assert.equal(first.link, 'Review your cards'); // W44 (wave 9) renamed the link so its name holds the visible label
    await h.evaluate('plain.html', SEEK, 5);
    await sleep(800);
    const second = await h.until(() => h.evaluate('plain.html', MINE), 'the second card was not saved', 20);
    assert.match(second.note, /^2 cards saved while watching$/, JSON.stringify(second));
    await h.shot('plain.html', 'toast');
    await h.evaluate('plain.html', () => { document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.toast-link').click(); return 1; });
    await h.until(async () => ((await b.tabs()).some((u) => u.includes('/review.html')) ? 1 : null), 'the Review button did not open the review page', 15);
    const frames = await h.inExtension(FRAMES_NOW);
    assert.ok(frames.blobs >= 1 && frames.dataUrls === 0 && frames.hashBad.length === 0, JSON.stringify({ ...frames, hashes: undefined }));
    h.say('toast', `“${second.text}”; its Review button opened review.html; the mined frames are ${frames.blobs} Blob(s) with matching SHA-256, no data URL`);
  }

  // ------------------------------------------------------------------ seed and measure

  const measure = async (label) => {
    const review = await timeTo('review.html', '[data-slot="button"]', 'the review page showed no button');
    const firstCard = await h.until(() => h.evaluate('/review.html', APPEARED, '.sentence, .prompt-word'), 'the review page showed no card', 30);
    const cards = await timeTo('cards.html', '[role="option"]', 'the cards page showed no rows');
    const page = await h.evaluate('/cards.html', CARDS_PAGE);
    const estimate = await h.inExtension(ESTIMATE);
    // The review page's own wait, measured where it happens: planning the day and reading the first card.
    const plan = await h.inExtension(async () => {
      const api = globalThis.browser ?? chrome;
      const times = [];
      let first;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        const q = await api.runtime.sendMessage({ type: 'reviews:queue', lang: 'de' });
        first = q.value.ids[0];
        await api.runtime.sendMessage({ type: 'cardView', id: first });
        times.push(Math.round(performance.now() - t0));
      }
      return times.sort((a, b) => a - b)[1];
    });
    const out = { planMs: plan, reviewMs: firstCard.ms, reviewAlready: firstCard.already || review.already, cardsMs: cards.ms, cardsAlready: cards.already, rows: page.options, counts: page.counts, usage: estimate.usage, details: estimate.details };
    h.note(`${label}: day planned and first card read in ${out.planMs} ms (median of 3); review page first card at ${out.reviewMs} ms${out.reviewAlready ? ' (or sooner)' : ''}; cards page first rows at ${out.cardsMs} ms, ${out.rows} rows drawn of ${out.counts}; storage ${(out.usage / 1e6).toFixed(1)} MB${out.details ? ` ${JSON.stringify(out.details)}` : ''}`);
    return out;
  };

  if (h.wants('seed')) {
    const now = Date.now();
    const empty = await h.inExtension(ESTIMATE);
    const started = Date.now();
    for (let from = 0; from < CARDS; from += 250) Object.assign(seeded, await h.inExtension(SEED, { from, to: Math.min(CARDS, from + 250), frames: FRAMES, frameBytes: FRAME_BYTES, now }));
    const before = await h.inExtension(FRAMES_NOW);
    assert.equal(before.dataUrls, FRAMES);
    h.say('seed', `${CARDS} cards with ${FRAMES} frames of ${FRAME_BYTES / 1000} kB as data URLs (0.1.0's format) in ${((Date.now() - started) / 1000).toFixed(1)} s; storage ${(empty.usage / 1e6).toFixed(1)} MB before seeding`);
    facts.before = await measure('before the move');
    await h.shot('cards.html', 'cards-before');
  }

  // ------------------------------------------------------------------ migrate

  if (h.wants('migrate')) {
    const started = Date.now();
    // Not awaited inside one evaluation: Firefox's debugger gives an evaluation 20 s.
    await h.inExtension(() => { window.__move = (globalThis.browser ?? chrome).runtime.sendMessage({ type: 'reviews:frames', run: true }).then((r) => (window.__moved = r)); return 1; });
    const reply = await h.until(() => h.inExtension(() => window.__moved ?? null), 'the move did not finish', 300);
    const tookMs = Date.now() - started;
    assert.ok(reply.ok, JSON.stringify(reply));
    const { report } = reply.value;
    assert.ok(reply.value.done, JSON.stringify(reply.value));
    assert.deepEqual(report.lost, []);
    assert.equal(report.failed, 0);
    assert.ok(report.after >= report.before, JSON.stringify(report));
    const after = await h.inExtension(FRAMES_NOW);
    assert.equal(after.dataUrls, 0, 'a data URL was left');
    assert.equal(after.hashBad.length, 0, `stored hash differs: ${after.hashBad.slice(0, 5)}`);
    const missing = Object.keys(seeded).filter((id) => after.hashes[id] !== seeded[id]);
    assert.deepEqual(missing.slice(0, 5), [], `${missing.length} seeded frames are missing or changed`);
    h.say('migrate', `${report.moved} frames moved in ${(tookMs / 1000).toFixed(1)} s (${report.before} before, ${report.after} after, ${report.failed} failed, ${report.unreadable} unreadable, none lost); all ${Object.keys(seeded).length} seeded frames are Blobs with the seeded bytes' SHA-256; ${(report.textBefore / 1e6).toFixed(1)} MB of data URL text became ${(report.bytesAfter / 1e6).toFixed(1)} MB of files`);
    facts.after = await measure('after the move');
    await h.shot('cards.html', 'cards-after');
    // A second run has nothing to do.
    const again = await h.message({ type: 'reviews:frames', run: true });
    assert.equal(again.report.moved, 0);
  }

  // ------------------------------------------------------------------ browse

  if (h.wants('browse')) {
    if (!(await b.tabs()).some((u) => u.includes('/cards.html'))) await timeTo('cards.html', '[role="option"]', 'the cards page showed no rows');
    const page = await h.evaluate('/cards.html', CARDS_PAGE);
    assert.ok(page.options > 3 && page.options < 80, `rows drawn: ${page.options}`);
    assert.equal(Number(page.setsize), Number(page.counts.match(/of ([\d,]+)/)[1].replace(/,/g, '')));
    // Search, select what is shown, suspend.
    await h.evaluate('/cards.html', TYPE, ['input[type="search"]', 'Wort0004']);
    await h.until(async () => { const p = await h.evaluate('/cards.html', CARDS_PAGE); return /^10 of/.test(p.counts ?? '') ? p : null; }, 'the search did not narrow the list to 10', 10);
    await h.evaluate('/cards.html', CLICK, ['^Select all shown$']);
    await h.until(async () => { const p = await h.evaluate('/cards.html', CARDS_PAGE); return /10 selected/.test(p.counts) ? p : null; }, 'selecting all shown did not select 10', 10);
    await h.evaluate('/cards.html', CLICK, ['^Suspend$', '.bulk']);
    const suspended = await h.until(async () => { const p = await h.evaluate('/cards.html', CARDS_PAGE); return /10 cards suspended/.test(p.status ?? '') ? p : null; }, 'suspending said nothing', 10);
    const rows = (await h.message({ type: 'reviews:browse', lang: 'de' })).rows.filter((r) => r.headword.startsWith('Wort0004'));
    assert.ok(rows.every((r) => r.state === 'suspended'), JSON.stringify(rows.map((r) => r.state)));
    // Delete one card after the confirmation, then undo.
    await h.evaluate('/cards.html', TYPE, ['input[type="search"]', 'Wort00041']);
    await h.until(async () => { const p = await h.evaluate('/cards.html', CARDS_PAGE); return /^1 of/.test(p.counts ?? '') ? p : null; }, 'the search did not find Wort00041', 10);
    await h.evaluate('/cards.html', CLICK, ['^Select all shown$']);
    await h.evaluate('/cards.html', CLICK, ['^Delete$', '.bulk']);
    const asked = await h.until(async () => { const p = await h.evaluate('/cards.html', CARDS_PAGE); return p.dialog ? p : null; }, 'no confirmation before deleting', 10);
    assert.match(asked.dialog, /Delete 1 card\?/);
    await h.shot('cards.html', 'delete-confirm');
    await h.evaluate('/cards.html', CLICK, ['^Delete$', '[role="alertdialog"]']);
    await h.until(async () => { const p = await h.evaluate('/cards.html', CARDS_PAGE); return /1 card deleted/.test(p.status ?? '') ? p : null; }, 'deleting said nothing', 10);
    const gone = (await h.message({ type: 'reviews:browse', lang: 'de' })).rows.some((r) => r.headword === 'Wort00041');
    assert.equal(gone, false, 'the card is still there');
    await h.evaluate('/cards.html', CLICK, ['^Undo$', '.browser-status']);
    await h.until(async () => { const p = await h.evaluate('/cards.html', CARDS_PAGE); return /brought back/.test(p.status ?? '') ? p : null; }, 'undo said nothing', 10);
    const back = (await h.message({ type: 'reviews:browse', lang: 'de' })).rows.find((r) => r.headword === 'Wort00041');
    assert.ok(back, 'the card did not come back');
    const frames = await h.inExtension(FRAMES_NOW);
    const id = 'w:de:e2e00041#1';
    if (seeded[id]) assert.equal(frames.hashes[id], seeded[id], 'its picture did not come back as the same file');
    h.say('browse', `${page.options} rows drawn of ${page.counts} (aria-setsize ${page.setsize}); search “Wort0004” → 10, selected and suspended (“${suspended.status}”); “Wort00041” deleted after “${asked.dialog.split(' | ')[0]}” and brought back by Undo${seeded[id] ? ', its picture again a file with the same SHA-256' : ''}`);
  }

  // ------------------------------------------------------------------ badge

  if (h.wants('badge')) {
    // Counted after the last change (a suspend, so the browse step's undo is not needed for it).
    const changed = Date.now();
    await h.message({ type: 'reviews:bulk', ids: ['w:de:e2e00007'], action: 'suspend' });
    const shown = await h.until(async () => {
      const counts = await storageGet(DUE_KEY);
      const text = await badge();
      const de = counts?.de;
      if (!de || de.at < changed) return null;
      const want = de.due + de.fresh > 999 ? '999+' : de.due + de.fresh > 0 ? String(de.due + de.fresh) : '';
      return text === want && text ? { text, de } : null;
    }, 'the icon does not show the due count', 20);
    const plan = await h.message({ type: 'reviews:queue', lang: 'de' });
    assert.equal(shown.de.due, plan.due, `the icon's count is not today's plan: ${JSON.stringify(shown.de)} vs ${plan.due} + ${plan.fresh}`);
    assert.equal(shown.de.fresh, plan.fresh);
    h.say('badge', `counted again ${((shown.de.at - changed) / 1000).toFixed(1)} s after a suspend, the toolbar icon says “${shown.text}” (storage: ${shown.de.due} due + ${shown.de.fresh} new for German, as today's plan)`);
  }

  // ------------------------------------------------------------------ siblings

  if (h.wants('siblings') && h.wants('seed')) {
    const plan = await h.message({ type: 'reviews:queue', lang: 'de' });
    const pair = ['w:de:e2e00000', 'w:de:e2e00001'].filter((id) => plan.ids.includes(id));
    assert.equal(pair.length, 1, `both cards from one line are in today's reviews: ${pair}`);
    assert.ok(plan.siblingsHeld >= 1, JSON.stringify(plan.siblingsHeld));
    h.say('siblings', `of two cards from one line, due the same day, only ${pair[0]} is in today's ${plan.due} reviews (${plan.siblingsHeld} held back)`);
  }

  // ------------------------------------------------------------------ leech

  if (h.wants('leech') && h.wants('seed')) {
    const id = 'w:de:e2e00004'; // a review card: each "again" on it is a lapse
    let last;
    for (let i = 0; i < 6; i++) last = await h.message({ type: 'reviews:answer', id, rating: 'again' });
    assert.equal(last.leech, true, JSON.stringify(last.card.memory));
    const inbox = await h.message({ type: 'reviews:inbox', lang: 'de' });
    assert.ok(inbox.find((c) => c.id === id)?.flags?.includes('leech'), 'the leech is not in the inbox');
    const { card } = await h.message({ type: 'reviews:leech', id, action: 'park' });
    assert.equal(card.status, 'suspended');
    const days = Math.round((card.parkedUntil - Date.now()) / 86_400_000);
    h.say('leech', `forgotten six times, ${card.headword} became a leech (${card.memory.lapses} lapses) and went to the inbox; parked for ${days} days`);
  }

  // ------------------------------------------------------------------ workload

  if (h.wants('workload')) {
    await timeTo('cards.html#workload', '.bars [role="listitem"]', 'the forecast drew no bars');
    const chart = await h.until(() => h.evaluate('/cards.html', () => {
      const bars = [...document.querySelectorAll('.bars [role="listitem"]')];
      return bars.length ? { bars: bars.length, first: bars[0].getAttribute('aria-label'), summary: document.querySelector('.workload')?.innerText.split('\n').filter(Boolean).slice(0, 5).join(' | ') } : null;
    }), 'the forecast drew no bars', 20);
    assert.equal(chart.bars, 30);
    await h.shot('cards.html', 'workload');
    h.say('workload', `${chart.bars} bars; today: “${chart.first}”; ${chart.summary.slice(0, 300)}`);
  }

  // ------------------------------------------------------------------ export

  if (h.wants('export')) {
    await h.open(`${await origin()}/options.html#data`);
    // Not '/options.html': the helper tab is an options page too.
    await h.evaluate('options.html#data', CATCH_DOWNLOADS);
    await h.until(() => h.evaluate('options.html#data', CLICK, ['Download everything']), 'no “Download everything” button', 20);
    const exported = await h.until(() => h.evaluate('options.html#data', () => { const d = window.__downloads.find((x) => x.name.endsWith('.zip')); return d?.done ? d : null; }), 'no export download', 180);
    const zipFile = path.join(tmp, exported.name);
    fs.writeFileSync(zipFile, Buffer.from(exported.base64, 'base64'));
    const outDir = path.join(tmp, 'export');
    execFileSync('unzip', ['-q', '-o', zipFile, '-d', outDir]);
    const listing = execFileSync('unzip', ['-Z1', zipFile], { encoding: 'utf8' }).trim().split('\n');
    const apkgName = listing.find((n) => /de.*\.apkg$/.test(n)) ?? listing.find((n) => n.endsWith('.apkg'));
    assert.ok(apkgName, `no .apkg in the export: ${listing.join(', ')}`);
    const apkgDir = path.join(tmp, 'apkg');
    execFileSync('unzip', ['-q', '-o', path.join(outDir, apkgName), '-d', apkgDir]);
    const media = JSON.parse(fs.readFileSync(path.join(apkgDir, 'media'), 'utf8'));
    const pictures = Object.entries(media).filter(([, name]) => /\.(jpe?g|png|webp)$/i.test(name));
    const want = (h.wants('seed') ? FRAMES : 0) + (h.wants('toast') ? 1 : 0);
    assert.ok(pictures.length >= want, `${pictures.length} pictures in the .apkg, ${want} expected`);
    const known = new Set(Object.values(seeded));
    const matching = pictures.filter(([file]) => known.has(createHash('sha256').update(fs.readFileSync(path.join(apkgDir, file))).digest('hex'))).length;
    if (h.wants('seed')) assert.equal(matching, FRAMES, `${matching} of the .apkg's pictures have a seeded frame's bytes`);
    h.say('export', `${exported.name} (${(exported.size / 1e6).toFixed(1)} MB): ${apkgName} holds ${pictures.length} pictures${h.wants('seed') ? `, ${matching} of them byte for byte a seeded frame` : ''}`);
  }

  if (facts.before && facts.after) {
    const mb = (x) => (x / 1e6).toFixed(1);
    h.note(`before → after the move: storage ${mb(facts.before.usage)} → ${mb(facts.after.usage)} MB; plan + first card ${facts.before.planMs} → ${facts.after.planMs} ms; review page ${facts.before.reviewMs} → ${facts.after.reviewMs} ms; cards page ${facts.before.cardsMs} → ${facts.after.cardsMs} ms`);
    console.log(`MEASURE ${JSON.stringify({ browser: b.version, cards: CARDS, frames: FRAMES, frameBytes: FRAME_BYTES, before: facts.before, after: facts.after })}`);
  }
  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(', ')}`);
} catch (error) {
  console.error(`✗ ${h.step}: ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
