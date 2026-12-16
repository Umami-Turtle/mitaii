// The regression benchmark of reading burned-in subtitles from the picture (SUB-44, W38): how soon
// each line shows in mitaii's overlay after it appears in the video, with what text, and what that
// costs. Three videos:
//
// - fixture (default, no network): 40 s of Chinese lines burned with libass into a moving, grainy
//   picture, timed like fast speech: lines back to back with no gap, lines on screen for 0.4–0.6 s,
//   fades, a line that grows word by word, a two-line subtitle. The truth is the subtitle file.
// - youtube: the owner's test video (https://www.youtube.com/watch?v=p8_ZVtJtilQ), a Chinese talk-show
//   clip with fast speech and burned-in Chinese subtitles.
// - bilibili: a Bilibili bangumi episode with burned-in Chinese (--episode, default ep32374), logged out.
//
// For the real videos the truth comes from a separate reference pass with mitaii's reading off: a
// page script looks at every frame the video presents (requestVideoFrameCallback, else animation
// frames), keeps a text mask of the bottom part of the picture, and notes the media time of every
// change of it; each settled stretch is photographed at full width, and checked again each second
// in case the mask missed a change. After the pass each photo is read with the recogniser on its own
// (centred lines only, so a logo or a caption at the side is not a subtitle), and consecutive photos
// with the same text become one line. The reference is kept in target/ocr-bench/ and reused (--fresh
// makes it again).
//
// The measured pass plays the same stretch with "Read from the picture" chosen and records, from a
// MutationObserver on the overlay, every change of the line shown, with the video's time. Per line of
// the truth: when it first showed (delay after it appeared), whether its first shown text was exact,
// how far off (character error rate); lines never shown; lines shown, gone and back again while on
// screen (flicker); shown text that matches no line (garbled); the browser's CPU from /proc against a
// pass without reading (--baseline); dropped video frames; bands read and the recogniser's time.
// Results go to target/ocr-bench/<browser>-<video>-<label>.json.
//
//   TMPDIR=… node ocr-bench.mjs <chromium|firefox> [--video fixture|youtube|bilibili] [--seconds 180] [--from 0]
//     [--label before] [--fresh] [--baseline] [--episode ep32374] [--rate 1] [--ahead off|on] [--no-build] [--visible]
//
// --ahead: W39's reading ahead of playback (lib/ocr/ahead), off by default here so the live reader
// is what is measured; `on` measures the two together, as a learner has them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setUp, sleep } from './lib/harness.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const VIDEO = flag('video', 'fixture');
const LABEL = flag('label', 'run');
const RATE = Number(flag('rate', '1'));
const AHEAD = flag('ahead', 'off') === 'on';
const OUT = fileURLToPath(new URL('../../target/ocr-bench/', import.meta.url));
fs.mkdirSync(OUT, { recursive: true });
if (!['fixture', 'youtube', 'bilibili'].includes(VIDEO)) { console.error(`unknown --video ${VIDEO}`); process.exit(2); }

// Advert hosts, kept from loading in the benchmark's browser: an advert before the video (or in the
// middle of it) can last minutes and swaps the stream. Chromium blocks them through DevTools; Firefox
// sends them to a closed port through a proxy auto-config (hosts only: Firefox gives it no paths).
const AD_HOSTS = ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'imasdk.googleapis.com'];
const AD_URLS = [...AD_HOSTS.map((x) => `*${x}*`), '*youtube.com/pagead/*', '*youtube.com/api/stats/ads*', '*youtube.com/get_midroll_info*'];
const PAC = `function FindProxyForURL(url, host) { return ${JSON.stringify(AD_HOSTS)}.some(function (d) { return dnsDomainIs(host, d) || host === d; }) ? 'PROXY 127.0.0.1:9' : 'DIRECT'; }`;
// BENCH_CHROMIUM_ARGS: further Chromium switches, e.g. to see what a hidden window changes.
const h = await setUp('ocr-bench.mjs', { env: { WXT_E2E_VOICES: '1', WXT_E2E_ALL_SITES: '1' }, launch: { args: (process.env.BENCH_CHROMIUM_ARGS ?? '').split(' ').filter(Boolean), ...(/--video\s+(youtube|bilibili)/.test(process.argv.join(' ')) && { prefs: { 'network.proxy.type': 2, 'network.proxy.autoconfig_url': `data:application/x-ns-proxy-autoconfig,${encodeURIComponent(PAC)}` } }) } });
const { b, site } = h;
/** Chromium: the DevTools session that keeps advert hosts from loading (kept open while it should). */
let adBlock;
const chromium = h.browserName === 'chromium';

// ------------------------------------------------------------------ text helpers
const squash = (s) => s.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
function editDistance(a, b) {
  const x = [...a]; const y = [...b];
  if (!x.length) return y.length; if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length];
}
const similarity = (a, b) => { const x = squash(a); const y = squash(b); if (x === y) return 1; const n = Math.max([...x].length, [...y].length); return n ? 1 - editDistance(x, y) / n : 1; };
const cer = (shown, truth) => editDistance(squash(shown), squash(truth)) / Math.max(1, [...squash(truth)].length);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const ms = (s) => `${Math.round(s * 1000)} ms`;

