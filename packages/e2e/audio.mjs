// End-to-end check of word recordings (DICT-09, DICT-29/30/31), on the local site and YouTube, in a
// real browser, as a learner would meet them:
//
// - panel:    with recordings off, the pinned panel on “Stiefel” offers to turn them on; one click and
//             the pack's Wiktionary file (De-Stiefel.ogg) plays, credited with speaker and licence.
// - search:   the background finds recordings on Wikimedia Commons with no host permission for it
//             (der, Hund, 猫, 先生, 你好) and Tatoeba sentence recordings.
// - menu:     the ▾ menu opens by keyboard and mouse, lists recordings with speaker and licence and the
//             computer voice; choosing one plays it.
// - csp:      a page whose Content-Security-Policy forbids other sites' media: what the panel does
//             (falls through, then says so); YouTube's policy and a Commons file loading there.
// - settings: Settings → Dictionaries → Word audio: the switch, the order, an own URL source.
// - page:     the small play button on the page-lookup quick popup (Shift-pointing on an article).
//
//   node audio.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only panel,search,...] [--no-build]
//
// Needs the network (commons.wikimedia.org, upload.wikimedia.org, api.tatoeba.org, youtube.com).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CLICK, setUp, sleep } from './lib/harness.mjs';

const h = await setUp('audio.mjs');
const { b, site } = h;

const COMMONS = ['https://commons.wikimedia.org/*', 'https://upload.wikimedia.org/*', 'https://api.tatoeba.org/*'];
const STIEFEL_URL = 'https://upload.wikimedia.org/wikipedia/commons/b/be/De-Stiefel.ogg';
/** A file no earlier step plays (Firefox serves a file it has already played past the page's policy). */
const HUND_URL = 'https://upload.wikimedia.org/wikipedia/commons/a/aa/De-Hund.ogg';

// ------------------------------------------------------------------ test pages

