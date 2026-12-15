// Netflix end to end (SUB-41, MINE-06, ENG-04), in a browser profile the owner logged in to by hand.
// mitaii never logs in and never touches the account: the profile is prepared once, visibly, by a person.
//
//   node netflix.mjs <chromium|firefox> --prepare      opens the test browser on Netflix's sign-in page,
//                                                      visibly, with the profile; log in, pick a Netflix
//                                                      profile, play any title once, close the browser
//   node netflix.mjs <chromium|firefox> [--title <id>] [--lang de] [--shots dir] [--visible] [--no-build]
//                                                      the check, out of sight
//
// The profile folder comes from MITAII_NETFLIX_PROFILE_CHROMIUM / MITAII_NETFLIX_PROFILE_FIREFOX (one per
// browser; keep it outside the repository). The title is a Netflix id (the number in /watch/<id>) from
// MITAII_NETFLIX_TITLE or --title, the learner's language from --lang or MITAII_NETFLIX_LANG (default de),
// their own language English. Pick a title that has subtitles in that language, ideally one where they are
// hidden in Netflix's menu for the account's region (then the "hidden" check means something).
//
// Checked, each said plainly (a check that could not be made is printed as NOT CHECKED):
// - line        mitaii lists Netflix's tracks and shows a line in the learner's language over the video;
//               Netflix's own subtitles are hidden
// - tracks      every language: how many tracks, which are hidden in Netflix's menu, which are pictures,
//               and that the learner's own language is the translation line
// - lookup      hovering a word opens its popup
// - seek        the line keys (A previous, S replay, D next) move the video through Netflix's player to the
//               line's start, and Netflix shows no error (M7375 is what setting currentTime causes)
// - fullscreen  in Netflix's fullscreen the line is still drawn, inside the fullscreen element
// - mine        E while a line plays: a sentence card with the title, season and episode, the moment's
//               address, the title's artwork as its picture (the frames are black under DRM), and the
//               sound note for this browser (Chromium: record the tab; Firefox: no sound)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { launchChromium, launchFirefox } from './lib/browsers.mjs';
import { Harness, sleep } from './lib/harness.mjs';
import { findWidevine } from './lib/widevine.mjs';

const args = process.argv.slice(2);
const browserName = args[0];
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
if (!['chromium', 'firefox'].includes(browserName)) {
  console.error('usage: node netflix.mjs <chromium|firefox> [--prepare] [--title <id>] [--lang de] [--shots dir] [--visible] [--no-build]');
  process.exit(2);
}
const profile = process.env[`MITAII_NETFLIX_PROFILE_${browserName.toUpperCase()}`];
if (!profile) {
  console.error(`Set MITAII_NETFLIX_PROFILE_${browserName.toUpperCase()} to a folder for the logged-in test profile (see packages/e2e/README.md, "Netflix").`);
  process.exit(2);
}
if (!findWidevine()) {
  console.error('No Widevine module on this machine: open a DRM video once in Chromium or Firefox (or set WIDEVINE_DIR), then run again.');
  process.exit(2);
}
const EXTENSION = fileURLToPath(new URL('../extension/', import.meta.url));
const LANG = flag('lang', process.env.MITAII_NETFLIX_LANG ?? 'de');
const TITLE = flag('title', process.env.MITAII_NETFLIX_TITLE);
const prepare = args.includes('--prepare');

if (!args.includes('--no-build')) {
  try {
    // Every host granted at install (as "All sites" in the popup would), so no prompt is needed.
    execFileSync('bunx', ['wxt', 'build', ...(browserName === 'firefox' ? ['-b', 'firefox'] : [])], { cwd: EXTENSION, stdio: 'pipe', env: { ...process.env, WXT_DEFAULT_TARGET: LANG, WXT_E2E_HOSTS: '1', WXT_E2E_ALL_SITES: '1' } });
  } catch (error) {
    console.error(`The test build failed:\n${`${error.stdout ?? ''}${error.stderr ?? ''}`.split('\n').slice(-30).join('\n')}`);
    process.exit(1);
  }
}

