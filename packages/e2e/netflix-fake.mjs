// The Netflix adapter (SUB-41) in both browsers, without Netflix: a local server answers as
// www.netflix.com (the browser is pointed at it as its proxy) with a page that imitates the parts of
// Netflix's player mitaii uses, as documented in docs/drm-sites.md ("Netflix"): the manifest the player
// parses with JSON.parse after writing its request with JSON.stringify, the /metadata reply, the player
// API (`netflix.appContext.state.playerApp.getAPI().videoPlayer…`) with `seek`, the track list and
// selecting a track to make it fetch an address, and `.player-timedtext` for Netflix's own subtitles.
// The video is a plain local file (no DRM), so this checks mitaii's wiring, not Netflix itself:
// netflix.mjs does that on the real site with an account.
//
// - line        the German line over the video from the manifest's WebVTT track, Netflix's own subtitles
//               hidden, the English translation line (a track the player gives an address only once
//               selected), the Japanese picture-only track listed as unreadable, the Korean track the
//               server lists only when asked for hidden languages
// - seek        A / S / D move the video only through the player's `seek` (the page counts every
//               `seeking` event that did not come from it)
// - fullscreen  the line stays inside the fullscreen element
// - mine        E: a card titled with show, season and episode, the /watch address, site `netflix`
// - episode     the address moves to the next episode without a page load: new title, new tracks
//
//   node netflix-fake.mjs <chromium|firefox> [--shots dir] [--visible] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { setUp, sleep } from './lib/harness.mjs';

const PORT = process.env.E2E_SITE_PORT ? Number(process.env.E2E_SITE_PORT) + 140 : 8767;
const browserName = process.argv[2];
// netflix.com is on the browsers' HSTS preload lists, so they ask for https. Chromium is given a
// throwaway self-signed certificate and told to accept it; Firefox can turn the preload list off and
// stay on plain http.
const BASE = browserName === 'firefox' ? 'http://www.netflix.com' : 'https://www.netflix.com';
const proxy = browserName === 'firefox'
  ? { prefs: { 'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': PORT, 'network.proxy.share_proxy_settings': false, 'network.proxy.allow_hijacking_localhost': false, 'network.stricttransportsecurity.preloadlist': false, 'dom.security.https_first': false, 'dom.security.https_only_mode': false } }
  : { args: [`--proxy-server=http://127.0.0.1:${PORT}`, '--ignore-certificate-errors'] };
const h = await setUp('netflix-fake.mjs', { env: { WXT_E2E_ALL_SITES: '1' }, launch: proxy });
const { b, site } = h;

// ------------------------------------------------------------------ the imitation of Netflix

const EPISODES = {
  80000001: { seq: 2, title: 'Zwei' },
  80000002: { seq: 3, title: 'Drei' },
};
const tracks = (id, showHidden) => [
  { isNoneTrack: true, language: null, ttDownloadables: {} },
  { language: 'de', languageDescription: 'Deutsch', rawTrackType: 'subtitles', new_track_id: `T:de:${id}`, ttDownloadables: { 'webvtt-lssdh-ios8': { urls: [{ url: `${BASE}/tt/de.vtt?e=${id}` }] } } },
  { language: 'en', languageDescription: 'English', rawTrackType: 'subtitles', new_track_id: `T:en:${id}`, ttDownloadables: {} },
  { language: 'ja', languageDescription: '日本語', rawTrackType: 'subtitles', ttDownloadables: { 'nflx-cmisc': { urls: [{ url: `${BASE}/tt/ja.zip` }] } } },
  ...(showHidden ? [{ language: 'ko', languageDescription: '한국어', rawTrackType: 'subtitles', ttDownloadables: { 'webvtt-lssdh-ios8': { urls: [{ url: `${BASE}/tt/ko.vtt` }] } } }] : []),
];

