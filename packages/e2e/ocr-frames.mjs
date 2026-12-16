// W42: captures frames of the burned-in fixture videos as the reader draws them (W38's canvas grab:
// the bottom 40 % of the picture, 640 and 960 wide), in the browser named, as PNG files, so they
// can be read offline in Node (`ocr-accuracy/frames.ts`) and compared between Chromium and Firefox.
//
// The fixtures are made by ocr.mjs's `burn` (same text, font and look). Each line is captured while
// paused in the middle of its cue, and at a few moments while it plays (frames as the page draws
// them during playback).
//
//   TMPDIR=… node ocr-frames.mjs <chromium|firefox> [--lang de,zh,ja] [--out dir]
import fs from 'node:fs';
import path from 'node:path';
import { setUp } from './lib/harness.mjs';
import { cueStart } from './lib/site.mjs';
import { burnFixtures, FIXTURE_LINES, LINE_MS } from './lib/ocr-fixtures.mjs';

const h = await setUp('ocr-frames.mjs');
const { b, site } = h;
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const langs = flag('lang', 'de,zh').split(',');
const out = path.resolve(flag('out', path.join(import.meta.dirname, '../../target/ocr-frames')), h.browserName);
fs.mkdirSync(out, { recursive: true });
burnFixtures(site.dir, langs);

/** Page-side: draws the bottom part of the frame shown at `width` (as sampler.ts `canvasGrabber`). */
const GRAB = ([width]) => {
  const v = document.querySelector('video');
  const vw = v.videoWidth;
  const vh = v.videoHeight;
  const c = document.createElement('canvas');
  const sy = Math.floor(0.6 * vh);
  const sh = Math.ceil(1 * vh) - sy;
  c.width = Math.min(width, vw);
  c.height = Math.max(1, Math.round((sh * c.width) / vw));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(v, 0, sy, vw, sh, 0, 0, c.width, c.height);
  return { t: v.currentTime, png: c.toDataURL('image/png') };
};
const SEEK = async (s) => {
  const v = document.querySelector('video');
  v.pause();
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  await new Promise((done) => { if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => done()); setTimeout(done, 500); });
  await new Promise((done) => setTimeout(done, 200));
  return v.currentTime;
};
const PLAY_TO = async (s) => {
  const v = document.querySelector('video');
  await v.play().catch(() => {});
  // Timers, not animation frames: a hidden test window gets none.
  await new Promise((done) => { const until = Date.now() + 8000; const tick = () => (v.currentTime >= s || Date.now() > until ? done() : setTimeout(tick, 10)); tick(); });
  return v.currentTime;
};
const save = (name, png) => fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'));

try {
  await h.closeWelcome();
  const index = [];
  for (const lang of langs) {
    const page = `ocr-frames-${lang}.html`;
    fs.writeFileSync(path.join(site.dir, page), `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#111"><video src="/cdn/${lang}-burned.mp4" muted playsinline width="960" height="540"></video></body></html>`);
    await h.open(`${site.origin}/${page}`);
    await h.until(() => h.evaluate(page, () => (document.querySelector('video').readyState >= 2 ? 1 : null)), 'the video did not load');
    const lines = FIXTURE_LINES[lang];
    for (let i = 0; i < lines.length; i++) {
      for (const [kind, at] of [['paused', cueStart(i) + LINE_MS / 2], ['early', cueStart(i) + 200]]) {
        await h.evaluate(page, SEEK, at / 1000);
        for (const width of [640, 960]) {
          const g = await h.evaluate(page, GRAB, [width]);
          const name = `${lang}-${i}-${kind}-${width}`;
          save(name, g.png);
          index.push({ name, lang, line: i, text: lines[i], kind, width, t: g.t });
        }
      }
      // While playing: the frame the page draws a little after the line appears.
      await h.evaluate(page, SEEK, (cueStart(i) - 300) / 1000);
      await h.evaluate(page, PLAY_TO, (cueStart(i) + 400) / 1000);
      const g = await h.evaluate(page, GRAB, [960]);
      await h.evaluate(page, () => { document.querySelector('video').pause(); return 1; });
      const name = `${lang}-${i}-playing-960`;
      h.note(`${lang} ${i}: playing frame at ${g.t.toFixed(2)} s`);
      save(name, g.png);
      index.push({ name, lang, line: i, text: lines[i], kind: 'playing', width: 960, t: g.t });
    }
    h.say(lang, `${lines.length} lines captured`);
  }
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ browser: b.version, frames: index }, null, 1));
  console.log(`\nframes in ${path.relative(process.cwd(), out)}`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
