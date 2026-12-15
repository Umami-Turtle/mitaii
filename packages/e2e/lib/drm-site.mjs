// A local page that plays Google's public Widevine test stream of the open film Sintel (the stream the
// Shaka Player demo uses, licences from Google's free test licence server) with a tiny DASH player:
// it reads the manifest, asks for Widevine, gets a licence, feeds the encrypted segments around
// `START` to the video, and fetches and draws the German subtitle file itself, as streaming sites do.
// The page has an orange poster, so a card's picture tells whether it came from the poster.
// Used by drm.mjs; needs the network.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const STREAM = 'https://storage.googleapis.com/shaka-demo-assets/sintel-widevine/';
export const LICENCE = 'https://cwip-shaka-proxy.appspot.com/no_auth';
// The first German line is at 1:47.25; play from a little before it.
export const START = 104;
export const FIRST_LINE = /Klinge birgt eine finstere/;

// The manifest and subtitle files, downloaded once and kept (the media segments stream from Google).
const CACHE = path.join(os.homedir(), '.cache/mitaii-e2e/sintel-widevine');
async function cached(name) {
  const file = path.join(CACHE, name);
  if (!fs.existsSync(file)) {
    const response = await fetch(STREAM + name);
    if (!response.ok) throw new Error(`could not download ${STREAM + name}: ${response.status}`);
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  }
  return fs.readFileSync(file, 'utf8');
}

/**
 * Writes the page and its files into `dir`/drm (the local site's folder); the page is `/drm/player.html`.
 * The subtitle files are served from `subtitleOrigin` (the other local host) under /cdn/, with
 * `Access-Control-Allow-Origin: *`, as video CDNs serve them.
 */