const PAGE = `<!doctype html><meta charset="utf-8"><title>Netflix</title>
<style>body{margin:0;background:#000}.watch-video{position:relative;width:960px;height:540px}video{width:100%;height:100%}.player-timedtext{position:absolute;bottom:40px;left:0;right:0;color:#fff;text-align:center;font:24px sans-serif}</style>
<div class="watch-video"><div data-uia="video-canvas"><video src="/video.mp4" muted autoplay playsinline></video></div>
<div class="player-timedtext">NETFLIX OWN SUBTITLE</div><button data-uia="control-fullscreen-enter" style="position:absolute;right:8px;bottom:8px">⛶</button></div>
<script>
const video = document.querySelector('video');
window.__playerSeeks = []; window.__directSeeks = 0; let expected = 0;
video.addEventListener('seeking', () => { if (expected > 0) expected--; else window.__directSeeks++; });
document.querySelector('[data-uia="control-fullscreen-enter"]').onclick = () => document.querySelector('.watch-video').requestFullscreen();
const id = () => location.pathname.split('/')[2];
let state = {};
let current = null;
const list = () => [
  { trackId: 'T:off', isNoneTrack: true, bcp47: null },
  { trackId: 'T:de:' + id(), bcp47: 'de', displayName: 'Deutsch', rawTrackType: 'SUBTITLES' },
  { trackId: 'T:en:' + id(), bcp47: 'en', displayName: 'English', rawTrackType: 'SUBTITLES' },
  { trackId: 'T:ja:' + id(), bcp47: 'ja', displayName: '日本語', rawTrackType: 'SUBTITLES', isImageBased: true },
];
const player = {
  seek(ms) { window.__playerSeeks.push(ms); expected++; video.currentTime = ms / 1000; },
  getMovieId: () => Number(id()),
  getTimedTextTrackList: list,
  getTimedTextTrack: () => current ?? list()[1],
  setTimedTextTrack(t) {
    current = t;
    // Like the player: an address for the newly chosen track appears in its state a moment later.
    if (t.trackId.startsWith('T:en:')) setTimeout(() => { state = { deep: [{ x: { type: 'timedtext', trackId: t.trackId, urls: [{ url: location.origin + '/tt/en.vtt' }] } }] }; }, 200);
    return Promise.resolve();
  },
};
window.netflix = { appContext: { state: { playerApp: {
  getAPI: () => ({ videoPlayer: { getAllPlayerSessionIds: () => ['watch-1'], getVideoPlayerBySessionId: () => player } }),
  getState: () => ({ videoPlayer: { cadmiumPlayerRepository: { playersById: { 'watch-1': state } } } }),
} } } };
// The player boots, then writes its manifest request and parses the reply, as Netflix's does.
async function load() {
  state = {}; current = null;
  await new Promise((r) => setTimeout(r, 1500));
  fetch('/nq/website/memberapi/release/metadata?movieid=' + id()).then((r) => r.json());
  const body = JSON.stringify({ url: '/playapi/cadmium/licensedManifest/1', params: { viewableId: Number(id()), profiles: ['playready-h264mpl30-dash'], showAllSubDubTracks: false } });
  const reply = await (await fetch('/manifest', { method: 'POST', body })).text();
  window.__manifest = JSON.parse(reply).result.timedtexttracks.length;
}
window.__nextEpisode = () => { history.pushState({}, '', '/watch/80000002'); load(); };
load();
</script>`;

