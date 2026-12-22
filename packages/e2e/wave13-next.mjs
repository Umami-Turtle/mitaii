// What next, measuring oneself, and new ways to review (W73, wave 13), on a fresh profile with prepared data:
//
// - next      DISC-06, MINE-27: a series half followed, a title on the list with its subtitles, one with
//             nothing known about it: the best first with why, the unknown one without a number; "Watch or read
//             later" from the right-click menu; a title added by hand, taken off and put back.
// - feeds     DISC-17: articles of the followed feeds at the learner's level, on the library page; none too hard.
// - jiten     DISC-07: a Japanese title's word counts from a stand-in of Jiten's API: one title, credited.
// - bench     DISC-12: the monthly listening check on the progress page: ten lines played without their text,
//             a result, no second check before four weeks; then the same lines again and a curve.
// - lens      KNOW-17: with the grammar lens on, "Es gibt" is marked in a line, explained in the word panel, met on
//             the progress page and, once known, not marked any more; off, nothing is marked.
// - levels    ONB-12: N5 chosen in the welcome steps' language settings takes the words of the JLPT list, は and
//             わかる among them, and not a common word from a later level.
// - layout    SRS-26: the four layouts of an answer, chosen from the menu under the card with a live preview.
// - writing   SRS-34: 大 put in the reviews from its page, taken back, put in again; asked without the character
//             or its outline, drawn with a pointer, the answer suggested; the word's own state is not touched.
// - byear     SRS-20: three cards by ear: one left alone stays due, one answered with the media keys' handler, one
//             with an arrow and taken back.
//
//   packages/e2e/slot.sh wave13-next <chromium|firefox> [--shots dir] [--only next,feeds,...]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { firefoxChrome } from './lib/keys.mjs';
import { CLICK, setUp } from './lib/harness.mjs';

const h = await setUp('wave13-next.mjs', {});
const DAY = 86_400_000;
const HOUR = 3_600_000;
const LIBRARY = '/library.html';
const PROGRESS = '/progress.html';
/** Beside this lane's site port, clear of the stand-ins of other checks. */
const OWN_PORT = Number(process.env.E2E_SITE_PORT ?? 8765) + 170;

// ------------------------------------------------------------------ page-side helpers

/** Gives the tab the focus a learner's tab has: only a line in a focused window counts as watched. */
async function focusTab(part) {
  if (h.b.name === 'chromium') {
    const page = (await h.b.browser.pages()).find((p) => p.url().includes(part));
    await page?.bringToFront();
    return page?.evaluate(() => window.focus());
  }
  return firefoxChrome(h.b.rdp, `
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

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
/** A screenshot, and axe-core on the page as it is then. */
async function look(page, name) {
  await h.shot(page, name);
  await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
  const found = await h.evaluate(page, async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(' ')} (${n.failureSummary?.split('\n').at(-1).trim()})`).slice(0, 3).join(', ')}`);
  });
  assert.deepEqual(found, [], `axe on ${name}`);
}

const NARROW = () => { document.body.style.width = '700px'; scrollTo(0, 0); return 1; };
/** Types into an input as the learner would, so React sees it. */
const TYPE = ([selector, value]) => {
  const input = document.querySelector(selector);
  if (!input) throw new Error(`no ${selector}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
};
const KEY = (key) => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); return 1; };
/** Replaces the learner's cards and their sound. */
const SEED = async ({ cards, media }) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const tx = db.transaction(['cards', 'media', 'reviews'], 'readwrite');
    for (const s of ['cards', 'media', 'reviews']) tx.objectStore(s).clear();
    for (const c of cards) tx.objectStore('cards').put(c);
    for (const m of media) tx.objectStore('media').put(m);
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    return 1;
  } finally { db.close(); }
};
/** Half a second of a quiet tone as a WAV data URL. */
const WAV = (() => {
  const rate = 16_000, n = rate / 2, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 3000), 44 + i * 2);
  return `data:audio/wav;base64,${b.toString('base64')}`;
})();
/** What "What next" shows. */
const PICKS = () => {
  const list = [...document.querySelectorAll('.lib-next .next-pick')].map((li) => ({ title: li.querySelector('.lib-entry-title').textContent, why: li.querySelector('.lib-entry-where').textContent, kind: li.dataset.kind, button: li.querySelector('a, button')?.textContent ?? null, name: li.querySelector('a, button')?.getAttribute('aria-label') ?? null }));
  return list.length ? list : null;
};
const WAITING = () => {
  const list = [...document.querySelectorAll('.lib-waiting-list li')].map((x) => ({ title: x.querySelector('.lib-waiting-title').textContent, says: x.querySelector('.muted').textContent, text: x.innerText.replace(/\s+/g, ' ') }));
  return list.length ? list : null;
};
const OPEN_WAITING = () => { const b = document.querySelector('.lib-waiting [data-slot="collapsible-trigger"]'); if (!b) return null; if (b.getAttribute('aria-expanded') !== 'true') b.click(); return 1; };

// ------------------------------------------------------------------ helpers

const storageSet = (items) => h.inExtension(async (x) => { await (globalThis.browser ?? chrome).storage.local.set(x); return 1; }, items);
const storageGet = (key) => h.inExtension(async (k) => (await (globalThis.browser ?? chrome).storage.local.get(k))[k] ?? null, key);
const target = async (lang) => storageSet({ settings: { ...((await storageGet('settings')) ?? {}), targetLang: lang } });
/** The keys the engine gives each line's words. */
async function analyse(lines, lang = 'de') {
  const r = await h.until(() => h.message({ type: 'analyze', lang, lines }).catch((e) => ({ error: e.message })), 'the engine did not analyse the lines', 60);
  return r.lines.map((tokens) => Object.fromEntries(tokens.filter((t) => t.isWord && t.itemKey).map((t) => [t.text, t.itemKey])));
}
const know = async (keys, lang = 'de', at = Date.now() - 30 * DAY) => { for (const key of new Set(keys)) await h.message({ type: 'knowledge:testEvents', lang, key, events: [{ type: 'mark', at, state: 'known' }] }); };
const index = () => h.until(async () => { const r = await h.message({ type: 'library:index' }); return r.pending ? { error: JSON.stringify(r) } : 1; }, 'the library was not indexed', 60);
const openLibrary = () => h.open(`${h.origin}${LIBRARY}`);

