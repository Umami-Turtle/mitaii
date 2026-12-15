// End-to-end check of watching a video file from the computer (MINE-07), in the extension's player
// page (player.html):
//
// - play: a generated MP4 (picture tells its own time, each German line spoken by espeak-ng from its
//   subtitle's start) and its SRT, dropped on the page together, play with the overlay: the line shows
//   words, chosen by name (`local.de.srt` for `local.mp4`); a word's popup opens on hover.
// - mine: E mines the line while it plays; the card's source is the file's name with no address, and
//   it has a frame and a sound clip that decodes and is not silent.
// - moment: the player opened as a card's "Replay the moment" (`?moment=local.mp4&t=5`) asks for the
//   file, and jumps to 5 s once it is dropped.
// - formats: the same streams in MKV (H.264 + AAC), and an MKV with an embedded SRT track: whether the
//   browser plays them and whether it lists the embedded track in `video.textTracks` is printed (a
//   finding, not a failure); a file of random bytes gets a clear "can't play" message.
//
//   node local-video.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only play,mine,moment,formats] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setUp, sleep } from './lib/harness.mjs';
import { cueStart, GERMAN_LINES, GERMAN_SRT } from './lib/site.mjs';

const h = await setUp('local-video.mjs');
const { b, site } = h;

// ---- fixtures, under /cdn/ so the extension page may fetch them from any origin
const dir = path.join(site.dir, 'cdn');
fs.mkdirSync(dir, { recursive: true });
const LINE_MS = 3500;
const hasEspeak = (() => { try { execFileSync('sh', ['-c', 'command -v espeak-ng'], { stdio: 'ignore' }); return true; } catch { return false; } })();
let audio;
if (hasEspeak) {
  const voices = GERMAN_LINES.map((text, i) => {
    const file = path.join(dir, `line${i}.wav`);
    execFileSync('espeak-ng', ['-v', 'de', '-s', '165', '-a', '120', '-w', file, text]);
    return file;
  });
  const filters = voices.map((_, i) => `[${i + 1}:a]silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:${(LINE_MS - 100) / 1000},adelay=${cueStart(i)}:all=1,apad=whole_dur=30[a${i}]`);
  audio = [...voices.flatMap((f) => ['-i', f]), '-filter_complex', `${filters.join(';')};${voices.map((_, i) => `[a${i}]`).join('')}amix=inputs=${voices.length}:normalize=0,aresample=48000[aout]`, '-map', '0:v', '-map', '[aout]'];
} else {
  audio = ['-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*4*t))*gte(t\\,1)*lt(mod(t-1\\,4)\\,3.5)':s=48000:d=30"];
}
const ffmpeg = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
ffmpeg(['-f', 'lavfi', '-i', "color=c=black:s=640x360:r=25:d=30,format=gray,geq=lum='10+6*T'", ...audio,
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-t', '30', '-movflags', '+faststart', path.join(dir, 'local.mp4')]);
fs.writeFileSync(path.join(dir, 'local.de.srt'), GERMAN_SRT);
fs.writeFileSync(path.join(dir, 'other.en.srt'), GERMAN_SRT.replace(/[^\n]*\p{L}[^\n]*/gu, 'An English line'));
ffmpeg(['-i', path.join(dir, 'local.mp4'), '-c', 'copy', path.join(dir, 'local.mkv')]);
ffmpeg(['-i', path.join(dir, 'local.mp4'), '-i', path.join(dir, 'local.de.srt'), '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=ger', path.join(dir, 'embedded.mkv')]);
fs.writeFileSync(path.join(dir, 'noise.mp4'), Buffer.from(Array.from({ length: 64 * 1024 }, (_, i) => (i * 7919) % 251)));

/** Page-side: fetches the named fixtures and drops them on the page together, as a learner would. */
const DROP = async ([base, names]) => {
  const dt = new DataTransfer();
  for (const name of names) dt.items.add(new File([await (await fetch(`${base}/cdn/${name}`)).arrayBuffer()], name));
  const event = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);
  return { prevented: event.defaultPrevented, types: [...dt.types] };
};

/** Page-side: the player page's state. */
const STATE = () => {
  const v = document.querySelector('video');
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  return {
    t: v?.currentTime ?? 0,
    ready: (v?.readyState ?? 0) >= 1,
    width: v?.videoWidth ?? 0,
    error: v?.error?.code ?? null,
    alert: document.querySelector('[role="alert"]')?.textContent ?? '',
    banner: [...document.querySelectorAll('.banner')].map((x) => x.textContent).join(' | '),
    overlay: Boolean(r),
    words: r ? r.querySelectorAll('.word').length : 0,
    line: r?.querySelector('.line')?.textContent ?? '',
    tracks: v ? [...v.textTracks].map((t) => `${t.kind}:${t.language}:${t.label}`) : [],
    panel: [...document.querySelectorAll('.panel .track-text > span:first-child')].map((x) => x.textContent),
  };
};

const SEEK_PLAY = async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  await v.play().catch(() => {});
  return 1;
};

try {
  await sleep(2000);
  const origin = await h.extensionOrigin();
  const page = '/player.html';

  // ------------------------------------------------------------------ play, look up, mine
  if (h.wants('play') || h.wants('mine')) {
    h.step = 'open';
    await h.open(`${origin}${page}`);
    // Two subtitle files: the one named after the video is chosen as the subtitles.
    const dropped = await h.evaluate(page, DROP, [site.origin, ['local.mp4', 'other.en.srt', 'local.de.srt']]);
    assert.ok(dropped.prevented, `the page did not take the drop: ${JSON.stringify(dropped)}`);
    await h.until(() => h.evaluate(page, STATE).then((s) => (s.overlay && s.ready ? s : null)), 'no overlay over the dropped video');
    await h.evaluate(page, SEEK_PLAY, 5.2);
    const shown = await h.until(() => h.evaluate(page, STATE).then((s) => (s.words > 2 && s.t > 5.4 ? s : { error: JSON.stringify(s) })), 'no subtitle words over the local video', 30);
    assert.equal(shown.line, GERMAN_LINES[1], `the line at ${shown.t.toFixed(2)} s is not the German file's`);
    h.say('play', `“${shown.line}” at ${shown.t.toFixed(2)} s; tracks listed: ${shown.panel.join(', ')}`);

    h.step = 'lookup';
    const popup = await h.evaluate(page, async () => {
      const pause = (ms) => new Promise((res) => setTimeout(res, ms));
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
      r.querySelectorAll('.word')[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await pause(900);
      const p = r.querySelector('.popup');
      const out = { open: p.classList.contains('open') || getComputedStyle(p).display !== 'none', text: p.innerText.split('\n').slice(0, 3).join(' | ') };
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
      return out;
    });
    assert.ok(popup.open && popup.text.trim(), `hovering a word opened no popup: ${JSON.stringify(popup)}`);
    h.say('lookup', popup.text);
    await h.shot(page, 'play');
  }

  if (h.wants('mine')) {
    h.step = 'mine';
    // Play from a little before line 2 (5.0–8.5 s), so the rolling recording holds the whole line.
    await h.evaluate(page, SEEK_PLAY, 3);
    await h.until(() => h.evaluate(page, STATE).then((s) => (s.t > 6.9 ? s : null)), 'the local video did not play to the middle of line 2', 20);
    const mined = await h.evaluate(page, async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const line = r.querySelector('.line').textContent;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
      await new Promise((res) => setTimeout(res, 900));
      return { line, toast: r.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '' };
    });
    assert.equal(mined.line, GERMAN_LINES[1]);
    assert.match(mined.toast, /saved/i, `mining the line: ${mined.toast}`);
    await h.until(() => h.evaluate(page, STATE).then((s) => (s.t > 11 ? s : null)), 'the video stopped before the line ended', 20);
    const card = await h.until(async () => {
      const c = (await h.records('cards')).find((x) => x.kind === 'sentence');
      return c?.scenes[0]?.hasAudio ? c : { error: c ? 'no sound yet' : 'no card' };
    }, 'the mined card got no sound', 30);
    const source = card.scenes[0].source;
    assert.deepEqual({ site: source.site, id: source.id, title: source.title, url: source.url }, { site: 'local', id: 'local:local.mp4', title: 'local.mp4', url: '' }, 'the card’s source is not the file name');
    assert.ok(card.scenes[0].hasFrame, 'the card has no picture');
    const media = await h.inExtension(async (sceneId) => {
      const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
      const m = await new Promise((res) => { const r = db.transaction('media').objectStore('media').get(sceneId); r.onsuccess = () => res(r.result); }); /* MINE-25: frames are files now */ for (const x of [m]) if (x && !x.data && x.frame instanceof Blob) x.data = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(x.frame); });
      db.close();
      const bytes = await (await fetch(m.audio.data)).arrayBuffer();
      const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes);
      const ch = decoded.getChannelData(0);
      let sum = 0;
      for (const x of ch) sum += x * x;
      return { frame: (m.data ?? '').slice(0, 23), mime: m.audio.mime, ms: Math.round(decoded.duration * 1000), rms: Math.sqrt(sum / ch.length) };
    }, card.scenes[0].id);
    assert.match(media.frame, /^data:image\/jpeg/, 'the card’s picture is not a JPEG');
    assert.ok(media.rms > 0.01, `the card’s sound is silent (RMS ${media.rms})`);
    h.say('mine', `“${mined.line}”: source ${JSON.stringify(source.title)} (no address), picture, ${media.mime} ${media.ms} ms, RMS ${media.rms.toFixed(3)} (${hasEspeak ? 'espeak-ng' : 'a tone'})`);
  }

  // ------------------------------------------------------------------ "Replay the moment"
  if (h.wants('moment')) {
    h.step = 'moment';
    await h.open(`${origin}${page}?moment=local.mp4&t=5`);
    const asks = await h.until(() => h.evaluate(page, STATE).then((s) => (s.banner.includes('local.mp4') ? s : null)), 'the player did not ask for the card’s file');
    await h.evaluate(page, DROP, [site.origin, ['local.mp4', 'local.de.srt']]);
    const jumped = await h.until(() => h.evaluate(page, STATE).then((s) => (s.ready && s.t >= 4.9 ? s : { error: JSON.stringify(s) })), 'the player did not jump to the moment');
    assert.ok(jumped.t < 7, `jumped to ${jumped.t} s, not 5 s`);
    h.say('moment', `asked “${asks.banner}”, then jumped to ${jumped.t.toFixed(2)} s`);
  }

  // ------------------------------------------------------------------ what plays
  if (h.wants('formats')) {
    h.step = 'formats';
    const tryFile = async (name) => {
      await h.open(`${origin}${page}`);
      await h.evaluate(page, DROP, [site.origin, [name]]);
      // `until` treats a result with an `error` field as not ready yet, so the state is wrapped.
      const { s: first } = await h.until(() => h.evaluate(page, STATE).then((s) => (s.error != null || s.alert || s.ready ? { s } : null)), `${name} neither played nor failed`, 20);
      if (first.error != null || first.alert) return first;
      // Played a little, so the page can tell a file that plays without picture or sound.
      await h.evaluate(page, SEEK_PLAY, 0);
      await sleep(3000);
      return h.evaluate(page, STATE);
    };
    const mkv = await tryFile('local.mkv');
    h.note(`MKV (H.264 + AAC): ${mkv.error == null && !mkv.alert ? `plays, ${mkv.width} px wide${mkv.banner ? `; says “${mkv.banner}”` : ''}` : `does not play: error ${mkv.error}, “${mkv.alert}”`}`);
    const embedded = await tryFile('embedded.mkv');
    h.note(`MKV with an embedded SRT track: ${embedded.error == null ? 'plays' : `error ${embedded.error}`}; text tracks the browser lists: ${embedded.tracks.length ? embedded.tracks.join(', ') : 'none'}; tracks offered: ${embedded.panel.join(', ') || 'none'}`);
    const noise = await tryFile('noise.mp4');
    assert.ok(noise.error != null && /can’t play|could not be read|stopped playing/.test(noise.alert), `a file that is not a video got no clear message: ${JSON.stringify(noise)}`);
    h.say('formats', `MKV ${mkv.error == null && !mkv.alert ? 'plays' : 'does not play'}; embedded track ${embedded.tracks.length ? 'listed' : 'not listed'}; random bytes: “${noise.alert}”`);
  }

  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nLocal video checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll local video checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