// ------------------------------------------------------------------ the fixture
// [start s, duration s, text, effect]. Fast speech: most lines follow the last with no gap.
const FIXTURE = [
  [1.0, 2.2, '你今天怎么来得这么早？'],
  [3.2, 1.6, '别担心，一切都会好起来的。'],
  [4.8, 0.4, '真的吗？'],
  [5.2, 1.4, '我们明天一起去看电影吧。'],
  [6.9, 0.5, '好啊！'],
  [7.4, 1.8, '这个问题我们已经讨论过很多次了。', 'fade'],
  [9.5, 0.6, '我们明天'],
  [10.1, 0.6, '我们明天一起去'],
  [10.7, 1.6, '我们明天一起去看电影吧'],
  [12.6, 2.4, '他做事总是马马虎虎的。\\N我今天不想去上班。'],
  [15.0, 0.45, '什么？'],
  [15.45, 1.2, '你再说一遍。'],
  [16.65, 1.0, '我说我饿了。', 'fade'],
  [17.65, 2.0, '那我们先去吃饭，然后再回家。'],
  [19.9, 0.4, '对。'],
  [20.3, 1.5, '其实我早就知道了。'],
  [21.8, 1.1, '你怎么不早点告诉我？'],
  [22.9, 0.6, '我忘了。'],
  [23.8, 2.0, '下次一定要记得提醒我。', 'fade'],
  [25.8, 0.5, '没问题。'],
  [26.3, 1.7, '时间不早了，我们走吧。'],
  [28.3, 0.8, '等一下'],
  [29.1, 0.8, '等一下，我的手机呢？'],
  [29.9, 1.6, '在你的口袋里。'],
  [31.8, 2.2, '谢谢你今天陪我聊天。\\N明天见。'],
  [34.0, 0.4, '再见！'],
  [34.6, 2.6, '路上小心，到家给我发个消息。'],
];
const FIXTURE_SECONDS = 38;