const vtt = (lines) => 'WEBVTT\n\n' + lines.map((text, i) => `00:00:${String(1 + i * 4).padStart(2, '0')}.000 --> 00:00:${String(4 + i * 4).padStart(2, '0')}.500\n${text}\n`).join('\n');
fs.writeFileSync(path.join(site.dir, 'audio.vtt'), vtt(['Der Hund sucht seinen Stiefel.', 'Wir gehen morgen zusammen ins Kino.']));
const videoPage = (title, head = '', script = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8">${head}<title>${title}</title>
<style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head>
<body><video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="audio.vtt" default></video>${script}</body></html>`;
/**
 * The page's own attempt at a Commons file, from its own script (code evaluated over Firefox's debugging
 * port is not held to the page's policy, so the test cannot try it itself).
 */
const PAGE_TRY = `<script>for (const [name, url] of [['__pageAudio', ${JSON.stringify(HUND_URL)}], ['__pageAudioPlayed', ${JSON.stringify(STIEFEL_URL)}]]) {
const a = new Audio(); a.muted = true; window[name] = 'pending';
a.onloadedmetadata = () => (window[name] = 'loaded ' + a.duration.toFixed(2) + ' s');
a.onerror = () => (window[name] = 'refused (media error ' + (a.error && a.error.code) + ')');
a.src = url; }</script>`;
fs.writeFileSync(path.join(site.dir, 'audio.html'), videoPage('Word audio'));
// Only this site's own media may load here: a recording from upload.wikimedia.org is refused by the page.
fs.writeFileSync(path.join(site.dir, 'audio-csp.html'), videoPage('Word audio, strict page', `<meta http-equiv="Content-Security-Policy" content="media-src 'self' blob:">`, PAGE_TRY));
fs.writeFileSync(path.join(site.dir, 'audio-text.html'), `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Ein Artikel über Stiefel</title></head>
<body style="font: 20px/1.6 sans-serif; margin: 40px; max-width: 700px"><h1>Stiefel</h1>
<p id="p">Im Winter trage ich meine warmen Stiefel jeden Tag.</p></body></html>`);

// ------------------------------------------------------------------ page-side helpers

const SEEK = async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  v.pause();
  return 1;
};
const LINE = () => document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line')?.textContent ?? '';

/** Hovers a word of the overlay's line and pins it with Enter. */
const PIN = async (text) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  await pause(200);
  const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(800);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
  await pause(1200);
  const p = r.querySelector('.popup');
  return { pinned: p.classList.contains('pinned'), play: !!p.querySelector('.panel-head button.play'), more: !!p.querySelector('.panel-head button.play-more') };
};

const UNPIN = () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.stack')?.dispatchEvent(new MouseEvent('mouseleave'));
  return 1;
};

/** What the pinned panel's audio part shows. */
const PANEL = () => {
  const p = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup');
  const label = p.querySelector('.audio-label');
  const menu = p.querySelector('.audio-menu');
  return {
    pinned: p.classList.contains('pinned'),
    busy: p.querySelector('button.play')?.getAttribute('aria-busy') === 'true',
    line: label?.textContent ?? '',
    lineKind: label?.className ?? '',
    href: label?.querySelector('a')?.href ?? '',
    offer: p.querySelector('.audio-offer')?.textContent ?? '',
    turnOn: !!p.querySelector('.audio-offer button.audio-on'),
    expanded: p.querySelector('button.play-more')?.getAttribute('aria-expanded') ?? '',
    menu: menu ? [...menu.querySelectorAll('li')].map((li) => ({ text: li.textContent, current: !!li.querySelector('[aria-current="true"]') })) : null,
    focus: (() => { const a = document.querySelector('[data-mitaii="overlay"]').shadowRoot.activeElement; return a ? `${a.tagName.toLowerCase()}.${a.className}` : ''; })(),
  };
};

/** Clicks an element of the popup. */
const TAP = (selector) => {
  const el = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector(selector);
  if (!el) throw new Error(`no ${selector} in the popup`);
  el.click();
  return 1;
};

/** Page-side: does a media element load this URL here? Resolves with what the element reports. */
const LOADS = async (url) => {
  const a = new Audio();
  a.muted = true;
  a.preload = 'auto';
  const result = await new Promise((res) => {
    a.addEventListener('loadedmetadata', () => res({ loaded: true, duration: a.duration, readyState: a.readyState }), { once: true });
    a.addEventListener('error', () => res({ loaded: false, error: a.error?.code, message: a.error?.message ?? '' }), { once: true });
    setTimeout(() => res({ loaded: false, timeout: true, readyState: a.readyState, networkState: a.networkState }), 15000);
    a.src = url;
  });
  const played = result.loaded ? await a.play().then(() => 'played', (e) => `refused: ${e.name}`) : '';
  a.pause();
  return { ...result, played };
};

/** A short mono WAV tone. */
function tone(seconds, rate = 16000) {
  const n = Math.round(seconds * rate);
  const out = Buffer.alloc(44 + n * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVE', 8); out.write('fmt ', 12);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) out.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return out;
}

/**
 * Focuses an element of the popup and presses a key on it. Chromium: a real key press (the browser
 * activates a focused button on Enter). Firefox's debugging port has no key input, so the key event is
 * dispatched in the page: if nothing on the page cancels it, the browser would activate the button, and
 * the button is clicked to stand for that. Returns how it was done.
 */
async function pressKey(page, selector, key) {
  const focused = await h.evaluate(page, (sel) => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const el = r.querySelector(sel);
    if (!el) throw new Error(`no ${sel}`);
    // Focus without a mouse press, as Tab gives it (a button pressed with the mouse leaves keys to the video).
    el.focus();
    return r.activeElement === el ? `${el.tagName.toLowerCase()} focused` : 'not focused';
  }, selector);
  if (b.name === 'chromium') {
    const tab = (await b.browser.pages()).find((p) => p.url().includes(page));
    await tab.keyboard.press(key);
    return `${focused}, real ${key}`;
  }
  const kept = await h.evaluate(page, ([sel, key]) => {
    const el = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector(sel);
    const down = new KeyboardEvent('keydown', { key, code: key, bubbles: true, composed: true, cancelable: true });
    const notCancelled = el.dispatchEvent(down);
    el.dispatchEvent(new KeyboardEvent('keyup', { key, code: key, bubbles: true, composed: true, cancelable: true }));
    if (notCancelled) el.click();
    return notCancelled;
  }, [selector, key]);
  if (!kept) throw new Error(`the page cancelled ${key} on ${selector} (${focused}), so a real key press would not activate it`);
  return `${focused}, ${key} not cancelled by the page (dispatched; click stands for activation)`;
}

const setAudio = (wordAudio) => h.inExtension(async (w) => { await (globalThis.browser ?? chrome).storage.local.set({ wordAudio: w }); return 1; }, wordAudio);
const DEFAULT = { online: false, order: ['wiktionary', 'lingualibre', 'custom', 'tatoeba', 'voice'], off: [], custom: [] };
const OVERLAY = 'audio.html';

async function openVideo(page = OVERLAY) {
  await h.open(`${site.origin}/${page}`);
  await h.evaluate(page, SEEK, 2);
  await h.until(() => h.evaluate(page, LINE).then((l) => (l.includes('Stiefel') ? l : null)), `no line with Stiefel on ${page}`, 30);
}

async function pin(page, word) {
  const panel = await h.until(() => h.evaluate(page, PIN, word).then((p) => (p.pinned && p.play ? p : { error: JSON.stringify(p) })), `${word} was not pinned with a play button`, 20);
  return panel;
}

try {
  await sleep(2000);
  const origin = await h.extensionOrigin();

  // ------------------------------------------------------------------ the offer, then a recording
  if (h.wants('panel')) {
    h.step = 'offer';
    await setAudio(DEFAULT);
    await openVideo();
    await pin(OVERLAY, 'Stiefel');
    await h.evaluate(OVERLAY, TAP, '.panel-head button.play');
    const offered = await h.until(() => h.evaluate(OVERLAY, PANEL).then((p) => (p.turnOn ? p : { error: JSON.stringify(p) })), 'no offer to turn recordings on after playing with them off', 15);
    assert.match(offered.offer, /This word has a recording on Wikimedia Commons\. Recordings are off\./, offered.offer);
    h.say('offer', `“${offered.offer.slice(0, 150)}”; line “${offered.line}”`);
    await h.shot(OVERLAY, 'offer');

    h.step = 'turn on';
    await h.evaluate(OVERLAY, TAP, '.audio-offer button.audio-on');
    const played = await h.until(() => h.evaluate(OVERLAY, PANEL).then((p) => (/recording/.test(p.lineKind) && /·/.test(p.line) && /License|CC|Public|GFDL|·.*·/.test(p.line) ? p : { error: JSON.stringify(p) })), 'De-Stiefel.ogg did not play with its credit', 30);
    const stored = await h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('wordAudio')).wordAudio);
    assert.equal(stored?.online, true, 'Turn on recordings did not switch them on');
    assert.match(played.href, /De-Stiefel\.ogg/, `the credit does not link De-Stiefel.ogg: ${JSON.stringify(played)}`);
    assert.ok(!played.offer, 'the offer is still there after turning recordings on');
    const loads = await h.evaluate(OVERLAY, LOADS, STIEFEL_URL);
    assert.ok(loads.loaded && loads.duration > 0.3, `De-Stiefel.ogg does not load in the page: ${JSON.stringify(loads)}`);
    h.say('turn on recordings', `“${played.line}” → ${played.href.replace('https://commons.wikimedia.org/wiki/', '')}; the file loads in the page: ${loads.duration.toFixed(2)} s, readyState ${loads.readyState}, ${loads.played}`);
    await h.shot(OVERLAY, 'credit');
  }

  // ------------------------------------------------------------------ background search, no host permission
  if (h.wants('search')) {
    h.step = 'permissions';
    const perms = await h.inExtension(async (origins) => {
      const api = globalThis.browser ?? chrome;
      const all = await api.permissions.getAll();
      const has = {};
      for (const o of origins) has[o] = await api.permissions.contains({ origins: [o] });
      return { origins: all.origins, has };
    }, COMMONS);
    assert.ok(Object.values(perms.has).every((x) => x === false), `the test build holds a permission for the recording sites: ${JSON.stringify(perms)}`);
    h.say('no host permission', `${COMMONS.map((o) => o.replace('/*', '')).join(', ')} not granted (build hosts: ${perms.origins.filter((o) => !o.includes('youtube')).length + 1})`);

    h.step = 'search';
    await setAudio({ ...DEFAULT, online: true });
    const find = async (lang, term, reading, files = []) => {
      const t0 = Date.now();
      const found = await h.message({ type: 'audio:find', lang, term, ...(reading && { reading }), files });
      return { ...found, ms: Date.now() - t0 };
    };
    const show = (f) => f.clips.filter((c) => c.kind === 'word').map((c) => `${c.file ?? c.url}${c.author ? ` (${c.author}, ${c.license ?? '?'})` : ''}`);
    const der = await find('de', 'der');
    assert.equal(der.status, 'ok');
    assert.ok(der.clips.some((c) => c.file === 'De-der.ogg' || /^De-der\d?\.ogg$/.test(c.file ?? '')), `no Wiktionary recording of “der”: ${JSON.stringify(show(der))}`);
    h.say('der', `${der.ms} ms: ${show(der).slice(0, 4).join('; ')}`);
    const hund = await find('de', 'Hund');
    const hundFiles = hund.clips.map((c) => c.file ?? '');
    assert.ok(hundFiles.includes('De-at-Hund.ogg'), `no Austrian De-at-Hund.ogg: ${hundFiles.join(', ')}`);
    assert.ok(hund.clips.some((c) => c.source === 'lingualibre'), `no Lingua Libre recording of Hund: ${hundFiles.join(', ')}`);
    assert.ok(hund.clips.filter((c) => c.kind === 'word').length >= 3, `only ${hund.clips.length} recordings of Hund`);
    const at = hund.clips.find((c) => c.file === 'De-at-Hund.ogg');
    assert.equal(at.region, 'at');
    const sentences = hund.clips.filter((c) => c.source === 'tatoeba');
    h.say('Hund', `${hund.ms} ms, ${hund.clips.filter((c) => c.kind === 'word').length} recordings: ${show(hund).join('; ').slice(0, 300)}; ${sentences.length} Tatoeba sentences (${sentences.map((s) => `“${s.text}” ${s.author}, ${s.license}`).join('; ').slice(0, 160)})`);
    const neko = await find('ja', '猫', 'ねこ');
    assert.ok(neko.clips.some((c) => c.source === 'lingualibre' && /猫|ねこ/.test(c.file ?? '')), `no recording of 猫: ${JSON.stringify(show(neko))}`);
    h.say('猫', `${neko.ms} ms: ${show(neko).slice(0, 4).join('; ')}`);
    const sensei = await find('ja', '先生', 'せんせい');
    assert.ok(sensei.clips.some((c) => c.kind === 'word'), `no recording of 先生 (ja): ${JSON.stringify(show(sensei))}`);
    h.say('先生 (ja)', `${sensei.ms} ms: ${show(sensei).slice(0, 4).join('; ')}`);
    const nihao = await find('zh', '你好', 'ni3 hao3');
    assert.ok(nihao.clips.some((c) => c.kind === 'word'), `no recording of 你好: ${JSON.stringify(show(nihao))}`);
    h.say('你好', `${nihao.ms} ms: ${show(nihao).slice(0, 4).join('; ')}`);
    const xiansheng = await find('zh', '先生', 'xian1 sheng5');
    assert.ok(xiansheng.clips.some((c) => c.kind === 'word'), `no recording of 先生 (zh): ${JSON.stringify(show(xiansheng))}`);
    h.say('先生 (zh)', `${xiansheng.ms} ms: ${show(xiansheng).slice(0, 4).join('; ')}`);
    // Asked again: answered from the cache, at once.
    const again = await find('de', 'Hund');
    assert.ok(again.ms < 1500 && again.clips.length === hund.clips.length, `the second search was not cached: ${again.ms} ms`);
    h.say('cached', `Hund again in ${again.ms} ms`);
  }

  // ------------------------------------------------------------------ the ▾ menu
  if (h.wants('menu')) {
    h.step = 'menu by keyboard';
    await setAudio({ ...DEFAULT, online: true });
    await openVideo();
    await pin(OVERLAY, 'Stiefel');
    // Keyboard: focus ▾ and press Enter (Chromium: a real key press; Firefox: see `pressKey`).
    const keyed = await pressKey(OVERLAY, '.panel-head button.play-more', 'Enter');
    const opened = await h.until(() => h.evaluate(OVERLAY, PANEL).then((p) => (p.menu && p.menu.length >= 3 && !p.menu.some((m) => /Looking/.test(m.text)) ? p : { error: JSON.stringify(p) })), `Enter on ▾ did not open the menu (${keyed})`, 30);
    const texts = opened.menu.map((m) => m.text);
    assert.ok(texts.some((t) => /Wiktionary/.test(t) && /Jeuwre/.test(t) && /CC BY-SA/.test(t)), `no Wiktionary item with speaker and licence: ${texts.join(' | ')}`);
    assert.ok(texts.some((t) => /Lingua Libre/.test(t) && /Natschoba/.test(t)), `no Lingua Libre item: ${texts.join(' | ')}`);
    assert.ok(texts.some((t) => /Computer voice/.test(t)), `no computer voice item: ${texts.join(' | ')}`);
    assert.equal(opened.expanded, 'true');
    h.say('menu by keyboard', `${keyed}; aria-expanded ${opened.expanded}, focus on “${opened.focus}”; ${texts.length} items: ${texts.map((t) => t.replace(/^▶ /, '')).join(' | ').slice(0, 400)}`);
    await h.shot(OVERLAY, 'menu');

    h.step = 'menu choice';
    // Choose Lingua Libre's recording with the mouse: it plays and is credited, and marked as current.
    await h.evaluate(OVERLAY, () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      [...r.querySelectorAll('.audio-menu button.audio-choice')].find((x) => /Lingua Libre/.test(x.textContent)).click();
      return 1;
    });
    const chosen = await h.until(() => h.evaluate(OVERLAY, PANEL).then((p) => (/Natschoba/.test(p.line) ? p : { error: JSON.stringify(p) })), 'choosing the Lingua Libre recording did not play it', 20);
    assert.match(chosen.href, /LL-Q188/, chosen.href);
    h.say('menu choice', `“${chosen.line}” (menu closed: ${chosen.menu === null})`);

    h.step = 'menu by mouse';
    await h.evaluate(OVERLAY, TAP, '.panel-head button.play-more');
    const again = await h.until(() => h.evaluate(OVERLAY, PANEL).then((p) => (p.menu?.length ? p : { error: JSON.stringify(p) })), 'clicking ▾ did not open the menu');
    const current = again.menu.find((m) => m.current);
    assert.ok(current && /Natschoba/.test(current.text), `the playing recording is not marked in the menu: ${JSON.stringify(again.menu)}`);
    // The computer voice, by keyboard on the item.
    const voiceKey = await pressKey(OVERLAY, '.audio-menu button.audio-choice.voice', 'Enter');
    const voice = await h.until(() => h.evaluate(OVERLAY, PANEL).then((p) => (p.menu === null ? p : { error: JSON.stringify(p) })), `Enter on the computer voice item did nothing (${voiceKey})`);
    assert.match(voice.line, /computer voice|Computer voice/i, voice.line);
    await h.evaluate(OVERLAY, TAP, '.panel-head button.play-more');
    await h.until(() => h.evaluate(OVERLAY, PANEL).then((p) => (p.menu ? p : null)), 'the menu did not open again');
    await h.evaluate(OVERLAY, TAP, '.panel-head button.play-more');
    const closed = await h.evaluate(OVERLAY, PANEL);
    assert.equal(closed.menu, null, 'a second click on ▾ did not close the menu');
    h.say('menu by mouse', `opens and closes; the playing one marked: “${current.text.slice(2, 70)}”; computer voice item by Enter: “${voice.line}”`);
    await h.evaluate(OVERLAY, UNPIN);
  }

  // ------------------------------------------------------------------ a page that refuses other sites' media
  if (h.wants('csp')) {
    h.step = 'csp page';
    const CSP = 'audio-csp.html';
    // A sound on the site itself, as a learner's own source (a local audio server) would serve it.
    fs.writeFileSync(path.join(site.dir, 'say.wav'), tone(0.6));
    const own = { id: 'e2e', name: 'Local server', url: `${site.origin}/say.wav?term={term}&lang={language}`, type: 'audio' };
    await setAudio({ ...DEFAULT, online: true, custom: [own] });
    await openVideo(CSP);
    const direct = await h.until(() => h.evaluate(CSP, () => (window.__pageAudio === 'pending' ? null : window.__pageAudio)), 'the strict page\'s own try at the Commons file did not finish', 20);
    assert.match(direct, /refused/, `the strict page loaded the Commons file itself: ${direct}`);
    // Hund: none of its recordings was played before in this profile.
    await pin(CSP, 'Hund');
    await h.evaluate(CSP, TAP, '.panel-head button.play');
    const fell = await h.until(() => h.evaluate(CSP, PANEL).then((p) => (!p.busy && p.line && !/Looking/.test(p.line) ? p : { error: JSON.stringify(p) })), 'the play button did not finish on the strict page', 40);
    if (/Local server/.test(fell.line)) {
      h.say('csp fall-through', `the page's own script is refused upload.wikimedia.org (${direct}); the panel fell through to the learner's own source: “${fell.line}”`);
    } else {
      assert.match(fell.line, /Wiktionary|Lingua Libre/, `unexpected line on the strict page: ${JSON.stringify(fell)}`);
      h.say('csp: recordings still play', `the page's own script is refused upload.wikimedia.org (${direct}), but the extension's player is not bound by the page's policy: “${fell.line}”`);
    }
    h.step = 'csp all blocked';
    await setAudio({ ...DEFAULT, online: true, custom: [{ ...own, url: `${site.origin}/missing.wav?term={term}` }] });
    await h.evaluate(CSP, UNPIN);
    await openVideo(CSP);
    await pin(CSP, 'Hund');
    await h.evaluate(CSP, TAP, '.panel-head button.play');
    const blocked = await h.until(() => h.evaluate(CSP, PANEL).then((p) => (!p.busy && p.line && !/Looking/.test(p.line) ? p : { error: JSON.stringify(p) })), 'the play button did not finish with every source blocked', 40);
    if (/Wiktionary|Lingua Libre/.test(blocked.line)) {
      h.say('csp all blocked', `(recordings play here, so only the missing own source failed) “${blocked.line}”`);
    } else {
      assert.match(blocked.line, /does not let mitaii play sound|No computer voice/, `no message when nothing plays: ${JSON.stringify(blocked)}`);
      h.say('csp all blocked', `“${blocked.line}”`);
    }
    // A file this profile already played (De-Stiefel.ogg, in the panel step): the page's own try again.
    const played = await h.evaluate(CSP, () => window.__pageAudioPlayed);
    if (h.wants('panel')) h.note(`after De-Stiefel.ogg played on another page of the site, the strict page's own try at it: ${played}${/loaded/.test(played) ? ' (this browser serves a file it already holds past the policy)' : ''}`);
    await h.shot(CSP, 'csp');
    await h.evaluate(CSP, UNPIN);
  }

  // ------------------------------------------------------------------ YouTube's policy
  if (h.wants('youtube')) {
    h.step = 'youtube';
    const res = await fetch('https://www.youtube.com/watch?v=ftLlGV4tGVc', { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0' } });
    const policies = res.headers.get('content-security-policy') ?? '';
    const limitsMedia = /(^|[;,]\s*)(media-src|default-src)\b/.test(policies);
    // As run.mjs does: the consent cookie first, so the watch page is not a consent form.
    await b.goto('https://www.youtube.com/robots.txt');
    await h.until(() => h.evaluate('youtube.com/robots.txt', () => { document.cookie = 'SOCS=CAISEwgDEgk2NzM5OTg2ODUaAmVuIAEaBgiA_LyaBg; domain=.youtube.com; path=/; secure; max-age=31536000'; return 1; }), 'could not open youtube.com', 30);
    await b.goto('https://www.youtube.com/watch?v=ftLlGV4tGVc');
    await h.until(() => h.evaluate('youtube.com/watch', () => document.readyState === 'complete' || null), 'YouTube did not load', 60);
    await sleep(2000);
    const there = await h.until(() => h.evaluate('youtube.com/watch', LOADS, STIEFEL_URL).then((r) => (r.loaded ? r : { error: JSON.stringify(r) })), 'a Commons recording does not load on YouTube', 40);
    h.say('youtube', `its policy limits ${limitsMedia ? 'media' : 'scripts, not media'}; De-Stiefel.ogg loads in the watch page (${there.duration.toFixed(2)} s, ${there.played})`);
  }

  // ------------------------------------------------------------------ Settings → Dictionaries → Word audio
  if (h.wants('settings')) {
    h.step = 'settings';
    await setAudio(DEFAULT);
    await h.open(`${origin}/options.html#dictionaries`);
    const section = await h.until(() => h.evaluate('/options.html', () => {
      const t = document.body.innerText;
      return t.includes('Word audio') && t.includes('Order of sources') ? [...document.querySelectorAll('h3, h4')].map((x) => x.textContent).filter((x) => /audio|sources/i.test(x)) : null;
    }), 'Settings → Dictionaries has no word-audio section');
    const read = () => h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('wordAudio')).wordAudio);
    // The switch: its row's label names it.
    await h.evaluate('/options.html', () => {
      const label = [...document.querySelectorAll('label, [data-slot="field-label"]')].find((x) => x.textContent === 'Recordings of native speakers');
      const sw = label.closest('.setting-row').querySelector('[role="switch"]');
      sw.click();
      return 1;
    });
    const on = await h.until(async () => ((await read())?.online === true ? await read() : null), 'the switch did not turn recordings on');
    // Order: Tatoeba up one place.
    await h.evaluate('/options.html', CLICK, ['^Move Tatoeba up$', 'body', 'button, [data-slot="button"]']);
    const moved = await h.until(async () => { const s = await read(); return s.order.indexOf('tatoeba') === 2 ? s : null; }, 'Move Tatoeba up did not change the order');
    await h.evaluate('/options.html', CLICK, ['^Move Tatoeba down$', 'body', 'button, [data-slot="button"]']);
    const back = await h.until(async () => { const s = await read(); return s.order.indexOf('tatoeba') === 3 ? s : null; }, 'Move Tatoeba down did not change the order back');
    // A source turned off.
    await h.evaluate('/options.html', () => { document.querySelector('[role="switch"][aria-label="Use Lingua Libre"]').click(); return 1; });
    const off = await h.until(async () => { const s = await read(); return s.off.includes('lingualibre') ? s : null; }, 'Use Lingua Libre did not turn it off');
    h.say('settings', `${section.join(' / ')}; switch → online ${on.online}; order ${moved.order.join(',')} → ${back.order.join(',')}; off: ${off.off.join(',')}`);

    h.step = 'own source';
    const fill = async (label, value) => h.evaluate('/options.html', ([label, value]) => {
      const input = document.querySelector(`input[aria-label="${label}"]`);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    }, [label, value]);
    await fill('Name', 'Local server');
    await fill('Address', `${site.origin}/say.wav?term={term}`);
    await h.evaluate('/options.html', CLICK, ['^Add source$', 'body', 'button, [data-slot="button"]']);
    const added = await h.until(async () => { const s = await read(); return s.custom.length === 1 ? s.custom[0] : null; }, 'the own sound source was not added');
    const listed = await h.until(() => h.evaluate('/options.html', () => document.querySelector('ul[aria-label="Your own audio sources"]')?.innerText || null), 'the own source is not listed');
    // A list (JSON) source on a site without permission: the permission is asked for. The request is
    // caught in the page and answered "no", since a test cannot click the browser's prompt.
    await h.evaluate('/options.html', () => {
      window.__asked = [];
      for (const api of [globalThis.chrome, globalThis.browser].filter(Boolean)) {
        api.permissions.request = async (p) => { window.__asked.push(p); return false; };
      }
      return 1;
    });
    await fill('Name', 'Audio list');
    await fill('Address', 'https://audio.example.org/list?term={term}&reading={reading}');
    await h.evaluate('/options.html', async () => {
      document.querySelector('[aria-label="The address gives"]').click();
      await new Promise((r) => setTimeout(r, 400));
      const item = [...document.querySelectorAll('[role="option"]')].find((x) => /list of sounds/i.test(x.textContent));
      if (!item) throw new Error('no “A list of sounds” choice');
      item.click();
      return 1;
    });
    await sleep(300);
    await h.evaluate('/options.html', CLICK, ['^Add source$', 'body', 'button, [data-slot="button"]']);
    const asked = await h.until(() => h.evaluate('/options.html', () => (window.__asked.length ? { asked: window.__asked, note: document.querySelector('[role="alert"]')?.textContent ?? '' } : null)), 'adding a list source did not ask for permission');
    assert.deepEqual(asked.asked[0], { origins: ['https://audio.example.org/*'] });
    assert.match(asked.note, /permission/i, asked.note);
    assert.equal((await read()).custom.length, 1, 'the list source was added without permission');
    h.say('own source', `added “${added.name}” (${added.type}) → listed “${listed.replace(/\n+/g, ' ').slice(0, 80)}”; a list source asked for ${asked.asked[0].origins[0]}; refused: “${asked.note}”`);
    await h.shot('/options.html', 'settings');
  }

  // ------------------------------------------------------------------ the quick popup of page lookup
  if (h.wants('page')) {
    h.step = 'page lookup';
    await setAudio({ ...DEFAULT, online: true });
    await h.open(`${site.origin}/audio-text.html`);
    await sleep(1500);
    const quick = await h.until(() => h.evaluate('audio-text.html', async () => {
      const el = document.querySelector('#p');
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let at = null;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.data.indexOf('Stiefel');
        if (i < 0) continue;
        const range = document.createRange(); range.setStart(n, i + 1); range.setEnd(n, i + 2);
        const r = range.getBoundingClientRect();
        at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      document.elementFromPoint(at.x, at.y).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: at.x, clientY: at.y, shiftKey: true }));
      await new Promise((res) => setTimeout(res, 1200));
      const popup = [...document.querySelectorAll('[data-mitaii]')].map((x) => x.shadowRoot?.querySelector('.popup')).find((p) => p && p.innerText.trim());
      if (!popup) return { error: 'no popup' };
      const play = popup.querySelector('button.play.small');
      return play ? { text: popup.innerText.replace(/\n+/g, ' | ').slice(0, 100), label: play.getAttribute('aria-label'), lines: popup.children.length } : { error: `no small play button: ${popup.innerHTML.slice(0, 300)}` };
    }), 'Shift-pointing at “Stiefel” showed no quick popup with a play button', 20);
    await h.evaluate('audio-text.html', () => {
      [...document.querySelectorAll('[data-mitaii]')].map((x) => x.shadowRoot?.querySelector('.popup button.play.small')).find(Boolean).click();
      return 1;
    });
    const credited = await h.until(() => h.evaluate('audio-text.html', () => {
      const popup = [...document.querySelectorAll('[data-mitaii]')].map((x) => x.shadowRoot?.querySelector('.popup')).find((p) => p?.querySelector('button.play.small'));
      const label = popup?.querySelector('.audio-label')?.textContent ?? '';
      return label && !/Looking/.test(label) ? { label, open: popup.classList.contains('open'), pinned: popup.classList.contains('pinned') } : { error: popup ? popup.innerText.slice(0, 200) : 'popup gone' };
    }), 'the small play button did not play', 30);
    assert.match(credited.label, /Jeuwre|Wiktionary|Recording/, JSON.stringify(credited));
    h.say('page lookup play', `quick popup “${quick.text}” has “${quick.label}”; clicked: “${credited.label}” (still a quick popup: ${!credited.pinned})`);
    await h.shot('audio-text.html', 'page-lookup');
  }

  console.log(`\nAll word-audio checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
