// Wave 12, the toolbar popup (UX-14, UX-08), in a real browser. The popup is opened as a page in a
// background tab, so the web page beside it stays the active one it looks at.
//
// - states    what it shows, with a picture of each: a video page with mitaii on, for a new learner (the
//             vocabulary check) and later (how much is known, cards to review), an article with mitaii off (Turn on here, Read this page), a new tab-like
//             page without a site; English and German, light and dark; nothing sticks out or is cut,
//             and it stays under 600 px high (Chrome's and Firefox's limit for a popup);
// - places    three pages in front, the others behind More; a page opened often comes to the front;
// - search    `/` and typing anywhere start it; “Garten” finds the word in the dictionary, Enter opens
//             it there; “auto pause” opens that setting; “manga” opens the page; Escape clears it;
// - read      “Read this page” opens the active page in the reader;
// - yours     what only some learners have (W72, W74): the journal, “Sync now” and a second person in the
//             search, and a notice when the sync has stopped and waits for the learner;
// - a11y      axe-core on the popup, closed, with More open, and while searching.
//
//   packages/e2e/slot.sh wave12-popup <chromium|firefox> [--shots <dir>] [--only a,b]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setUp } from './lib/harness.mjs';
import { clipShot, OVERFLOW } from './lib/popup-shots.mjs';

const h = await setUp('wave12-popup.mjs');
h.prefix = 'popup';
h.shots ??= path.join(process.env.TMPDIR ?? '/tmp', 'mitaii-wave12-popup');
const { site } = h;
const PARAGRAPH = 'Der Hund liegt im Garten und schläft. Am Abend kommt die Familie nach Hause, und alle gehen mit ihm spazieren. ';
fs.writeFileSync(path.join(site.dir, 'w12-article.html'), `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Ein Abend im Garten</title></head><body><article><h1>Ein Abend im Garten</h1>${`<p>${PARAGRAPH.repeat(3)}</p>`.repeat(4)}</article></body></html>`);
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const store = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);
const settings = async (patch) => store({ settings: { ...((await read('settings')) ?? {}), ...patch } });

let n = 0;
/** Opens the popup beside the active page; returns the part of its address that finds it. */
async function popup() {
  const page = `/popup.html?n=${++n}-`;
  // The page the driver loads is brought forward first: a screenshot or a closed tab may have moved another there.
  await h.inExtension(async (url) => {
    const api = globalThis.browser ?? chrome;
    const web = (await api.tabs.query({ currentWindow: true })).find((t) => !/e2e-helper|popup\.html/.test(t.url ?? ''));
    await api.tabs.update(web.id, { active: true });
    await api.tabs.create({ url, active: false });
    return 1;
  }, `${await h.extensionOrigin()}${page}`);
  await h.until(() => h.evaluate(page, () => (document.querySelector('.popup[data-loaded] .places') ? 1 : null)), 'the popup did not draw');
  return page;
}
const closeTab = (page) => h.inExtension(async (part) => { const api = globalThis.browser ?? chrome; for (const t of await api.tabs.query({})) if (t.url?.includes(part)) await api.tabs.remove(t.id); return 1; }, page);
/** The address of a tab that opened, by a part of it; that tab is closed again. */
async function opened(part) {
  const url = await h.until(async () => (await h.b.tabs()).find((u) => u.includes(part)), `no tab opened with ${part}`);
  await closeTab(part);
  return url;
}
const visible = () => {
  const seen = (el) => el.checkVisibility?.({ checkVisibilityCSS: true }) ?? Boolean(el.getClientRects().length);
  return [...document.querySelectorAll('.popup [data-slot="button"], .popup [data-slot="menu-trigger"]')].filter(seen).map((b) => b.getAttribute('aria-label') ?? b.textContent.trim());
};
/** What a click or key does goes on after the popup's tab closes, so the answer does not matter. */
const act = (page, fn, arg) => h.evaluate(page, fn, arg).catch(() => {});
/** Types into the popup as a learner would: keys on the page, then the field. */
const TYPE = async (text) => {
  document.activeElement?.blur?.();
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
  const box = document.querySelector('[data-slot="command-input"]');
  const focused = document.activeElement === box;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, text);
  box.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
  return focused;
};
const KEY = (key) => { document.querySelector('[data-slot="command-input"]').dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true })); return 1; };
const RESULTS = () => [...document.querySelectorAll('[data-slot="command-item"]')].map((x) => ({ text: (x.querySelector('.hit-label > span') ?? x.querySelector('.hit-label'))?.textContent, hint: x.querySelector('.hit-hint')?.textContent ?? '', active: x.hasAttribute('data-highlighted') || x.getAttribute('aria-selected') === 'true' }));