function makeFixture() {
  const fontFile = (() => { try { return execFileSync('fc-match', ['-f', '%{file}', 'Noto Sans CJK SC'], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
  if (!/NotoSansCJK/i.test(fontFile)) { console.error(`Noto Sans CJK is needed to draw the lines (fc-match gave "${fontFile}")`); process.exit(2); }
  const dir = path.join(site.dir, 'cdn');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;
  const ass = `[Script Info]\nScriptType: v4.00+\nPlayResX: 960\nPlayResY: 540\n\n[V4+ Styles]\n`
    + 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n'
    + 'Style: Default,Noto Sans CJK SC,34,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2.2,0,2,20,20,28,1\n\n[Events]\n'
    + 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
    + FIXTURE.map(([s, d, text, fx]) => `Dialogue: 0,${stamp(s)},${stamp(s + d)},Default,,0,0,0,,${fx === 'fade' ? '{\\fad(200,150)}' : ''}${text}`).join('\n') + '\n';
  const sub = path.join(dir, 'bench.ass');
  fs.writeFileSync(sub, ass);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `gradients=s=960x540:r=30:speed=0.015:c0=0x2a4a6a:c1=0xc08a5a:c2=0x30502a:c3=0x9070a0:d=${FIXTURE_SECONDS}`,
    '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=mono:d=${FIXTURE_SECONDS}`,
    '-vf', `noise=alls=12:allf=t,subtitles=${sub}:fontsdir=${path.dirname(fontFile)}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', path.join(dir, 'bench.mp4')]);
  // No `controls`: in the hidden test window Chromium's own controls hold the page to one frame a
  // second (requestVideoFrameCallback and animation frames alike; tested, Chromium 159 on Hyprland).
  // The sites measured draw their own controls.
  fs.writeFileSync(path.join(site.dir, 'ocr-bench.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Burned-in benchmark</title></head><body style="margin:0;background:#111"><video src="/cdn/bench.mp4" muted playsinline width="960" height="540"></video></body></html>');
  return FIXTURE.map(([start, d, text]) => ({ start, end: start + d, text: text.replace(/\\N/g, '\n') }));
}

// ------------------------------------------------------------------ page-side helpers
// Page-side functions find the video the site plays themselves (YouTube: the main one, not an
// advert's; elsewhere the biggest): sites like YouTube forbid eval, so no shared helper is passed in.

/** Page-side: records every change of the overlay's line with the video's time (MutationObserver). */
const RECORD = () => {
  const v = (document.querySelector('#movie_player video.html5-main-video') ?? [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]);
  const rec = (window.__benchRec = { events: [], started: performance.now() });
  let last = null;
  const look = () => {
    const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
    const el = r?.querySelector('.line');
    let text = '';
    if (el && !el.hidden) { const c = el.cloneNode(true); c.querySelectorAll('rt').forEach((x) => x.remove()); text = c.textContent.trim(); }
    if (text !== last) { last = text; rec.events.push({ wall: performance.now(), t: v.currentTime, text }); }
  };
  const attach = () => {
    const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
    if (!r) { setTimeout(attach, 100); return; }
    rec.observer?.disconnect();
    rec.observer = new MutationObserver(look);
    rec.observer.observe(r, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
    look();
  };
  attach();
  // How many frames the page itself is told of (requestVideoFrameCallback), to compare with mitaii's count.
  rec.frames = { n: 0, last: -1 };
  if (v.requestVideoFrameCallback) { const on = (_n, m) => { rec.frames.n++; rec.frames.last = m.mediaTime; if (!rec.stop) v.requestVideoFrameCallback(on); }; v.requestVideoFrameCallback(on); }
  return 1;
};
const PAGE_FRAMES = () => { const r = window.__benchRec; if (r) r.stop = true; return r?.frames ?? null; };
const TAKE_RECORD = () => { const r = window.__benchRec; r?.observer?.disconnect(); return r?.events ?? []; };

/** Page-side: the video's state, and YouTube's advert (skipped when it can be). */
const VIDEO_STATE = () => {
  document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button-modern')?.click();
  const v = (document.querySelector('#movie_player video.html5-main-video') ?? [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]);
  const q = v?.getVideoPlaybackQuality?.();
  return { t: v?.currentTime ?? 0, paused: v?.paused ?? true, ad: !!document.querySelector('#movie_player.ad-showing'), w: v?.videoWidth ?? 0, h: v?.videoHeight ?? 0, rs: v?.readyState ?? 0, dropped: q?.droppedVideoFrames ?? null, frames: q?.totalVideoFrames ?? null, duration: v?.duration ?? 0, vis: document.visibilityState, focus: document.hasFocus() };
};

const SEEK_PLAY = async ([at, rate]) => {
  const v = (document.querySelector('#movie_player video.html5-main-video') ?? [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]);
  v.muted = true;
  v.playbackRate = rate;
  if (Math.abs(v.currentTime - at) > 0.05) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = at; setTimeout(done, 4000); });
  await v.play().catch(() => {});
  return v.paused ? 'paused' : 'playing';
};
const PAUSE = () => { (document.querySelector('#movie_player video.html5-main-video') ?? [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0])?.pause(); return 1; };

/**
 * Page-side reference observer: a text mask of the bottom 40 % of every presented frame (scaled to
 * 480 px): bright pixels with a much darker pixel within 2 px, as burned-in letters are drawn. Each
 * departure from the settled mask starts a stretch at that frame's media time; once two frames in a
 * row agree, the stretch is settled and photographed (JPEG, ≤960 px). A settled stretch is
 * photographed again every second, in case the mask missed a change.
 */
const OBSERVE = () => {
  const v = (document.querySelector('#movie_player video.html5-main-video') ?? [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]);
  const W = 480; const BIG = 960;
  const small = document.createElement('canvas'); const sc = small.getContext('2d', { willReadFrequently: true });
  const big = document.createElement('canvas'); const bc = big.getContext('2d');
  const obs = (window.__benchObs = { segs: [], frames: 0, stop: false, rvfc: typeof v.requestVideoFrameCallback === 'function', ms: 0 });
  let settled = null; let prev = null; let departAt = null; let agree = 0; let lastShot = -1;
  const maskOf = () => {
    const vw = v.videoWidth; const vh = v.videoHeight; if (!vw || !vh) return null;
    const sy = Math.floor(vh * 0.6); const sh = vh - sy; const hgt = Math.max(1, Math.round((sh * W) / vw));
    if (small.width !== W) small.width = W; if (small.height !== hgt) small.height = hgt;
    sc.drawImage(v, 0, sy, vw, sh, 0, 0, W, hgt);
    const d = sc.getImageData(0, 0, W, hgt).data;
    const y = new Uint8Array(W * hgt);
    for (let i = 0, p = 0; i < y.length; i++, p += 4) y[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
    const rmin = new Uint8Array(y.length);
    for (let r = 0; r < hgt; r++) for (let x = 0; x < W; x++) { let m = 255; for (let k = Math.max(0, x - 2); k <= Math.min(W - 1, x + 2); k++) m = Math.min(m, y[r * W + k]); rmin[r * W + x] = m; }
    const bits = new Uint8Array(y.length); let count = 0;
    for (let r = 0; r < hgt; r++) for (let x = 0; x < W; x++) {
      const i = r * W + x; if (y[i] < 170) continue;
      let m = 255; for (let k = Math.max(0, r - 2); k <= Math.min(hgt - 1, r + 2); k++) m = Math.min(m, rmin[k * W + x]);
      if (y[i] - m >= 90) { bits[i] = 1; count++; }
    }
    return { bits, count, w: W, h: hgt, sy, sh };
  };
  const dist = (a, b) => {
    if (!a || !b || a.w !== b.w || a.h !== b.h) return 1;
    const tot = a.count + b.count; if (!tot) return 0;
    const miss = (p, q) => { let n = 0; for (let r = 0; r < p.h; r++) for (let x = 0; x < p.w; x++) { const i = r * p.w + x; if (!p.bits[i] || q.bits[i]) continue; let f = false; for (let dy = -1; dy <= 1 && !f; dy++) { const yy = r + dy; if (yy < 0 || yy >= p.h) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx >= 0 && xx < p.w && q.bits[yy * p.w + xx]) { f = true; break; } } } if (!f) n++; } return n; };
    return (miss(a, b) + miss(b, a)) / tot;
  };
  const empty = (m) => m.count < 0.002 * m.w * m.h;
  const shoot = () => {
    const vw = v.videoWidth; const vh = v.videoHeight; const sy = Math.floor(vh * 0.6); const sh = vh - sy;
    const w = Math.min(BIG, vw); const hh = Math.round((sh * w) / vw);
    big.width = w; big.height = hh; bc.drawImage(v, 0, sy, vw, sh, 0, 0, w, hh);
    return big.toDataURL('image/jpeg', 0.95);
  };
  const frame = (t) => {
    const t0 = performance.now();
    if (document.querySelector('#movie_player.ad-showing')) return; // an advert's frames are not the video's
    const m = maskOf(); if (!m) return;
    obs.frames++;
    const far = settled === null ? 1 : (empty(m) && empty(settled.mask) ? 0 : empty(m) !== empty(settled.mask) ? 1 : dist(settled.mask, m));
    if (far > 0.3 && departAt === null) departAt = t;
    const still = prev && (empty(m) && empty(prev) ? true : dist(prev, m) < 0.12);
    agree = still ? agree + 1 : 0;
    if (departAt !== null && agree >= 1) {
      settled = { mask: m, start: departAt };
      obs.segs.push({ start: departAt, settledAt: t, empty: empty(m), shot: empty(m) ? null : shoot() });
      departAt = null; lastShot = t;
    } else if (departAt === null && settled && !empty(settled.mask) && t - lastShot >= 1) {
      obs.segs.push({ start: t, settledAt: t, empty: false, shot: shoot(), recheck: true });
      lastShot = t;
    }
    prev = m;
    obs.ms += performance.now() - t0;
  };
  if (obs.rvfc) {
    // Asked again when callbacks stop while playing: YouTube swaps the stream after a mid-roll advert.
    let handle = 0; let lastCall = performance.now();
    const on = (_now, meta) => { if (obs.stop) return; lastCall = performance.now(); handle = v.requestVideoFrameCallback(on); frame(meta.mediaTime); };
    handle = v.requestVideoFrameCallback(on);
    const watch = setInterval(() => {
      if (obs.stop) { clearInterval(watch); return; }
      if (!v.paused && performance.now() - lastCall > 500) { v.cancelVideoFrameCallback(handle); lastCall = performance.now(); handle = v.requestVideoFrameCallback(on); }
    }, 250);
  } else {
    let lastT = -1;
    const on = () => { if (obs.stop) return; if (!v.paused && v.currentTime !== lastT) { lastT = v.currentTime; frame(lastT); } requestAnimationFrame(on); };
    requestAnimationFrame(on);
  }
  return obs.rvfc ? 'requestVideoFrameCallback' : 'animation frames';
};
const TAKE_OBS = () => { const o = window.__benchObs; if (!o) return null; o.stop = true; return { segs: o.segs, frames: o.frames, ms: o.ms, rvfc: o.rvfc }; };

// ------------------------------------------------------------------ CPU from /proc
function browserProcs() {
  const procs = [];
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim();
      const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const fields = st.slice(st.lastIndexOf(')') + 2).split(' ');
      procs.push({ pid: Number(pid), ppid: Number(fields[1]), ticks: Number(fields[11]) + Number(fields[12]), cmd });
    } catch { /* gone */ }
  }
  const mark = chromium ? '--remote-debugging-port=9333' : '--start-debugger-server 6080';
  const root = procs.find((p) => !/^(\S*\/)?(sh|timeout|flock)\s/.test(p.cmd) && p.cmd.includes(mark));
  if (!root) return [];
  const tree = [root];
  for (let i = 0; i < tree.length; i++) for (const p of procs) if (p.ppid === tree[i].pid) tree.push(p);
  return tree;
}
function cpuMeter() {
  const before = new Map(browserProcs().map((p) => [p.pid, p.ticks]));
  const started = Date.now();
  return () => {
    let total = 0;
    for (const p of browserProcs()) total += p.ticks - (before.get(p.pid) ?? 0);
    return total / 100 / ((Date.now() - started) / 1000);
  };
}

// ------------------------------------------------------------------ scoring
/** Lines shown, as intervals of video time, from the recorded changes. */
function intervals(events, endT) {
  const out = [];
  events.forEach((e, i) => { if (e.text) out.push({ text: e.text, from: e.t, to: events[i + 1]?.t ?? endT, wall: e.wall }); });
  return out;
}

function score(truth, events, from, to) {
  const shown = intervals(events, to);
  // A line already on screen when the stretch starts cannot be dated: left out.
  const lines = truth.filter((r) => r.start > from + 0.05 && r.start < to - 0.5);
  const rows = lines.map((r) => {
    const match = shown.filter((s) => similarity(s.text, r.text) >= 0.7 && s.to > r.start - 0.3 && s.from < r.end + 1.5);
    if (!match.length) return { ...r, missed: true };
    const first = match[0];
    // Pieces of this line shown while it was on screen, with something else (or nothing) between them.
    let pieces = 0; let lastTo = -Infinity;
    for (const s of match) { if (s.from > lastTo + 0.05) pieces++; lastTo = s.to; }
    return { ...r, shownAt: first.from, delay: first.from - r.start, firstText: first.text, exact: squash(first.text) === squash(r.text), cer: cer(first.text, r.text), finalExact: match.some((s) => squash(s.text) === squash(r.text)), pieces };
  });
  const garbled = shown.filter((s) => s.to - s.from > 0.08 && !truth.some((r) => similarity(s.text, r.text) >= 0.5));
  const got = rows.filter((r) => !r.missed);
  const delays = got.map((r) => r.delay);
  return {
    lines: rows.length,
    missed: rows.filter((r) => r.missed).map((r) => `${r.start.toFixed(2)} ${r.text}`),
    exactFirst: got.filter((r) => r.exact).length,
    exactEver: got.filter((r) => r.finalExact).length,
    meanCer: got.length ? got.reduce((s, r) => s + r.cer, 0) / got.length : NaN,
    delay: { min: Math.min(...delays), median: median(delays), p90: quantile(delays, 0.9), max: Math.max(...delays) },
    flicker: got.filter((r) => r.pieces > 1).map((r) => `${r.start.toFixed(2)} ${r.text} ×${r.pieces}`),
    garbled: garbled.map((s) => `${s.from.toFixed(2)} ${s.text}`),
    rows,
  };
}

// ------------------------------------------------------------------ the run
const statusOf = (lang) => h.message({ type: 'ocr:status', lang });
const setOcr = (patch) => h.inExtension(async (p) => { const api = globalThis.browser ?? chrome; const { ocr } = await api.storage.local.get('ocr'); await api.storage.local.set({ ocr: { auto: true, band: 'auto', ...ocr, ...p } }); return 1; }, patch);
const setTarget = (lang) => h.inExtension(async (l) => { const api = globalThis.browser ?? chrome; const { settings } = await api.storage.local.get('settings'); await api.storage.local.set({ settings: { ...settings, targetLang: l } }); return 1; }, lang);

/** The session's state in the tab whose address contains `part` (from the background helper page). */
const sessionState = (part) => h.inExtension(async (p) => {
  const api = globalThis.browser ?? chrome;
  const tab = (await api.tabs.query({})).find((t) => t.url?.includes(p));
  if (!tab) return { error: 'no tab' };
  const reply = await api.tabs.sendMessage(tab.id, { type: 'session:state' }).catch((e) => ({ ok: false, error: String(e) }));
  return { tabId: tab.id, value: reply?.value, error: reply?.error };
}, part);

async function choosePicture(part) {
  const st = await h.until(async () => {
    const s = await sessionState(part);
    const picture = s.value?.sources?.find((x) => x.origin === 'picture');
    return picture ? { ...s, picture } : { error: JSON.stringify(s).slice(0, 300) };
  }, 'no “Read from the picture” track in the session', 40);
  if (st.value.subtitles !== st.picture.id) await h.inExtension(async ([tabId, id]) => (globalThis.browser ?? chrome).tabs.sendMessage(tabId, { type: 'session:select', role: 'subtitles', id }), [st.tabId, st.picture.id]);
  return st.picture;
}

/**
 * Makes the video's tab the one shown: closing the welcome tab can leave the helper tab in front,
 * and a tab in the background is told of about one frame a second.
 */
async function front(part) {
  await h.inExtension(async (p) => {
    const api = globalThis.browser ?? chrome;
    const tab = (await api.tabs.query({})).find((t) => t.url?.includes(p));
    if (tab) await api.tabs.update(tab.id, { active: true });
    return 1;
  }, part);
}

/** Waits until the main video plays its own content (no advert) and has a picture. */
async function videoReady(part) {
  await front(part);
  return h.until(async () => {
    const s = await h.evaluate(part, VIDEO_STATE);
    if (s.ad) {
      // An advert: muted, played, and skipped where it offers that.
      await h.evaluate(part, async () => {
        const v = (document.querySelector('#movie_player video.html5-main-video') ?? [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]);
        v.muted = true;
        await v.play().catch(() => {});
        document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button, button[id^="skip-button"]')?.click();
        return 1;
      });
      return { error: 'advert' };
    }
    return s.w && s.rs >= 2 ? s : { error: JSON.stringify(s) };
  }, 'the video did not start', 300);
}

/** Plays [from, to] and waits for the video to get there (adverts and stalls allowed for). */
async function playThrough(part, from, to) {
  await h.evaluate(part, SEEK_PLAY, [from, RATE]);
  const deadline = Date.now() + ((to - from) / RATE + 60) * 1000;
  let s;
  let reached = from;
  let ads = 0;
  while (Date.now() < deadline) {
    await sleep(500);
    s = await h.evaluate(part, VIDEO_STATE).catch(() => null);
    if (!s) continue;
    if (s.ad) ads += 0.5;
    else reached = Math.max(reached, s.t);
    if (s.t >= to) break;
    if (s.paused && !s.ad) await h.evaluate(part, async () => { await (document.querySelector('#movie_player video.html5-main-video') ?? [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]).play().catch(() => {}); return 1; });
  }
  await h.evaluate(part, PAUSE);
  if (ads) h.note(`an advert showed for about ${ads} s while playing`);
  if (reached < to - 1) h.note(`the video only got to ${reached.toFixed(1)} s of ${to} s: lines after that are left out`);
  return s && { ...s, reached: Math.min(to, reached) };
}

/** The reference of a real video, from the observer pass (kept in target/ocr-bench/). */
/**
 * A reference line as text of the video's language: for Chinese, the rows with a Chinese character
 * (the detector also reads bits of a drawn picture as "TH", "MC", "•1"); rows of a line kept, joined.
 */
function inLanguage(lines, lang) {
  if (lang !== 'zh') return lines;
  const out = [];
  for (const l of lines) {
    const text = l.text.split('\n').filter((row) => /\p{Script=Han}/u.test(row)).join('\n');
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && similarity(last.text, text) >= 0.8 && l.start - last.end < 0.2) { last.end = l.end; continue; }
    out.push({ ...l, text });
  }
  return out;
}

async function reference(part, key, lang, from, to) {
  const file = path.join(OUT, `ref-${key}-${from}-${to}.json`);
  if (fs.existsSync(file) && !args.includes('--fresh')) {
    h.note(`reference from ${path.relative(process.cwd(), file)}`);
    const ref = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...ref, lines: inLanguage(ref.lines, lang) };
  }
  const how = await h.evaluate(part, OBSERVE);
  const played = await playThrough(part, from, to);
  const obs = await h.evaluate(part, TAKE_OBS);
  h.note(`reference pass: ${obs.frames} frames looked at (${how}), ${obs.segs.length} stretches, ${(obs.ms / Math.max(1, obs.frames)).toFixed(1)} ms a frame`);
  // Read every photo on its own; centred lines only. The photos are kept next to the reference
  // (JPEG, the bottom 40 % at 960 px wide), to try changes to the reader on real frames offline.
  const shots = path.join(OUT, `shots-${key}-${from}-${to}`);
  fs.mkdirSync(shots, { recursive: true });
  const segs = [];
  for (const [i, s] of obs.segs.entries()) {
    let text = '';
    if (s.shot) {
      fs.writeFileSync(path.join(shots, `${String(i).padStart(4, '0')}-${s.start.toFixed(3)}.jpg`), Buffer.from(s.shot.slice(s.shot.indexOf(',') + 1), 'base64'));
      const read = await h.message({ type: 'ocr:read', lang, image: s.shot });
      const width = await h.evaluate(part, () => Math.min(960, (document.querySelector('#movie_player video.html5-main-video') ?? [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]).videoWidth));
      text = read.lines.filter((l) => Math.abs(l.box.x + l.box.width / 2 - width / 2) < 0.25 * width && l.score >= 0.6).map((l) => l.text).join('\n');
    }
    segs.push({ start: s.start, text, recheck: !!s.recheck, ...(s.shot ? { file: `${String(i).padStart(4, '0')}-${s.start.toFixed(3)}.jpg` } : {}) });
  }
  fs.writeFileSync(path.join(shots, 'index.json'), JSON.stringify(segs, null, 1));
  // Consecutive stretches with the same text are one line; an empty stretch ends it.
  const lines = [];
  let open = null;
  for (const s of segs) {
    if (open && s.text && similarity(s.text, open.text) >= 0.8) continue;
    if (s.recheck && open && !s.text) continue; // a recheck that read nothing: keep the line
    if (open) { open.end = s.start; lines.push(open); open = null; }
    if (s.text) open = { start: s.start, text: s.text, coarse: s.recheck };
  }
  if (open) { open.end = played?.reached ?? to; lines.push(open); }
  // An advert that got through runs on its own clock: time going backwards ends the reference.
  const back = lines.findIndex((l, i) => i > 0 && l.start < lines[i - 1].start - 0.5);
  if (back > 0) h.note(`the video's time went back at line ${back} (an advert?): the reference ends there`);
  const kept = back > 0 ? lines.slice(0, back) : lines;
  const reached = back > 0 ? kept[kept.length - 1].end : Math.min(to, played?.reached ?? to);
  const out = { key, from, to, reached, made: new Date().toISOString(), browser: b.version, lines: kept };
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  out.lines = inLanguage(out.lines, lang);
  h.note(`reference: ${out.lines.length} lines to ${reached.toFixed(1)} s (${out.lines.filter((l) => l.coarse).length} found only by the second-by-second check), kept in ${path.relative(process.cwd(), file)}`);
  return out;
}

/** The measured pass: reading chosen, overlay recorded. */
/**
 * Chromium: the reader's own log, from the content script's world (W38 builds): each read's lines as
 * read with their boxes, the text kept, and the timeline's segments. Firefox: not reachable this way.
 */
async function readerInside(part) {
  if (!b.browser) return null;
  try {
    const page = (await b.browser.pages()).find((p) => p.url().includes(part));
    const cdp = await page.createCDPSession();
    const contexts = [];
    cdp.on('Runtime.executionContextCreated', (e) => contexts.push(e.context));
    await cdp.send('Runtime.enable');
    await sleep(300);
    const expression = `(() => { const r = globalThis.__mitaiiPictureReading; if (!r) return null; return { log: r.readLog ?? [], segments: (r.run?.timeline.all() ?? []).map((s) => ({ ...s })), kept: r.kept ?? [], covered: r.covered ?? [] }; })()`;
    for (const c of contexts.filter((x) => x.auxData?.type === 'isolated')) {
      const r = await cdp.send('Runtime.evaluate', { contextId: c.id, expression, returnByValue: true }).catch(() => null);
      if (r?.result?.value) { await cdp.detach().catch(() => {}); return r.result.value; }
    }
    await cdp.detach().catch(() => {});
  } catch (error) {
    h.note(`(the reader's log could not be read: ${error.message})`);
  }
  return null;
}

async function measure(part, truth, lang, from, to) {
  const before = await statusOf(lang);
  await h.evaluate(part, RECORD);
  const q0 = await h.evaluate(part, VIDEO_STATE);
  h.note(`the video's page is ${q0.vis}${q0.focus ? ' and has focus' : ', without focus'}`);
  const meter = cpuMeter();
  const s = await playThrough(part, from, to);
  const cpu = meter();
  const events = await h.evaluate(part, TAKE_RECORD);
  const inside = await readerInside(part);
  const pageFrames = await h.evaluate(part, PAGE_FRAMES);
  const after = await statusOf(lang);
  const result = score(truth, events, from, s?.reached < to - 1 ? s.reached : to);
  result.cpu = cpu;
  result.dropped = s?.dropped != null && q0.dropped != null ? `${s.dropped - q0.dropped}/${s.frames - q0.frames}` : 'n/a';
  result.reads = after.reads.count - before.reads.count;
  if (result.reads < 0) h.note('the background restarted during the pass: its counts and trace start again from there');
  result.readMs = (after.reads.ms - before.reads.ms) / Math.max(1, result.reads);
  result.failed = after.reads.failed - before.reads.failed;
  result.boxes = (after.reads.boxes ?? 0) - (before.reads.boxes ?? 0);
  result.trip = ((after.reads.trip ?? 0) - (before.reads.trip ?? 0)) / Math.max(1, result.reads);
  // Each read as the page and the background saw it (W38 builds; older ones have none).
  result.trace = ((await h.message({ type: 'ocr:trace' }).catch(() => [])) ?? []).filter((x) => x.start >= from - 1 && x.start <= to + 1);
  result.events = events;
  result.pageFrames = pageFrames;
  if (inside) result.inside = inside;
  return result;
}

function report(name, r, base) {
  const d = r.delay;
  h.say(name, `${r.lines - r.missed.length}/${r.lines} lines shown, ${r.exactFirst} exact at once (${r.exactEver} exact in the end), CER ${(r.meanCer * 100).toFixed(1)} %; shown ${ms(d.min)}–${ms(d.max)} after they appear (median ${ms(d.median)}, 90 % within ${ms(d.p90)})`);
  h.note(`missed ${r.missed.length}${r.missed.length ? `: ${r.missed.slice(0, 8).join(' · ')}` : ''}`);
  h.note(`flicker (shown, gone, shown again) ${r.flicker.length}${r.flicker.length ? `: ${r.flicker.slice(0, 6).join(' · ')}` : ''}; garbled ${r.garbled.length}${r.garbled.length ? `: ${r.garbled.slice(0, 6).join(' · ')}` : ''}`);
  h.note(`CPU ${(r.cpu * 100).toFixed(0)} % of one core${base != null ? ` (without reading ${(base * 100).toFixed(0)} %)` : ''}; dropped frames ${r.dropped}; ${r.reads} bands read, ${Math.round(r.readMs)} ms each in the recogniser${r.failed ? `, ${r.failed} failed` : ''}`);
  if (r.trace?.length) {
    const t = r.trace.filter((x) => !x.recheck);
    const avg = (f) => Math.round(t.reduce((s, x) => s + f(x), 0) / Math.max(1, t.length));
    const last = r.trace[r.trace.length - 1];
    h.note(`reads: ${r.boxes} of ${r.reads} without the detector; round trip ${Math.round(r.trip)} ms; per new line: change→sent ${avg((x) => (x.sent - x.start) * 1000)} ms (settle ${avg((x) => (x.time - x.start) * 1000)} ms), recogniser ${avg((x) => x.ms)} ms, trip ${avg((x) => x.trip)} ms; rechecks ${r.trace.length - t.length}`);
    h.note(`page: ${last.samples} frames looked at, ${(last.pageMs / Math.max(1, last.samples)).toFixed(1)} ms each${last.grabMs != null ? ` (${(last.grabMs / Math.max(1, last.samples)).toFixed(1)} ms drawing)` : ''} (the page was told of ${r.pageFrames?.n ?? '?'} frames); ${last.dropped} reads dropped, ${last.reused} not needed${last.via ? `; frames handed on by ${Object.entries(last.via).map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}`);
  }
  for (const row of r.rows.filter((x) => !x.missed && (!x.exact || x.delay > 0.4))) h.note(`  ${row.start.toFixed(2)} “${row.text.replace(/\n/g, '⏎')}” → “${row.firstText.replace(/\n/g, '⏎')}” after ${ms(row.delay)}`);
}

try {
  const origin = await h.extensionOrigin();
  // The driver's tab can be the welcome page itself: leave it first, then close any welcome left.
  await h.open(`${origin}/options.html#picture`);
  await h.closeWelcome();
  const lang = 'zh';
  await setTarget(lang);
  if (!(await statusOf(lang)).installed) {
    h.step = 'download';
    await h.message({ type: 'ocr:install' });
    await h.until(async () => ((await statusOf(lang)).installed ? true : { error: 'not yet' }), 'the text reader did not download', 240);
  }
  // Off for the reference and baseline passes: nothing reads the picture then.
  await setOcr({ enabled: false });
  await h.inExtension(async (on) => { const api = globalThis.browser ?? chrome; await api.storage.local.set({ ocrAhead: { enabled: on, onBattery: true } }); return 1; }, AHEAD);
  h.note(`reading ahead of playback (W39): ${AHEAD ? 'on' : 'off'}`);

  let part; let truth; let from; let to; let url;
  if (VIDEO === 'fixture') {
    truth = makeFixture();
    from = 0; to = Number(flag('seconds', FIXTURE_SECONDS - 0.5));
    part = 'ocr-bench.html'; url = `${site.origin}/${part}`;
  } else if (VIDEO === 'youtube') {
    from = Number(flag('from', '0')); to = from + Number(flag('seconds', '180'));
    part = 'youtube.com/watch'; url = 'https://www.youtube.com/watch?v=p8_ZVtJtilQ';
    // The consent cookie skips YouTube's "Before you continue" page (as run.mjs).
    await b.goto('https://www.youtube.com/robots.txt');
    if (b.browser) {
      const page = (await b.browser.pages()).find((p) => p.url().includes('youtube.com'));
      adBlock = await page.createCDPSession();
      await adBlock.send('Network.enable');
      await adBlock.send('Network.setBlockedURLs', { urls: AD_URLS }).catch(() => adBlock.send('Network.setBlockedURLs', { urlPatterns: AD_URLS.map((urlPattern) => ({ urlPattern, block: true })) }));
    }
    await sleep(2500);
    await b.evaluate('youtube.com', () => { document.cookie = 'SOCS=CAISEwgDEgk2NzM5OTg2ODUaAmVuIAEaBgiA_LyaBg; domain=.youtube.com; path=/; secure; max-age=31536000'; return 1; });
  } else {
    from = Number(flag('from', '60')); to = from + Number(flag('seconds', '180'));
    part = 'bilibili.com'; url = `https://www.bilibili.com/bangumi/play/${flag('episode', 'ep32374')}`;
  }
  const key = VIDEO === 'bilibili' ? `bilibili-${flag('episode', 'ep32374')}` : VIDEO;

  // ---- reference (real videos) and baseline: reading off
  h.step = 'reference';
  await h.open(url);
  const ready = await videoReady(part);
  h.note(`video ${ready.w}×${ready.h}, ${Math.round(ready.duration)} s`);
  if (to > ready.duration - 1) to = Math.floor(ready.duration - 1);
  if (VIDEO !== 'fixture') {
    const ref = await reference(part, key, lang, from, to);
    truth = ref.lines;
    // Measure only as far as the reference got (an advert can cut a pass short).
    if (ref.reached != null && ref.reached < to - 1) { to = Math.floor(ref.reached); h.note(`the reference reaches ${ref.reached.toFixed(1)} s: measuring to ${to} s`); }
  }
  let base;
  if (args.includes('--baseline')) {
    h.step = 'baseline';
    await h.evaluate(part, RECORD);
    const meter = cpuMeter();
    await playThrough(part, from, Math.min(to, from + 30));
    base = meter();
    const told = await h.evaluate(part, PAGE_FRAMES);
    h.say('baseline', `30 s of playback without reading: ${(base * 100).toFixed(0)} % of one core; the page was told of ${told?.n ?? '?'} frames`);
  }

  // ---- the measured pass
  h.step = 'measure';
  await setOcr({ enabled: true, auto: true });
  // A fresh start: nothing kept from an earlier pass.
  await h.message({ type: 'ocr:clearReadings' });
  // The recogniser loads with its first band (a second or two, once per browser session): loaded
  // before the clock starts, as a learner's second line finds it. The first line's wait is said apart.
  const warm = Date.now();
  await h.message({ type: 'ocr:read', lang, image: await h.inExtension(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 48; return c.toDataURL('image/png'); }) });
  h.note(`recogniser loaded in ${Date.now() - warm} ms`);
  await h.open(url);
  // Chromium: what mitaii says in the page's console (errors and warnings), shown after the run.
  const said = [];
  if (b.browser) {
    const page = (await b.browser.pages()).find((p) => p.url().includes(part));
    page?.on('console', (m) => { if (['error', 'warning', 'warn'].includes(m.type()) && /mitaii/i.test(m.text()) && said.length < 20) said.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
    page?.on('pageerror', (e) => { if (said.length < 20) said.push(`page error: ${String(e.message ?? e).slice(0, 300)}`); });
  }
  await videoReady(part);
  await h.evaluate(part, PAUSE);
  await choosePicture(part);
  await sleep(500);
  const result = await measure(part, truth, lang, from, to);
  report(`${VIDEO} (${LABEL})`, result, base);
  for (const line of said) h.note(`console ${line}`);
  const file = path.join(OUT, `${h.browserName}-${key}-${LABEL}.json`);
  fs.writeFileSync(file, JSON.stringify({ browser: b.version, video: VIDEO, label: LABEL, from, to, rate: RATE, ahead: AHEAD, base, ...result }, null, 1));
  h.note(`results in ${path.relative(process.cwd(), file)}`);
  assert.ok(result.lines > 0, 'the truth has no lines');
  console.log(`\nBenchmark done in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
