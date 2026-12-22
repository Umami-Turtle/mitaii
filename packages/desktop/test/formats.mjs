/**
 * PLAT-06: which files this computer's WebKitGTK plays, with the media plugins installed here. Small
 * files are made with ffmpeg the first time and kept under `target/`.
 *
 *   node packages/desktop/test/formats.mjs [--plugins <a folder with more GStreamer plugins>]
 *
 * It measures; it fails only when H.264 in MP4 does not play although its plugins are there.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { display, OUT, start, until } from './harness.mjs';

const KINDS = {
  'h264-aac.mp4': '-c:v libx264 -pix_fmt yuv420p -c:a aac',
  'h264-aac.mkv': '-c:v libx264 -pix_fmt yuv420p -c:a aac',
  'h264-ac3.mkv': '-c:v libx264 -pix_fmt yuv420p -c:a ac3',
  'h264_10-flac.mkv': '-c:v libx264 -pix_fmt yuv420p10le -c:a flac',
  'hevc-aac.mp4': '-c:v libx265 -pix_fmt yuv420p -tag:v hvc1 -c:a aac',
  'hevc10-opus.mkv': '-c:v libx265 -pix_fmt yuv420p10le -c:a libopus',
  'vp9-opus.webm': '-c:v libvpx-vp9 -deadline realtime -pix_fmt yuv420p -c:a libopus',
  'av1-opus.webm': '-c:v libsvtav1 -preset 11 -pix_fmt yuv420p -c:a libopus',
  'a.mp3': '-map 1:a -c:a libmp3lame',
  'a.m4b': '-map 1:a -c:a aac',
  'a.opus': '-map 1:a -c:a libopus',
  'a.flac': '-map 1:a -c:a flac',
  'a.wav': '-map 1:a',
};
const folder = path.join(OUT, 'media');
fs.mkdirSync(folder, { recursive: true });
for (const [name, how] of Object.entries(KINDS)) {
  const file = path.join(folder, name);
  if (!fs.existsSync(file)) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', ...how.split(' '), file], { stdio: 'ignore' });
}
const at = process.argv.indexOf('--plugins');
const plugins = at > 0 ? path.resolve(process.argv[at + 1]) : undefined;
const home = path.join(OUT, plugins ? 'home-formats-more' : 'home-formats');
fs.rmSync(home, { recursive: true, force: true });
const on = await display();
const app = await start({ home, on, env: plugins ? { GST_PLUGIN_PATH: plugins } : { GST_PLUGIN_PATH: '' } });
const page = await app.page('/start.html');
const results = {};
// The first video makes GStreamer look through every plugin there is, and the page waits for it.
await until('GStreamer to look at its plugins', () => app.run(page.id, `document.createElement('video').canPlayType('video/mp4') !== undefined`), 60_000);
await Promise.all(
  Object.keys(KINDS).map(async (name) => {
    const data = fs.readFileSync(path.join(folder, name)).toString('base64');
    results[name] = await app
      .run(
        page.id,
        `(async () => {
          const v = document.createElement('video');
          v.muted = true;
          v.src = URL.createObjectURL(new Blob([Uint8Array.from(atob('${data}'), (c) => c.charCodeAt(0))]));
          document.body.append(v);
          const word = await Promise.race([
            new Promise((r) => v.addEventListener('timeupdate', () => v.currentTime > 0.3 && r('plays'))),
            new Promise((r) => v.addEventListener('error', () => r('no: ' + v.error?.message))),
            new Promise((r) => setTimeout(() => r('no: nothing within 15 s, ready ' + v.readyState), 15000)),
            v.play().then(() => new Promise(() => {}), (e) => new Promise((r) => setTimeout(() => r('no: ' + e.message), 500))),
          ]);
          let picture;
          if (v.videoWidth) { const c = new OffscreenCanvas(8, 8).getContext('2d'); try { c.drawImage(v, 0, 0, 8, 8); picture = c.getImageData(0, 0, 8, 8).data.some((b, i) => i % 4 !== 3 && b > 20); } catch (e) { picture = e.name } }
          const out = [word, v.videoWidth ? v.videoWidth + 'x' + v.videoHeight : 'no picture', picture === undefined ? '' : 'readable: ' + picture, Math.round(v.duration * 10) / 10 + ' s'];
          v.remove();
          return out.join(', ');
        })()`,
      )
      .catch((e) => e.message.slice(0, 200));
  }),
);
for (const name of Object.keys(KINDS)) console.log(name.padEnd(18), results[name]);
console.log('says it plays:', await app.run(page.id, `Object.fromEntries(['video/mp4; codecs="avc1.64001f, mp4a.40.2"', 'video/webm; codecs="vp9, opus"', 'video/mp4; codecs="hvc1.1.6.L93.B0"', 'video/mp4; codecs="av01.0.05M.08"', 'video/x-matroska'].map((t) => [t, [document.createElement('video').canPlayType(t), window.MediaSource?.isTypeSupported(t)]]))`));
const missing = [...new Set(app.log().match(/^.*(missing|GStreamer|plugin).*$/gim) ?? [])];
if (missing.length) console.log(missing.slice(0, 12).join('\n'));
if (process.argv.includes('--log')) console.log(app.log());
await app.stop();
on.stop();
process.exit(plugins && !results['h264-aac.mp4'].startsWith('plays') ? 1 : 0);
