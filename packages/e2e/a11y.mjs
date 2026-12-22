// Accessibility in real browsers (UX-03): contrast and the other automatic WCAG 2 A/AA checks of
// axe-core on every page and on the overlay's panels, in the light and the dark theme, and the
// accessibility tree a screen reader would be given (names, roles, live regions, `lang`).
//
// - Pages: the toolbar popup (opened as a page), every settings section, the review page, the
//   subtitles page, the welcome page and the video player page.
// - The overlay, on the local learner page: the line, the quick popup, the pinned word panel, the
//   shortcut cheat sheet and the transcript, in both panel themes (the "Panel theme" setting).
// - Page themes follow the system: Chromium emulates `prefers-color-scheme`; Firefox is started
//   once per theme with `layout.css.prefers-color-scheme.content-override`.
// - The accessibility tree: Chromium's `Accessibility.getFullAXTree` (DevTools protocol); Firefox's
//   accessibility service through its debugging protocol (the accessibility actor's walker), when
//   it answers.
//
// What this cannot check: how a real screen reader (Orca, NVDA, VoiceOver) speaks and navigates the
// tree, and contrast that axe cannot compute (text over the video picture; those are listed as
// "needs review", not failed). No screen reader is installed for these tests.
//
// - Text twice as large (UX-04, W70): the browser's own text size set to 32 px instead of 16, on every page:
//   the text really grows, and nothing is cut off or pushed off the screen. In the same pass the system asks
//   for less motion: nothing on the pages may still move.
//
//   node a11y.mjs <chromium|firefox> [--theme light|dark] [--only pages,text,overlay] [--no-build] [--shots dir]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setUp, sleep } from './lib/harness.mjs';
import { CRAMPED } from './lib/cramped.mjs'; // W70
import { importMangaVolume } from './lib/manga-volume.mjs';
import { firefoxChrome } from './lib/keys.mjs';
import { viewport } from './lib/phone.mjs';

const args = process.argv.slice(2);
const browserName = args[0];
const themeArg = args.includes('--theme') ? args[args.indexOf('--theme') + 1] : undefined;

// Firefox takes the theme at start: run once per theme, the second time without building again.
if (browserName === 'firefox' && !themeArg) {
  let failed = false;
  for (const [i, theme] of ['light', 'dark'].entries()) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...args, '--theme', theme, ...(i > 0 && !args.includes('--no-build') ? ['--no-build'] : [])], { stdio: 'inherit' });
    failed ||= run.status !== 0;
  }
  process.exit(failed ? 1 : 0);
}

const THEMES = themeArg ? [themeArg] : ['light', 'dark'];
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const h = await setUp('a11y.mjs', browserName === 'firefox' ? { launch: { prefs: { 'layout.css.prefers-color-scheme.content-override': themeArg === 'dark' ? 0 : 1 } } } : {});
const { b, site } = h;

/** Puts axe-core into the page (the page's own CSP does not apply to the debugging protocol's evaluation). */
async function injectAxe(page) {
  const has = await h.evaluate(page, () => typeof window.axe === 'object');
  if (!has) await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
}

/** Runs axe on the page (or inside `include`) and returns violations and contrast it could not decide. */
async function axe(page, include) {
  await injectAxe(page);
  return h.evaluate(page, async ([include, tags]) => {
    const context = include ? { include: [[include]] } : document;
    const r = await window.axe.run(context, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations', 'incomplete'] });
    const nodes = (rule) => rule.nodes.map((n) => ({ target: n.target.flat().join(' » ').slice(0, 120), summary: (n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 260), data: n.any?.[0]?.data ?? null }));
    return {
      violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: nodes(v) })),
      undecided: r.incomplete.filter((i) => i.id === 'color-contrast').flatMap((i) => nodes(i).map((n) => ({ target: n.target, reason: n.data?.messageKey ?? n.summary.slice(0, 80) }))),
    };
  }, [include, AXE_TAGS]);
}

// ------------------------------------------------------------------ the accessibility tree

const CONTROLS = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'switch', 'radio', 'slider', 'spinbutton', 'menuitem', 'tab', 'listbox', 'option', 'menuitemradio', 'menuitemcheckbox', 'treeitem']);