const ORANGE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4/5+BIWBEQRMAQSj/AfjFtV8AAAAASUVORK5CYII=', 'base64');
const requests = [];
async function answer(req, res) {
  const url = new URL(req.url, 'http://www.netflix.com');
  if (url.hostname !== 'www.netflix.com') { res.writeHead(502); res.end(); return; }
  requests.push(url.pathname);
  const send = (type, body) => { res.writeHead(200, { 'content-type': type, 'access-control-allow-origin': '*' }); res.end(body); };
  if (/^\/watch\/\d+$/.test(url.pathname)) return send('text/html; charset=utf-8', PAGE);
  if (url.pathname === '/manifest') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    const id = request.params.viewableId;
    // Netflix lists the languages its menu hides only when asked to (showAllSubDubTracks).
    return send('application/json', JSON.stringify({ result: { movieId: id, timedtexttracks: tracks(id, request.params.showAllSubDubTracks === true), profilesAsked: request.params.profiles } }));
  }
  if (url.pathname.endsWith('/metadata')) {
    const id = Number(url.searchParams.get('movieid'));
    return send('application/json', JSON.stringify({ video: { type: 'show', title: 'Fake Show', currentEpisode: id, artwork: [{ url: `https://www.netflix.com/art.png`, w: 8 }], seasons: [{ seq: 1, episodes: Object.entries(EPISODES).map(([eid, e]) => ({ id: Number(eid), ...e })) }] } }));
  }
  if (url.pathname === '/art.png') return send('image/png', ORANGE_PNG);
  if (url.pathname === '/video.mp4') {
    const file = path.join(site.dir, 'video.mp4');
    const size = fs.statSync(file).size;
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
    const start = range?.[1] ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(range ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': end - start + 1, ...(range && { 'content-range': `bytes ${start}-${end}/${size}` }) });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  const subtitle = { '/tt/de.vtt': 'de.vtt', '/tt/en.vtt': 'en.vtt', '/tt/ko.vtt': 'en.vtt' }[url.pathname];
  if (subtitle) return send('text/vtt; charset=utf-8', fs.readFileSync(path.join(site.dir, subtitle)));
  res.writeHead(404);
  res.end();
}
// The proxy: plain http requests are answered directly; https ones (CONNECT) by a TLS server with a
// certificate made for this run.
const tlsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mitaii-fake-tls-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=www.netflix.com', '-addext', 'subjectAltName=DNS:www.netflix.com', '-keyout', path.join(tlsDir, 'key.pem'), '-out', path.join(tlsDir, 'cert.pem')], { stdio: 'ignore' });
const secure = https.createServer({ key: fs.readFileSync(path.join(tlsDir, 'key.pem')), cert: fs.readFileSync(path.join(tlsDir, 'cert.pem')) }, answer);
const fake = http.createServer(answer);
fake.on('connect', (req, socket) => {
  if (!req.url.startsWith('www.netflix.com:')) return socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
  secure.emit('connection', socket);
});
await new Promise((r) => fake.listen(PORT, '127.0.0.1', r));

const PART = 'netflix.com/watch/';
const STATE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  return {
    line: r?.querySelector('.line')?.textContent ?? '',
    words: r ? r.querySelectorAll('.line .word').length : 0,
    translation: r?.querySelector('.translation')?.textContent ?? '',
    toast: r?.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '',
    message: r?.querySelector('.message:not([hidden])')?.textContent ?? '',
    t: v.currentTime,
    paused: v.paused,
    own: getComputedStyle(document.querySelector('.player-timedtext')).display,
    seeks: window.__playerSeeks.length,
    direct: window.__directSeeks,
    manifest: window.__manifest,
    path: location.pathname,
    fullscreen: document.fullscreenElement ? (document.fullscreenElement.contains(document.querySelector('[data-mitaii="stage"]')) ? 'with mitaii' : 'without mitaii') : 'no',
    stages: [...document.querySelectorAll('[data-mitaii="stage"]')].map((e) => `${e.parentElement?.className || e.parentElement?.tagName}${e.querySelector('[data-mitaii="overlay"]') || e.shadowRoot || e.childElementCount ? '+overlay' : ''}`).join(', '),
  };
};
const PRESS = ([key, code]) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true })); return 1; };
const session = () => h.inExtension(async () => {
  const all = await (globalThis.browser ?? chrome).storage.session.get(null);
  const s = Object.values(all).filter(Array.isArray).flat().map((f) => f.state).find((x) => /netflix\.com\/watch/.test(x?.pageUrl ?? ''));
  return s ? { title: s.title, subtitles: s.sources.find((x) => x.id === s.subtitles)?.label, translation: s.sources.find((x) => x.id === s.translation)?.label, all: s.sources.map((x) => `${x.label}${x.lines != null ? ` (${x.lines})` : ''}${x.error ? ' [unreadable]' : ''}`) } : { error: 'no Netflix session' };
});

