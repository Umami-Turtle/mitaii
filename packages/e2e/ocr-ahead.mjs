// End-to-end check of reading burned-in subtitles ahead of playback (W39, SUB-44), in a real browser.
//
// A 26 s video with fast Chinese speech is made with ffmpeg and libass: 16 lines of 1.0–1.6 s, some
// back to back, burned in white with a black outline over a moving, grainy picture. Then:
//
// - setup: the text reader is downloaded by message; Chinese is the target; reading is on.
// - local: the video on a plain page (`<video src>`, the generic adapter). Reading starts by itself;
//   the hidden copy of the file (path `copy`) reads the whole video while it is paused at the start.
//   Then it plays from 0: each line must show in the overlay within 0.3 s of appearing in the
//   picture, every line exactly, and the live reader must read (almost) nothing.
// - compare: the same with reading ahead turned off in its setting (what live reading alone gives on
//   fast speech), after forgetting what was read. Reported, not asserted.
// - player: the same file dropped into the player page (an extension page; a copy of its blob).
// - youtube (only with `--only youtube`, needs the network): the owner's test video, a Chinese talk
//   show with burned-in subtitles. "Read from the picture" is chosen; the copy is made from YouTube's
//   own stream pieces (path `page`). Reported: how far ahead it read, lines read, CPU, dropped frames.
// - bilibili (only with `--only bilibili`): 罗小黑战记 ep32374, the same way.
// - lag (only with `--only lag`): which frame a detached copy draws at 1–8×, on a timer and inside
//   frame callbacks, against the clock and the callback's time (a video with each frame's number in
//   its picture). Reported, not asserted (docs/burned-in-subtitles.md section 11.4).
//
// The video's tab is brought to the front first: a background tab gets about one frame callback a
// second and slow timers (W38 found the same).
//
//   TMPDIR=… node ocr-ahead.mjs <chromium|firefox> [--only setup,local,compare,player,youtube,bilibili,lag] [--shots dir] [--visible] [--no-build]
//   E2E_DEBUG=1: the copy's decisions, the stretches handed on and the pictures read, the lines shown.
//   E2E_PROBE=1: timer ticks and frame callbacks of a detached copy in the plain and the player page.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setUp, sleep } from './lib/harness.mjs';
import { cpuLine, cpuMeter, memLine } from './ocr-ahead/cpu.mjs';

const wantsReal = process.argv.some((a) => /\b(youtube|bilibili)\b/.test(a));
// Advert hosts kept from loading on the real sites (as ocr-bench.mjs): an advert can last minutes and
// swaps the stream. Chromium blocks them through DevTools; Firefox sends them to a closed port.
const AD_HOSTS = ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'imasdk.googleapis.com'];
const AD_URLS = [...AD_HOSTS.map((x) => `*${x}*`), '*youtube.com/pagead/*', '*youtube.com/api/stats/ads*', '*youtube.com/get_midroll_info*'];
const PAC = `function FindProxyForURL(url, host) { return ${JSON.stringify(AD_HOSTS)}.some(function (d) { return dnsDomainIs(host, d) || host === d; }) ? 'PROXY 127.0.0.1:9' : 'DIRECT'; }`;
const h = await setUp('ocr-ahead.mjs', {
  env: { WXT_E2E_VOICES: '1', ...(wantsReal && { WXT_E2E_ALL_SITES: '1' }) },
  ...(wantsReal && { launch: { prefs: { 'network.proxy.type': 2, 'network.proxy.autoconfig_url': `data:application/x-ns-proxy-autoconfig,${encodeURIComponent(PAC)}` } } }),
});
const { b, site } = h;
const chromium = h.browserName === 'chromium';
if (!h.only) h.only = ['setup', 'local', 'compare', 'player'];
if (!h.only.includes('setup')) h.only.unshift('setup');