async function look(page, name) {
  const m = await h.evaluate(page, OVERFLOW);
  const height = await h.evaluate(page, () => Math.ceil(document.querySelector('.popup').getBoundingClientRect().height));
  await clipShot(h, page, name, m.width);
  // The host's name is cut on purpose when it is long.
  const out = m.out.filter((x) => !/\.host|\.hit-hint/.test(x));
  assert.deepEqual(out, [], `${name}: ${out.join('; ')}`);
  assert.ok(height <= 600, `${name}: ${height} px high, more than a popup can be`);
  return height;
}

try {
  await h.extensionOrigin();
  await h.closeWelcome();
  // Turned on for the local site, as a click on “Turn on here” would leave it.
  await store({ sites: { hosts: [new URL(site.origin).hostname], all: false } });

  if (h.wants('states')) {
    h.step = 'states';
    const heights = {};
    await h.open(`${site.origin}/plain.html`);
    await h.until(() => h.evaluate('plain.html', () => (document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.word') ? 1 : null)), 'no subtitle line over the video', 40);
    // A new learner: the vocabulary check is offered, no “0% known”, no button for reviews.
    const fresh = await popup();
    await h.until(() => h.evaluate(fresh, () => document.querySelector('.suggestion') && 1), 'the vocabulary check is not offered');
    const first = await h.evaluate(fresh, visible);
    assert.ok(first.includes('Subtitles…') && first.includes('Start') && first.includes('Not now'), `buttons: ${first.join(', ')}`);
    assert.ok(!first.includes('Review'), 'Review shows without any card');
    assert.ok(first.length <= 10, `${first.length} buttons at once: ${first.join(', ')}`);
    assert.equal(await h.evaluate(fresh, () => document.querySelectorAll('.estimate').length), 0, 'an estimate with no word known');
    heights['new learner'] = await look(fresh, 'video-new');
    await closeTab(fresh);
    // Later: words known, the check taken, cards waiting.
    await h.message({ type: 'onboarding:level', lang: 'de', level: 'B1' });
    await h.message({ type: 'onboarding:starter', lang: 'de', count: 8 });
    await store({ onboarding: { ...((await read('onboarding')) ?? {}), results: { de: { at: Date.now(), known: 2500 } } } });
    for (const [ui, scheme] of [['en', 'dark'], ['de', 'light']]) {
      await store({ interfaceLanguage: ui });
      const page = await popup();
      // Firefox's theme is fixed when it starts; its pictures stay dark.
      if (h.browserName === 'chromium') await (await h.b.browser.pages()).find((x) => x.url().includes(page)).emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
      await h.until(() => h.evaluate(page, () => document.querySelector('.estimate strong')?.textContent || { error: document.querySelector('.popup').innerText }), 'the popup does not say how much of the video is known');
      const buttons = await h.evaluate(page, visible);
      assert.ok(buttons.includes(ui === 'en' ? 'Review' : 'Wiederholen'), `no button for the cards waiting: ${buttons.join(', ')}`);
      heights[`video ${ui}`] = await look(page, `video-${ui}-${scheme}`);
      await closeTab(page);
    }
    assert.ok(Math.max(...Object.values(heights)) <= 460, `too tall: ${JSON.stringify(heights)}`);
    await store({ interfaceLanguage: 'en' });
    h.say('states: video', Object.entries(heights).map(([k, v]) => `${k} ${v} px`).join(', '));

    // An article on a site mitaii is not on for.
    await h.open(`${site.origin}/w12-article.html`);
    const sites = await read('sites');
    await store({ sites: { hosts: [], all: false } });
    const off = await popup();
    await h.until(() => h.evaluate(off, () => document.querySelector('.page') && 1), 'no card for the page');
    const buttons = await h.evaluate(off, visible);
    assert.ok(buttons.includes('Turn on here') && buttons.includes('Read this page'), `buttons on an article: ${buttons.join(', ')}`);
    const height = await look(off, 'article-off');
    await closeTab(off);
    await store({ sites: sites ?? { hosts: [], all: false } });
    h.say('states: an article, mitaii off', `${height} px; ${buttons.join(', ')}`);

    // One of mitaii's own pages: no card.
    await h.open(`${h.origin}/progress.html`);
    const own = await popup();
    assert.equal(await h.evaluate(own, () => document.querySelectorAll('.page').length), 0, 'a card for a page that is no site');
    h.say('states: no site', `${await look(own, 'no-site')} px`);
    await closeTab(own);
  }

  if (h.wants('places')) {
    h.step = 'places';
    await store({ 'popup:usage': { counts: {}, order: [] } });
    const FRONT = () => [...document.querySelectorAll('.places > .tiles:first-child .tile-name')].map((x) => x.textContent);
    let page = await popup();
    assert.deepEqual(await h.evaluate(page, FRONT), ['Dictionary', 'Read', 'Video file', 'More']);
    await h.evaluate(page, () => { [...document.querySelectorAll('.tile')].find((x) => x.textContent === 'More').click(); return 1; });
    const more = await h.until(() => h.evaluate(page, () => { const a = [...document.querySelectorAll('#more-places .tile-name')].map((x) => x.textContent); return a.length ? a : null; }), 'More shows nothing');
    assert.deepEqual(more, ['Library', 'Manga', 'Cards', 'Progress']);
    await look(page, 'more');
    for (let i = 0; i < 2; i++) {
      if (i) {
        page = await popup();
        await h.evaluate(page, () => { [...document.querySelectorAll('.tile')].find((x) => x.textContent === 'More').click(); return 1; });
        await h.until(() => h.evaluate(page, () => (document.querySelector('[data-place="manga"]') ? 1 : null)), 'no Manga behind More');
      }
      await act(page, () => { document.querySelector('[data-place="manga"]').click(); return 1; });
      await opened('/manga.html');
      await closeTab(page);
    }
    page = await popup();
    const front = await h.until(() => h.evaluate(page, () => { const a = [...document.querySelectorAll('.places > .tiles:first-child .tile-name')].map((x) => x.textContent); return a.includes('Manga') ? a : null; }), 'Manga, opened twice, did not come to the front');
    assert.equal(front.length, 4);
    assert.equal(front.filter((x) => ['Dictionary', 'Read', 'Video file'].includes(x)).length, 2, `front: ${front.join(', ')}`);
    await closeTab(page);
    h.say('places', `after opening Manga twice: ${front.join(', ')}`);
  }

  if (h.wants('search')) {
    h.step = 'search';
    let page = await popup();
    assert.equal(await h.evaluate(page, TYPE, 'Garten'), true, '`/` did not move the focus to the search');
    const words = await h.until(() => h.evaluate(page, RESULTS).then((r) => (r.some((x) => x.text === 'Garten' && /garden/.test(x.hint)) ? r : { error: JSON.stringify(r) })), 'the dictionary did not find Garten', 40);
    assert.equal(await h.evaluate(page, () => document.querySelector('.now').checkVisibility()), false, 'the rest of the popup did not make room');
    await look(page, 'search');
    await act(page, KEY, 'Enter');
    const dictionary = await opened('/dictionary.html');
    assert.match(dictionary, /q=Garten/, dictionary);
    h.say('search: a word', `${words.map((w) => w.text).join(' | ')}; Enter opens ${dictionary.split('/').pop()}`);
    await closeTab(page);

    page = await popup();
    await h.evaluate(page, TYPE, 'hover pause');
    const settingsHit = await h.until(() => h.evaluate(page, () => { const x = [...document.querySelectorAll('[data-slot="command-item"]')].find((x) => /Pause while a word/.test(x.textContent)); return x ? x.textContent : null; }), 'the setting was not found');
    await act(page, () => { [...document.querySelectorAll('[data-slot="command-item"]')].find((x) => /Pause while a word/.test(x.textContent)).click(); return 1; });
    await h.until(() => h.evaluate('/options.html#', () => (document.querySelector('[data-found]')?.textContent.includes('Pause while a word') ? 1 : null)), 'the settings page did not go to the setting');
    await closeTab('/options.html#');
    await closeTab(page);
    h.say('search: a setting', settingsHit);

    page = await popup();
    await h.evaluate(page, TYPE, 'learn span');
    await h.until(() => h.evaluate(page, RESULTS).then((r) => (r[0]?.text === 'Learn Spanish' ? 1 : null)), '“learn span” does not offer Spanish first');
    await h.evaluate(page, KEY, 'Escape');
    await h.until(() => h.evaluate(page, () => (document.querySelector('[data-slot="command-input"]').value === '' && document.querySelector('.now').checkVisibility() ? 1 : null)), 'Escape did not clear the search');
    await h.evaluate(page, TYPE, 'translation line');
    await h.until(() => h.evaluate(page, RESULTS).then((r) => (/translation line/.test(r[0]?.text ?? '') ? 1 : null)), 'no action for the translation line');
    const before = (await read('settings'))?.showTranslation ?? true;
    await h.evaluate(page, KEY, 'Enter');
    await h.until(async () => ((await read('settings'))?.showTranslation === !before ? 1 : null), 'the translation line was not switched');
    await settings({ showTranslation: before });
    await closeTab(page);
    h.say('search: actions', 'Learn Spanish first for “learn span”; Escape clears; the translation line switched with Enter');
  }

  if (h.wants('read')) {
    h.step = 'read';
    await h.open(`${site.origin}/w12-article.html`);
    const page = await popup();
    await h.until(() => h.evaluate(page, () => ([...document.querySelectorAll('.page [data-slot="button"]')].some((x) => x.textContent === 'Read this page') ? 1 : null)), 'no “Read this page” on an article');
    await act(page, () => { [...document.querySelectorAll('.page [data-slot="button"]')].find((x) => x.textContent === 'Read this page').click(); return 1; });
    await h.until(() => h.evaluate('/reader.html', () => (/Hund liegt im Garten/.test(document.querySelector("main")?.innerText ?? "") ? 1 : null)), 'the reader did not open the page');
    await closeTab('/reader.html');
    await closeTab(page);
    h.say('read', 'the article opened in the reader');
  }

  if (h.wants('yours')) {
    h.step = 'yours';
    await h.open(`${site.origin}/w12-article.html`);
    let page = await popup();
    await h.evaluate(page, TYPE, 'diary');
    await h.until(() => h.evaluate(page, RESULTS).then((r) => (r[0]?.text === 'Write in your journal' ? 1 : { error: JSON.stringify(r) })), 'the journal was not found');
    await h.evaluate(page, TYPE, 'sync now');
    await h.until(() => h.evaluate(page, RESULTS).then((r) => (r.length ? 1 : null)), 'no results for “sync now”');
    assert.ok(!(await h.evaluate(page, RESULTS)).some((x) => x.text === 'Sync now'), '“Sync now” is offered without a place to sync');
    assert.equal(await h.evaluate(page, () => document.querySelector('[data-kind="sync"]')), null);
    await closeTab(page);
    page = await popup();
    await h.evaluate(page, TYPE, 'for later');
    await h.until(() => h.evaluate(page, RESULTS).then((r) => (r.some((x) => x.text === 'Save this page for later') ? 1 : { error: JSON.stringify(r) })), '“Save this page for later” was not found');
    await act(page, () => { [...document.querySelectorAll('[data-slot="command-item"]')].find((x) => x.textContent.includes('Save this page for later')).click(); return 1; });
    await h.until(async () => ((await read('watchList'))?.some((p) => p.url?.startsWith(site.origin)) ? 1 : null), 'the page was not put on the list');
    await closeTab(page);
    // Nothing answers at this port, so the failure put here stays as it is.
    await store({
      dataSync: { kind: 'server', url: 'http://127.0.0.1:9', token: 'made-up', mediaLimit: 0 },
      dataSyncStatus: { error: { kind: 'auth', message: '401' } },
      profiles: { active: '', list: [{ id: '', name: 'Anna', created: 0 }, { id: 'benn2345', name: 'Ben', created: 1 }] },
    });
    page = await popup();
    await h.until(() => h.evaluate(page, () => (/Syncing with your other devices has stopped/.test(document.querySelector('[data-kind="sync"]')?.textContent ?? '') ? 1 : null)), 'no notice that the sync has stopped');
    await look(page, 'sync-stopped');
    await h.evaluate(page, TYPE, 'switch to ben');
    await h.until(() => h.evaluate(page, RESULTS).then((r) => (r[0]?.text === 'Switch to Ben' ? 1 : { error: JSON.stringify(r) })), 'the other person was not found');
    await h.evaluate(page, TYPE, 'sync now');
    await h.until(() => h.evaluate(page, RESULTS).then((r) => (r.some((x) => x.text === 'Sync now') ? 1 : { error: JSON.stringify(r) })), '“Sync now” was not found');
    await act(page, () => { [...document.querySelectorAll('[data-slot="command-item"]')].find((x) => x.textContent.includes('Sync now')).click(); return 1; });
    await opened('/options.html#data');
    await closeTab(page);
    await h.inExtension(async () => {
      const api = globalThis.browser ?? chrome;
      await api.storage.local.remove(['dataSync', 'dataSyncStatus', 'profiles']);
      // Closing the settings' tab can bring the helper forward; the next page would load over it.
      const web = (await api.tabs.query({ currentWindow: true })).find((t) => /^http/.test(t.url ?? ''));
      await api.tabs.update(web.id, { active: true });
      return 1;
    });
    h.say('yours', 'the journal, Sync now and the second person are found; a stopped sync is told');
  }

  if (h.wants('a11y')) {
    h.step = 'a11y';
    await h.open(`${site.origin}/plain.html`);
    const page = await popup();
    await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
    const axe = () => h.evaluate(page, async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }, resultTypes: ['violations'] })).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((x) => x.html.slice(0, 110)).join(' ; ')}`));
    assert.deepEqual(await axe(), [], 'the popup');
    await h.evaluate(page, () => { [...document.querySelectorAll('.tile')].find((x) => x.textContent === 'More').click(); return 1; });
    assert.deepEqual(await axe(), [], 'with More open');
    await h.evaluate(page, TYPE, 'haus');
    await h.until(() => h.evaluate(page, RESULTS).then((r) => (r.length > 1 ? 1 : null)), 'no results');
    assert.deepEqual(await axe(), [], 'while searching');
    await closeTab(page);
    h.say('a11y', 'axe-core finds nothing: the popup, More open, searching');
  }

  console.log(`\nall passed (${h.browserName}): ${h.results.join(', ')}`);
} catch (error) {
  console.error(`\n✗ ${h.step}: ${error.message}`);
  process.exitCode = 1;
} finally {
  await h.b.close();
  site.close();
}