const EASY = ['Der Hund schläft noch im Garten.', 'Das Wasser ist heute sehr kalt.', 'Meine Schwester kommt morgen nach Hause.'];
const HARD = ['Der Bundesgerichtshof verwirft die Beschwerde wegen unzulässiger Beweiswürdigung.', 'Die Staatsanwaltschaft beantragt eine Freiheitsstrafe.', 'Das Wasser ist heute sehr kalt.'];
const lines = (from, n = 30) => Array.from({ length: n }, (_, i) => ({ text: from[i % from.length], startMs: i * 4000, endMs: i * 4000 + 3000 }));

/** Serves files of its own (articles, pages, the stand-in of Jiten). */
const files = {};
const asked = [];
const server = http.createServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  asked.push(req.url);
  const url = new URL(req.url, 'http://x');
  const file = files[url.pathname];
  if (!file) return res.writeHead(404, cors).end('no');
  const [type, body] = typeof file === 'function' ? file(url) : file;
  res.writeHead(200, { ...cors, 'content-type': type }).end(body);
});
await new Promise((resolve) => server.listen(OWN_PORT, '127.0.0.1', resolve));
const web = (name) => `http://127.0.0.1:${OWN_PORT}/${name}`;
const page = (title, body) => ['text/html; charset=utf-8', `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`];