// ------------------------------------------------------------------ the fast-speech video
const FAST = [
  ['你今天怎么来得这么早？', 1.0, 1.3], ['我昨天晚上没睡好。', 2.4, 1.1], ['为什么？', 3.6, 1.0], ['楼上一直在装修。', 4.7, 1.4],
  ['那你应该去说一下。', 6.2, 1.2], ['我说过了，没有用。', 7.5, 1.3], ['他们说马上就好。', 8.9, 1.2], ['马上是多久？', 10.2, 1.0],
  ['谁知道呢。', 11.3, 1.0], ['别担心，一切都会好起来的。', 12.5, 1.6], ['我们明天一起去看电影吧。', 14.2, 1.5], ['好啊，看什么？', 15.8, 1.1],
  ['听说新出的那部很好看。', 17.0, 1.5], ['那就这么定了。', 18.6, 1.1], ['几点见面？', 19.8, 1.0], ['晚上七点，老地方。', 20.9, 1.4],
];
const SECONDS = 26;
const cdn = path.join(site.dir, 'cdn');
fs.mkdirSync(cdn, { recursive: true });
const fontFile = (() => { try { return execFileSync('fc-match', ['-f', '%{file}', 'Noto Sans CJK SC'], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
if (!/NotoSansCJK/i.test(fontFile)) { console.error(`Noto Sans CJK is needed to draw the Chinese lines (fc-match gave "${fontFile}")`); process.exit(2); }
const assTime = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;
const ass = `[Script Info]\nScriptType: v4.00+\nPlayResX: 960\nPlayResY: 540\n\n[V4+ Styles]\n`
  + 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n'
  + 'Style: Default,Noto Sans CJK SC,36,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2.5,0,2,20,20,30,1\n\n[Events]\n'
  + 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
  + FAST.map(([text, start, length]) => `Dialogue: 0,${assTime(start)},${assTime(start + length)},Default,,0,0,0,,${text}`).join('\n') + '\n';
fs.writeFileSync(path.join(cdn, 'zh-fast.ass'), ass);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
  '-f', 'lavfi', '-i', `gradients=s=960x540:r=25:speed=0.012:c0=0x2a4a6a:c1=0xb07a4a:c2=0x30502a:c3=0x806090:d=${SECONDS}`,
  '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=mono:d=${SECONDS}`,
  '-vf', `noise=alls=10:allf=t,subtitles=${path.join(cdn, 'zh-fast.ass')}:fontsdir=${path.dirname(fontFile)}`,
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', path.join(cdn, 'zh-fast.mp4')]);
fs.writeFileSync(path.join(site.dir, 'ahead-zh.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Fast burned-in Chinese</title></head><body style="margin:0;background:#111"><video src="/cdn/zh-fast.mp4" muted playsinline width="960" height="540"></video></body></html>');

// For `--only lag`: each frame's number drawn as two flat grey levels (left: n mod 16, right: n / 16),
// within limited-range luma (16–235).
if (process.argv.join(' ').includes('lag')) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=25:d=20',
    '-vf', "geq=lum='if(lt(X,W/2),22+mod(N,16)*13,19+floor(N/16)*6)':cb=128:cr=128",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', '-g', '50', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(cdn, 'lag.mp4')]);
  fs.writeFileSync(path.join(site.dir, 'lag.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Frame lag</title></head><body></body></html>');
}

// ------------------------------------------------------------------ helpers
const squash = (s) => s.normalize('NFKC').replace(/[\s，。？！、,.?!]/g, '');
const OVERLAY = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  const lineEl = r?.querySelector('.line');
  let line = '';
  if (lineEl) { const c = lineEl.cloneNode(true); c.querySelectorAll('rt').forEach((x) => x.remove()); line = c.textContent; }
  const q = v?.getVideoPlaybackQuality?.();
  const s = window.__mitaiiAheadStatus ?? globalThis.__mitaiiAhead?.status;
  return { has: !!r, t: v?.currentTime ?? 0, paused: v?.paused ?? true, line, message: r?.querySelector('.message:not([hidden])')?.textContent ?? '', toast: r?.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '', dropped: q?.droppedVideoFrames ?? null, frames: q?.totalVideoFrames ?? null, ahead: s ? JSON.parse(JSON.stringify(s)) : null };
};
const overlay = (page) => h.evaluate(page, OVERLAY);
const SEEK = async ([s, play]) => {
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  v.muted = true;
  if (!play) v.pause();
  if (Math.abs(v.currentTime - s) > 0.05) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {});
  return v.currentTime;
};
const ocrStatus = () => h.message({ type: 'ocr:status', lang: 'zh' });
const setStore = (key, value) => h.inExtension(async ([k, v]) => { const api = globalThis.browser ?? chrome; const now = (await api.storage.local.get(k))[k]; await api.storage.local.set({ [k]: typeof v === 'object' && !Array.isArray(v) ? { ...now, ...v } : v }); return 1; }, [key, value]);

/**
 * Plays `page` from 0 and records, for each line, when it first showed exactly (video time), polling
 * the overlay every 50 ms.
 */
async function watch(page) {
  const before = await ocrStatus();
  const start = await overlay(page);
  await h.evaluate(page, SEEK, [0, true]);
  const seen = new Map();
  const shown = [];
  let last;
  const deadline = Date.now() + (SECONDS + 10) * 1000;
  while (Date.now() < deadline) {
    const o = await overlay(page).catch(() => null);
    if (o) {
      last = o;
      if (o.line && shown.at(-1)?.line !== o.line) shown.push({ t: Number(o.t.toFixed(2)), line: o.line });
      FAST.forEach(([text], i) => { if (!seen.has(i) && squash(o.line) === squash(text)) seen.set(i, o.t); });
      if (o.t >= SECONDS - 0.5 || (o.paused && o.t > 2)) break;
    }
    await sleep(50);
  }
  const after = await ocrStatus();
  const delays = [...seen].map(([i, t]) => t - FAST[i][1]);
  const reads = after.reads.count - before.reads.count;
  if (process.env.E2E_DEBUG) console.log(`  shown: ${shown.map((x) => `${x.t} ${x.line}`).join(' | ')}`);
  return { seen, shown, delays, reads, dropped: last.dropped - start.dropped, frames: last.frames - start.frames, last };
}
const fmt = (delays) => delays.length ? `${Math.min(...delays).toFixed(2)}–${Math.max(...delays).toFixed(2)} s, median ${[...delays].sort((a, b) => a - b)[Math.floor(delays.length / 2)].toFixed(2)} s` : 'none';

/**
 * Makes the page's tab the one shown (as W38's checks): closing the welcome tab can leave the helper
 * tab in front, and a tab in the background gets about one frame a second and slow timers.
 */
const front = (page) => h.inExtension(async (p) => {
  const api = globalThis.browser ?? chrome;
  const tab = (await api.tabs.query({})).find((t) => t.url?.includes(p));
  if (tab) await api.tabs.update(tab.id, { active: true });
  return Boolean(tab);
}, page);

/**
 * E2E_PROBE: how often a detached copy at 5× gets timer ticks and frame callbacks in this page, idle
 * and while drawing (the figures in docs/burned-in-subtitles.md section 11.4).
 */
const probeCopy = (page) => h.evaluate(page, async () => {
      const main = document.querySelector('video');
      const v = document.createElement('video'); v.muted = true; v.src = main.currentSrc; v.preload = 'auto';
      await new Promise((r) => v.addEventListener('canplay', r, { once: true }));
      v.playbackRate = 5; await v.play();
      const c = document.createElement('canvas'); c.width = 64; c.height = 36; const x = c.getContext('2d', { willReadFrequently: true });
      let drawMs = 0, bare = 0; { const b0 = performance.now(); await new Promise((r) => { const t = () => { bare++; if (performance.now() - b0 > 1000) r(); else setTimeout(t, 20); }; t(); }); }
      let ticks = 0, distinct = new Set(), hashes = new Set(), rvfc = 0; const t0 = performance.now();
      v.requestVideoFrameCallback(function f() { rvfc++; v.requestVideoFrameCallback(f); });
      await new Promise((done) => { const tick = () => { ticks++; distinct.add(v.currentTime.toFixed(2)); const d0 = performance.now(); x.drawImage(v, 0, 0, 64, 36); const d = x.getImageData(0, 0, 64, 36).data; let h = 0; for (let i = 0; i < d.length; i += 7) h = (h * 31 + d[i]) | 0; hashes.add(h); drawMs += performance.now() - d0; if (performance.now() - t0 > 3000) done(); else setTimeout(tick, 20); }; tick(); });
      const r = { bare, drawMs: Math.round(drawMs), ticks, times: distinct.size, pictures: hashes.size, rvfc, at: v.currentTime, hidden: document.hidden, vis: document.visibilityState, mainPaused: main.paused };
      v.pause(); v.removeAttribute('src'); v.load(); return JSON.stringify(r);
    });

/** Waits until reading ahead has read the whole fast video, reporting its path; returns the status. */
async function readAhead(page, path) {
  const started = Date.now();
  const s = await h.until(async () => {
    const o = await overlay(page);
    const a = o.ahead;
    if (a?.path === 'none' && a.why && !/source changed/.test(a.why)) throw new Error(`reading ahead did not start: ${a.why}`);
    if (a?.engine?.decisions && process.env.E2E_DEBUG) console.log(`  ${a.engine.state} at ${a.engine.position?.toFixed(2)} read ${a.seconds.toFixed(1)} s: ${a.engine.decisions.slice(-3).join(' | ')}`);
    return a && a.path === path && a.seconds >= SECONDS - 3 ? a : { error: JSON.stringify({ ahead: a, message: o.message }) };
  }, `the copy did not read the video ahead (path ${path})`, 90);
  return { ...s, wall: (Date.now() - started) / 1000 };
}

try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();

  // ------------------------------------------------------------------ setup
  h.step = 'setup';
  // The welcome tab closing can detach the frame the driver's tab uses (Chromium), and once it is
  // detached every later visit in that tab fails the same way: drive a fresh tab instead (W41).
  if (h.b.browser) {
    const plain = h.b.goto;
    let tab;
    h.b.goto = async (url) => {
      for (let i = 0; ; i++) {
        try {
          return await (tab ? tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }) : plain(url));
        } catch (error) {
          if (!/detached Frame/.test(String(error)) || i >= 3) throw error;
          console.log(`  the driver's tab was detached (${i + 1}): using a new tab`);
          const old = await h.b.browser.pages();
          tab = await h.b.browser.newPage();
          for (const p of old) if (!/e2e-helper|^chrome-extension:\/\/[^/]+\/_generated/.test(p.url())) await p.close().catch(() => {});
          await sleep(1000);
        }
      }
    };
  }
  await h.open(`${origin}/options.html#picture`);
  if (!(await ocrStatus()).installed) {
    await h.message({ type: 'ocr:install' });
    await h.until(async () => ((await ocrStatus()).installed ? true : { error: 'not yet' }), 'the text reader did not download', 180);
  }
  await setStore('ocr', { auto: true, band: 'auto', enabled: true });
  await setStore('settings', { targetLang: 'zh' });
  // Off by default since wave 8 (W41: still off, see lib/ocr/ahead/settings.ts): turned on here.
  await setStore('ocrAhead', { enabled: true, onBattery: true });
  // `#picture`: after a detached frame the settings are in a new tab, behind the helper's options.html (W41).
  const section = await h.until(async () => {
    const text = await h.evaluate('options.html#picture', () => document.querySelector('.ocr-settings')?.textContent ?? '');
    return /Read ahead of playback/.test(text) ? text : { error: text.slice(0, 200) };
  }, 'Settings has no “Read ahead of playback” switch', 15).catch(() => '');
  assert.match(section, /Read ahead of playback/, 'Settings has no “Read ahead of playback” switch');
  h.say('setup', 'text reader installed, Chinese target, “Read ahead of playback” listed in Settings');

  // ------------------------------------------------------------------ local
  if (h.wants('local')) {
    h.step = 'local';
    const page = 'ahead-zh.html';
    await h.open(`${site.origin}/${page}`);
    await front(page);
    await h.evaluate(page, SEEK, [0.2, true]);
    await h.until(() => overlay(page).then((o) => (o.ahead ? o : null)), 'reading did not start by itself on the plain page', 30);
    await h.evaluate(page, SEEK, [0, false]);
    if (process.env.E2E_PROBE) console.log(`  probe: ${await probeCopy(page)}`);
    const meter = cpuMeter(chromium);
    const ahead = await readAhead(page, 'copy');
    const cpu = meter();
    h.note(`read ahead: ${ahead.seconds.toFixed(1)} s of video in ${ahead.wall.toFixed(1)} s (copy at ${ahead.engine?.rate}×, ${ahead.engine?.frames} frames, ${ahead.read} pictures read, ${ahead.cues} lines, recogniser ${Math.round(ahead.ocrMs / Math.max(1, ahead.read))} ms each, work ${Math.round(ahead.engine?.workMs / Math.max(1, ahead.engine?.frames))} ms a frame); CPU meanwhile ${cpuLine(cpu)}`);
    if (process.env.E2E_DEBUG) console.log(`  spans: ${ahead.spans?.join(" ; ")}\n  reads: ${ahead.reads?.join(" ; ")}`);
    const w = await watch(page);
    h.note(`shown after appearing: ${fmt(w.delays)}; live bands read while playing: ${w.reads}; dropped ${w.dropped} of ${w.frames}`);
    const missing = FAST.filter((_, i) => !w.seen.has(i)).map(([t]) => t);
    assert.deepEqual(missing, [], `lines not shown exactly: ${missing.join(' / ')}`);
    assert.ok(Math.max(...w.delays) <= 0.3, `a line showed late: ${fmt(w.delays)}`);
    assert.ok(w.reads <= 2, `live reading read ${w.reads} bands although everything was read ahead`);
    h.say('local', `16/16 fast lines exact, shown ${fmt(w.delays)} after appearing; whole video read ahead in ${ahead.wall.toFixed(1)} s; ${w.reads} live reads`);
    await h.shot(page, 'local');
  }

  // ------------------------------------------------------------------ compare: live reading alone
  if (h.wants('compare')) {
    h.step = 'compare';
    await setStore('ocrAhead', { enabled: false });
    // Leave the page first: it saves what it read when it closes.
    await h.open(`${origin}/options.html#picture`);
    await sleep(500);
    await h.message({ type: 'ocr:clearReadings' });
    const page = 'ahead-zh.html';
    await h.open(`${site.origin}/${page}?live`);
    await front(page);
    await h.evaluate(page, SEEK, [0.2, true]);
    await h.until(() => overlay(page).then((o) => (o.ahead?.why === 'off' || o.message || o.toast ? o : null)), 'reading did not start by itself', 30);
    await sleep(1500);
    const meter = cpuMeter(chromium);
    const w = await watch(page);
    const cpu = meter();
    const exact = w.seen.size;
    h.say('compare', `live reading alone: ${exact}/16 lines shown exactly, ${fmt(w.delays)} after appearing; ${w.reads} bands read; CPU ${cpuLine(cpu)}; dropped ${w.dropped} of ${w.frames}`);
    await setStore('ocrAhead', { enabled: true });
    await h.open(`${origin}/options.html#picture`);
    await sleep(500);
    await h.message({ type: 'ocr:clearReadings' });
  }

  // ------------------------------------------------------------------ player page
  if (h.wants('player')) {
    h.step = 'player';
    const page = '/player.html';
    await h.open(`${origin}${page}`);
    await front(page);
    await h.evaluate(page, async ([base, name]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([await (await fetch(`${base}/cdn/${name}`)).arrayBuffer()], name));
      document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      return 1;
    }, [site.origin, 'zh-fast.mp4']);
    await h.until(() => overlay(page).then((o) => (o.has ? o : null)), 'no overlay over the dropped video');
    await h.evaluate(page, SEEK, [0.2, true]);
    await h.until(() => overlay(page).then((o) => (o.ahead ? o : null)), 'reading did not start in the player page', 30);
    await h.evaluate(page, SEEK, [0, false]);
    if (process.env.E2E_PROBE) console.log(`  probe: ${await probeCopy(page)}`);
    if (process.env.E2E_DEBUG) await h.evaluate(page, () => { window.__long = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: 'longtask' }); return 1; });
    const ahead = await readAhead(page, 'copy');
    if (process.env.E2E_DEBUG) console.log(`  long tasks: ${await h.evaluate(page, () => JSON.stringify(window.__long))}`);
    if (process.env.E2E_DEBUG) console.log(`  engine: ${JSON.stringify(ahead.engine)}\n  spans: ${ahead.spans?.join(" ; ")}\n  reads: ${ahead.reads?.join(" ; ")}`);
    const w = await watch(page);
    const missing = FAST.filter((_, i) => !w.seen.has(i)).map(([t]) => t);
    assert.deepEqual(missing, [], `lines not shown exactly: ${missing.join(' / ')}`);
    assert.ok(Math.max(...w.delays) <= 0.3, `a line showed late: ${fmt(w.delays)}`);
    h.say('player', `the dropped file read ahead in ${ahead.wall.toFixed(1)} s; 16/16 lines, shown ${fmt(w.delays)} after appearing; ${w.reads} live reads`);
  }

  // ------------------------------------------------------------------ lag: which frame a drawn copy shows
  if (h.wants('lag')) {
    h.step = 'lag';
    await h.open(`${site.origin}/lag.html`);
    await front('lag.html');
    for (const rate of [1, 2, 4, 8]) {
      const r = await h.evaluate('lag.html', async ([rate, src]) => {
        const v = document.createElement('video');
        v.muted = true; v.preload = 'auto'; v.src = src;
        await new Promise((ok) => v.addEventListener('canplay', ok, { once: true }));
        v.playbackRate = rate; await v.play();
        const c = document.createElement('canvas'); c.width = 32; c.height = 8;
        const x = c.getContext('2d', { willReadFrequently: true });
        const drawn = () => {
          x.drawImage(v, 0, 0, 32, 8);
          const d = x.getImageData(0, 0, 32, 8).data;
          const grey = (x0) => { let sum = 0, n = 0; for (let y = 2; y < 6; y++) for (let i = x0; i < x0 + 8; i++) { sum += d[(y * 32 + i) * 4]; n++; } return sum / n; };
          // Limited-range video: luma 16–235 is drawn as 0–255.
          const luma = (g) => (g * 219) / 255 + 16;
          return Math.round((luma(grey(4)) - 22) / 13) + 16 * Math.round((luma(grey(20)) - 19) / 6);
        };
        const byCallback = [], byClock = [];
        v.requestVideoFrameCallback(function f(_n, meta) { byCallback.push(drawn() - Math.round(meta.mediaTime * 25)); v.requestVideoFrameCallback(f); });
        const t0 = performance.now();
        await new Promise((done) => { const tick = () => { byClock.push(drawn() - v.currentTime * 25); if (performance.now() - t0 > 2500 || v.ended) done(); else setTimeout(tick, 20); }; tick(); });
        v.pause();
        const med = (a) => (a.length ? [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)] : NaN);
        return { rate, callbacks: byCallback.length, callbackLag: med(byCallback), ticks: byClock.length, clockLag: Number(med(byClock).toFixed(2)) };
      }, [rate, `${site.origin}/cdn/lag.mp4`]);
      h.note(`at ${rate}×: drawn frame minus the frame callback's frame, median ${r.callbackLag} frames (${r.callbacks} callbacks); minus the clock's frame, median ${r.clockLag} frames (${r.ticks} ticks)`);
    }
    h.say('lag', 'measured (frames of 25 a second; negative: the drawn frame is older)');
  }

  // ------------------------------------------------------------------ real sites
  for (const real of ['youtube', 'bilibili']) {
    if (!h.only.includes(real)) continue;
    h.step = real;
    const url = real === 'youtube' ? 'https://www.youtube.com/watch?v=p8_ZVtJtilQ' : 'https://www.bilibili.com/bangumi/play/ep32374';
    const part = real === 'youtube' ? 'youtube.com/watch' : 'bilibili.com';
    if (real === 'youtube') {
      await h.open('https://www.youtube.com/robots.txt');
      if (b.browser) {
        const page = (await b.browser.pages()).find((p) => p.url().includes('youtube.com'));
        const cdp = await page.createCDPSession();
        await cdp.send('Network.enable');
        await cdp.send('Network.setBlockedURLs', { urls: AD_URLS }).catch(() => cdp.send('Network.setBlockedURLs', { urlPatterns: AD_URLS.map((urlPattern) => ({ urlPattern, block: true })) }));
      }
      await h.evaluate('youtube.com', () => { document.cookie = 'SOCS=CAISEwgDEgk2NzM5OTg2ODUaAmVuIAEaBgiA_LyaBg; domain=.youtube.com; path=/; secure; max-age=31536000'; return 1; });
    }
    await h.open(url);
    await front(part);
    // Past any advert, playing.
    const playing = await h.until(async () => {
      const o = await h.evaluate(part, () => {
        document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button-modern')?.click();
        const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
        if (!v) return { error: 'no video' };
        v.muted = true;
        if (v.paused) { try { document.querySelector('#movie_player')?.playVideo?.(); window.player?.play?.(); } catch { /* */ } v.play().catch(() => {}); }
        const ad = !!document.querySelector('#movie_player.ad-showing');
        // An advert YouTube serves itself (not blocked above) can run for minutes: skip to its end.
        if (ad && Number.isFinite(v.duration) && v.duration > 1 && v.currentTime < v.duration - 0.5) v.currentTime = v.duration - 0.2;
        return ad || v.paused || v.currentTime < 2 ? { error: `t=${v.currentTime} ad=${ad} paused=${v.paused} videos=${document.querySelectorAll('video').length} src=${v.currentSrc.slice(0, 30)}` } : { t: v.currentTime };
      });
      return o;
    }, `${real} did not play`, 240);
    h.note(`playing at ${playing.t.toFixed(1)} s`);
    const tabState = await h.until(async () => {
      const r = await lookUp();
      // The tab and its "Read from the picture" track can take a moment after the page loads.
      return (r.reply?.value?.sources ?? []).some((x) => x.origin === 'picture') ? r : { error: JSON.stringify(r.reply).slice(0, 200) };
    }, `${real}: the tab was not found`, 20).catch(() => lookUp());
    async function lookUp() { return h.inExtension(async (u) => {
      const api = globalThis.browser ?? chrome;
      const tabs = await api.tabs.query({ url: `*://*.${u}/*` });
      const tab = tabs[0];
      if (!tab) return { reply: { ok: false, error: 'no tab' } };
      const reply = await api.tabs.sendMessage(tab.id, { type: 'session:state' }).catch((e) => ({ ok: false, error: String(e) }));
      return { tabId: tab.id, reply };
    }, real === 'youtube' ? 'youtube.com' : 'bilibili.com'); }
    const picture = (tabState.reply?.value?.sources ?? []).find((s) => s.origin === 'picture');
    if (!picture) { h.skip(real, `no “Read from the picture” track (${JSON.stringify(tabState.reply).slice(0, 300)})`); continue; }
    if (tabState.reply.value.subtitles !== picture.id) await h.inExtension(async ([tabId, id]) => (globalThis.browser ?? chrome).tabs.sendMessage(tabId, { type: 'session:select', role: 'subtitles', id }), [tabState.tabId, picture.id]);
    const q0 = await overlay(part);
    const meter = cpuMeter(chromium);
    const t0 = Date.now();
    const samples = [];
    let o;
    for (let i = 0; i < 45; i++) {
      await sleep(2000);
      o = await overlay(part).catch(() => null);
      if (!o?.ahead) continue;
      samples.push(o);
      const a = o.ahead;
      if (i % 5 === 0) h.note(`t=${o.t.toFixed(1)} ${a.path}${a.why ? ` (${a.why})` : ''} copy at ${a.engine?.position?.toFixed(1)} ${a.engine?.state} rate ${a.engine?.rate}, read ahead ${a.seconds.toFixed(1)} s, ${a.read} pictures, ${a.cues} lines; line “${o.line}”`);
      if (a.path === 'none' && a.why && !/source changed/.test(a.why)) break;
    }
    const cpu = meter();
    const a = o?.ahead;
    const lines = new Set(samples.map((s) => s.line).filter((l) => /\p{Script=Han}{2,}/u.test(l)));
    const furthest = Math.max(0, ...samples.map((s) => (s.ahead?.engine?.position ?? 0) - s.t));
    h.note(`CPU while reading ahead ${cpuLine(cpu)}; ${memLine(chromium)}; dropped ${o.dropped - q0.dropped} of ${o.frames - q0.frames}`);
    if (!a || a.path !== 'page') { h.skip(real, `reading ahead did not use the site's stream: ${JSON.stringify(a)}`); continue; }
    assert.ok(a.cues > 0 && lines.size > 0, `no line read ahead on ${real}: ${JSON.stringify(a)}`);
    h.say(real, `${a.mime}: read ${a.seconds.toFixed(0)} s of video ahead in ${((Date.now() - t0) / 1000).toFixed(0)} s, up to ${furthest.toFixed(0)} s ahead of playback; ${a.read} pictures → ${a.cues} lines; ${lines.size} different lines shown`);
    await h.shot(part, real);
  }
  console.log(`\n${h.browserName}: ${h.results.join(', ')}`);
} catch (error) {
  console.error(`✗ ${h.step}: ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
