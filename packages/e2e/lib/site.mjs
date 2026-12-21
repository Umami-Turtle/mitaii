// A small local video site for the any-site test: a plain video with <track>
// elements, an HLS stream whose subtitles only the network shows, a player in a
// cross-origin iframe, and a bare video for dropping files onto.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlibModule from 'node:zlib';

const HLS_JS = fileURLToPath(import.meta.resolve('hls.js/dist/hls.min.js'));

/** German lines with dictionary words; English the same lines translated. 60 s of video, a line every 4 s. */
const GERMAN = [
  'Ich habe heute leider keine Zeit.',
  'Wir gehen morgen zusammen ins Kino.',
  'Das Wetter ist schön, aber kalt.',
  'Kannst du mir bitte das Buch geben?',
  'Er wohnt seit zwei Jahren in Berlin.',
  'Sie trinkt jeden Morgen einen Kaffee.',
  'Die Kinder spielen draußen im Garten.',
  'Ich rufe dich später noch einmal an.',
  'Wir müssen jetzt wirklich nach Hause.',
  'Der Zug fährt um acht Uhr ab.',
  'Das Essen war sehr gut, danke schön.',
  'Wo ist der nächste Bahnhof, bitte?',
  'Ich lerne seit einem Jahr Deutsch.',
  'Morgen fängt die Schule wieder an.',
];
const ENGLISH = [
  'Unfortunately I have no time today.', 'We are going to the cinema together tomorrow.', 'The weather is nice, but cold.',
  'Can you please give me the book?', 'He has lived in Berlin for two years.', 'She drinks a coffee every morning.',
  'The children are playing outside in the garden.', 'I will call you again later.', 'We really have to go home now.',
  'The train leaves at eight o’clock.', 'The food was very good, thank you.', 'Where is the nearest station, please?',
  'I have been learning German for a year.', 'School starts again tomorrow.',
];

/** Lines for the learner checks: an expression, a name and a number, a compound, and a hard line. */
export const WORD_LINES = [
  'Auf jeden Fall bleibe ich zu Hause.',
  'Herr Kowalski kommt um 15 Uhr.',
  'Die Krankenversicherungskarte liegt auf dem Tisch.',
  'Die Quantenchromodynamik postuliert Gluonenselbstwechselwirkungen unaufhörlich.',
];
/** Chinese lines: 马马虎虎 for re-splitting, and plain words for readings. */
export const CHINESE_LINES = ['他做事总是马马虎虎的。', '我今天不想去上班。', '这个问题我们已经讨论过很多次了。'];
/** W37 (wave7-lang.mjs): a strong verb with sein, a verb with either auxiliary, a mixed verb. */
export const LANG_DE_LINES = ['Wir gehen morgen ins Kino.', 'Er fährt jeden Tag mit dem Auto.', 'Sie bringt ihm ein Buch.'];
/** W37: names with their suffixes, a polite prefix, and a word with a suffix. */
export const LANG_JA_LINES = ['翔太くんとさくらちゃんが来た。', 'ジョンさんはお茶を飲んだ。', '田中さんは経済的な理由で辞めた。'];
/** W37: tone changes (你好, 不是, 一个, 一起), a noun with a measure word (书), a chengyu (一石二鸟). */
export const LANG_ZH_LINES = ['你好，这不是我的书。', '我们一起买一个东西吧。', '这真是一石二鸟。'];
/** W57 (wave11-depth.mjs): a verb with its preposition and case, a verb with the dative. */
export const DEPTH_DE_LINES = ['Ich warte auf den Bus.', 'Er hilft mir gern.'];
/** W57: 生 read なま and せい, a word with its pitch accent (箸), a line for the spaces between words. */
export const DEPTH_JA_LINES = ['生の魚は苦手です。', '生と死について考える。', '箸を使って食べました。'];