const b = await (browserName === 'firefox' ? launchFirefox : launchChromium)({ hidden: !prepare && !args.includes('--visible'), drm: true, profile });
console.log(`${b.version}, Widevine ${b.widevine ?? '(the profile’s own)'}, profile ${profile}`);

// ------------------------------------------------------------------ preparing the profile (by a person)

if (prepare) {
  await b.goto('https://www.netflix.com/login');
  console.log('\nLog in to Netflix in the browser window that just opened, choose a Netflix profile, and play any title for a few seconds.');
  console.log('Then press Enter here (the browser is closed and the profile kept).');
  await new Promise((done) => readline.createInterface({ input: process.stdin }).once('line', done));
  await b.close();
  process.exit(0);
}
if (!TITLE) {
  console.error('Give the title to play: --title <id> or MITAII_NETFLIX_TITLE (the number in netflix.com/watch/<id>).');
  await b.close();
  process.exit(2);
}

const h = new Harness(b, { close() {} }, browserName, 'netflix', flag('shots'));
const PART = `netflix.com/watch/${TITLE}`;

/** The extension's origin without relying on its welcome page (it opens on the first install only). */
async function findOrigin() {
  if (b.name === 'chromium') {
    const target = await b.browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith('chrome-extension://') && t.url().endsWith('/background.js'), { timeout: 30_000 });
    return new URL(target.url()).origin;
  }
  const { addons } = await b.rdp.request({ to: 'root', type: 'listAddons' });
  const ours = addons.filter((a) => a.temporarilyInstalled && /^moz-extension:/.test(a.manifestURL ?? ''));
  if (ours.length !== 1) throw new Error(`could not tell mitaii among the add-ons: ${JSON.stringify(addons.map((a) => [a.name, a.manifestURL]))}`);
  return new URL(ours[0].manifestURL).origin;
}

/** Page-side: what the overlay shows, and the state of Netflix's player and video. */
const STATE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  const own = document.querySelector('.player-timedtext');
  const text = document.body.innerText;
  return {
    has: Boolean(r),
    line: r?.querySelector('.line')?.textContent ?? '',
    words: r ? r.querySelectorAll('.line .word').length : 0,
    translation: r?.querySelector('.translation')?.textContent ?? '',
    message: r?.querySelector('.message:not([hidden])')?.textContent ?? '',
    toast: r?.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '',
    t: v?.currentTime ?? -1,
    paused: v?.paused ?? true,
    protected: Boolean(v?.mediaKeys),
    ownSubtitles: own ? getComputedStyle(own).display : 'none found',
    // Netflix's error screens carry a code (M7375 is the one setting currentTime causes), in every language.
    error: /\bM7\d{3}(-\d+)?\b/.exec(text)?.[0] ?? '',
    path: location.pathname,
    fullscreen: document.fullscreenElement ? (document.fullscreenElement.contains(document.querySelector('[data-mitaii="stage"]')) ? 'with mitaii' : 'without mitaii') : 'no',
  };
};

/** Page-side: a key press as the learner's (the overlay listens on the document). */
const PRESS = ([key, code]) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, code, bubbles: true, cancelable: true }));
  return 1;
};

/** The subtitle sources of the live session, from the background's session store. */
const sources = () => h.inExtension(async () => {
  const all = await (globalThis.browser ?? chrome).storage.session.get(null);
  const states = Object.values(all).filter(Array.isArray).flat().map((f) => f.state).filter(Boolean);
  const s = states.find((x) => /netflix\.com\/watch/.test(x.pageUrl)) ?? states[0];
  return s ? { title: s.title, subtitles: s.sources.find((x) => x.id === s.subtitles)?.label, translation: s.sources.find((x) => x.id === s.translation)?.label, all: s.sources.map((x) => ({ label: x.label, lang: x.lang, lines: x.lines, error: x.error })) } : null;
});

