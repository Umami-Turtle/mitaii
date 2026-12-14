// End-to-end check of the any-site adapter on a local video site: subtitles from
// <track> elements, from an HLS stream seen on the network, inside a cross-origin
// iframe, and from a file dropped onto a bare video; timing keys; the subtitle manager.
//
//   node sites.mjs <chromium|firefox> [--shots <dir>] [--visible]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchChromium, launchFirefox } from './lib/browsers.mjs';
import { GERMAN_ASS, GERMAN_LINES, GERMAN_SRT, startSite, zip } from './lib/site.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const browserName = args[0];
if (!['chromium', 'firefox'].includes(browserName)) { console.error('usage: node sites.mjs <chromium|firefox> [--shots dir] [--visible]'); process.exit(2); }
const shots = flag('shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXTENSION = fileURLToPath(new URL('../extension/', import.meta.url));
let step = 'start';
const say = (name, detail = '') => { step = name; console.log(`✓ ${name}${detail ? `: ${detail}` : ''}`); };

// German, with the local test hosts granted upfront: a test cannot click a permission prompt.
execFileSync('bunx', ['wxt', 'build', ...(browserName === 'firefox' ? ['-b', 'firefox'] : [])], { cwd: EXTENSION, stdio: 'ignore', env: { ...process.env, WXT_DEFAULT_TARGET: 'de', WXT_E2E_HOSTS: '1' } });
const site = await startSite();
const b = await (browserName === 'firefox' ? launchFirefox : launchChromium)({ hidden: !args.includes('--visible') });
console.log(`${b.version}, local site ${site.origin}`);
const shot = async (tab, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await b.screenshot(tab, `${shots}/sites-${browserName}-${name}.png`).catch((e) => console.log(`  (no screenshot ${name}: ${e.message})`)); } };

/** What the overlay in the top page shows. */
const overlay = (page) => b.evaluate(page, () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  return { has: !!r, words: r ? r.querySelectorAll('.word').length : 0, line: r?.querySelector('.line')?.textContent ?? '', translation: r?.querySelector('.translation:not([hidden])')?.textContent ?? '', message: r?.querySelector('.message:not([hidden])')?.textContent ?? '', t: v?.currentTime ?? 0, native: [...(v?.textTracks ?? [])].map((t) => t.mode) };
}).catch(() => null);

async function waitFor(page, check, what, seconds = 40) {
  let o;
  for (let i = 0; i < seconds * 2; i++) {
    o = await overlay(page);
    if (o && check(o)) return o;
    await sleep(500);
  }
  throw new Error(`${what} (last state ${JSON.stringify(o)})`);
}

const key = (page, k) => b.evaluate(page, async (k) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: k.key, shiftKey: !!k.shift, bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 400));
  return 1;
}, typeof k === 'string' ? { key: k } : k);

/** The German line that should be on screen at a playback time, given a timing offset. */
const expectedLine = (t, offsetMs = 0) => {
  const ms = t * 1000 - offsetMs;
  const i = Math.floor((ms - 1000) / 4000);
  return i >= 0 && ms - (1000 + i * 4000) < 3500 ? GERMAN_LINES[i] : undefined;
};

/** Navigate and wait until the page is there (Firefox's goto returns at once). */
async function open(url) {
  await b.goto(url);
  const part = new URL(url).pathname;
  for (let i = 0; i < 60; i++) {
    if ((await b.tabs()).some((u) => u.includes(part)) && (await b.evaluate(part, () => document.readyState === 'complete').catch(() => false))) return;
    await sleep(500);
  }
  throw new Error(`${url} did not load`);
}

/** Seek, then play once the seek is done: Firefox restarts an ended video from 0 if play() comes first. */
const seek = (page, seconds) => b.evaluate(page, async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  v.play().catch(() => {});
  return 1;
}, seconds);

