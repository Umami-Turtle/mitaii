// Knowing words over time (wave 7, W35), on the local video site with a fresh profile and the usual
// test build. Pages open in tabs of their own, made by the extension, and the video's tab is given the
// focus a learner's tab has (the hidden test window does not get it by itself).
//
// - focus     KNOW-09: the video page reports itself watched (visible, focused, the player on screen),
//             so its lines count; a word that already has a record is counted again (every word of a
//             watched line counts, not only first meetings).
// - promote   KNOW-10: two words seen 7 times in two earlier sessions (logged with past times through a
//             test-only message) are met once more while the video plays: the real overlay → background
//             path records the 8th exposure in a third session, and they are "known (assumed)", cause
//             `seenOften`. Hovering one shows why in the quick popup ("Seen 8 times in 3 sessions, never
//             looked up.") and, being only a glance, keeps it known; pinning the other (a lookup) drops
//             the assumption, and its panel says so.
// - summary   DISC-04: the video watched to the end: the end card lists the session (new words met,
//             words that now look known) and its button opens the progress page at this session, which
//             shows the words now known and the hard line.
// - sweep     KNOW-11: the progress page offers the word still assumed in "Words that look known"; a real
//             K press confirms it (a `mark` in the log, confirmed in the record), the sweep says it is
//             done and is not due again for a week.
// - fade      KNOW-22: words from the vocabulary check, with the background's knowledge clock moved
//             400 days on (test-only `knowledge:testClock`; the real code reads it): one is drawn with the
//             faint dotted underline over the video, the quick popup of another says it may be fading,
//             the confirmed word does not fade, and the sweep offers the first as fading; a real N press
//             (not yet) takes the assumption back.
// - progress  DISC-10: totals, the 12-week chart and the sessions list on the progress page.
//
//   node wave7-know.mjs <chromium|firefox> [--shots dir] [--only focus,promote,summary,sweep,fade,progress] [--no-build]
import assert from 'node:assert/strict';
import { setUp } from './lib/harness.mjs';
import { firefoxChrome, press } from './lib/keys.mjs';

const h = await setUp('wave7-know.mjs');
const { b, site } = h;
const DAY = 86_400_000;
const MIN = 60_000;

// ------------------------------------------------------------------ page-side helpers

const SEEK = async ([s, play]) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return 1;
};

/** The overlay's line and its words' classes. */
const LINE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const line = r?.querySelector('.line');
  if (!line || line.hidden) return null;
  return { text: line.textContent, words: [...line.querySelectorAll('.word')].map((w) => ({ text: w.textContent, cls: w.className, line: getComputedStyle(w).textDecorationStyle })) };
};

/** Pins a word of the line (hover, then a click) and returns the pinned panel's text; Escape closes it. */
const PIN = async (text) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(300);
  word.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await pause(1500);
  const popup = (r.querySelector('.popup')?.innerText ?? '').replace(/\n+/g, ' | ');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  await pause(300);
  return { popup, cls: word.className };
};

/** Rests the pointer on a word (a glance, no click) and returns the quick popup's text and reason line. */
const HOVER = async (text) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  let reason = null;
  for (let i = 0; i < 40 && !reason; i++) { await pause(100); reason = r.querySelector('.popup .wp-reason-quick')?.textContent ?? null; }
  await pause(1500); // long enough to count as a glance
  const popup = (r.querySelector('.popup')?.innerText ?? '').replace(/\n+/g, ' | ');
  word.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  await pause(400);
  return { popup, reason, cls: word.className };
};

const END_CARD = () => {
  const el = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.panel.endcard');
  return el && !el.hidden ? el.innerText.replace(/\n+/g, ' | ') : null;
};

const CLICK_PROGRESS = () => {
  const b = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.endcard-progress');
  if (!b) throw new Error('no progress button on the end card');
  b.click();
  return 1;
};

/** The progress page's sections as text. */
const PAGE = () => {
  const text = (sel) => document.querySelector(sel)?.innerText.replace(/\n+/g, ' | ') ?? null;
  return { sweep: text('.sweep'), totals: text('.totals'), chart: text('.chart'), sessions: text('.sessions'), bars: document.querySelectorAll('.chart .bars-list li').length, word: text('.sweep-word'), open: [...document.querySelectorAll('.session [aria-expanded="true"]')].map((t) => t.textContent) };
};

