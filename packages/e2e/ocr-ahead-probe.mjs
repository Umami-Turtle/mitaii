// Measures reading ahead (W39) on a real site, without the recogniser: the page-world hook and engine
// (lib/ocr/ahead/page.ts) are bundled into a throwaway helper extension and driven from the page.
// Reports how far the site buffers ahead, whether the hidden copy decodes, how fast it reads, the
// CPU it costs, and whether the real video drops frames. Pictures of lines go to --out.
//
//   TMPDIR=… node ocr-ahead-probe.mjs <chromium|firefox> [--site youtube|bilibili] [--seconds 40] [--rate 8] [--out dir] [--visible]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, launchFirefox } from './lib/browsers.mjs';
import { cpuLine, cpuMeter, memLine } from './ocr-ahead/cpu.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const browserName = args[0];
const site = flag('site', 'youtube');
const seconds = Number(flag('seconds', '40'));
const rate = Number(flag('rate', '8'));
const out = flag('out', path.join(os.tmpdir(), 'ahead-probe-out'));
const chromium = browserName === 'chromium';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahead-probe-'));
execFileSync('bun', ['build', fileURLToPath(new URL('./ocr-ahead/probe-page.ts', import.meta.url)), '--outfile', path.join(dir, 'probe.js'), '--target', 'browser', '--format', 'iife'], { stdio: 'pipe' });
fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
  manifest_version: 3, name: 'mitaii e2e: reading-ahead probe', version: '0.0.1', description: 'Test helper (packages/e2e). Never part of mitaii.',
  content_scripts: [{ matches: ['<all_urls>'], js: ['probe.js'], run_at: 'document_start', world: 'MAIN' }],
  browser_specific_settings: { gecko: { id: 'ahead-probe@e2e.mitaii', strict_min_version: '128.0' } },
}));

const b = await (chromium ? launchChromium : launchFirefox)({ hidden: !args.includes('--visible'), extensions: [dir] });
console.log(`${b.version}, ${site}, rate ${rate}`);
const urls = { youtube: 'https://www.youtube.com/watch?v=p8_ZVtJtilQ', bilibili: 'https://www.bilibili.com/bangumi/play/ep32374' };
const part = site === 'youtube' ? 'youtube.com/watch' : 'bilibili.com';
const MAIN = () => {
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button-modern')?.click();
  if (!v) return { none: true };
  v.muted = true;
  if (v.paused && !window.__kick) { window.__kick = 1; try { document.querySelector('#movie_player')?.playVideo?.(); window.player?.play?.(); } catch { /* */ } v.play().catch(() => {}); }
  const q = v.getVideoPlaybackQuality?.();
  return { t: v.currentTime, paused: v.paused, src: v.currentSrc.slice(0, 60), w: v.videoWidth, h: v.videoHeight, ad: !!document.querySelector('#movie_player.ad-showing'), dropped: q?.droppedVideoFrames, frames: q?.totalVideoFrames, rate: v.playbackRate };
};
try {
  if (site === 'youtube') {
    await b.goto('https://www.youtube.com/robots.txt');
    await sleep(2500);
    await b.evaluate('youtube.com', () => { document.cookie = 'SOCS=CAISEwgDEgk2NzM5OTg2ODUaAmVuIAEaBgiA_LyaBg; domain=.youtube.com; path=/; secure; max-age=31536000'; return 1; });
  }
  await b.goto(urls[site]);
  let m;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    m = await b.evaluate(part, MAIN).catch((e) => ({ error: e.message }));
    if (m && !m.none && !m.error && !m.ad && !m.paused && m.t > 3) break;
  }
  console.log('main video:', JSON.stringify(m));
  const base = cpuMeter(chromium);
  await sleep(8000);
  const m0 = await b.evaluate(part, MAIN);
  console.log(`baseline 8 s: ${cpuLine(base())}; dropped ${m0.dropped - m.dropped} of ${m0.frames - m.frames}`);
  console.log(`memory: ${memLine(chromium)}`);
  const id = await b.evaluate(part, (r) => window.__aheadProbe.start(300, r), rate);
  console.log('probe started', id);
  const meter = cpuMeter(chromium);
  let last;
  for (let i = 0; i < seconds / 4; i++) {
    await sleep(4000);
    last = await b.evaluate(part, () => { const p = window.__aheadProbe; const v = document.querySelector('video'); return { opened: p.opened, unavailable: p.unavailable, failed: p.failed, stats: p.stats, segments: p.segments.length, pictures: p.segments.filter((s) => s.jpeg).length, ahead: p.ahead.slice(-1)[0], events: p.events.slice(-3), now: v?.currentTime }; });
    const s = last.stats ?? {};
    console.log(`  t=${last.now?.toFixed(1)} opened=${last.opened ?? '-'}${last.unavailable ? ` unavailable=${last.unavailable}` : ''}${last.failed ? ` failed=${last.failed}` : ''} site ahead=${last.ahead}s copy at ${s.position?.toFixed?.(1)} (${s.state}) frames=${s.frames} rate=${s.rate} read ${s.readSeconds?.toFixed?.(1)} s in ${(s.wallMs / 1000)?.toFixed?.(1)} s, work ${s.workMs?.toFixed?.(0)} ms; segments ${last.segments}, pictures ${last.pictures} ${last.events.join(' ')}`);
    if (i % 3 === 2 || last.failed) console.log(`    copy: ${JSON.stringify(s.copy)}`);
    if (last.failed || last.unavailable) break;
  }
  const m1 = await b.evaluate(part, MAIN);
  console.log(`with the copy: ${cpuLine(meter())}; main dropped ${m1.dropped - m0.dropped} of ${m1.frames - m0.frames}`);
  console.log(`memory: ${memLine(chromium)}`);
  const pics = await b.evaluate(part, () => window.__aheadProbe.segments.filter((s) => s.jpeg).slice(0, 40).map((s) => ({ start: s.start, end: s.end, jpeg: s.jpeg })));
  fs.mkdirSync(out, { recursive: true });
  pics.forEach((p, i) => fs.writeFileSync(path.join(out, `${browserName}-${site}-${String(i).padStart(2, '0')}-${p.start.toFixed(2)}-${p.end.toFixed(2)}.jpg`), Buffer.from(p.jpeg.split(',')[1], 'base64')));
  const segs = await b.evaluate(part, () => window.__aheadProbe.segments.slice(0, 80).map((s) => `${s.start.toFixed(2)}-${s.end.toFixed(2)}${s.jpeg ? '*' : ''}`).join(' '));
  console.log(`segments: ${segs}`);
  console.log(`pictures saved to ${out}`);
} catch (e) {
  console.error('FAILED', e);
  process.exitCode = 1;
} finally {
  await b.close();
}