/** Chromium: the page's full accessibility tree, summarised. */
async function chromiumTree(page) {
  const target = (await b.browser.pages()).find((p) => p.url().includes(page));
  const cdp = await target.createCDPSession();
  try {
    await cdp.send('Accessibility.enable');
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    const shown = nodes.filter((n) => !n.ignored);
    const role = (n) => n.role?.value ?? '';
    const name = (n) => String(n.name?.value ?? '').trim();
    const prop = (n, p) => n.properties?.find((x) => x.name === p)?.value?.value;
    const unnamed = shown.filter((n) => CONTROLS.has(role(n)) && !name(n) && prop(n, 'hidden') !== true).map((n) => `${role(n)}#${n.backendDOMNodeId ?? '?'}`);
    const live = shown.filter((n) => ['polite', 'assertive'].includes(prop(n, 'live')) && (prop(n, 'atomic') !== undefined || ['status', 'alert', 'log'].includes(role(n)) || prop(n, 'live') !== undefined)).filter((n) => ['status', 'alert', 'log', 'timer', 'marquee'].includes(role(n)) || prop(n, 'liveRelevant') === undefined);
    return {
      nodes: shown.length,
      controls: shown.filter((n) => CONTROLS.has(role(n))).length,
      unnamed,
      headings: shown.filter((n) => role(n) === 'heading').map((n) => `h${prop(n, 'level') ?? '?'} ${name(n).slice(0, 30)}`),
      landmarks: [...new Set(shown.filter((n) => ['main', 'navigation', 'banner', 'contentinfo', 'region', 'complementary', 'dialog'].includes(role(n))).map(role))],
      live: [...new Set(live.map((n) => `${role(n) || 'generic'}(${prop(n, 'live')})`))],
    };
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/**
 * Firefox: the accessibility service's tree through the debugging protocol (the same actors the
 * Accessibility panel of Firefox's developer tools uses). Returns `{ error }` when they do not answer.
 */
async function firefoxTree(page) {
  const rdp = b.rdp;
  try {
    const tab = (await rdp.tabs()).find((t) => t.url.includes(page));
    const target = (await rdp.request({ to: tab.actor, type: 'getTarget' })).frame;
    if (!target.accessibilityActor) return { error: 'the page target has no accessibility actor' };
    // The parent process's actor starts the service (the developer tools' "Turn on accessibility features").
    const root = rdp.root;
    if (root.parentAccessibilityActor) await rdp.request({ to: root.parentAccessibilityActor, type: 'enable' }).catch(() => {});
    await rdp.request({ to: target.accessibilityActor, type: 'bootstrap' }).catch(() => {});
    const { walker } = await rdp.request({ to: target.accessibilityActor, type: 'getWalker' });
    const top = await rdp.request({ to: walker.actor, type: 'children' });
    const queue = [...(top.children ?? [])];
    const all = [];
    while (queue.length && all.length < 4000) {
      const node = queue.shift();
      all.push(node);
      if (node.childCount > 0) {
        const kids = await rdp.request({ to: node.actor, type: 'children' }).catch(() => ({ children: [] }));
        queue.push(...(kids.children ?? []));
      }
    }
    const role = (n) => String(n.role ?? '');
    const name = (n) => String(n.name ?? '').trim();
    const FF_CONTROLS = new Set(['pushbutton', 'link', 'entry', 'combobox', 'checkbutton', 'switch', 'radiobutton', 'slider', 'spinbutton', 'menuitem', 'page tab', 'listbox', 'option', 'toggle button', 'password text']);
    const unnamed = all.filter((n) => FF_CONTROLS.has(role(n)) && !name(n)).map((n) => `${role(n)}`);
    const live = all.filter((n) => /live|status|alert/.test(`${role(n)} ${JSON.stringify(n.attributes ?? {})}`)).map((n) => `${role(n)}${n.attributes?.['container-live'] ? `(${n.attributes['container-live']})` : n.attributes?.live ? `(${n.attributes.live})` : ''}`);
    return {
      nodes: all.length,
      controls: all.filter((n) => FF_CONTROLS.has(role(n))).length,
      unnamed,
      headings: all.filter((n) => role(n) === 'heading').map((n) => name(n).slice(0, 30)),
      landmarks: [...new Set(all.filter((n) => ['main', 'navigation', 'landmark', 'dialog', 'region'].includes(role(n)) || n.attributes?.['xml-roles']).map((n) => n.attributes?.['xml-roles'] ?? role(n)))].slice(0, 8),
      live: [...new Set(live)],
    };
  } catch (error) {
    return { error: error.message.slice(0, 200) };
  }
}

const tree = (page) => (b.name === 'chromium' ? chromiumTree(page) : firefoxTree(page));

/** `lang` in the page: the document's, and how much text carries a language of its own. Page-side. */
const LANGS = () => {
  const out = { doc: document.documentElement.lang || '', marked: {} };
  const walk = (root) => {
    for (const el of root.querySelectorAll('[lang]')) out.marked[el.getAttribute('lang')] = (out.marked[el.getAttribute('lang')] ?? 0) + 1;
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot);
  };
  walk(document);
  return out;
};

// ------------------------------------------------------------------ the run

const failures = [];
const undecided = [];
const treeNotes = [];

/** Checks one view: axe, then the tree; failures are collected, so every view is looked at. */
async function check(page, label, { include, expectLang } = {}) {
  const result = await axe(page, include);
  for (const v of result.violations) failures.push(`${label}: ${v.id} (${v.impact}) ${v.help} — ${v.nodes.slice(0, 4).map((n) => `${n.target}: ${n.summary}`).join(' | ')}`);
  if (result.undecided.length) undecided.push(`${label}: ${result.undecided.length} (${[...new Set(result.undecided.map((u) => u.reason))].join(', ')})`);
  const t = await tree(page);
  const langs = await h.evaluate(page, LANGS);
  if (t.error) treeNotes.push(`${label}: tree not read (${t.error})`);
  else {
    if (t.unnamed.length) failures.push(`${label}: controls without a name in the accessibility tree: ${t.unnamed.slice(0, 8).join(', ')}`);
    treeNotes.push(`${label}: ${t.nodes} nodes, ${t.controls} controls, headings [${t.headings.slice(0, 6).join('; ')}], landmarks [${t.landmarks.join(', ')}], live [${t.live.join(', ')}]`);
  }
  if (!langs.doc) failures.push(`${label}: the document has no lang`);
  if (expectLang && !langs.marked[expectLang]) failures.push(`${label}: no text marked lang="${expectLang}" (learned-language text must carry it)`);
  const n = result.violations.length;
  h.say(label, `${n ? `${n} problem(s)` : 'no axe violations'}${result.undecided.length ? `, ${result.undecided.length} contrast to review by eye` : ''}; lang ${langs.doc} ${JSON.stringify(langs.marked)}${t.error ? '' : `; tree ${t.nodes} nodes, ${t.controls} controls, ${t.unnamed.length} unnamed`}`);
}

async function setTheme(page, theme) {
  if (b.name !== 'chromium') return;
  const target = (await b.browser.pages()).find((p) => p.url().includes(page));
  await target.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
  await sleep(150);
}

// W70 (UX-04): the browser's text size, as its own settings change it, and the system's wish for less motion.
async function comfort(page, size, calm) {
  if (b.name === 'firefox') {
    await firefoxChrome(b.rdp, `for (const g of ['x-western', 'x-unicode', 'ja', 'zh-CN']) Services.prefs.setIntPref('font.size.variable.' + g, ${size});
      if (${calm}) Services.prefs.setIntPref('ui.prefersReducedMotion', 1); else Services.prefs.clearUserPref('ui.prefersReducedMotion');
      return 1;`);
    return;
  }
  const target = (await b.browser.pages()).find((p) => p.url().includes(page));
  const cdp = await target.createCDPSession();
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: size, fixed: Math.round(size * 0.8) } });
  await target.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }]);
}
/** The page's own text size, and what still moves. */
const LARGE = () => {
  const sizes = [...document.body.querySelectorAll('p, h1, h2, label, button, [data-slot="button"]')].filter((e) => e.getClientRects().length).map((e) => parseFloat(getComputedStyle(e).fontSize));
  const ms = (list) => Math.max(...list.split(',').map((x) => parseFloat(x) * (x.trim().endsWith('ms') ? 1 : 1000)));
  const moving = [...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return ms(s.transitionDuration) > 1 || (s.animationName !== 'none' && ms(s.animationDuration) > 1); }).map((e) => `${e.tagName.toLowerCase()}.${e.className} ${getComputedStyle(e).transitionDuration}`);
  return { body: parseFloat(getComputedStyle(document.body).fontSize), smallest: Math.min(...sizes, 999), moving: [...new Set(moving)].slice(0, 5) };
};
async function largeText(origin, pages) {
  for (const [path, name] of pages) {
    const part = path.replace(/[?#].*/, '');
    await h.open(`${origin}${path}`);
    await viewport(b, part, { width: 1280, height: 800 });
    await comfort(part, 32, true);
    await h.until(() => h.evaluate(part, () => (document.querySelector('[data-slot], main, h1') ? 1 : null)), `${name} did not draw`);
    const large = await h.until(async () => { const x = await h.evaluate(part, LARGE); return x.body >= 27.9 ? x : { error: JSON.stringify(x) }; }, `${name}: the text does not grow with the browser's`, 8).catch((e) => { failures.push(e.message); return undefined; });
    if (!large) continue;
    await sleep(400);
    if (large.smallest < 19) failures.push(`${name}: some text stays at ${large.smallest} px when the browser's is 32`);
    if (large.moving.length) failures.push(`${name}: still moves when less motion is asked for: ${large.moving.join(', ')}`);
    const cut = await h.evaluate(part, CRAMPED);
    if (cut.length) failures.push(`${name} with text twice as large: ${cut.slice(0, 6).join('; ')}`);
    await h.shot(part, `large-${name.replace(/\s+/g, '-')}`);
  }
  const last = pages.at(-1)[0].replace(/[?#].*/, '');
  await comfort(last, 16, false);
  await viewport(b, last);
  h.say('text twice as large, less motion', `${pages.length} pages`);
}

let mangaVolume; // W59
try {
  const origin = await h.extensionOrigin();
  for (const theme of h.wants('pages') || h.wants('text') ? THEMES : []) {
    h.step = `pages (${theme})`;
    const pages = [
      ['/popup.html', 'popup'],
      ...['general', 'level', 'knowing', 'review', 'dictionaries', 'picture', 'ai', 'data', 'about'].map((s) => [`/options.html#${s}`, `settings ${s}`]),
      ['/review.html', 'review'],
      ['/subtitles.html', 'subtitles page'],
      ['/onboarding.html', 'welcome page'],
      ['/player.html', 'player page'],
      ['/reader.html', 'reader page'],
      ['/dictionary.html?lang=de&q=Hund', 'dictionary page'], // W45 (DICT-18)
      ['/dictionary.html?lang=de#history', 'dictionary history'], // W45 (DICT-16)
      ['/manga.html', 'manga page'], // W48 (MANGA-01)
      ['/options.html#mining', 'settings mining'], // W51 (MINE-21, ONB-06)
      ['/write.html', 'journal'], // W72 (OUT-02)
      ['/episode.html', 'after-watching page'], // W51 (MINE-13): with no episode it says so
      ['/cards.html', 'cards page'], // W50: the card browser (SRS-25)
      ['/cards.html#memory', 'cards memory'], // W50 (SRS-02, 22, 28)
      ['/library.html', 'library page'], // W55 (DISC-09)
      ['/library.html#search=Hund', 'library search'], // W55 (DISC-08)
      ['/library.html#drills', 'library drills'], // W55 (LISTEN-03)
      ['/library.html#drills=missed', 'library drills of missed words'], // W64 (LISTEN-02)
      ['/progress.html', 'progress page'], // W55: shows over time, time log, goals (DISC-10, 13, 14)
      ['/report.html', 'report page'], // W75; W70
      ['/moment.html', 'moment page'], // W53; W70
      ['/subtitles.html?tab=0', 'subtitles page of a tab'], // W70
      ['/character.html?lang=ja&c=%E7%94%9F', 'character page'], // W57 (LANG-35, LANG-55): stroke order, parts, words
    ];
    if (h.wants('text') && theme === THEMES[0] && theme === 'light') await largeText(origin, pages); // W70 (UX-04)
    for (const [path, name] of h.wants('pages') ? pages : []) {
      await h.open(`${origin}${path}`);
      const part = path.replace(/#.*/, '');
      await setTheme(part, theme);
      await h.until(() => h.evaluate(part, () => (document.querySelector('[data-slot], main, h1') ? 1 : null)), `${name} did not draw`);
      await sleep(900);
      await check(part, `${name} (${theme})`);
      await h.shot(part, `${name.replace(/\s+/g, '-')}-${theme}`);
    }
    if (!h.wants('pages')) continue;
    // W52 (READ-05/07/08/11/19): the reader's reading screen, a pasted text with its three panels open.
    {
      const READER = '/reader.html';
      await h.open(`${origin}${READER}`);
      await setTheme(READER, theme);
      await h.until(() => h.evaluate(READER, () => (document.querySelector('textarea') ? 1 : null)), 'the reader start screen did not draw');
      await h.evaluate(READER, (text) => { const a = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(a, text); a.dispatchEvent(new Event('input', { bubbles: true })); return 1; }, 'Am Morgen sitzt die Katze auf dem Dach. Der Hund schläft noch im Garten.\n\nSpäter kommt der Briefträger und bringt einen Brief.');
      await sleep(200);
      await h.evaluate(READER, () => { [...document.querySelectorAll('[data-slot="button"]')].find((x) => x.textContent.trim() === 'Read this text').click(); return 1; });
      await h.until(() => h.evaluate(READER, () => (document.querySelectorAll('.reader-content span.w').length > 5 ? 1 : null)), 'the reader did not show the text');
      await h.evaluate(READER, () => { for (const t of document.querySelectorAll('.reader-tools [data-slot="collapsible-trigger"]')) if (t.getAttribute('aria-expanded') !== 'true') t.click(); return 1; });
      await sleep(1500);
      await check(READER, `reader reading screen (${theme})`, { expectLang: 'de' });
      await h.shot(READER, `reader-reading-${theme}`);
    }
    // W59: the manga reading screen, a Japanese page with Mokuro text, page settings open.
    {
      const MANGA = '/manga.html';
      await h.open(`${origin}${MANGA}`);
      await setTheme(MANGA, theme);
      await h.until(() => h.evaluate(MANGA, () => document.querySelector('input[type="file"]') && 1), 'the manga library did not draw');
      mangaVolume ??= await importMangaVolume(h, MANGA);
      await h.open(`${origin}${MANGA}?v=${encodeURIComponent(mangaVolume)}&p=1`);
      await setTheme(MANGA, theme);
      await h.until(() => h.evaluate(MANGA, () => (document.querySelectorAll('.mpage .mblock').length >= 3 ? 1 : null)), 'the manga page did not show its text');
      await h.evaluate(MANGA, () => { const t = document.querySelector('.manga-tools [data-slot="collapsible-trigger"]'); if (t && t.getAttribute('aria-expanded') !== 'true') t.click(); return 1; });
      await sleep(1200);
      await check(MANGA, `manga reading screen (${theme})`, { expectLang: 'ja' });
      await h.shot(MANGA, `manga-reading-${theme}`);
    }
  }

  // ---------------------------------------------------------------- the overlay
  const PAGE = 'words.html';
  for (const theme of h.wants('overlay') ? ['dark', 'light'] : []) {
    h.step = `overlay (panel theme ${theme})`;
    await h.inExtension(async (theme) => {
      const api = globalThis.browser ?? chrome;
      const { watching = {} } = await api.storage.local.get('watching');
      await api.storage.local.set({ watching: { ...watching, theme } });
      return 1;
    }, theme);
    await h.open(`${site.origin}/${PAGE}`);
    await h.evaluate(PAGE, async () => { const v = document.querySelector('video'); await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = 2; setTimeout(done, 3000); }); v.pause(); return 1; });
    await h.until(() => h.evaluate(PAGE, () => (document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelectorAll('.word').length > 2 ? 1 : null)), 'no line on the learner page');
    await sleep(600);
    const HOST = '[data-mitaii="overlay"]';
    await check(PAGE, `overlay line (${theme})`, { include: HOST, expectLang: 'de' });
    // The quick popup over a word.
    await h.evaluate(PAGE, async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
      r.querySelector('.word').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await new Promise((res) => setTimeout(res, 800));
      return 1;
    });
    await check(PAGE, `quick popup (${theme})`, { include: HOST, expectLang: 'de' });
    // Pinned: the full word panel.
    await h.evaluate(PAGE, async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); await new Promise((res) => setTimeout(res, 1500)); return 1; });
    await check(PAGE, `word panel (${theme})`, { include: HOST, expectLang: 'de' });
    await h.shot(PAGE, `overlay-panel-${theme}`);
    await h.evaluate(PAGE, async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
      await new Promise((res) => setTimeout(res, 400));
      return 1;
    });
    // The shortcut cheat sheet, then the transcript.
    for (const [name, key, code] of [['cheat sheet', '?', 'Slash'], ['transcript', 'T', 'KeyT']]) {
      await h.evaluate(PAGE, async ([key, code]) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey: true, bubbles: true, cancelable: true })); await new Promise((res) => setTimeout(res, 900)); return 1; }, [key, code]);
      await check(PAGE, `${name} (${theme})`, { include: HOST });
      await h.shot(PAGE, `overlay-${name.replace(/\s+/g, '-')}-${theme}`);
      await h.evaluate(PAGE, async ([key, code]) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey: true, bubbles: true, cancelable: true })); await new Promise((res) => setTimeout(res, 500)); return 1; }, [key, code]);
    }
  }

  console.log('\nThe accessibility tree:');
  for (const note of treeNotes) console.log(`  ${note}`);
  if (undecided.length) {
    console.log('\nContrast axe could not decide (text over a picture or a video; check by eye in the screenshots):');
    for (const u of undecided) console.log(`  ${u}`);
  }
  assert.deepEqual(failures, [], `\n${failures.join('\n')}`);
  console.log(`\nAll accessibility checks passed in ${b.version} (${THEMES.join(' and ')} page theme${THEMES.length > 1 ? 's' : ''}).`);
} catch (e) {
  console.error(`\n✗ ${h.step}: ${e.message}`);
  if (process.env.E2E_DEBUG) console.error(e.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