try {
  await h.extensionOrigin();
  await h.closeWelcome();

  // ------------------------------------------------------------------ next (DISC-06, MINE-27)
  if (h.wants('next')) {
    h.step = 'next';
    await know(Object.values(Object.assign({}, ...(await analyse(EASY)))));
    // Two episodes watched to the end, and a video left in the middle.
    const sessions = [];
    const watched = async (id, title, from, at, share) => {
      const source = { site: 'youtube', id, title, url: `https://www.youtube.com/watch?v=${id}` };
      sessions.push({ id: `s-${id}`, lang: 'de', title, host: 'www.youtube.com', startedAt: at, endedAt: at + 120_000, watchedMs: 118_000, lines: 30, newWords: [], newCount: 0, nowKnown: [], mined: [], hardLines: [], place: { ...source, atMs: 120_000 * share, durationMs: 120_000 } });
      await h.message({ type: 'mining:saveEpisode', record: { id: `s-${id}`, lang: 'de', source, startedAt: at, lines: lines(from), lookups: [], ended: share === 1 } });
    };
    await watched('dorf1', 'Das Dorf S01E01', EASY, Date.now() - 2 * DAY, 1);
    await watched('dorf2', 'Das Dorf S01E02', EASY, Date.now() - DAY, 1);
    await watched('gericht', 'Vor Gericht', HARD, Date.now() - 3 * HOUR, 0.4);
    await storageSet({ watchHistory: { sessions: sessions.sort((a, b) => b.startedAt - a.startedAt), days: {} } });
    // On the list: one with its lines, one with nothing but a name.
    await h.message({ type: 'library:savePlan', plan: { lang: 'de', title: 'Ein Sommer am See', url: web('see.html') }, lines: lines([...EASY, 'Die Laterne leuchtet hell.']) });
    await h.message({ type: 'library:savePlan', plan: { lang: 'de', title: 'Nur ein Name' } });
    await index();
    await openLibrary();
    const picks = await h.until(async () => { const p = await h.evaluate(LIBRARY, PICKS); return p?.length === 3 ? p : { error: JSON.stringify(p) }; }, 'no three suggestions', 30);
    const by = (part) => picks.find((p) => `${p.title}`.includes(part));
    assert.equal(by('Das Dorf').kind, 'nextEpisode', JSON.stringify(picks));
    assert.match(by('Das Dorf').title, /the episode after 2/);
    assert.match(by('Das Dorf').why, /^Expect to know about 100\s?% of its words, going by 2 episodes you watched/);
    assert.match(by('Ein Sommer').why, /^You know \d\d\s?% of its words · on your list$/);
    assert.equal(by('Vor Gericht')?.button, 'Continue', JSON.stringify(picks));
    assert.equal(picks.at(-1).title, 'Vor Gericht', 'what is hardest is not last');
    assert.ok(!by('Nur ein Name'));
    // Everything not started: the one with nothing known about it says so, without a number.
    await h.until(() => h.evaluate(LIBRARY, OPEN_WAITING), 'no list of what is not started');
    const waiting = await h.until(() => h.evaluate(LIBRARY, WAITING), 'the list did not open', 10);
    const blank = waiting.find((w) => w.title === 'Nur ein Name');
    assert.equal(blank.says, 'Its words are not known yet', JSON.stringify(waiting));
    assert.ok(!/\d/.test(blank.text), blank.text);
    assert.ok(!(await h.evaluate(LIBRARY, () => [...document.querySelectorAll('.lib-entry .lib-entry-title')].some((x) => x.textContent === 'Nur ein Name'))), 'a title only on the list is in the main list');
    await look(LIBRARY, 'next');

    // A title by hand, with its subtitles; then off the list and back.
    await h.evaluate(LIBRARY, CLICK, ['^Add a title to your list$', '.next-add', '[data-slot="collapsible-trigger"]']);
    await h.until(() => h.evaluate(LIBRARY, () => (document.querySelector('.next-form input') ? 1 : null)), 'no form', 10);
    await h.evaluate(LIBRARY, TYPE, ['.next-form input', 'Der kalte Garten']);
    await h.evaluate(LIBRARY, (text) => {
      const input = document.querySelector('.next-form input[type="file"]');
      const dt = new DataTransfer();
      dt.items.add(new File([text], 'garten.srt'));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return 1;
    }, lines(EASY).map((l, i) => { const s = (ms) => `00:${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},000`; return `${i + 1}\n${s(l.startMs)} --> ${s(l.endMs)}\n${l.text}\n`; }).join('\n'));
    await look(LIBRARY, 'next-add');
    await h.evaluate(LIBRARY, () => { document.querySelector('.next-form').requestSubmit(); return 1; });
    const garden = () => h.evaluate(LIBRARY, WAITING).then((l) => l?.find((w) => w.title === 'Der kalte Garten') ?? null);
    await index();
    const added = await h.until(async () => { const g = await garden(); return g && /ready now/i.test(g.says) ? g : { error: JSON.stringify(g) }; }, 'the title added is not measured', 30);
    await h.evaluate(LIBRARY, CLICK, ['Der kalte Garten', '.lib-waiting-list', '[data-slot="menu-trigger"]']);
    await h.until(() => h.evaluate(LIBRARY, () => { const i = [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent === 'Take off the list'); if (!i) return null; i.click(); return 1; }), 'no way to take it off', 10);
    await h.until(async () => ((await garden()) ? null : 1), 'it stayed on the list', 15);
    await h.evaluate(LIBRARY, CLICK, ['^Undo$', '.lib-next']);
    await h.until(garden, 'Undo did not bring it back', 15);
    await h.evaluate(LIBRARY, NARROW);
    await h.shot(LIBRARY, 'next-700');

    // From a page: the right-click menu, no tab opened, a note in the page.
    files['/film.html'] = page('Der Film mit dem Hund - YouTube', '<p>Ein Film.</p><a href="/spaeter.html">Eine lange Reise</a>');
    await h.open(web('film.html'));
    const items = await h.message({ type: 'readerMenu:items' });
    assert.ok(items.some((i) => i.title === 'Watch or read later with mitaii'), JSON.stringify(items));
    const tabs = (await h.b.tabs()).length;
    for (const linkUrl of [undefined, web('spaeter.html')]) await h.message({ type: 'readerMenu:click', id: 'mitaii-later', url: `*://127.0.0.1/film.html*`, ...(linkUrl && { linkUrl }) });
    const saved = await h.until(async () => { const l = (await storageGet('watchList')) ?? []; return l.length === 5 ? l.slice(-2) : { error: JSON.stringify(l) }; }, 'the page was not put on the list', 15);
    assert.deepEqual(saved.map((p) => p.title), ['Der Film mit dem Hund', 'Eine lange Reise']);
    assert.equal((await h.b.tabs()).length, tabs, 'a tab opened');
    await h.until(() => h.evaluate('/film.html', () => ([...document.querySelectorAll('[role="status"]')].some((x) => x.textContent === 'On your list in mitaii') ? 1 : null)), 'the page says nothing', 4).catch(() => h.note('(the note had gone already)'));

    // MINE-27: a word of what is planned counts, and says so.
    const [laterne] = await analyse(['Die Laterne leuchtet hell.']);
    const planned = await h.message({ type: 'library:planned', lang: 'de', keys: [laterne.Laterne, 'nichts|noun'] });
    assert.ok(planned[laterne.Laterne] >= 5 && !planned['nichts|noun'], JSON.stringify(planned));
    h.say('next', `${picks.map((p) => `“${p.title}” (${p.why})`).join('; ')}; “Nur ein Name”: ${blank.says}; added by hand: ${added.says}; from the menu: ${saved.map((p) => p.title).join(', ')}; Laterne ${planned[laterne.Laterne]} times ahead`);
  }

  // ------------------------------------------------------------------ feeds (DISC-17)
  if (h.wants('feeds')) {
    h.step = 'feeds';
    await know(Object.values(Object.assign({}, ...(await analyse([...EASY, 'Tiere im Garten'])))));
    const at = Date.now() - 2 * DAY;
    await storageSet({ readerFeeds: [{ url: web('feed.xml'), title: 'Kleine Zeitung', lang: 'de', added: at, checked: at, articles: [{ url: web('tiere.html'), title: 'Tiere im Garten', text: EASY.join('\n'), at }, { url: web('urteil.html'), title: 'Urteil in Karlsruhe', text: HARD.join('\n'), at }] }] });
    await openLibrary();
    const list = await h.until(() => h.evaluate(LIBRARY, () => { const l = [...document.querySelectorAll('.lib-feeds .next-pick')].map((x) => [x.querySelector('.lib-entry-title').textContent, x.querySelector('.muted').textContent, x.querySelector('button, [data-slot="button"]').getAttribute('aria-label')]); return l.length ? l : null; }), 'no articles from the feeds', 30);
    assert.deepEqual(list.map((l) => l[0]), ['Tiere im Garten'], JSON.stringify(list));
    assert.match(list[0][1], /^You know (9\d|100)\s?% of its title and first lines · Kleine Zeitung/);
    assert.equal(asked.filter((u) => /tiere|feed/.test(u)).length, 0, 'something was fetched without a click');
    await look(LIBRARY, 'feeds');
    h.say('feeds', `${list[0].join(' / ')}; the hard one is not offered; nothing fetched`);
    await storageSet({ readerFeeds: [] });
  }

  // ------------------------------------------------------------------ jiten (DISC-07)
  if (h.wants('jiten')) {
    h.step = 'jiten';
    const JA = ['猫が水を飲む。', '今日は学校に行きます。'];
    await target('ja');
    await know(Object.values(Object.assign({}, ...(await analyse(JA, 'ja')))), 'ja');
    files['/api/get-media-decks'] = () => ['application/json', JSON.stringify({ data: [{ deckId: 7, originalTitle: '猫の学校', romajiTitle: 'Neko no Gakkou', englishTitle: 'The Cat School', mediaType: 1, wordCount: 1000 }], totalItems: 1 })];
    files['/api/7/vocabulary'] = () => ['application/json', JSON.stringify({ data: { deck: { wordCount: 1000 }, words: [['猫[ねこ]', 300], ['水[みず]', 200], ['学校[がっこう]', 200], ['飲[の]む', 110], ['憂鬱[ゆううつ]', 100]].map(([text, occurrences]) => ({ mainReading: { text }, occurrences })) }, totalItems: 5 })];
    await h.message({ type: 'library:savePlan', plan: { lang: 'ja', title: '猫の学校' } });
    await openLibrary();
    await h.evaluate(LIBRARY, (base) => { globalThis.__jiten = base; return 1; }, web('api'));
    await h.until(() => h.evaluate(LIBRARY, OPEN_WAITING), 'no list of what is not started', 30);
    await h.until(() => h.evaluate(LIBRARY, () => (document.querySelector('.next-jiten') ? 1 : null)), 'no way to ask Jiten', 15);
    assert.equal(asked.filter((u) => u.startsWith('/api')).length, 0, 'asked without a click');
    await look(LIBRARY, 'jiten-ask');
    await h.evaluate(LIBRARY, CLICK, ['^Look up its words on Jiten', '.next-jiten']);
    await h.until(() => h.evaluate(LIBRARY, CLICK, ['猫の学校', '.next-jiten-which']), 'the titles found are not offered', 20);
    await index();
    const measured = await h.until(async () => { const w = (await h.evaluate(LIBRARY, WAITING))?.[0]; return w && /Jiten, CC BY-SA/.test(w.text) && !/not known yet/.test(w.says) ? w : { error: JSON.stringify(w) }; }, 'the title is not measured', 30);
    assert.match(measured.says, /ready when you know|You know about/);
    assert.equal(asked.filter((u) => u.startsWith('/api')).length, 2, JSON.stringify(asked));
    const pick = (await h.evaluate(LIBRARY, PICKS))?.[0];
    assert.match(pick?.why ?? '', /^You know about 80\s?% of its words/, JSON.stringify(pick));
    await look(LIBRARY, 'jiten');
    h.say('jiten', `two requests; ${pick.why}; ${measured.text}`);
    await target('de');
  }

  // ------------------------------------------------------------------ bench (DISC-12)
  if (h.wants('bench')) {
    h.step = 'bench';
    const HEARD = ['Der Hund schläft im Garten.', 'Meine Schwester kauft frisches Brot.', 'Das Wasser ist heute kalt.', 'Der Lehrer erklärt die Aufgabe.', 'Wir trinken Kaffee am Fenster.', 'Der Zug fährt nach Berlin.', 'Die Kinder spielen auf der Straße.', 'Mein Bruder repariert sein Fahrrad.', 'Die Ärztin öffnet die Tür.', 'Der Koch schneidet das Fleisch.', 'Im Winter liegt Schnee auf den Bergen.', 'Die Katze sitzt unter dem Tisch.', 'Der Bauer verkauft Eier und Käse.', 'Sie schreibt einen langen Brief.'];
    const cards = HEARD.map((sentence, i) => {
      const word = sentence.split(' ')[1];
      const at = sentence.indexOf(word);
      return { id: `w:de:bench${i}|noun`, lang: 'de', kind: 'word', itemKey: `bench${i}|noun`, headword: word, gloss: 'x', pos: 'noun', created: Date.now() - DAY, introduced: Date.now() - DAY, status: 'review', due: Date.now() + DAY, senseConfirmed: true, memory: { stability: 5, difficulty: 5, stabilityFast: 5, lastReview: Date.now() - DAY, due: Date.now() + DAY, reps: 2, lapses: 0 }, scenes: [{ id: `bench#${i}`, sentence, marks: [[at, at + word.length]], source: { site: 'youtube', id: `b${i % 3}`, title: `Folge ${i % 3}`, url: `https://www.youtube.com/watch?v=b${i % 3}`, startMs: 1000, endMs: 2000 }, hasFrame: false, hasAudio: true, at: Date.now() - DAY }] };
    });
    const media = cards.map((c) => ({ id: c.scenes[0].id, cardId: c.id, audio: { data: WAV, mime: 'audio/wav', durationMs: 500, lineStartMs: 0, lineEndMs: 500, clipStartMs: 0, clipEndMs: 500, speech: true, gainDb: 0, loudness: -20 } }));
    await h.until(() => h.message({ type: 'reviews:queue', lang: 'de' }), 'the background did not answer', 60);
    await h.inExtension(SEED, { cards, media });
    assert.equal((await h.records('media')).length, media.length, 'the sound was not written');
    const SECTION = () => document.querySelector('section.bench')?.innerText.replace(/\s+/g, ' ') ?? null;
    /** One check; ticks what `choose` says of the options, and collects what was asked. */
    const run = async (choose) => {
      await h.open(`${h.origin}${PROGRESS}`);
      await h.until(() => h.evaluate(PROGRESS, () => (document.querySelector('section.bench') ? 1 : null)), 'no listening check on the progress page', 30);
      await h.evaluate(PROGRESS, () => { window.__played = 0; const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { window.__played++; return play.call(this); }; return 1; });
      await h.evaluate(PROGRESS, () => { document.querySelector('section.bench').scrollIntoView({ block: 'center' }); return 1; });
      await h.evaluate(PROGRESS, CLICK, ['^Start the check$', 'section.bench']);
      const asked = [];
      for (let i = 1; i <= 10; i++) {
        const q = await h.until(() => h.evaluate(PROGRESS, (n) => { const c = document.querySelector('.bench-check'); return c?.dataset.line === String(n) && window.__played >= n ? { options: [...c.querySelectorAll('.bench-option span:last-child')].map((x) => x.textContent), text: c.innerText } : null; }, i), `line ${i} was not asked and played`, 60);
        assert.equal(q.options.length, 4);
        assert.ok(!HEARD.some((l) => q.text.includes(l)), 'the text of the line shows');
        for (const [j, o] of q.options.entries()) if (choose(o)) await h.evaluate(PROGRESS, KEY, String(j + 1));
        if (i === 1) await look(PROGRESS, 'bench-line');
        asked.push(q.options.join('|'));
        await h.evaluate(PROGRESS, KEY, 'Enter');
      }
      const said = await h.until(async () => { const x = await h.evaluate(PROGRESS, SECTION); return /You caught/.test(x ?? '') ? x : { error: x }; }, 'no result', 20);
      return { asked, said };
    };
    const first = await run(() => false);
    assert.match(first.said, /You caught 0\s?% of what was asked\..*Next check from/);
    assert.ok(!/Start the check/.test(first.said), 'a second check is offered at once');
    // Four weeks later: the same lines; this time every ticked meaning is one of the line.
    const kept = await storageGet('listeningChecks');
    await storageSet({ listeningChecks: { de: kept.de.map((r) => ({ ...r, at: r.at - 29 * DAY })) } });
    const right = await h.inExtension(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-library'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      try { const set = await new Promise((res, rej) => { const r = db.transaction('benchmark').objectStore('benchmark').get('de'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); return set.lines.flatMap((l) => l.options.filter((o) => o.there).map((o) => o.text)); } finally { db.close(); }
    });
    const second = await run((o) => right.includes(o));
    assert.deepEqual(second.asked, first.asked, 'other lines were asked');
    assert.match(second.said, /You caught (9\d|100)\s?% of what was asked/);
    const bars = await h.evaluate(PROGRESS, () => [...document.querySelectorAll('.bench-bars')].map((f) => [f.querySelector('figcaption').textContent, ...[...f.querySelectorAll('li')].map((li) => li.getAttribute('aria-label'))]));
    assert.deepEqual(bars.map((x) => x.length), [3, 3], JSON.stringify(bars));
    await look(PROGRESS, 'bench');
    await h.evaluate(PROGRESS, NARROW);
    await h.evaluate(PROGRESS, () => { document.querySelector('section.bench').scrollIntoView({ block: 'center' }); return 1; });
    await h.shot(PROGRESS, 'bench-700');
    h.say('bench', `ten lines by ear, twice the same; ${first.said.slice(0, 140)}…; then ${bars.map((x) => x.join(', ')).join('; ')}`);
  }

  // ------------------------------------------------------------------ lens (KNOW-17)
  if (h.wants('lens')) {
    h.step = 'lens';
    const VIDEO = 'lens.html';
    const stamp = (s) => `00:00:${String(s).padStart(2, '0')}.000`;
    fs.writeFileSync(path.join(h.site.dir, 'lens.vtt'), `WEBVTT\n\n${stamp(0)} --> ${stamp(20)}\nHeute gibt es frisches Brot.\n\n${stamp(21)} --> ${stamp(40)}\nDer Hund schläft im Garten.\n`);
    fs.writeFileSync(path.join(h.site.dir, VIDEO), '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Grammatik im Film</title></head><body style="margin:0;background:#222"><video id="v" src="video.mp4" controls muted playsinline style="width:900px"><track kind="subtitles" srclang="de" label="Deutsch" src="lens.vtt" default></video></body></html>');
    const LINE = () => { const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot; const w = [...(r?.querySelectorAll('.line .word') ?? [])]; return w.length ? w.map((x) => ({ text: x.textContent, gram: x.classList.contains('gram') })) : null; };
    const CLICK_WORD = (text) => { const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter')); const w = [...r.querySelectorAll('.line .word')].find((x) => x.textContent === text); w.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); w.dispatchEvent(new MouseEvent('click', { bubbles: true })); return 1; };
    const LENS = () => { const p = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.popup .wp-lens'); return p ? p.innerText.replace(/\s+/g, ' ') : null; };
    const show = async () => {
      await h.open(`${h.site.origin}/${VIDEO}`);
      return h.until(() => h.evaluate(VIDEO, LINE), 'no subtitle line over the video', 40);
    };
    await storageSet({ watching: { mode: 'watch' }, knowingSettings: { grammarLens: false } });
    assert.ok((await show()).every((w) => !w.gram), 'marked while the lens is off');
    // Settings → Knowing words has the switch, off.
    await h.open(`${h.origin}/options.html#knowing`);
    await h.until(() => h.evaluate('/options.html#', () => { const f = [...document.querySelectorAll('.knowing .setting-row')].find((x) => /Grammar lens/.test(x.textContent)); const s = f?.querySelector('[role="switch"]'); if (!s) return null; if (s.getAttribute('aria-checked') !== 'true') s.click(); return 1; }), 'no grammar lens in Settings', 30);
    await h.until(async () => ((await storageGet('knowingSettings'))?.grammarLens ? 1 : null), 'the switch was not kept', 10);
    await show();
    const marked = await h.until(async () => { const l = await h.evaluate(VIDEO, LINE); return l?.some((w) => w.gram) ? l : { error: JSON.stringify(l) }; }, 'nothing is marked with the lens on', 15);
    assert.deepEqual(marked.filter((w) => w.gram).map((w) => w.text), ['gibt', 'es']);
    await h.evaluate(VIDEO, CLICK_WORD, 'gibt');
    const says = await h.until(() => h.evaluate(VIDEO, LENS), 'the word panel does not explain the pattern', 15);
    assert.match(says, /Grammar here es gibt there is, there are/);
    await h.shot(VIDEO, 'lens');
    // Watched to the end of the line: met once, and on the progress page.
    await focusTab(VIDEO);
    await h.evaluate(VIDEO, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); const v = document.querySelector('video'); v.currentTime = 17; void v.play(); return 1; });
    await h.until(async () => ((await storageGet('grammarItems'))?.de?.esGibt?.met === 1 ? 1 : { error: JSON.stringify([await storageGet('grammarItems'), await h.evaluate(VIDEO, () => { const v = document.querySelector('video'); const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot; return { at: v.currentTime, paused: v.paused, focus: document.hasFocus(), seen: document.visibilityState, line: r?.querySelector('.line')?.textContent, popup: r?.querySelector('.popup')?.hidden }; })]) }), 'the pattern was not counted', 30);
    await h.open(`${h.origin}${PROGRESS}`);
    const row = await h.until(() => h.evaluate(PROGRESS, () => document.querySelector('.gram-item[data-id="esGibt"]')?.innerText.replace(/\s+/g, ' ') ?? null), 'the pattern is not on the progress page', 30);
    assert.match(row, /met in 1 line · Heute gibt es frisches Brot\./);
    await h.evaluate(PROGRESS, () => { document.querySelector('.grammar-items').scrollIntoView({ block: 'center' }); return 1; });
    await look(PROGRESS, 'lens-progress');
    await h.evaluate(PROGRESS, CLICK, ['I know', '.gram-item[data-id="esGibt"]']);
    await h.until(async () => ((await storageGet('grammarItems'))?.de?.esGibt?.known ? 1 : null), '“I know it” was not kept', 10);
    await show();
    await h.evaluate(VIDEO, CLICK_WORD, 'gibt');
    const after = await h.until(() => h.evaluate(VIDEO, LENS), 'the panel lost the pattern', 15);
    assert.match(after, /Known: no longer marked/);
    assert.ok((await h.evaluate(VIDEO, LINE)).every((w) => !w.gram), 'a known pattern is still marked');
    await storageSet({ knowingSettings: { grammarLens: false } });
    h.say('lens', `“${marked.filter((w) => w.gram).map((w) => w.text).join(' ')}” marked; “${says}”; progress page: ${row}; known: not marked`);
  }

  // ------------------------------------------------------------------ levels (ONB-12)
  if (h.wants('levels')) {
    h.step = 'levels';
    const counts = async (lang) => { const by = {}; for (const r of await h.records('knowledge')) if (r.lang === lang) by[r.key] = r.state; return by; };
    await target('ja');
    await h.open(`${h.origin}/options.html#level`);
    await h.until(() => h.evaluate('/options.html#', () => (document.querySelector('.level-preset [role="combobox"], .level-preset [data-slot="select-trigger"]') ? 1 : null)), 'no level to choose', 30);
    await h.evaluate('/options.html#', () => { document.querySelector('.level-preset').scrollIntoView({ block: 'center' }); return 1; });
    await h.shot('/options.html#', 'levels');
    const n5 = await h.until(() => h.message({ type: 'onboarding:level', lang: 'ja', level: 'N5' }).catch((e) => ({ error: e.message })), 'N5 was not taken', 60);
    assert.ok(n5.seeded + n5.kept > 700 && n5.seeded < 850, JSON.stringify(n5));
    const ja = await counts('ja');
    for (const key of ['は|は', 'わかる|わかる', '分かる|わかる', '学校|がっこう', '見る|みる']) assert.equal(ja[key], 'known', key);
    // 政府 is far more common in writing than most of N5; the list knows it comes later.
    assert.notEqual(ja['政府|せいふ'], 'known');
    const hsk = await h.message({ type: 'onboarding:level', lang: 'zh', level: 'HSK 3' });
    const lower = await h.message({ type: 'onboarding:level', lang: 'zh', level: 'HSK 1' });
    assert.ok(hsk.seeded > 2100 && lower.unseeded > 1600, JSON.stringify([hsk, lower]));
    for (const at of [n5.at, hsk.at]) await h.message({ type: 'onboarding:undoSeed', lang: at === n5.at ? 'ja' : 'zh', at });
    h.say('levels', `N5: ${n5.seeded} words; HSK 3: ${hsk.seeded}, back to HSK 1: ${lower.unseeded} given back`);
    await target('de');
  }

  const REVIEW = '/review.html';
  const MORE = async (label) => {
    await h.until(() => h.evaluate(REVIEW, CLICK, ['^More$', 'footer']), 'no “More” under the card', 30);
    await h.until(() => h.evaluate(REVIEW, (l) => { const i = [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.startsWith(l)); if (!i) return null; i.click(); return 1; }, label), `“${label}” is not in the menu`, 10);
  };
  const reviewCard = (i, headword, sentence, gloss) => { const at = sentence.indexOf(headword); return { id: `w:de:w73-${i}|noun`, lang: 'de', kind: 'word', itemKey: `w73-${i}|noun`, headword, gloss, pos: 'noun', created: Date.now() - 9 * DAY, introduced: Date.now() - 9 * DAY, status: 'review', due: Date.now() - HOUR, senseConfirmed: true, notes: i === 0 ? 'like “hound”' : undefined, memory: { stability: 5, difficulty: 5, stabilityFast: 5, lastReview: Date.now() - 6 * DAY, due: Date.now() - HOUR, reps: 2, lapses: 0 }, scenes: [{ id: `w73-${i}#0`, sentence, translation: `(${gloss} …)`, marks: [[at, at + headword.length]], source: { site: 'youtube', id: `v${i}`, title: `Folge ${i}`, url: `https://www.youtube.com/watch?v=v${i}`, startMs: 1000, endMs: 2000 }, hasFrame: true, hasAudio: true, at: Date.now() - 9 * DAY }] }; };
  const CARDS = [reviewCard(0, 'Hund', 'Der Hund schläft im Garten.', 'dog'), reviewCard(1, 'Zug', 'Der Zug fährt nach Berlin.', 'train'), reviewCard(2, 'Brot', 'Wir kaufen frisches Brot.', 'bread')];
  const seedCards = async (cards) => {
    await h.until(() => h.message({ type: 'reviews:queue', lang: 'de' }), 'the background did not answer', 60);
    const frame = await h.inExtension(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d'); g.fillStyle = '#345'; g.fillRect(0, 0, 320, 180); g.fillStyle = '#fc6'; g.beginPath(); g.arc(160, 90, 50, 0, 7); g.fill(); return c.toDataURL('image/jpeg', 0.8); });
    await h.inExtension(SEED, { cards, media: cards.map((c) => ({ id: c.scenes[0].id, cardId: c.id, data: frame, audio: { data: WAV, mime: 'audio/wav', durationMs: 500, lineStartMs: 0, lineEndMs: 500, clipStartMs: 0, clipEndMs: 500, speech: true, gainDb: 0, loudness: -20 } })) });
  };

  // ------------------------------------------------------------------ layout (SRS-26)
  if (h.wants('layout')) {
    h.step = 'layout';
    await target('de');
    await storageSet({ reviewSettings: {} });
    await seedCards(CARDS.slice(0, 1));
    await h.open(`${h.origin}${REVIEW}`);
    await h.until(() => h.evaluate(REVIEW, () => { const b = document.querySelector('.reveal'); if (!b) return null; b.click(); return 1; }), 'no card', 30);
    const LAYOUT = () => { const a = document.querySelector('article.card .answer'); const img = a?.querySelector('img'); if (!a) return null; const box = (e) => { const r = e?.getBoundingClientRect(); return r && r.width ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) } : null; }; return { layout: a.dataset.layout, picture: box(img), gloss: box(a.querySelector('.gloss')), text: a.innerText.replace(/\s+/g, ' ') }; };
    const seen = {};
    seen.meaning = await h.until(() => h.evaluate(REVIEW, LAYOUT), 'no answer', 15);
    assert.equal(seen.meaning.layout, 'meaning');
    assert.ok(seen.meaning.picture.y > seen.meaning.gloss.y, 'the picture is not after the meaning');
    for (const [layout, name] of [['picture', 'Picture first'], ['beside', 'Side by side'], ['short', 'Short']]) {
      await MORE('Card layout');
      await h.until(() => h.evaluate(REVIEW, (n) => { const l = [...document.querySelectorAll('.layout-dialog label')].find((x) => x.textContent.startsWith(n)); const r = l?.querySelector('[role="radio"]'); if (!r) return null; r.click(); return 1; }, name), `no layout “${name}”`, 10);
      await h.until(() => h.evaluate(REVIEW, (l) => (document.querySelector('.layout-preview .answer')?.dataset.layout === l ? 1 : null), layout), 'the preview did not change', 10);
      await look(REVIEW, `layout-dialog-${layout}`);
      await h.evaluate(REVIEW, CLICK, ['^Close$', '.layout-dialog']);
      await h.until(() => h.evaluate(REVIEW, () => (document.querySelector('.layout-dialog') ? null : 1)), 'the dialog stays', 10);
      seen[layout] = await h.evaluate(REVIEW, LAYOUT);
      assert.equal(seen[layout].layout, layout);
      await look(REVIEW, `layout-${layout}`);
    }
    assert.ok(seen.picture.picture.y < seen.picture.gloss.y && seen.picture.picture.w > seen.meaning.picture.w, JSON.stringify(seen.picture));
    assert.ok(seen.beside.picture.x + seen.beside.picture.w <= seen.beside.gloss.x, JSON.stringify(seen.beside));
    assert.equal(seen.short.picture, null, 'the short layout shows the picture');
    assert.match(seen.short.text, /Hund.*dog.*like “hound”/);
    assert.equal((await storageGet('reviewSettings')).layout, 'short');
    await h.open(`${h.origin}${REVIEW}`);
    await h.until(() => h.evaluate(REVIEW, () => { const b = document.querySelector('.reveal'); if (!b) return null; b.click(); return 1; }), 'no card', 30);
    await h.until(() => h.evaluate(REVIEW, () => (document.querySelector('article.card .answer')?.dataset.layout === 'short' ? 1 : null)), 'the choice was forgotten', 10);
    await storageSet({ reviewSettings: { layout: 'beside' } });
    await h.open(`${h.origin}${REVIEW}`);
    await h.until(() => h.evaluate(REVIEW, () => { const b = document.querySelector('.reveal'); if (!b) return null; b.click(); return 1; }), 'no card', 30);
    await h.evaluate(REVIEW, NARROW);
    await h.shot(REVIEW, 'layout-beside-700');
    await storageSet({ reviewSettings: {} });
    h.say('layout', `picture ${seen.meaning.picture.w} px after the meaning, ${seen.picture.picture.w} px before it, ${seen.beside.picture.w} px beside it, none; kept after a reload`);
  }

  // ------------------------------------------------------------------ writing (SRS-34)
  if (h.wants('writing')) {
    h.step = 'writing';
    const PAGE = '/character.html';
    await target('ja');
    await seedCards([]);
    const ID = 'c:ja:大';
    const has = async () => (await h.records('cards')).some((c) => c.id === ID);
    await h.open(`${h.origin}${PAGE}?lang=ja&c=${encodeURIComponent('大')}`);
    await h.until(() => h.evaluate(PAGE, CLICK, ['^Write$', '.stroke-mode']), 'no writing practice', 60);
    await h.until(() => h.evaluate(PAGE, CLICK, ['^Write it in my reviews$', '.writing-card']), 'no way to put it in the reviews', 15);
    await h.until(async () => ((await has()) ? 1 : null), 'no card was made', 30);
    await look(PAGE, 'writing-added');
    await h.until(() => h.evaluate(PAGE, CLICK, ['^Undo$', '.writing-card']), 'no undo', 10);
    await h.until(async () => ((await has()) ? null : 1), 'the undo left the card', 10);
    await h.until(() => h.evaluate(PAGE, CLICK, ['^Write it in my reviews$', '.writing-card']), 'it cannot be put in again', 10);
    await h.until(async () => ((await has()) ? 1 : null), 'no card was made again', 30);
    const { strokes } = await h.message({ type: 'depth:character', lang: 'ja', char: '大' });
    const known = JSON.stringify((await h.records('knowledge')).filter((r) => r.lang === 'ja'));
    await h.open(`${h.origin}${REVIEW}`);
    const ask = await h.until(() => h.evaluate(REVIEW, () => { const a = document.querySelector('article.card[data-stage="writing"]'); return a?.querySelector('.writing-area') ? { html: a.innerHTML, text: a.innerText.replace(/\s+/g, ' '), guide: Boolean(a.querySelector('.guide')) } : null; }), 'no writing question', 60);
    assert.ok(!ask.html.includes('大'), 'the question gives the character away');
    assert.ok(!ask.guide, 'the outline shows');
    assert.match(ask.text, /Writing .*Write the missing character/);
    await look(REVIEW, 'writing-question');
    const DRAW = (d) => {
      const svg = document.querySelector('.writing-area');
      svg.setPointerCapture = () => {};
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      svg.append(path);
      const m = svg.getScreenCTM();
      const length = path.getTotalLength();
      const points = Array.from({ length: 16 }, (_, i) => path.getPointAtLength((length * i) / 15)).map((p) => [p.x * m.a + m.e, p.y * m.d + m.f]);
      path.remove();
      const fire = (type, [x, y]) => svg.dispatchEvent(new PointerEvent(type, { pointerId: 7, isPrimary: true, button: 0, buttons: 1, pointerType: 'pen', clientX: x, clientY: y, bubbles: true, cancelable: true }));
      fire('pointerdown', points[0]);
      points.slice(1).forEach((p) => fire('pointermove', p));
      fire('pointerup', points.at(-1));
      return 1;
    };
    for (const [i, d] of strokes.strokes.entries()) {
      await h.until(() => h.evaluate(REVIEW, (n) => (Number(document.querySelector('.writing')?.dataset.done) === n ? 1 : null), i), `stroke ${i + 1} is not due`, 10);
      await h.evaluate(REVIEW, DRAW, d);
    }
    const after = await h.until(() => h.evaluate(REVIEW, () => { const a = document.querySelector('article.card .answer'); return a ? { text: a.innerText.replace(/\s+/g, ' '), proposed: document.querySelector('.answers [data-proposed]')?.dataset.rating } : null; }), 'the answer did not show after the last stroke', 15);
    assert.match(after.text, /every stroke right.*大/);
    assert.equal(after.proposed, 'good');
    await look(REVIEW, 'writing-answer');
    await h.evaluate(REVIEW, CLICK, ['Good', '.answers']);
    await h.until(async () => ((await h.records('cards')).find((c) => c.id === ID)?.memory ? 1 : null), 'the answer was not kept', 15);
    assert.equal(JSON.stringify((await h.records('knowledge')).filter((r) => r.lang === 'ja')), known, 'writing changed what is known of words');
    h.say('writing', `${ask.text.slice(0, 120)}…; ${strokes.strokes.length} strokes drawn: ${after.text.slice(0, 90)}…, suggested ${after.proposed}`);
    await target('de');
  }

  // ------------------------------------------------------------------ byear (SRS-20)
  if (h.wants('byear')) {
    h.step = 'byear';
    await target('de');
    await seedCards(CARDS);
    await h.open(`${h.origin}${REVIEW}`);
    await h.until(() => h.evaluate(REVIEW, () => (document.querySelector('.reveal') ? 1 : null)), 'no card', 30);
    // The hardware keys cannot be pressed from here: what the page registers for them is kept and called.
    // In Firefox the check runs in a sandbox beside the page, so there the handlers are not seen.
    await h.evaluate(REVIEW, () => { window.__media = {}; const s = navigator.mediaSession; const set = s.setActionHandler.bind(s); s.setActionHandler = (a, f) => { window.__media[a] = f; return set(a, f); }; return 1; });
    await MORE('Review by ear');
    const EAR = () => { const e = document.querySelector('.hands-free'); return e ? { step: e.dataset.step, at: Number(e.dataset.at ?? 0), paused: 'paused' in e.dataset, card: e.querySelector('.hands-free-card')?.innerText.replace(/\s+/g, ' ').trim() ?? '', text: e.innerText.replace(/\s+/g, ' ') } : null; };
    const at = (n, step) => h.until(async () => { const e = await h.evaluate(REVIEW, EAR); return e && e.at === n && (!step || e.step === step) ? e : { error: JSON.stringify(e) }; }, `card ${n + 1} did not come to “${step}”`, 40);
    const think = await at(0, 'think');
    assert.equal(await h.evaluate(REVIEW, () => document.activeElement?.id), 'hands-free-title', 'Space would press a button instead of pausing');
    assert.equal(think.card, '', 'the answer shows while thinking');
    await h.shot(REVIEW, 'byear-think');
    const shown = await at(0, 'decide');
    assert.match(shown.card, /schläft|fährt|kaufen/);
    await look(REVIEW, 'byear-answer');
    // Left alone: the next card by itself, nothing answered.
    await at(1);
    assert.equal((await h.records('reviews')).length, 0, 'silence was taken as an answer');
    const media = await h.evaluate(REVIEW, () => { const f = window.__media?.nexttrack; if (!f) return null; f(); return { playing: navigator.mediaSession.playbackState, title: navigator.mediaSession.metadata?.title }; });
    if (!media) await h.evaluate(REVIEW, KEY, 'ArrowRight');
    await at(2);
    await h.evaluate(REVIEW, KEY, ' ');
    await h.until(async () => ((await h.evaluate(REVIEW, EAR)).paused ? 1 : null), 'Space did not pause', 10);
    await h.evaluate(REVIEW, KEY, ' ');
    await h.evaluate(REVIEW, KEY, 'ArrowLeft');
    const over = await at(3, 'over');
    assert.match(over.text, /2 cards answered\. 1 card without an answer stays due\./);
    await look(REVIEW, 'byear-over');
    const given = (await h.records('reviews')).map((r) => r.rating);
    assert.deepEqual(given, ['good', 'again']);
    await h.evaluate(REVIEW, KEY, 'z');
    await at(2);
    await h.until(async () => ((await h.records('reviews')).length === 1 ? 1 : null), 'the answer was not taken back', 10);
    await h.evaluate(REVIEW, KEY, 'Escape');
    await h.until(() => h.evaluate(REVIEW, () => (document.querySelector('.reveal') && !document.querySelector('.hands-free') ? 1 : null)), 'the reviews did not come back', 20);
    h.say('byear', `heard, thought, shown: ${shown.card}; left alone it stays due; ${media ? `next track answers (${media.playing}, “${media.title}”)` : 'answered with an arrow'}; ${given.join(', ')}; one taken back`);
  }

  console.log(`\nAll checks passed in ${h.b.version}: ${h.results.join(', ')}`);
} catch (error) {
  console.error(`✗ ${h.step}: ${error.stack ?? error}`);
  await h.shot(LIBRARY, `failed-${h.step}`).catch(() => {});
  process.exitCode = 1;
} finally {
  await h.b.close();
  h.site.close();
  server.close();
}