const stamp = (ms, sep = '.') => {
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms % 1000).padStart(3, '0')}`;
};
export const cueStart = (i) => 1000 + i * 4000;
const cues = (lines) => lines.map((text, i) => ({ start: cueStart(i), end: cueStart(i) + 3500, text }));
const vtt = (lines, header = '') => `WEBVTT\n${header}\n` + cues(lines).map((c) => `${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n');
const srt = (lines) => cues(lines).map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}\n`).join('\n');
export const GERMAN_LINES = GERMAN;
export const GERMAN_SRT = srt(GERMAN);
const assTime = (ms) => stamp(ms).slice(1, -1); // h:mm:ss.cc
/** The German lines as ASS, styled with override tags the engine must drop. */
export const GERMAN_ASS = `[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Arial,20\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`
  + cues(GERMAN).map((c) => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,{\\an2\\i1}${c.text}{\\i0}`).join('\n') + '\n';

/** A zip holding the given files, stored without compression (or deflated, with `{ deflate: true }`). */
export function zip(files, { deflate = false } = {}) {
  const { crc32 } = zlibModule;
  const local = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), fileName = Buffer.from(name), crc = crc32(raw);
    const data = deflate ? zlibModule.deflateRawSync(raw, { level: 1 }) : raw;
    const method = deflate ? 8 : 0;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x0800, 6); header.writeUInt16LE(method, 8); header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18); header.writeUInt32LE(raw.length, 22); header.writeUInt16LE(fileName.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x0800, 8); entry.writeUInt16LE(method, 10); entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(fileName.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(header, fileName, data); central.push(entry, fileName);
    offset += 30 + fileName.length + data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0), count = Object.keys(files).length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} video,iframe{display:block;width:960px;height:540px;border:0;margin:20px auto;background:#000}</style>
</head><body>${body}</body></html>`;

/** Lets the parent page (and the test) see what the overlay shows inside a cross-origin frame. */
const REPORT = `<script>setInterval(() => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  parent.postMessage({ mitaii: { has: !!r, words: r ? r.querySelectorAll('.word').length : 0, line: r?.querySelector('.line')?.textContent ?? '' } }, '*');
}, 300);</script>`;

function makeFixtures(dir) {
  // A coloured test picture with a quiet tone, small enough to make in a second.
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=60', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=60',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '48k', '-shortest', '-movflags', '+faststart', path.join(dir, 'video.mp4')]);
  fs.mkdirSync(path.join(dir, 'hls'));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(dir, 'video.mp4'), '-c', 'copy', '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', path.join(dir, 'hls', 'video.m3u8')]);
  // Subtitles as an HLS rendition in 20-second segments, as streaming sites serve them.
  const segments = [0, 1, 2].map((n) => {
    const lines = cues(GERMAN).filter((c) => c.start >= n * 20000 && c.start < (n + 1) * 20000);
    const body = 'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:126000,LOCAL:00:00:00.000\n\n' + lines.map((c) => `${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n');
    fs.writeFileSync(path.join(dir, 'hls', `sub${n}.vtt`), body);
    return `#EXTINF:20.0,\nsub${n}.vtt`;
  });
  fs.writeFileSync(path.join(dir, 'hls', 'subs_de.m3u8'), `#EXTM3U\n#EXT-X-TARGETDURATION:20\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n${segments.join('\n')}\n#EXT-X-ENDLIST\n`);
  fs.writeFileSync(path.join(dir, 'hls', 'master.m3u8'), '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Deutsch",LANGUAGE="de",DEFAULT=NO,AUTOSELECT=NO,URI="subs_de.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,SUBTITLES="subs"\nvideo.m3u8\n');

  fs.writeFileSync(path.join(dir, 'de.vtt'), vtt(GERMAN));
  fs.writeFileSync(path.join(dir, 'en.vtt'), vtt(ENGLISH));
  fs.copyFileSync(HLS_JS, path.join(dir, 'hls.min.js'));

  fs.writeFileSync(path.join(dir, 'plain.html'), page('Plain video',
    `<video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt" default><track kind="subtitles" srclang="en" label="English" src="en.vtt"></video>${REPORT}`));
  fs.writeFileSync(path.join(dir, 'words.vtt'), vtt(WORD_LINES));
  fs.writeFileSync(path.join(dir, 'zh.vtt'), vtt(CHINESE_LINES));
  fs.writeFileSync(path.join(dir, 'words.html'), page('Learner checks', `<video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="words.vtt" default></video>${REPORT}`));
  fs.writeFileSync(path.join(dir, 'zh.html'), page('Chinese video', `<video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="zh" label="中文" src="zh.vtt" default></video>${REPORT}`));
  fs.writeFileSync(path.join(dir, 'bare.html'), page('Bare video', `<video id="v" src="video.mp4" controls muted autoplay playsinline></video>${REPORT}`));
  // W37 (wave7-lang.mjs): one page per language of the language-details checks.
  for (const [lang, label, lines] of [['de', 'Deutsch', LANG_DE_LINES], ['ja', '日本語', LANG_JA_LINES], ['zh', '中文', LANG_ZH_LINES]]) {
    fs.writeFileSync(path.join(dir, `lang-${lang}.vtt`), vtt(lines));
    fs.writeFileSync(path.join(dir, `lang-${lang}.html`), page(`Language details ${lang}`, `<video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="${lang}" label="${label}" src="lang-${lang}.vtt" default></video>${REPORT}`));
  }
  // W57 (wave11-depth.mjs): German and Japanese in depth.
  for (const [lang, label, lines] of [['de', 'Deutsch', DEPTH_DE_LINES], ['ja', '日本語', DEPTH_JA_LINES]]) {
    fs.writeFileSync(path.join(dir, `depth-${lang}.vtt`), vtt(lines));
    fs.writeFileSync(path.join(dir, `depth-${lang}.html`), page(`Depth ${lang}`, `<video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="${lang}" label="${label}" src="depth-${lang}.vtt" default></video>${REPORT}`));
  }
  // A player in the style of Vidstack: its own track list, a language loaded only once selected, captions
  // drawn by the player itself. The video's text tracks only mirror the list, without files or cues.
  const toCues = (lines) => cues(lines).map((c) => ({ startTime: c.start / 1000, endTime: c.end / 1000, text: c.text }));
  fs.writeFileSync(path.join(dir, 'player.html'), page('Player with its own track list',
    `<media-player><video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="de" label="Deutsch"><track kind="subtitles" srclang="en" label="English"></video><div id="captions"></div></media-player>${REPORT}
<script>
const FILES = ${JSON.stringify({ de: toCues(GERMAN), en: toCues(ENGLISH) })};
class Track {
  constructor(list, language, label) { this.list = list; this.kind = 'subtitles'; this.language = language; this.label = label; this.id = 'track-' + language; this.cues = []; this.readyState = 0; this._mode = 'disabled'; }
  get mode() { return this._mode; }
  set mode(m) {
    if (m === 'showing') for (const t of this.list.tracks) if (t !== this && t._mode === 'showing') t._mode = 'disabled';
    this._mode = m;
    // Like the real thing, a language is fetched only when it is first shown.
    if (m === 'showing' && this.readyState === 0) { this.readyState = 1; setTimeout(() => { this.cues = FILES[this.language]; this.readyState = 2; }, 400); }
  }
}
class Player extends HTMLElement {
  connectedCallback() {
    const list = { tracks: [] };
    list.tracks = [new Track(list, 'de', 'Deutsch'), new Track(list, 'en', 'English')];
    list.toArray = () => list.tracks.slice();
    Object.defineProperty(list, 'length', { get: () => list.tracks.length });
    this.textTracks = list;
    list.tracks[1].mode = 'showing';
    const v = this.querySelector('video'), out = this.querySelector('#captions');
    setInterval(() => { const t = list.tracks.find((x) => x.mode === 'showing'); const c = t?.cues.find((c) => v.currentTime >= c.startTime && v.currentTime < c.endTime); out.textContent = c ? c.text : ''; }, 100);
  }
}
customElements.define('media-player', Player);
</script>`));
  // DASH with a single-file WebVTT text track: the player reads the manifest; only the manifest names the
  // subtitle file (no extension), so mitaii must find it there (SUB-61).
  fs.mkdirSync(path.join(dir, 'dash'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dash', 'text-de'), vtt(GERMAN));
  fs.writeFileSync(path.join(dir, 'dash', 'manifest.mpd'), `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT60S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
  <Period>
    <AdaptationSet mimeType="video/mp4"><Representation id="v" bandwidth="800000"><BaseURL>../video.mp4</BaseURL></Representation></AdaptationSet>
    <AdaptationSet mimeType="text/vtt" lang="de"><Role schemeIdUri="urn:mpeg:dash:role:2011" value="subtitle"/><Representation id="de" bandwidth="1000"><BaseURL>text-de</BaseURL></Representation></AdaptationSet>
  </Period>
</MPD>`);
  fs.writeFileSync(path.join(dir, 'dash.html'), page('DASH video',
    `<video id="v" src="video.mp4" controls muted autoplay playsinline></video>
<script>// Stands in for dash.js: it reads the manifest, then plays the video.
fetch('dash/manifest.mpd').then((r) => r.text()).then(() => document.getElementById('v').play().catch(() => {}));</script>`));
  // Two videos in one frame: the learner can move the subtitles to the other one (SUB-60).
  fs.writeFileSync(path.join(dir, 'two.html'), page('Two videos',
    `<video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt" default></video>
<video id="w" src="video.mp4" controls muted playsinline style="margin-top:20px"><track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt"></video>${REPORT}`));
  fs.writeFileSync(path.join(dir, 'hls.html'), page('HLS video',
    `<video id="v" controls muted autoplay playsinline></video><script src="hls.min.js"></script>
<script>const h = new Hls({ renderTextTracksNatively: false }); h.loadSource('hls/master.m3u8'); h.attachMedia(document.getElementById('v'));
// Like many players, it fetches the subtitle rendition when the viewer picks it.
h.on(Hls.Events.MANIFEST_PARSED, () => { h.subtitleTrack = 0; document.getElementById('v').play().catch(() => {}); });</script>`));
}

/** Serves the fixtures with byte ranges (video seeking needs them). The frame page embeds the other host. */
export function startSite(port = Number(process.env.E2E_SITE_PORT || 8765)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mitaii-site-'));
  makeFixtures(dir);
  const types = { '.html': 'text/html; charset=utf-8', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8', '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.js': 'text/javascript', '.mpd': 'application/dash+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webvtt': 'text/vtt; charset=utf-8' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/frame.html') {
      // The player lives on another host, as it often does on streaming sites.
      const other = req.headers.host.startsWith('localhost') ? `127.0.0.1:${port}` : `localhost:${port}`;
      res.writeHead(200, { 'content-type': types['.html'] });
      res.end(page('Framed video', `<p id="status">waiting</p><iframe src="http://${other}/plain.html" allow="autoplay; fullscreen"></iframe>
<script>addEventListener('message', (e) => { if (e.data?.mitaii) { window.__child = e.data.mitaii; document.getElementById('status').textContent = JSON.stringify(e.data.mitaii); } });</script>`));
      return;
    }
    const file = path.join(dir, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    const size = fs.statSync(file).size;
    const type = types[path.extname(file)] ?? 'application/octet-stream';
    // Files under /cdn/ are served like a video CDN's: to any origin ("*"), which browsers refuse to a
    // request carrying cookies (drm.mjs's subtitles).
    if (url.pathname.startsWith('/cdn/')) res.setHeader('access-control-allow-origin', '*');
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', 'content-length': end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': size });
      fs.createReadStream(file).pipe(res);
    }
  });
  return new Promise((resolve) => server.listen(port, () => resolve({
    origin: `http://127.0.0.1:${port}`,
    /** Where the site's files are: a test may add its own. */
    dir,
    close: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  })));
}
