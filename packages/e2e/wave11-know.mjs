// Knowing words, wave 11 (W54), on the local video site with a fresh profile and the usual test build.
//
// - due       SRS-15: a card for “Zeit” made due; the video's first line draws a dot over “Zeit” only.
// - gotit     SRS-16: with “Review due words where you meet them” on, Y passes the card: a “good” answer
//             with `source: 'wild'` in the review log, and the dot goes.
// - infer     KNOW-08: “Ich” and “habe” taken as known; pinning “leider” (a lookup) gives them an `inferred`
//             event; Settings → Knowing words lists the guess, and “Take back” withdraws it (the estimate
//             returns to what it was).
// - heard     KNOW-19: with listen-first on, a line held back until it was said is recorded as heard for its
//             words; the pinned panel of one says how it is read and caught by ear.
// - expr      KNOW-16: “Auf jeden Fall” gets a bracket (start and end marks); pinning “jeden” looks the
//             expression up as its own item (its bracket turns “looked up”); E saves the expression, and the
//             expression's own record follows its card (learning).
// - compact   KNOW-26: the log compacted now (everything older than a minute ahead); a dry-run rebuild finds
//             nothing different; the settings page reports it.
// - ear       KNOW-27, LISTEN-02: words missed by ear listed, and a title's reading and listening scores.
//
//   node wave11-know.mjs <chromium|firefox> [--shots dir] [--only due,gotit,infer,heard,expr,compact,ear] [--no-build]
import assert from 'node:assert/strict';
import { setUp, sleep } from './lib/harness.mjs';
import { firefoxChrome } from './lib/keys.mjs';
import { GERMAN_LINES as GERMAN } from './lib/site.mjs';

const h = await setUp('wave11-know.mjs');
const { b, site } = h;
const DAY = 86_400_000;
const MIN = 60_000;
const FIRST = GERMAN[0]; // "Ich habe heute leider keine Zeit."

// ------------------------------------------------------------------ page-side helpers

const SEEK = async ([s, play]) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return 1;
};

const LINE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const line = r?.querySelector('.line');
  if (!line || line.hidden) return null;
  return { text: line.textContent, held: !r.querySelector('.held')?.hidden, words: [...line.querySelectorAll('.word')].map((w) => ({ text: w.textContent, cls: w.className })) };
};

const KEY = (k) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: `Key${k.toUpperCase()}`, bubbles: true, cancelable: true }));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  return new Promise((res) => setTimeout(() => res(r.querySelector('.flash, .toast, .message')?.textContent ?? ''), 900));
};

/** Pins a word (hover, then a click), returns the panel's text, then closes it, or presses `keys` while it is open. */
const PIN = async ([text, keys = []]) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(300);
  word.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await pause(1800);
  const popup = (r.querySelector('.popup')?.innerText ?? '').replace(/\n+/g, ' | ');
  for (const k of keys) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k.key, code: k.code, shiftKey: Boolean(k.shift), bubbles: true, cancelable: true }));
    await pause(1200);
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  await pause(300);
  return { popup, cls: word.className };
};

// ------------------------------------------------------------------ background helpers

const tokensOf = async (line) => (await h.message({ type: 'analyze', lang: 'de', lines: [line] })).lines[0].filter((t) => t.isWord && t.itemKey);
const recordOf = async (key) => (await h.records('knowledge')).find((r) => r.lang === 'de' && r.key === key);
const setLocal = (items) => h.inExtension(async (items) => {
  const api = globalThis.browser ?? chrome;
  for (const [k, v] of Object.entries(items)) {
    const old = (await api.storage.local.get(k))[k];
    await api.storage.local.set({ [k]: v && typeof v === 'object' && old && typeof old === 'object' ? { ...old, ...v } : v });
  }
  return 1;
}, items);

