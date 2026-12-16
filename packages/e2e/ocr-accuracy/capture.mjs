// Captures the subtitle band of real videos for the reading-accuracy benchmark (W40, wave 8).
//
// The pictures are other people's work, so they are never committed: they go to
// `target/ocr-accuracy/` (or OCR_ACCURACY_DIR). What is committed is this script, the sources
// (sources.json) and the checked line texts with their times (lines/*.json), so anyone can
// capture the same frames again and re-run the benchmark (bench.ts).
//
// Each picture is what mitaii's sampler hands the reader (lib/ocr/sampler.ts): the bottom 40 % of
// the frame (or the source's own band), scaled to at most 960 px wide, kept lossless (PNG).
//
//   node ocr-accuracy/capture.mjs lines [--source id,id]          bands of every checked line
//   node ocr-accuracy/capture.mjs scan <source> --from s --to s [--step 0.5]
//                                                                 bands every `step` seconds (to find lines)
//   node ocr-accuracy/capture.mjs frame <source> t,t,…            whole frames (to look at a source)
//
// Chromium only (the pixels are the same in Firefox: both read the decoded frame); run it under the
// build lock, as every browser run (see the wave brief): it opens a hidden Chromium on port 9333.
//   flock target/.build.lock node packages/e2e/ocr-accuracy/capture.mjs lines
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium } from '../lib/browsers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
export const OUT = process.env.OCR_ACCURACY_DIR ?? path.join(ROOT, 'target/ocr-accuracy');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const SOURCES = JSON.parse(fs.readFileSync(path.join(HERE, 'sources.json'), 'utf8'));
export function loadLines() {
  const dir = path.join(HERE, 'lines');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}
/** The file a line's band is kept in. */
export const bandFile = (source, t) => path.join(OUT, 'bands', source, `${t.toFixed(2)}.png`);

/** Page-side: pauses, seeks to `t`, waits for that frame, draws the band like the sampler. */
const GRAB = async ({ t, band, maxWidth, full }) => {
  const v = [...document.querySelectorAll('video')].sort((a, b) => b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight)[0];
  if (!v || !v.videoWidth) return { error: 'no video yet' };
  v.pause();
  const frame = () => new Promise((r) => { const timer = setTimeout(r, 1500); v.requestVideoFrameCallback?.(() => { clearTimeout(timer); r(); }); });
  if (Math.abs(v.currentTime - t) > 0.01) {
    const seeked = new Promise((r) => v.addEventListener('seeked', r, { once: true }));
    const shown = frame();
    v.currentTime = t;
    await seeked;
    await shown;
  }
  // The frame must have its data (a seek far ahead buffers first).
  for (let i = 0; i < 100 && v.readyState < 2; i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 120));
  const W = v.videoWidth;
  const H = v.videoHeight;
  const top = full ? 0 : Math.round(H * band.top);
  const height = full ? H : Math.round(H * (band.bottom - band.top));
  const scale = full ? 1 : Math.min(1, maxWidth / W);
  const c = document.createElement('canvas');
  c.width = Math.round(W * scale);
  c.height = Math.round(height * scale);
  c.getContext('2d').drawImage(v, 0, top, W, height, 0, 0, c.width, c.height);
  return { png: c.toDataURL('image/png'), time: v.currentTime, video: `${W}x${H}`, readyState: v.readyState };
};