try {
  await sleep(1500);
  await h.extensionOrigin();
  await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.set({ sites: { hosts: ['netflix.com'], all: false } }); return 1; });
  await sleep(800);

  // ---------------------------------------------------------------- line, tracks
  h.step = 'line';
  await h.open(`${BASE}/watch/80000001`);
  const shown = await h.until(() => h.evaluate(PART, STATE).then((s) => (s.words > 2 && s.translation ? s : { error: JSON.stringify(s) })), 'no German line with its English translation', 40);
  const s1 = await h.until(session, 'no session state', 10);
  h.note(`tracks: ${s1.all.join('; ')}`);
  assert.equal(shown.own, 'none', 'Netflix’s own subtitles still show');
  assert.equal(s1.subtitles, 'Netflix: Deutsch');
  assert.equal(s1.translation, 'Netflix: English');
  assert.ok(s1.all.some((x) => /日本語 \(pictures of text\) \[unreadable\]/.test(x)), 'the picture-only track is not listed as unreadable');
  assert.ok(s1.all.some((x) => /한국어, hidden in Netflix’s menu/.test(x)), 'the hidden Korean track was not asked for or not marked');
  assert.equal(s1.title, 'Fake Show – S1:E2 Zwei');
  assert.ok(!requests.includes('/tt/ja.zip'), 'the picture track was downloaded');
  h.say('line', `“${shown.line}” / “${shown.translation}”; Netflix’s own subtitles hidden; ${s1.all.length} tracks (hidden Korean asked for and marked, Japanese pictures unreadable); title “${s1.title}”`);
  await h.shot(PART, 'line');

  // ---------------------------------------------------------------- seeking only through the player
  h.step = 'seek';
  await h.until(() => h.evaluate(PART, STATE).then((s) => (s.t > 9 ? s : { error: `at ${s.t}` })), 'the video did not reach 9 s', 30);
  const before = await h.evaluate(PART, STATE);
  const moved = [];
  for (const [key, code] of [['a', 'KeyA'], ['s', 'KeyS'], ['d', 'KeyD']]) {
    const was = await h.evaluate(PART, STATE);
    await h.evaluate(PART, PRESS, [key, code]);
    const now = await h.until(() => h.evaluate(PART, STATE).then((s) => (s.seeks > was.seeks ? s : { error: JSON.stringify(s) })), `${key.toUpperCase()} did not seek through the player`, 10);
    moved.push(`${key.toUpperCase()} ${was.t.toFixed(1)}→${now.t.toFixed(1)} s`);
    await sleep(800);
  }
  const after = await h.evaluate(PART, STATE);
  assert.equal(after.direct, before.direct, `mitaii moved the video ${after.direct - before.direct} time(s) without the player`);
  h.say('seek', `${moved.join(', ')}; ${after.seeks - before.seeks} seeks through the player, none past it`);

  // ---------------------------------------------------------------- fullscreen
  h.step = 'fullscreen';
  if (b.name === 'chromium') {
    const page = (await b.browser.pages()).find((p) => p.url().includes(PART));
    await page.bringToFront();
    await page.click('[data-uia="control-fullscreen-enter"]');
  } else {
    // A hidden window has no focus, and Firefox refuses fullscreen to an unfocused window: focus it (as media.mjs does).
    await h.inExtension(async () => {
      const api = globalThis.browser ?? chrome;
      const [tab] = (await api.tabs.query({})).filter((t) => /netflix\.com\/watch/.test(t.url ?? ''));
      const within = (p) => Promise.race([p, new Promise((res) => setTimeout(res, 3000))]);
      if (tab) { await within(api.tabs.update(tab.id, { active: true })); await within(api.windows.update(tab.windowId, { focused: true })); }
      return 1;
    });
    await sleep(500);
    await h.evaluate(PART, async () => { window.focus(); await new Promise((res) => setTimeout(res, 200)); document.querySelector('[data-uia="control-fullscreen-enter"]').click(); return 1; });
  }
  let full = await h.until(() => h.evaluate(PART, STATE).then((s) => (s.fullscreen !== 'no' ? s : { error: JSON.stringify(s) })), 'the page did not go fullscreen', 10).catch((e) => ({ skipped: e.message }));
  if (full.skipped) h.skip('fullscreen', full.skipped);
  else {
    // The overlay moves on `fullscreenchange`, which the browser fires a frame after it sets fullscreenElement.
    full = await h.until(() => h.evaluate(PART, STATE).then((s) => (s.fullscreen === 'with mitaii' ? s : { error: JSON.stringify(s) })), 'the overlay to move', 5).catch(() => h.evaluate(PART, STATE));
    assert.equal(full.fullscreen, 'with mitaii', `the line is not inside the fullscreen element (stages: ${full.stages})`);
    await h.shot(PART, 'fullscreen');
    h.say('fullscreen', 'the overlay moved into the fullscreen element');
    await h.evaluate(PART, async () => { await document.exitFullscreen().catch(() => {}); return 1; });
  }

  // ---------------------------------------------------------------- mining
  h.step = 'mine';
  await h.until(() => h.evaluate(PART, STATE).then((s) => (s.words > 2 && !s.paused ? s : { error: JSON.stringify(s) })), 'no line to mine', 20);
  await h.evaluate(PART, PRESS, ['e', 'KeyE']);
  const card = await h.until(async () => (await h.records('cards')).find((c) => c.kind === 'sentence') ?? { error: 'no card' }, 'no card saved', 20);
  const source = card.scenes[0].source;
  assert.equal(source.site, 'netflix');
  assert.equal(source.url, 'https://www.netflix.com/watch/80000001');
  assert.equal(source.title, 'Fake Show – S1:E2 Zwei');
  h.say('mine', `“${card.scenes[0].sentence}” from “${source.title}” at ${(source.startMs / 1000).toFixed(1)} s, ${source.url}`);

  // ---------------------------------------------------------------- the next episode, without a page load
  h.step = 'episode';
  await h.evaluate(PART, () => { window.__nextEpisode(); return 1; });
  const next = await h.until(async () => { const s = await session(); return s.title === 'Fake Show – S1:E3 Drei' && s.subtitles ? s : { error: JSON.stringify(s) }; }, 'the session did not move to the next episode', 30);
  const line2 = await h.until(() => h.evaluate(PART, STATE).then((s) => (s.words > 2 ? s : { error: JSON.stringify(s) })), 'no line in the next episode', 30);
  assert.ok(requests.some((r) => r === '/tt/de.vtt'), 'the German track was not fetched');
  h.say('episode', `“${next.title}”, “${line2.line}” from ${next.subtitles}`);

  console.log(`\nall ${h.results.length} checks passed in ${b.version}`);
} catch (error) {
  console.error(`✗ ${h.step}: ${error.message}`);
  await h.shot(PART, `failed-${h.step}`).catch(() => {});
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
  fake.close();
  secure.close();
  fs.rmSync(tlsDir, { recursive: true, force: true });
}