export async function addDrmPage(dir, { subtitleOrigin } = {}) {
  const manifest = await cached('dash.mpd');
  const subtitleFiles = [...manifest.matchAll(/<BaseURL>(s-[\w-]+\.webvtt)<\/BaseURL>/g)].map((m) => m[1]);
  fs.mkdirSync(path.join(dir, 'drm'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'cdn'), { recursive: true });
  for (const name of subtitleFiles) fs.writeFileSync(path.join(dir, 'cdn', name), await cached(name));
  fs.writeFileSync(path.join(dir, 'drm', 'dash.mpd'), manifest
    .replace(/<BaseURL>([^<]+\.(?:mp4|webm))<\/BaseURL>/g, `<BaseURL>${STREAM}$1</BaseURL>`)
    .replace(/<BaseURL>(s-[\w-]+\.webvtt)<\/BaseURL>/g, `<BaseURL>${subtitleOrigin ? `${subtitleOrigin}/cdn/` : '../cdn/'}$1</BaseURL>`));
  // The poster: plain orange, so a card's picture tells whether it came from the poster.
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xff8800:s=640x272', '-frames:v', '1', path.join(dir, 'drm', 'poster.jpg')]);
  fs.writeFileSync(path.join(dir, 'drm', 'player.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sintel (Widevine test stream)</title>
  <meta property="og:image" content="poster.jpg">
  <style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} #box{position:relative;width:960px;margin:20px auto;background:#000}
  video{display:block;width:100%;aspect-ratio:40/17} #captions{position:absolute;left:0;right:0;bottom:8%;text-align:center;font-size:22px;text-shadow:0 0 4px #000;white-space:pre-line}</style></head>
  <body><div id="box"><video id="v" poster="poster.jpg" muted playsinline controls></video><div id="captions"></div></div><p id="status">starting</p>
  <script>
  // A tiny DASH player for one on-demand stream: Widevine licence, encrypted segments around START, and
  // subtitles it fetches and draws itself (no text tracks on the video, as on most streaming sites).
  const START = ${START}, LICENCE = ${JSON.stringify(LICENCE)};
  const video = document.getElementById('v'), status = document.getElementById('status');
  const say = (s) => { status.textContent = s; window.__player = s; };
  const bytes = async (url, from, to) => new Uint8Array(await (await fetch(url, { headers: { range: 'bytes=' + from + '-' + to } })).arrayBuffer());
  function sidx(data, offsetOfBox) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const version = data[8];
    const timescale = view.getUint32(16);
    let p = version === 0 ? 28 : 36;
    let time = version === 0 ? view.getUint32(20) : Number(view.getBigUint64(20));
    const first = version === 0 ? view.getUint32(24) : Number(view.getBigUint64(28));
    const count = view.getUint16(p + 2); p += 4;
    let offset = offsetOfBox + view.getUint32(0) + first;
    const refs = [];
    for (let i = 0; i < count; i++, p += 12) {
      const size = view.getUint32(p) & 0x7fffffff, duration = view.getUint32(p + 4);
      refs.push({ start: time / timescale, end: (time + duration) / timescale, from: offset, to: offset + size - 1 });
      time += duration; offset += size;
    }
    return refs;
  }
  async function feed(ms, rep, base, from, to) {
    const url = new URL(rep.querySelector('BaseURL').textContent, base).href;
    const [i0, i1] = rep.querySelector('Initialization').getAttribute('range').split('-').map(Number);
    const [x0, x1] = rep.querySelector('SegmentBase').getAttribute('indexRange').split('-').map(Number);
    const mime = (rep.getAttribute('mimeType') || rep.parentNode.getAttribute('mimeType')) + '; codecs="' + rep.getAttribute('codecs') + '"';
    const buffer = ms.addSourceBuffer(mime);
    const append = (data) => new Promise((done, fail) => { buffer.addEventListener('updateend', done, { once: true }); buffer.addEventListener('error', fail, { once: true }); buffer.appendBuffer(data); });
    await append(await bytes(url, i0, i1));
    const refs = sidx(await bytes(url, x0, x1), x0).filter((r) => r.end > from && r.start < to);
    for (const r of refs) await append(await bytes(url, r.from, r.to));
  }
  async function subtitles(base, adaptation) {
    const url = new URL(adaptation.querySelector('BaseURL').textContent, base).href;
    const text = await (await fetch(url)).text();
    const time = (s) => { const p = s.trim().split(':').map(Number); return p.reduce((a, x) => a * 60 + x, 0); };
    const cues = text.split(/\\r?\\n\\r?\\n/).map((block) => { const lines = block.split(/\\r?\\n/); const i = lines.findIndex((l) => l.includes('-->')); if (i < 0) return null; const [a, b] = lines[i].split('-->'); return { start: time(a), end: time(b.split(' ')[1] ?? b), text: lines.slice(i + 1).join('\\n') }; }).filter(Boolean);
    const out = document.getElementById('captions');
    setInterval(() => { const c = cues.find((c) => video.currentTime >= c.start && video.currentTime < c.end); out.textContent = c ? c.text : ''; }, 100);
  }
  (async () => {
    const base = new URL('dash.mpd', location.href).href;
    const mpd = new DOMParser().parseFromString(await (await fetch(base)).text(), 'application/xml');
    const sets = [...mpd.querySelectorAll('AdaptationSet')];
    const videoRep = [...sets.find((s) => s.getAttribute('contentType') === 'video').querySelectorAll('Representation')].find((r) => r.getAttribute('height') === '182');
    const audioRep = sets.find((s) => s.getAttribute('contentType') === 'audio' && s.querySelector('Representation[mimeType="audio/mp4"]')).querySelector('Representation');
    const pssh = Uint8Array.from(atob(mpd.getElementsByTagNameNS('urn:mpeg:cenc:2013', 'pssh')[0].textContent.trim()), (c) => c.charCodeAt(0));
    say('asking for Widevine');
    const access = await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
      initDataTypes: ['cenc'],
      videoCapabilities: [{ contentType: 'video/mp4; codecs="' + videoRep.getAttribute('codecs') + '"', robustness: 'SW_SECURE_CRYPTO' }],
      audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"', robustness: 'SW_SECURE_CRYPTO' }],
    }]);
    await video.setMediaKeys(await access.createMediaKeys());
    const session = video.mediaKeys.createSession();
    const licensed = new Promise((done, fail) => session.addEventListener('message', async (m) => {
      try { const r = await fetch(LICENCE, { method: 'POST', body: m.message }); await session.update(await r.arrayBuffer()); done(); } catch (e) { fail(e); }
    }));
    await session.generateRequest('cenc', pssh);
    await licensed;
    say('licence accepted');
    const ms = new MediaSource();
    video.src = URL.createObjectURL(ms);
    await new Promise((r) => ms.addEventListener('sourceopen', r, { once: true }));
    await Promise.all([feed(ms, videoRep, base, START - 4, START + 50), feed(ms, audioRep, base, START - 4, START + 50)]);
    video.currentTime = START;
    subtitles(base, sets.find((s) => s.getAttribute('contentType') === 'text' && s.getAttribute('lang') === 'de'));
    await video.play();
    say('playing');
  })().catch((e) => say('failed: ' + (e && (e.name + ' ' + e.message))));
  </script></body></html>`);
}