/** Makes the word's card due a minute ago, as if it had been reviewed three days back. */
const makeDue = (itemKey) => h.inExtension(async (itemKey) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const tx = db.transaction('cards', 'readwrite');
    const store = tx.objectStore('cards');
    const all = await new Promise((res) => { const r = store.getAll(); r.onsuccess = () => res(r.result); });
    const card = all.find((c) => c.itemKey === itemKey);
    if (!card) return null;
    const now = Date.now();
    const due = now - 60_000;
    store.put({ ...card, status: 'review', due, introduced: now - 4 * 86_400_000, memory: { stability: 3, difficulty: 5, stabilityFast: 3, lastReview: now - 3 * 86_400_000, due, reps: 2, lapses: 0 } });
    await new Promise((res) => { tx.oncomplete = res; });
    return card.id;
  } finally { db.close(); }
}, itemKey);

async function go(url) {
  // The harness's helper tab is `options.html?e2e-helper`: it is never closed, and the settings page is
  // told apart from it by its hash.
  const part = url.replace(/^[a-z-]+:\/\/[^/]+/, '').replace(/\?.*/, '');
  const open = async () => (await b.tabs()).filter((u) => u.includes(part) && !u.includes('e2e-helper')).length;
  const before = await open();
  await h.inExtension(async (u) => {
    const api = globalThis.browser ?? chrome;
    const path = new URL(u).pathname;
    const old = (await api.tabs.query({})).filter((t) => t.url && new URL(t.url).pathname === path && !t.url.includes('e2e-helper'));
    if (old.length) await api.tabs.remove(old.map((t) => t.id));
    return 1;
  }, url);
  // The page's old tab must be gone from the driver's list first, or the checks below would run in it.
  if (before) await h.until(async () => ((await open()) === 0 ? 1 : null), `the old ${part} tab did not close`, 15);
  await h.inExtension(async (u) => {
    await (globalThis.browser ?? chrome).tabs.create({ url: u, active: true });
    return 1;
  }, url);
  await h.until(async () => (await b.tabs()).some((u) => u.includes(part)) && (await h.evaluate(part, () => document.readyState === 'complete')), `${url} did not load`);
  await focusTab(part);
  return part;
}

/** Gives the tab the focus a learner's tab has (the hidden test window does not get it by itself). */
async function focusTab(part) {
  if (b.name === 'chromium') {
    const page = (await b.browser.pages()).find((p) => p.url().includes(part));
    await page?.bringToFront();
    await page?.evaluate(() => window.focus());
    return;
  }
  await firefoxChrome(b.rdp, `
    const win = Services.wm.getMostRecentWindow('navigator:browser');
    const tab = win.gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec.includes(${JSON.stringify(part)}));
    if (!tab) return { error: 'no tab' };
    win.gBrowser.selectedTab = tab;
    win.focus();
    tab.linkedBrowser.focus();
    await new Promise((r) => win.setTimeout(r, 300));
    return { ok: true };
  `);
}

async function park() {
  try {
    await h.open(`${await h.extensionOrigin()}/popup.html`);
  } catch (error) {
    console.log(`  (the driver's tab could not be parked: ${String(error).split('\n')[0]})`);
  }
}

async function openVideo(page = 'plain.html') {
  await go(`${site.origin}/${page}`);
  await h.until(() => h.evaluate(page, LINE), `no subtitle line over ${page}`, 30);
}

await h.closeWelcome();
await park();
const tokens = await tokensOf(FIRST);
const word = (text) => { const t = tokens.find((x) => x.text === text); assert.ok(t, `no ${text} in ${JSON.stringify(tokens.map((x) => x.text))}`); return t; };
const zeit = word('Zeit');
const ich = word('Ich');
const habe = word('habe');
const leider = word('leider');
// KNOW-08 needs words taken as known in the line before the video opens (the overlay asks for the
// line's states once; events written behind its back show only when the page is opened again).
if (h.wants('infer')) {
  for (const t of [ich, habe]) await h.message({ type: 'knowledge:testEvents', lang: 'de', key: t.itemKey, events: [{ type: 'assumeKnown', at: Date.now() - DAY }] });
}