// ------------------------------------------------------------------ background helpers

const tokensOf = async (line) => (await h.message({ type: 'analyze', lang: 'de', lines: [line] })).lines[0].filter((t) => t.isWord && t.itemKey);
const recordOf = async (key) => (await h.records('knowledge')).find((r) => r.lang === 'de' && r.key === key);
const logOf = async (key) => (await h.records('events')).filter((e) => e.lang === 'de' && e.key === key);

/**
 * Opens a page in a tab of its own, made by the extension, after closing older tabs of the same page so
 * the checks find the new one. The driver's tab stays on an extension page (see `park`): Firefox has been
 * seen to drop the harness's helper tab, which can only be opened again from an extension page.
 */
async function go(url) {
  await h.inExtension(async (u) => {
    const api = globalThis.browser ?? chrome;
    const path = new URL(u).pathname;
    const old = (await api.tabs.query({})).filter((t) => t.url && new URL(t.url).pathname === path);
    if (old.length) await api.tabs.remove(old.map((t) => t.id));
    await api.tabs.create({ url: u, active: true });
    return 1;
  }, url);
  const part = url.replace(/^[a-z-]+:\/\/[^/]+/, '').replace(/[?#].*/, '');
  await h.until(async () => (await b.tabs()).some((u) => u.includes(part)) && (await h.evaluate(part, () => document.readyState === 'complete')), `${url} did not load`);
  await focusTab(part);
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

/** Leaves the driver's tab on an extension page. */
async function park() {
  try {
    await h.open(`${await h.extensionOrigin()}/popup.html`);
  } catch (error) {
    // Chromium has been seen to hand the harness the welcome tab, which closeWelcome closes.
    console.log(`  (the driver's tab could not be parked: ${String(error).split('\n')[0]})`);
  }
}

async function openVideo() {
  await go(`${site.origin}/plain.html`);
  await h.until(() => h.evaluate('plain.html', LINE), 'no subtitle line over the video', 30);
}

// The first line: "Ich habe heute leider keine Zeit."
const FIRST = 'Ich habe heute leider keine Zeit.';
let session; // the end card's session id, from the progress page's address

await h.closeWelcome();
await park();
const tokens = await tokensOf(FIRST);
const word = (text) => { const t = tokens.find((x) => x.text === text); assert.ok(t, `no ${text} in ${JSON.stringify(tokens.map((x) => x.text))}`); return t; };
const zeit = word('Zeit');
const keine = word('keine');
const heute = word('heute');
const leider = word('leider');

try {
  // ------------------------------------------------------------------ promote (and focus)

  if (h.wants('promote') || h.wants('focus') || h.wants('summary') || h.wants('sweep')) {
    const now = Date.now();
    // Seven exposures in two sessions a day apart, logged with past times (test-only message), for two words:
    // "Zeit" is only hovered (a glance keeps the assumption) and goes on to the end card and the sweep;
    // "keine" is pinned, a lookup, which ends the assumption.
    const past = [...[0, 1, 2, 3].map((i) => now - 2 * DAY + i * MIN), ...[0, 1, 2].map((i) => now - DAY + i * MIN)].map((at) => ({ type: 'exposure', at }));
    for (const t of [zeit, keine]) {
      const seeded = await h.message({ type: 'knowledge:testEvents', lang: 'de', key: t.itemKey, events: past });
      assert.equal(seeded.state, 'seen', JSON.stringify(seeded));
      assert.deepEqual([seeded.exposures, seeded.sessions, seeded.streakSessions], [7, 2, 2]);
    }
    await openVideo();
    const focus = await h.evaluate('plain.html', () => ({ visible: document.visibilityState, focused: document.hasFocus(), frame: window.top !== window }));
    h.say('focus', `the video page is ${focus.visible}, focused ${focus.focused}, in a frame ${focus.frame}`);
    // Watch the first line: the overlay counts it after 0.6 s and sends its words within a few seconds.
    await h.evaluate('plain.html', SEEK, [0.5, true]);
    const record = await h.until(async () => { const r = await recordOf(zeit.itemKey); return r?.exposures >= 8 ? r : null; }, 'the line watched did not count for a word that had a record', 20);
    await h.evaluate('plain.html', SEEK, [2, false]);
    assert.equal(record.state, 'known', JSON.stringify(record));
    assert.equal(record.confirmed, false);
    assert.equal(record.change.cause, 'seenOften');
    assert.equal(record.sessions, 3);
    h.say('focus', `the watched line counted for words that already had records: “Zeit” has ${record.exposures} exposures in ${record.sessions} sessions`);
    const why = await h.message({ type: 'knowledge:explain', lang: 'de', key: zeit.itemKey });
    assert.equal(why.text, 'Seen 8 times in 3 sessions, never looked up.');
    assert.equal(typeof why.undoOf, 'number');
    await h.until(async () => ((await recordOf(keine.itemKey))?.state === 'known' ? 1 : null), '“keine” was not taken as known', 10);
    const hovered = await h.until(async () => { const r = await h.evaluate('plain.html', HOVER, 'Zeit'); return r.reason ? r : null; }, 'the quick popup of “Zeit” gives no reason', 30);
    assert.equal(hovered.reason, 'Seen 8 times in 3 sessions, never looked up.', hovered.popup);
    await h.shot('plain.html', 'promoted');
    const afterGlance = await recordOf(zeit.itemKey);
    assert.equal(afterGlance.state, 'known', `a glance must keep the assumption: ${JSON.stringify(afterGlance)}`);
    assert.ok(afterGlance.glances >= 1, JSON.stringify(afterGlance));
    h.say('promote', `“Zeit” is known (assumed, seen often); its quick popup says “${hovered.reason}” and the glance keeps it known`);
    const pinned = await h.evaluate('plain.html', PIN, 'keine');
    assert.ok(!pinned.error, pinned.error);
    assert.match(pinned.popup, /It was taken as known, but you looked it up\./, pinned.popup);
    assert.equal((await recordOf(keine.itemKey)).state, 'lookedUp');
    h.say('promote', `pinning “keine” (a lookup) drops the assumption; the panel says “It was taken as known, but you looked it up.”`);
  }

  // ------------------------------------------------------------------ summary

  if (h.wants('summary') || h.wants('sweep')) {
    // Watch the rest at four times the speed and let it end.
    await h.evaluate('plain.html', async () => { const v = document.querySelector('video'); v.playbackRate = 4; await v.play().catch(() => {}); return 1; });
    const card = await h.until(() => h.evaluate('plain.html', END_CARD), 'no end card after the video ended', 60);
    assert.match(card, /\d+ new words? met/, card);
    assert.match(card, /2 words now look known/, card); // "keine" was taken as known in this session too
    await h.shot('plain.html', 'endcard');
    await h.evaluate('plain.html', CLICK_PROGRESS);
    session = await h.until(async () => (await b.tabs()).find((u) => u.includes('/progress.html#session-')), 'the end card did not open the progress page');
    const page = await h.until(async () => { const p = await h.evaluate('progress.html', PAGE); return p.sessions?.includes('Plain video') ? p : null; }, 'the progress page does not list the session', 20);
    assert.match(page.sessions, /Now taken as known: .*Zeit/i, page.sessions);
    assert.match(page.sessions, /Lines that were hard \| Ich habe heute leider keine Zeit\./, page.sessions);
    assert.equal(page.open.length, 1);
    await h.shot('progress.html', 'session');
    h.say('summary', `end card “${card}”; it opened the progress page at the session, which lists the words now known and the hard line`);
  }

  // ------------------------------------------------------------------ sweep

  if (h.wants('sweep')) {
    if (!session) await go(`${await h.extensionOrigin()}/progress.html`);
    const page = await h.until(async () => { const p = await h.evaluate('progress.html', PAGE); return p.word ? p : null; }, 'the sweep shows no word', 20);
    assert.match(page.sweep, /looks? known to you/, page.sweep);
    assert.match(page.word, /zeit/i);
    // The noun's meaning, not the preposition "zeit" ("for the entire time of") that the dictionary lists first.
    assert.ok(!/entire time of/.test(page.sweep), page.sweep);
    // The glance restarted the quiet count, so the reason rests on the whole history.
    assert.match(page.sweep, /Taken as known from watching: seen \d+ times in 3 sessions\./, page.sweep);
    await h.shot('progress.html', 'sweep');
    await press(b, 'progress.html', 'KeyK');
    await h.until(async () => ((await recordOf(zeit.itemKey))?.confirmed ? 1 : null), 'K did not confirm the word', 10);
    const log = await logOf(zeit.itemKey);
    assert.equal(log.at(-1).type, 'mark');
    assert.equal(log.at(-1).state, 'known');
    const done = await h.until(async () => { const p = await h.evaluate('progress.html', PAGE); return /All checked/.test(p.sweep ?? '') ? p : null; }, 'the sweep did not finish', 10);
    const count = await h.message({ type: 'knowledge:sweepCount', lang: 'de' });
    assert.equal(count.due, false, JSON.stringify(count));
    h.say('sweep', `K confirmed “Zeit” (a mark in the log); the sweep says “All checked” and is not due again for a week`);
  }

  // ------------------------------------------------------------------ fade

  if (h.wants('fade')) {
    // Two words from the vocabulary check: "leider" is pinned (its reason), "heute" is answered in the sweep.
    for (const t of [heute, leider]) await h.message({ type: 'knowledge:testEvents', lang: 'de', key: t.itemKey, events: [{ type: 'assumeKnown', at: Date.now() }] });
    await h.message({ type: 'knowledge:testClock', offsetMs: 400 * DAY });
    try {
      await openVideo();
      await h.evaluate('plain.html', SEEK, [2, false]);
      const line = await h.until(async () => { const l = await h.evaluate('plain.html', LINE); return l?.words.find((w) => w.text === 'heute' && /\bfading\b/.test(w.cls)) ? l : null; }, '“heute” is not drawn as fading', 15);
      const drawn = line.words.find((w) => w.text === 'heute');
      assert.equal(drawn.line, 'dotted', JSON.stringify(drawn));
      // A word the learner confirmed is never drawn as fading.
      if (h.wants('sweep')) assert.ok(!/\bfading\b/.test(line.words.find((w) => w.text === 'Zeit')?.cls ?? ''), JSON.stringify(line.words));
      await h.shot('plain.html', 'fading');
      const hovered = await h.until(async () => { const r = await h.evaluate('plain.html', HOVER, 'leider'); return r.reason ? r : null; }, 'the quick popup of “leider” gives no reason', 20);
      assert.equal(hovered.reason, 'Taken as known from your vocabulary check. Look it up and it stops counting as known. You have not met it for about 13 months, so it may be fading.', hovered.popup);
      h.say('fade', `“heute” (vocabulary check, 400 days on) has a faint dotted underline; the quick popup of “leider” says “${hovered.reason}”; the confirmed “Zeit” does not fade`);
      await go(`${await h.extensionOrigin()}/progress.html`);
      const page = await h.until(async () => { const p = await h.evaluate('progress.html', PAGE); return p.word ? p : null; }, 'the sweep shows no fading word', 20);
      assert.match(page.word, /heute/);
      assert.match(page.sweep, /Taken as known, but you have not met it for about 13 months\./, page.sweep);
      await h.shot('progress.html', 'fading-sweep');
      await press(b, 'progress.html', 'KeyN');
      const back = await h.until(async () => { const r = await recordOf(heute.itemKey); return r && r.state !== 'known' ? r : null; }, 'N did not take the assumption back', 10);
      assert.equal(back.change.cause, 'undo');
      h.say('fade', `the sweep offered “heute” as fading; N took the assumption back (now ${back.state}, cause undo)`);
    } finally {
      await h.message({ type: 'knowledge:testClock', offsetMs: 0 });
    }
  }

  // ------------------------------------------------------------------ progress

  if (h.wants('progress')) {
    await go(`${await h.extensionOrigin()}/progress.html`);
    const page = await h.until(async () => { const p = await h.evaluate('progress.html', PAGE); return p.totals ? p : null; }, 'the progress page shows no totals', 20);
    assert.match(page.totals, /words? known/, page.totals);
    assert.match(page.totals, /Time watched:/, page.totals);
    assert.equal(page.bars, 24);
    const headings = await h.evaluate('progress.html', () => [...document.querySelectorAll('h1, h2')].map((x) => `${x.tagName} ${x.textContent}`));
    assert.equal(headings[0], 'H1 Your progress');
    await h.shot('progress.html', 'progress');
    h.say('progress', `${page.totals}; ${page.bars / 2} weeks charted; headings ${headings.join(', ')}`);
  }

  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(', ')}`);
} finally {
  await b.close();
  site.close();
}