try {
  // Give the background a moment to register the any-site scripts after install.
  await sleep(2000);

  // ---- a plain video with <track> elements: German subtitles, English translation line
  step = 'tracks';
  await open(`${site.origin}/plain.html`);
  await seek('plain.html', 5.5);
  let o = await waitFor('plain.html', (o) => o.words > 2 && o.line === expectedLine(o.t), 'no subtitle line appeared over the plain video, or the wrong one');
  o = await waitFor('plain.html', (o) => o.translation && o.native.every((m) => m !== 'showing'), 'the translation line did not appear, or the native subtitles still show');
  say('tracks', `“${o.line}” / “${o.translation}”`);

  // ---- hover a word: the dictionary works on any site
  step = 'lookup';
  const looked = await b.evaluate('plain.html', async () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const word = r.querySelectorAll('.word')[1];
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
    word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 900));
    const out = { word: word.textContent, popup: r.querySelector('.popup').innerText.replace(/\n+/g, ' | '), paused: document.querySelector('video').paused };
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
    return out;
  });
  assert.ok(looked.paused, 'hovering did not pause the video');
  assert.ok(looked.popup.length > looked.word.length + 3, `no meaning in the popup: ${looked.popup}`);
  say('lookup', looked.popup.slice(0, 80));

  // ---- pin the word (Enter): the full panel docks at the side and fits it, without sideways scrolling
  step = 'panel';
  const panel = await b.evaluate('plain.html', async () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const word = r.querySelectorAll('.word')[1];
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
    word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 600));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    await new Promise((res) => setTimeout(res, 1200));
    const p = r.querySelector('.popup');
    const out = { pinned: p.classList.contains('pinned'), docked: p.parentElement.classList.contains('drawer'), scrollWidth: p.scrollWidth, clientWidth: p.clientWidth, text: p.innerText.split('\n')[0] };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
    await new Promise((res) => setTimeout(res, 300));
    return out;
  });
  assert.ok(panel.pinned && panel.docked, `Enter did not pin the word into the side panel: ${JSON.stringify(panel)}`);
  assert.ok(panel.scrollWidth <= panel.clientWidth, `the word panel is wider than its box and scrolls sideways: ${panel.scrollWidth} > ${panel.clientWidth}`);
  say('panel', `“${panel.text}” docked, ${panel.clientWidth} px wide, no sideways scrolling`);
  await shot('plain.html', 'plain');

  // ---- timing keys: three nudges later, then "this line starts now"; remembered on reload
  step = 'timing';
  for (let i = 0; i < 3; i++) await key('plain.html', { key: 'ArrowRight', shift: true });
  o = await overlay('plain.html');
  assert.match(o.message, /\+0\.3 s/, `no timing note after Shift+→: ${o.message}`);
  await open(`${site.origin}/plain.html`);
  await seek('plain.html', 9.5);
  await waitFor('plain.html', (o) => o.words > 2, 'subtitles did not come back after reload');
  await key('plain.html', { key: 'ArrowLeft', shift: true });
  o = await overlay('plain.html');
  assert.match(o.message, /\+0\.2 s/, `the offset was not remembered across a reload: ${o.message}`);
  say('timing', o.message);

  // ---- mining works on any site
  step = 'mining';
  await b.evaluate('plain.html', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
    await new Promise((r) => setTimeout(r, 900));
    return 1;
  });
  const toast = await b.evaluate('plain.html', () => document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.toast.open')?.innerText ?? '');
  assert.match(toast, /saved/i, `mining the sentence: ${toast}`);
  say('mining', toast.replace(/\n+/g, ' | ').slice(0, 60));

  // ---- keyboard and panels: word cursor, transcript, cheat sheet; the performance budget
  step = 'keys';
  await key('plain.html', ']');
  await key('plain.html', ']');
  const cursor = await b.evaluate('plain.html', () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    return { word: r.querySelector('.word.cursor')?.textContent, popup: r.querySelector('.popup.open')?.innerText.length ?? 0 };
  });
  assert.ok(cursor.word && cursor.popup > 0, `the word cursor did not open a word: ${JSON.stringify(cursor)}`);
  await key('plain.html', 'Escape');
  await key('plain.html', { key: 'T', shift: true });
  await key('plain.html', { key: '?', shift: true });
  const panels = await b.evaluate('plain.html', () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const t = r.querySelector('.transcript');
    return { transcript: !t.hidden && t.querySelectorAll('li').length, current: t.querySelector('li.current')?.textContent, cheat: !r.querySelector('.cheatsheet').hidden, perf: document.documentElement.dataset.mitaiiPerf };
  });
  assert.ok(panels.transcript >= 10 && panels.cheat, `transcript or cheat sheet missing: ${JSON.stringify(panels)}`);
  await key('plain.html', 'Escape');
  await key('plain.html', 'Escape');
  const perf = JSON.parse(panels.perf ?? '{}');
  // PLAT-13: quick popup under 100 ms, line colouring under 16 ms (95th percentile here).
  assert.ok(!perf.popup?.count || perf.popup.p95 < 100, `popup over budget: ${JSON.stringify(perf.popup)}`);
  assert.ok(!perf.line?.count || perf.line.p95 < 16, `line colouring over budget: ${JSON.stringify(perf.line)}`);
  say('keys', `cursor on “${cursor.word}”, transcript ${panels.transcript} lines; popup p95 ${perf.popup?.p95 ?? '–'} ms, line p95 ${perf.line?.p95 ?? '–'} ms, card ${perf.mine?.max ?? '–'} ms`);

  // ---- the subtitle manager: Shift+S opens it; it lists the page's tracks
  step = 'manager';
  await key('plain.html', { key: 'S', shift: true });
  for (let i = 0; i < 20 && !(await b.tabs()).some((u) => u.includes('/subtitles.html')); i++) await sleep(500);
  await sleep(1500);
  const manager = await b.evaluate('/subtitles.html', () => ({
    title: document.querySelector('h1')?.textContent,
    tracks: [...document.querySelectorAll('.track')].map((t) => ({ text: t.innerText.replace(/\n+/g, ' | '), checked: t.querySelector('[data-slot="radio"]')?.getAttribute('aria-checked') === 'true' || t.querySelector('[data-checked]') != null })),
    offset: document.querySelector('.offset input')?.value,
  }));
  assert.ok(manager.tracks.some((t) => /Deutsch/.test(t.text)), `the manager does not list the German track: ${JSON.stringify(manager)}`);
  say('manager', `${manager.tracks.length} rows, offset ${manager.offset}`);
  // Turn the translation line off from the manager.
  await b.evaluate('/subtitles.html', async () => {
    const sections = document.querySelectorAll('section');
    const none = [...sections[1].querySelectorAll('.track')].find((t) => t.innerText.trim() === 'None');
    none.querySelector('[data-slot="radio"]').click();
    await new Promise((r) => setTimeout(r, 800));
    return 1;
  });
  await seek('plain.html', 13.5);
  o = await waitFor('plain.html', (o) => o.words > 2 && !o.translation, 'turning the translation off in the manager did nothing');
  say('manager: translation off');

  // ---- online search, live: German subtitles for an episode from Addic7ed through Gestdown (no key)
  step = 'online';
  await b.evaluate('/subtitles.html', async () => {
    const field = (label) => [...document.querySelectorAll('.search [data-slot="field"]')].find((f) => f.querySelector('label')?.textContent === label).querySelector('input');
    const type = (input, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); };
    type(field('Title'), 'Dark'); type(field('Season'), '1'); type(field('Episode'), '1'); type(field('Year'), '');
    await new Promise((r) => setTimeout(r, 200));
    document.querySelector('.search [type="submit"]').click();
    return 1;
  });
  let results;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    results = await b.evaluate('/subtitles.html', () => ({ rows: [...document.querySelectorAll('.result')].map((r) => r.innerText.replace(/\n+/g, ' | ')), note: document.querySelector('.results > .muted')?.textContent, error: document.querySelector('[role="alert"]')?.textContent }));
    if (results.rows.length || results.error || /Nothing/.test(results.note ?? '')) break;
  }
  assert.ok(results.rows.length, `no online results for Dark S01E01: ${JSON.stringify(results)}`);
  console.log(`  ${results.rows.length} results; first: ${results.rows[0].slice(0, 90)}`);
  // Gestdown (Addic7ed) needs no key, so it is the one this test can rely on; keyed sources may answer too.
  // Preview first (ACQ-17): the first lines show, and "Use" then reuses that download.
  const pick = (label) => b.evaluate('/subtitles.html', (label) => { const rows = [...document.querySelectorAll('.result')]; const row = rows.find((r) => /Addic7ed/.test(r.textContent)) ?? rows[0]; [...row.querySelectorAll('[data-slot="button"]')].find((x) => x.textContent.trim() === label).click(); return 1; }, label);
  await pick('Preview');
  let preview;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    preview = await b.evaluate('/subtitles.html', () => ({ lines: [...document.querySelectorAll('.preview li')].map((li) => li.textContent), note: document.querySelector('.preview .muted')?.textContent, error: document.querySelector('[role="alert"]')?.textContent }));
    if (preview.lines.length || preview.error) break;
  }
  assert.ok(preview.lines.length >= 3, `no preview of the result: ${JSON.stringify(preview)}`);
  say('preview', `${preview.note} · ${preview.lines[0].slice(0, 60)}`);
  await pick('Use');
  let loaded;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    loaded = await b.evaluate('/subtitles.html', () => ({ row: [...document.querySelectorAll('section')[0].querySelectorAll('.track')].map((t) => t.innerText.replace(/\n+/g, ' | ')).find((t) => /Addic7ed/.test(t)), error: document.querySelector('[role="alert"]')?.textContent }));
    if (loaded.row || loaded.error) break;
  }
  if (!(loaded.row && /\d{3,} lines/.test(loaded.row))) loaded.page = await b.evaluate('/subtitles.html', () => document.body.innerText.slice(0, 1500));
  assert.ok(loaded.row && /\d{3,} lines/.test(loaded.row), `the downloaded file did not become the subtitles: ${JSON.stringify(loaded)}`);
  say('online', loaded.row.slice(0, 100));
  await shot('/subtitles.html', 'manager');

  // ---- HLS: subtitles that only the network shows
  step = 'hls';
  await open(`${site.origin}/hls.html`);
  await sleep(3000);
  await seek('hls.html', 21.5);
  o = await waitFor('hls.html', (o) => o.words > 2 && o.t > 21 && o.line === expectedLine(o.t), 'no subtitles over the HLS video, or the wrong line for the time', 60);
  say('hls', `“${o.line}”`);

  // ---- a player in a cross-origin iframe
  step = 'iframe';
  await open(`${site.origin}/frame.html`);
  let child;
  for (let i = 0; i < 80; i++) {
    child = await b.evaluate('frame.html', () => window.__child ?? null).catch(() => null);
    if (child?.words > 2) break;
    await sleep(500);
  }
  assert.ok(child?.words > 2, `no subtitles inside the cross-origin iframe: ${JSON.stringify(child)}`);
  say('iframe', `“${child.line}”`);

  // ---- a player that keeps its own track list and loads a language only once it is selected (Vidstack-style)
  step = 'player';
  await open(`${site.origin}/player.html`);
  await seek('player.html', 9.2);
  o = await waitFor('player.html', (o) => o.words > 2 && o.t > 9 && o.line === expectedLine(o.t) && o.translation, 'no line from the player\'s own track list');
  // The player redraws its captions every 100 ms, so a track mitaii has just finished loading may still be drawn for a moment.
  let playerState;
  for (let i = 0; i < 10; i++) {
    playerState = await b.evaluate('player.html', () => ({ modes: document.querySelector('media-player').textTracks.toArray().map((t) => `${t.language}:${t.mode}`).join(' '), drawn: document.getElementById('captions').textContent }));
    if (!playerState.drawn) break;
    await sleep(150);
  }
  assert.ok(!playerState.drawn, `the player still draws its own captions under mitaii's line: “${playerState.drawn}” (${playerState.modes})`);
  say('player', `“${o.line}” / “${o.translation}”, the player's own captions hidden (${playerState.modes})`);

  // ---- a bare video: drop a subtitle file onto it (one in Windows-1252, as old files are)
  step = 'drop';
  await open(`${site.origin}/bare.html`);
  await waitFor('bare.html', (o) => o.has, 'no overlay over the bare video');
  const drop = (name, bytes) => b.evaluate('bare.html', ([name, bytes]) => {
    const v = document.querySelector('video');
    const r = v.getBoundingClientRect();
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], name));
    const at = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, dataTransfer: dt };
    v.dispatchEvent(new DragEvent('dragover', at));
    v.dispatchEvent(new DragEvent('drop', at));
    return 1;
  }, [name, [...bytes]]);
  await drop('german.srt', Buffer.from(GERMAN_SRT, 'latin1'));
  await sleep(1200);
  const afterDrop = await overlay('bare.html');
  await seek('bare.html', 25.5);
  o = await waitFor('bare.html', (o) => o.words > 2 && o.t > 25 && o.line === expectedLine(o.t), `the dropped file did not show, or was decoded wrongly (right after the drop: “${afterDrop?.message}”)`);
  say('drop', `“${o.line}”`);
  await shot('bare.html', 'dropped');

  // ---- a zip downloaded from a subtitle site, holding an ASS file with styling tags
  step = 'zip';
  await drop('german-ass.zip', zip({ 'readme.nfo': 'release notes', 'German/Show.S01E01.German.ass': GERMAN_ASS }));
  await sleep(1200);
  const afterZip = await overlay('bare.html');
  await seek('bare.html', 33.5);
  o = await waitFor('bare.html', (o) => o.words > 2 && o.t > 33 && o.line === expectedLine(o.t) && !o.line.includes('{'), `the zipped ASS file did not show (right after the drop: “${afterZip?.message}”, now “${(await overlay('bare.html'))?.line}”)`);
  say('zip', `“${o.line}”`);

  // ---- DASH: a WebVTT text track named only in the manifest
  step = 'dash';
  await open(`${site.origin}/dash.html`);
  await seek('dash.html', 9.5);
  o = await waitFor('dash.html', (o) => o.words > 2 && o.t > 9 && o.line === expectedLine(o.t), 'no subtitles from the DASH manifest', 60);
  say('dash', `“${o.line}”`);

  // ---- two videos in one frame: move the subtitles to the other one from the manager
  step = 'two videos';
  await open(`${site.origin}/two.html`);
  await seek('two.html', 5.5);
  await waitFor('two.html', (o) => o.words > 2, 'no subtitles over the first of two videos');
  const boxes = () => b.evaluate('two.html', () => {
    const top = (el) => Math.round(el.getBoundingClientRect().top);
    return { stage: top(document.querySelector('[data-mitaii="stage"]')), v: top(document.getElementById('v')), w: top(document.getElementById('w')) };
  });
  let at = await boxes();
  assert.equal(at.stage, at.v, `the overlay is not over the first video: ${JSON.stringify(at)}`);
  await key('two.html', { key: 'S', shift: true });
  let offer;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    offer = await b.evaluate('/subtitles.html', () => document.body.innerText.match(/another video[^\n]*/)?.[0] ?? '').catch(() => '');
    if (offer) break;
  }
  assert.ok(offer, 'the manager does not offer the other video');
  await b.evaluate('/subtitles.html', () => { [...document.querySelectorAll('[data-slot="button"]')].find((x) => x.textContent.trim() === 'Use the next video').click(); return 1; });
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    at = await boxes();
    if (at.stage === at.w) break;
  }
  assert.equal(at.stage, at.w, `the overlay did not move to the second video: ${JSON.stringify(at)}`);
  say('two videos', 'moved to the second video from the manager');

  console.log(`\nAll any-site checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${step}: ${error.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