/** Chromium: evaluate in the page as if the learner had clicked (fullscreen needs a user gesture). */
async function withGesture(expression) {
  const page = (await b.browser.pages()).find((p) => p.url().includes(PART));
  const cdp = await page.createCDPSession();
  const reply = await cdp.send('Runtime.evaluate', { expression, userGesture: true, awaitPromise: true, returnByValue: true });
  await cdp.detach();
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
  return reply.result.value;
}

try {
  // ---------------------------------------------------------------- set-up: mitaii on for netflix.com
  h.step = 'setup';
  await sleep(2000);
  h.origin = await findOrigin();
  if (b.name === 'chromium') {
    const helper = await b.browser.newPage();
    await helper.goto(`${h.origin}/options.html?e2e-helper`);
  } else {
    await b.rdp.navigate(`${h.origin}/options.html?e2e-helper`);
    await h.until(() => h.evaluate('e2e-helper', () => document.readyState === 'complete' || null), 'the helper page did not load');
    await h.evaluate('e2e-helper', async () => { await browser.tabs.create({ url: 'about:blank', active: true }); return 1; });
  }
  await h.inExtension(async (lang) => {
    const api = globalThis.browser ?? chrome;
    const { settings = {} } = await api.storage.local.get('settings');
    await api.storage.local.set({ sites: { hosts: ['netflix.com'], all: false }, settings: { ...settings, enabled: true, targetLang: lang, nativeLang: 'en', showTranslation: true } });
    return 1;
  }, LANG);
  h.say('setup', `mitaii ${h.origin}, on for netflix.com only, learning ${LANG} from English`);

  // ---------------------------------------------------------------- the line
  h.step = 'line';
  await b.goto(`https://www.netflix.com/watch/${TITLE}`);
  const landed = await h.until(async () => {
    const tabs = await b.tabs();
    const tab = tabs.find((u) => /netflix\.com/.test(u));
    if (!tab) return { error: `tabs ${tabs.join(' ')}` };
    if (/\/login|\/signup|LoginHelp/.test(tab)) return { login: true };
    if (tab.includes(PART)) return { watch: true };
    // The "Who's watching?" gate: pick the first Netflix profile, as the owner did when preparing.
    await h.evaluate('netflix.com', () => { document.querySelector('[data-uia="profile-link"], .profile-link')?.click(); return 1; }).catch(() => {});
    return { error: `at ${tab}` };
  }, 'Netflix did not open the title', 60);
  if (landed.login) throw new Error('the profile is not logged in to Netflix: run `node netflix.mjs <browser> --prepare` first');
  const playing = await h.until(() => h.evaluate(PART, STATE).then((s) => (s.t > 3 && !s.paused ? s : { error: JSON.stringify(s) })), 'the title did not play (Widevine? a profile gate? see the screenshot)', 120);
  assert.ok(playing.protected, 'the video has no MediaKeys: not the protected stream?');
  const shown = await h.until(() => h.evaluate(PART, STATE).then((s) => (s.words > 0 ? s : { error: JSON.stringify(s) })), `no ${LANG} line over the video`, 90);
  const list = await sources();
  assert.ok(list?.subtitles, `no subtitle track chosen: ${JSON.stringify(list)}`);
  assert.equal(shown.ownSubtitles === 'none found' || shown.ownSubtitles === 'none', true, `Netflix's own subtitles still show (display ${shown.ownSubtitles})`);
  h.say('line', `“${shown.line}” (${shown.words} words) at ${shown.t.toFixed(1)} s from “${list.subtitles}”; title “${list.title}”; Netflix's own subtitles: ${shown.ownSubtitles}`);
  await h.shot(PART, 'line');

  // ---------------------------------------------------------------- every language
  h.step = 'tracks';
  const hidden = list.all.filter((x) => /hidden in Netflix/.test(x.label));
  const pictures = list.all.filter((x) => /pictures of text/.test(x.label));
  h.note(`tracks: ${list.all.map((x) => `${x.label}${x.lines != null ? ` (${x.lines})` : ''}${x.error && !/pictures/.test(x.label) ? ` ERROR ${x.error}` : ''}`).join('; ')}`);
  assert.ok(list.all.length >= 2, `only ${list.all.length} track(s) listed`);
  if (list.translation) h.note(`translation line: ${list.translation}`);
  else h.note('no translation line (no English track for this title?)');
  if (hidden.length) h.say('tracks', `${list.all.length} tracks, ${hidden.length} hidden in Netflix's menu (${hidden.map((x) => x.lang).join(', ')}), ${pictures.length} only as pictures`);
  else h.skip('tracks: hidden languages', `${list.all.length} tracks listed, none of them hidden in Netflix's menu for this account and title (try a title whose ${LANG} subtitles the menu hides)`);

  // ---------------------------------------------------------------- lookup
  h.step = 'lookup';
  const popup = await h.evaluate(PART, async () => {
    const pause = (ms) => new Promise((res) => setTimeout(res, ms));
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const words = [...r.querySelectorAll('.line .word')];
    const word = words.sort((a, b) => b.textContent.length - a.textContent.length)[0];
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
    word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await pause(1500);
    const p = r.querySelector('.popup');
    const out = { word: word.textContent, open: Boolean(p && getComputedStyle(p).display !== 'none' && p.innerText.trim()), text: p?.innerText.split('\n').slice(0, 3).join(' | ') ?? '' };
    word.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
    await pause(500);
    return out;
  });
  assert.ok(popup.open, `hovering “${popup.word}” opened no popup`);
  h.say('lookup', `${popup.word}: ${popup.text}`);
  await h.shot(PART, 'lookup');

  // ---------------------------------------------------------------- seeking by line keys
  h.step = 'seek';
  await h.evaluate(PART, () => { [...document.querySelectorAll('video')].forEach((v) => v.play().catch(() => {})); return 1; });
  await sleep(6000);
  const moves = [];
  for (const [key, code, what] of [['a', 'KeyA', 'previous line'], ['s', 'KeyS', 'replay'], ['d', 'KeyD', 'next line'], ['a', 'KeyA', 'previous line']]) {
    const before = await h.evaluate(PART, STATE);
    await h.evaluate(PART, PRESS, [key, code]);
    const after = await h.until(() => h.evaluate(PART, STATE).then((s) => (s.error ? s : Math.abs(s.t - before.t) > 0.3 && s.t >= 0 ? s : { error: `the video stayed at ${s.t.toFixed(2)} s` })), `${what} (${key.toUpperCase()}) did not move the video`, 15);
    assert.equal(after.error, '', `Netflix shows an error after ${what}: ${after.error}`);
    moves.push(`${key.toUpperCase()} ${before.t.toFixed(1)}→${after.t.toFixed(1)} s`);
    await sleep(2500);
  }
  const still = await h.until(() => h.evaluate(PART, STATE).then((s) => (!s.paused || s.words ? s : { error: JSON.stringify(s) })), 'the video stopped after seeking', 15);
  assert.equal(still.error, '', `Netflix shows an error: ${still.error}`);
  h.say('seek', `${moves.join(', ')}; no Netflix error; still playing at ${still.t.toFixed(1)} s`);

  // ---------------------------------------------------------------- fullscreen
  h.step = 'fullscreen';
  // Netflix's own fullscreen button when it can be found (Assumed selector), else its player's container.
  const ENTER = async () => {
    const button = document.querySelector('[data-uia="control-fullscreen-enter"]');
    if (button) button.click();
    else await (document.querySelector('.watch-video') ?? document.documentElement).requestFullscreen().catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    return Boolean(document.fullscreenElement);
  };
  const full = b.name === 'chromium' ? await withGesture(`(${ENTER})()`) : await h.evaluate(PART, ENTER);
  if (!full) {
    h.skip('fullscreen', 'the browser did not enter fullscreen from the script');
  } else {
    const inside = await h.until(() => h.evaluate(PART, STATE).then((s) => (s.fullscreen === 'with mitaii' && s.words > 0 ? s : { error: JSON.stringify(s) })), 'the line is not drawn in fullscreen', 20);
    await h.shot(PART, 'fullscreen');
    h.say('fullscreen', `“${inside.line}” inside the fullscreen element`);
    await h.evaluate(PART, async () => { await document.exitFullscreen().catch(() => {}); return 1; });
  }

  // ---------------------------------------------------------------- mining
  h.step = 'mine';
  // The kept profile holds the cards of earlier runs.
  const earlier = new Set((await h.records('cards')).map((c) => c.id));
  await h.until(() => h.evaluate(PART, STATE).then((s) => (s.words > 0 && !s.paused ? s : { error: JSON.stringify(s) })), 'no line to mine', 60);
  const mined = await h.evaluate(PART, async () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const line = r.querySelector('.line').textContent;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
    const notes = new Set();
    let toast = '';
    for (let i = 0; i < 40; i++) {
      await new Promise((res) => setTimeout(res, 200));
      toast ||= r.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '';
      const m = r.querySelector('.message:not([hidden])')?.textContent;
      if (m) notes.add(m);
    }
    return { line, toast, notes: [...notes].join(' / ') };
  });
  assert.match(mined.toast, /saved/i, `mining the line: ${mined.toast}`);
  const card = await h.until(async () => (await h.records('cards')).find((c) => c.kind === 'sentence' && !earlier.has(c.id)) ?? { error: 'no new sentence card yet' }, 'the mined card was not saved', 30);
  const scene = card.scenes[0];
  const media = await h.inExtension(async (sceneId) => {
    const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
    const m = await new Promise((res) => { const r = db.transaction('media').objectStore('media').get(sceneId); r.onsuccess = () => res(r.result); }); /* MINE-25: frames are files now */ for (const x of [m]) if (x && !x.data && x.frame instanceof Blob) x.data = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(x.frame); });
    db.close();
    return { frame: (m?.data ?? '').slice(0, 23), frameSource: m?.frameSource ?? null, audio: Boolean(m?.audio?.data) };
  }, scene.id);
  h.note(`card: “${scene.sentence}”, source ${JSON.stringify(scene.source)}, picture ${JSON.stringify(media)}; notes: ${mined.notes}`);
  assert.equal(scene.source.site, 'netflix');
  assert.equal(scene.source.url, `https://www.netflix.com/watch/${TITLE}`);
  assert.notEqual(scene.source.title, 'Netflix', 'the card has no title (the metadata was not read)');
  const soundNote = b.name === 'firefox' ? /cannot record the sound of protected/i : /Record this tab/i;
  assert.match(mined.notes, soundNote, `the sound note in ${b.name}: ${mined.notes}`);
  if (media.frameSource === 'poster' && media.frame.startsWith('data:image/')) h.say('mine', `“${mined.line}” → card “${scene.source.title}” at ${(scene.source.startMs / 1000).toFixed(1)} s (replay: ${scene.source.url}?t=${Math.max(0, Math.floor(scene.source.startMs / 1000) - 1)}), picture = the title's artwork; ${mined.toast}`);
  else {
    h.say('mine', `“${mined.line}” → card “${scene.source.title}”; ${mined.toast}`);
    h.skip('mine: picture', `the card's picture is ${JSON.stringify(media)} (the artwork may not be fetchable from the background: its host is not granted)`);
  }
  console.log(`\n${h.results.length} steps in ${b.version}: ${h.results.join(', ')}`);
} catch (error) {
  console.error(`✗ ${h.step}: ${error.message}`);
  await h.shot(PART, `failed-${h.step}`).catch(() => {});
  process.exitCode = 1;
} finally {
  await b.close();
}