try {
  // ------------------------------------------------------------------ due and got it

  if (h.wants('due') || h.wants('gotit')) {
    const mined = await h.message({ type: 'mine', card: { lang: 'de', kind: 'word', itemKey: zeit.itemKey, headword: 'Zeit', gloss: 'time', scene: { sentence: FIRST, marks: [[29, 33]], source: { site: 'web', id: 'plain', title: 'Plain video', url: `${site.origin}/plain.html`, startMs: 0, endMs: 4000 } } } });
    assert.ok(mined.card?.id, JSON.stringify(mined));
    const cardId = await makeDue(zeit.itemKey);
    assert.ok(cardId, 'no card to make due');
    await setLocal({ knowingSettings: { wildReview: true } });
    await openVideo();
    await h.evaluate('plain.html', SEEK, [1, false]);
    const line = await h.until(async () => { const l = await h.evaluate('plain.html', LINE); return l?.words.some((w) => /\bdue\b/.test(w.cls)) ? l : null; }, 'no word of the first line has a due dot', 20);
    const dotted = line.words.filter((w) => /\bdue\b/.test(w.cls)).map((w) => w.text);
    assert.deepEqual(dotted, ['Zeit'], JSON.stringify(line.words));
    const dot = await h.evaluate('plain.html', () => {
      const w = [...document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.word')].find((x) => x.textContent === 'Zeit');
      const s = getComputedStyle(w, '::after');
      return { content: s.content, width: s.width, background: s.backgroundColor };
    });
    assert.notEqual(dot.content, 'none', JSON.stringify(dot));
    await h.shot('plain.html', 'due-dot');
    h.say('due', `only “Zeit” (card due) has the dot (${dot.width}, ${dot.background})`);

    if (h.wants('gotit')) {
      const flash = await h.evaluate('plain.html', KEY, 'y');
      const log = await h.until(async () => { const l = (await h.records('reviews')).filter((r) => r.cardId === cardId); return l.some((r) => r.source === 'wild') ? l : null; }, 'Y did not answer the due card', 15);
      const wild = log.find((r) => r.source === 'wild');
      assert.equal(wild.rating, 'good');
      const after = await h.until(async () => { const l = await h.evaluate('plain.html', LINE); return l && !l.words.some((w) => /\bdue\b/.test(w.cls)) ? l : null; }, 'the dot stayed after Y', 10);
      assert.ok(after);
      await h.shot('plain.html', 'got-it');
      h.say('gotit', `Y passed the card (“good”, source wild in the review log); flash “${flash}”; the dot is gone`);
    }
  }

  // ------------------------------------------------------------------ sentence inference

  if (h.wants('infer')) {
    const before = await recordOf(ich.itemKey);
    if (!(await h.evaluate('plain.html', LINE).catch(() => null))) await openVideo();
    await h.evaluate('plain.html', SEEK, [1, false]);
    await h.until(async () => { const l = await h.evaluate('plain.html', LINE); return l?.words.find((w) => w.text === 'Ich' && /\bknown\b/.test(w.cls)) ? l : null; }, '“Ich” is not drawn as known', 15);
    const pinned = await h.evaluate('plain.html', PIN, ['leider']);
    assert.ok(!pinned.error, pinned.error);
    const guess = await h.until(async () => (await h.message({ type: 'knowledge:inferences', lang: 'de' })).find((g) => g.lookedUp === leider.itemKey) ?? null, 'the lookup gave no inference', 15);
    const keys = guess.words.map((w) => w.key);
    assert.ok(keys.includes(ich.itemKey) && keys.includes(habe.itemKey), JSON.stringify(guess));
    assert.ok(!keys.includes(leider.itemKey));
    const history = await h.message({ type: 'knowledge:history', lang: 'de', key: ich.itemKey });
    assert.equal(history[0].type, 'inferred', JSON.stringify(history.slice(0, 3)));
    const raised = await recordOf(ich.itemKey);
    assert.ok(raised.pKnown > before.pKnown, `${raised.pKnown} > ${before.pKnown}`);
    assert.equal(raised.state, 'known');

    const page = await go(`${await h.extensionOrigin()}/options.html#knowing`);
    const listed = await h.until(async () => h.evaluate(page, () => document.querySelector('.knowing-guesses')?.innerText.replace(/\n+/g, ' | ') || null), 'the settings page lists no guess', 15);
    assert.match(listed, /You looked up “leider”/, listed);
    await h.shot(page, 'guesses');
    await h.evaluate(page, () => { [...document.querySelectorAll('.knowing-guesses [data-slot="button"], .knowing-guesses button')].find((x) => /Take back/.test(x.textContent))?.click(); return 1; });
    const back = await h.until(async () => { const r = await recordOf(ich.itemKey); return (r.inferred ?? 0) === 0 ? r : null; }, '“Take back” did not withdraw the inference', 10);
    assert.equal(back.pKnown, before.pKnown);
    await h.until(async () => h.evaluate(page, () => /Taken back/.test(document.querySelector('.knowing-guesses')?.textContent ?? '') || null), 'the list does not say it was taken back', 10);
    h.say('infer', `pinning “leider” gave ${keys.length} plain words of the line an inference (${keys.map((k) => k.split('|')[0]).join(', ')}); estimate ${before.pKnown} → ${raised.pKnown}; listed in Settings and taken back (${back.pKnown})`);
  }

  // ------------------------------------------------------------------ listen-first lines count as heard

  if (h.wants('heard')) {
    await setLocal({ watching: { listenFirst: true } });
    await openVideo();
    const second = await tokensOf(GERMAN[1]); // "Wir gehen morgen zusammen ins Kino."
    const kino = second.find((t) => t.text === 'Kino');
    // Play the second line through: it is held back while said, shown once it has been.
    await h.evaluate('plain.html', SEEK, [4.2, true]);
    const record = await h.until(async () => { const r = await recordOf(kino.itemKey); return (r?.heard ?? 0) >= 1 ? r : null; }, 'the listen-first line was not recorded as heard', 25);
    await h.evaluate('plain.html', SEEK, [6, false]);
    const channels = await h.message({ type: 'knowledge:channels', lang: 'de', key: kino.itemKey });
    assert.ok(channels.measured && channels.heard >= 1, JSON.stringify(channels));
    await setLocal({ watching: { listenFirst: false } });
    await h.evaluate('plain.html', SEEK, [6, false]);
    const shown = await h.until(async () => { const l = await h.evaluate('plain.html', LINE); return l?.text.includes('Kino') ? l : null; }, 'the second line is not shown', 10);
    assert.ok(shown);
    const pinned = await h.evaluate('plain.html', PIN, ['Kino']);
    // W70: the figures are under "More" at the panel's end.
    pinned.popup = await h.evaluate('plain.html', async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      if (r.querySelector('.popup .panel-more-toggle')?.getAttribute('aria-expanded') === 'false') r.querySelector('.popup .panel-more-toggle').click();
      await new Promise((res) => setTimeout(res, 300));
      return r.querySelector('.popup').innerText.replace(/\n+/g, ' | ');
    });
    assert.match(pinned.popup, /by ear/, pinned.popup);
    h.say('heard', `“Kino” heard ${record.heard}× (read ${record.exposures ?? 0}×); ear ${channels.ear} vs reading ${channels.reading}; panel: “${pinned.popup.match(/[^|]*by ear[^|]*/)?.[0].trim()}”`);
  }

  // ------------------------------------------------------------------ expressions as items

  if (h.wants('expr')) {
    await openVideo('words.html');
    await h.evaluate('words.html', SEEK, [1, false]);
    const line = await h.until(async () => { const l = await h.evaluate('words.html', LINE); return l?.text.startsWith('Auf') && l.words.some((w) => /expr-start/.test(w.cls)) ? l : null; }, 'the expression has no bracket', 20);
    const cls = (t) => line.words.find((w) => w.text === t)?.cls ?? '';
    assert.match(cls('Auf'), /\bexpr-start\b/);
    assert.match(cls('Fall'), /\bexpr-end\b/);
    assert.match(cls('jeden'), /\bexpr-new\b/);
    const [tok] = (await h.message({ type: 'analyze', lang: 'de', lines: ['Auf jeden Fall bleibe ich zu Hause.'] })).lines;
    const exprKey = tok.find((t) => t.expression)?.expression.itemKey;
    assert.ok(exprKey);
    await h.shot('words.html', 'expression-new');
    const pinned = await h.evaluate('words.html', PIN, ['jeden', [{ key: 'e', code: 'KeyE' }]]);
    assert.ok(!pinned.error, pinned.error);
    const record = await h.until(async () => { const r = await recordOf(exprKey); return r?.state === 'learning' ? r : null; }, 'the expression item did not follow its card', 15);
    assert.ok(record.lookups >= 1, JSON.stringify(record));
    const cards = (await h.records('cards')).filter((c) => c.itemKey === exprKey);
    assert.equal(cards.length, 1);
    const after = await h.until(async () => { const l = await h.evaluate('words.html', LINE); return l?.words.find((w) => w.text === 'jeden' && /expr-learning/.test(w.cls)) ? l : null; }, 'the bracket did not turn to “learning”', 10);
    assert.ok(after);
    await h.shot('words.html', 'expression-learning');
    h.say('expr', `“Auf jeden Fall” bracketed (start/end marks); a lookup counted for its own item (${exprKey}), E saved it and it is learning`);
  }

  // ------------------------------------------------------------------ compaction

  if (h.wants('compact')) {
    // Fifty days ago "schön" was met once (new → seen, kept) and three more times in that line's minute:
    // those three changed nothing and are folded into one summary.
    const schoen = (await tokensOf(GERMAN[2])).find((t) => t.text === 'schön');
    const old = Date.now() - 50 * DAY;
    await h.message({ type: 'knowledge:testEvents', lang: 'de', key: schoen.itemKey, events: [0, 1, 2, 3].map((i) => ({ type: 'exposure', at: old + i * 20_000 })) });
    const seen = await recordOf(schoen.itemKey);
    const rows = (await h.records('events')).length;
    const result = await h.message({ type: 'knowledge:compact', before: Date.now() + MIN });
    assert.equal(result.eventsBefore, rows);
    assert.equal((await h.records('events')).length, result.eventsAfter);
    assert.ok(result.folded >= 3 && result.summaries >= 1 && result.eventsAfter < result.eventsBefore, JSON.stringify(result));
    const kept = await recordOf(schoen.itemKey);
    assert.ok(seen.exposures >= 4 && kept.exposures === seen.exposures && kept.state === seen.state, JSON.stringify([seen, kept]));
    const dry = await h.message({ type: 'knowledge:rebuild', dryRun: true });
    assert.equal(dry.changed, 0, JSON.stringify(dry));
    const page = await go(`${await h.extensionOrigin()}/options.html#knowing`);
    const said = await h.until(async () => h.evaluate(page, () => document.querySelector('.knowing')?.innerText.match(/Last tidied[^\n]*/)?.[0] ?? null), 'the settings page does not report the tidy', 10);
    await h.shot(page, 'knowing-settings');
    h.say('compact', `${result.eventsBefore} log rows → ${result.eventsAfter} (${result.folded} exposures folded into ${result.summaries}); JSON ${result.bytesBefore} → ${result.bytesAfter} bytes; a dry-run rebuild changes nothing; “${said}”`);
  }

  // ------------------------------------------------------------------ missed by ear, scores

  if (h.wants('ear')) {
    const tokens2 = await tokensOf(GERMAN[2]); // "Das Wetter ist schön, aber kalt."
    const wetter = tokens2.find((t) => t.text === 'Wetter');
    await h.message({ type: 'knowledge:testEvents', lang: 'de', key: wetter.itemKey, events: [{ type: 'mark', at: Date.now() - 3 * MIN, state: 'known' }, { type: 'listenMiss', at: Date.now() - 2 * MIN }, { type: 'listenMiss', at: Date.now() - MIN }] });
    const missed = await h.message({ type: 'knowledge:missedByEar', lang: 'de' });
    assert.ok(missed.some((m) => m.key === wetter.itemKey), JSON.stringify(missed));
    const scores = await h.message({ type: 'knowledge:titleScores', lang: 'de', lines: GERMAN.slice(0, 6) });
    assert.ok(scores.reading.total > 0 && scores.ear.ratio <= scores.reading.ratio, JSON.stringify(scores));
    h.say('ear', `missed by ear: ${missed.map((m) => m.key.split('|')[0]).join(', ')}; scores: read ${(scores.reading.ratio * 100).toFixed(0)} %, by ear ${(scores.ear.ratio * 100).toFixed(0)} %`);
  }

  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(', ')}`);
} finally {
  await sleep(200);
  await b.close();
  site.close();
}