async function openSource(b, source) {
  if (source.kind === 'youtube') {
    await b.goto('https://www.youtube.com/robots.txt');
    await sleep(800);
    await b.evaluate('youtube.com', () => { document.cookie = 'SOCS=CAISEwgDEgk2NzM5OTg2ODUaAmVuIAEaBgiA_LyaBg; domain=.youtube.com; path=/; secure; max-age=31536000'; return 1; });
    await b.goto(`https://www.youtube.com/watch?v=${source.video}`);
  } else {
    await b.goto(source.url);
  }
  const part = source.kind === 'youtube' ? source.video : new URL(source.url).pathname;
  // Play until the real video runs (YouTube may show adverts first), then settle the quality.
  for (let i = 0; i < 240; i++) {
    const s = await b.evaluate(part, (quality) => {
      const p = document.querySelector('#movie_player');
      const v = [...document.querySelectorAll('video')].sort((a, b) => b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight)[0];
      if (p?.setPlaybackQualityRange && quality) p.setPlaybackQualityRange(quality, quality);
      if (v) v.muted = true;
      if (v?.paused) { p?.playVideo?.(); v.play?.().catch(() => {}); }
      return { ad: Boolean(p?.classList.contains('ad-showing')), t: v?.currentTime ?? 0, w: v?.videoWidth ?? 0, d: v?.duration ?? 0 };
    }, source.quality ?? null).catch((e) => ({ error: e.message }));
    if (s && !s.error && !s.ad && s.t > 1.5 && s.w) {
      console.log(`  ${source.id}: playing, ${s.w} px wide, ${Math.round(s.d)} s long`);
      await sleep(1500);
      return part;
    }
    await sleep(1000);
  }
  throw new Error(`${source.id} did not start playing`);
}

async function grab(b, part, source, t, { full = false } = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await b.evaluate(part, GRAB, { t: t + (source.offset ?? 0), band: source.band ?? { top: 0.6, bottom: 1 }, maxWidth: 960, full }).catch((e) => ({ error: e.message }));
    if (r?.png) return r;
    await sleep(1500);
  }
  throw new Error(`no frame at ${t} s of ${source.id}`);
}

const save = (file, png) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64')); };

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const flag = (name, fallback) => { const i = rest.indexOf(`--${name}`); return i < 0 ? fallback : rest[i + 1]; };
  if (!['lines', 'scan', 'frame'].includes(mode)) {
    console.error('usage: node capture.mjs lines [--source a,b] | scan <source> --from s --to s [--step 0.5] | frame <source> t,t');
    process.exit(2);
  }
  const byId = Object.fromEntries(SOURCES.map((s) => [s.id, s]));
  const jobs = new Map(); // source id → times
  if (mode === 'lines') {
    const only = flag('source')?.split(',');
    for (const line of loadLines()) {
      const src = byId[line.source];
      if (!src || src.kind === 'synthetic' || (only && !only.includes(line.source))) continue;
      if (!rest.includes('--again') && fs.existsSync(bandFile(line.source, line.t))) continue;
      jobs.set(line.source, [...(jobs.get(line.source) ?? []), line.t]);
    }
  } else {
    const id = rest[0];
    if (!byId[id]) throw new Error(`unknown source ${id}`);
    if (mode === 'scan') {
      const from = Number(flag('from', 0));
      const to = Number(flag('to', 60));
      const step = Number(flag('step', 0.5));
      const times = [];
      for (let t = from; t <= to + 1e-9; t += step) times.push(Math.round(t * 100) / 100);
      jobs.set(id, times);
    } else {
      jobs.set(id, rest[1].split(',').map(Number));
    }
  }
  if (!jobs.size) { console.log('nothing to capture'); return; }
  const b = await launchChromium({ hidden: !rest.includes('--visible') });
  try {
    for (const [id, times] of jobs) {
      const source = byId[id];
      const part = await openSource(b, source);
      let n = 0;
      for (const t of times.sort((x, y) => x - y)) {
        const r = await grab(b, part, source, t, { full: mode === 'frame' });
        const file = mode === 'lines' ? bandFile(id, t) : path.join(OUT, mode, id, `${t.toFixed(2)}.png`);
        save(file, r.png);
        if (Math.abs(r.time - t - (source.offset ?? 0)) > 0.1) console.log(`  ${id} ${t}: the video stopped at ${r.time.toFixed(2)} s`);
        if (++n % 20 === 0) console.log(`  ${id}: ${n}/${times.length}`);
      }
      console.log(`✓ ${id}: ${times.length} pictures (${mode}) in ${path.join(OUT, mode === 'lines' ? 'bands' : mode, id)}`);
    }
  } finally {
    await b.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
