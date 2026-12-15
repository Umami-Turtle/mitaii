// End-to-end check of card sound and pictures and of the overlay's edge cases, on the local site:
//
// - Card sound and frame (MINE-04/05/07/19, SRS-24): a line of a video whose brightness encodes
//   its own playback time and whose sound is a tone exactly while each line is spoken is mined; the
//   card's clip decodes (`decodeAudioData`), is about the line's length plus padding, is not silent,
//   starts with the line, and is levelled; the card's picture is read back to the moment it was
//   taken (mid-line); the review page plays the line when the answer shows.
// - The overlay (SUB-60, SUB-62, UX-07): a video inside an open shadow root gets subtitles; in
//   fullscreen the overlay moves into the fullscreen element and the word popup stays on screen and
//   clear of the line; the same in a 320×180 iframe player.
//
//   node media.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only sound,shadow,fullscreen,small] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setUp, sleep } from './lib/harness.mjs';
import { cueStart, GERMAN_LINES } from './lib/site.mjs';

const h = await setUp('media.mjs');
const { b, site } = h;

// ---- fixtures: a time-coded video whose sound is each line, spoken, from the line's start
// Top half: brightness 10 + 4·t (coarse time); bottom half: a triangle wave 20 + 200·tri(t / 4 s)
// (fine time). Both change slowly enough that the frame picker never sees a scene cut.
// Sound: each German line read by espeak-ng (a synthetic voice, which the speech detector takes for
// speech), starting exactly at the line's start; silence between lines. Without espeak-ng, a tone
// that wobbles like speech fills each line instead (the detector may not take it for speech).
const LINE_MS = 3500;
const hasEspeak = (() => { try { execFileSync('sh', ['-c', 'command -v espeak-ng'], { stdio: 'ignore' }); return true; } catch { return false; } })();
let audioInput;
if (hasEspeak) {
  const voices = GERMAN_LINES.map((text, i) => {
    const file = path.join(site.dir, `line${i}.wav`);
    execFileSync('espeak-ng', ['-v', 'de', '-s', '165', '-a', '120', '-w', file, text]);
    return file;
  });
  // Each line without its leading silence, delayed to the line's start, all mixed.
  const filters = voices.map((_, i) => `[${i + 1}:a]silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:${(LINE_MS - 100) / 1000},adelay=${cueStart(i)}:all=1,apad=whole_dur=60[a${i}]`);
  audioInput = { inputs: voices.flatMap((f) => ['-i', f]), filter: `${filters.join(';')};${voices.map((_, i) => `[a${i}]`).join('')}amix=inputs=${voices.length}:normalize=0,aresample=48000[aout]` };
}
execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
  '-f', 'lavfi', '-i', "color=c=black:s=640x360:r=25:d=60,format=gray,geq=lum='if(lt(Y\\,H/2)\\,10+4*T\\,20+200*(1-abs(mod(T\\,4)-2)/2))'",
  ...(audioInput
    ? [...audioInput.inputs, '-filter_complex', audioInput.filter, '-map', '0:v', '-map', '[aout]']
    : ['-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*4*t))*gte(t\\,1)*lt(mod(t-1\\,4)\\,3.5)':s=48000:d=60"]),
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-t', '60', '-movflags', '+faststart', path.join(site.dir, 'timed.mp4')]);
const TRACK = '<track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt" default>';
const style = 'body{margin:0;background:#111;color:#eee;font-family:sans-serif} #box{width:960px;margin:20px auto;background:#000} video{display:block;width:100%;aspect-ratio:16/9} #box:fullscreen{width:auto;margin:0} #box:fullscreen video{height:100%;aspect-ratio:auto}';
const html = (title, body, css = style) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head><body>${body}</body></html>`;
fs.writeFileSync(path.join(site.dir, 'timed.html'), html('Timed video', `<div id="box"><video id="v" src="timed.mp4" controls autoplay playsinline>${TRACK}</video></div>`));
// A player filling its frame, for the small iframe.
fs.writeFileSync(path.join(site.dir, 'fit.html'), html('Fitted video', `<video id="v" src="video.mp4" muted autoplay playsinline>${TRACK}</video>`, 'html,body{margin:0;height:100%;background:#000;overflow:hidden} video{display:block;width:100%;height:100%}'));
fs.writeFileSync(path.join(site.dir, 'small.html'), html('Small player', '<p>A small embedded player:</p><iframe id="f" src="fit.html" width="320" height="180" style="border:0" allow="autoplay; fullscreen"></iframe>'));
// The video lives in an open shadow root of a custom element, as some players build it.
fs.writeFileSync(path.join(site.dir, 'shadow.html'), html('Shadow video', `<shadow-player></shadow-player>
<script>customElements.define('shadow-player', class extends HTMLElement {
  connectedCallback() {
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style><video id="v" src="video.mp4" muted autoplay playsinline controls>${TRACK}</video>';
  }
});</script>`));

/** Finds the overlay's shadow root, also inside open shadow roots. Page-side. */
const OVERLAY = () => {
  const find = (root) => {
    const hit = root.querySelector('[data-mitaii="overlay"]');
    if (hit) return hit;
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) { const inner = find(el.shadowRoot); if (inner) return inner; }
    return null;
  };
  const host = find(document);
  const r = host?.shadowRoot;
  const v = (function videos(root) { for (const el of root.querySelectorAll('*')) { if (el.tagName === 'VIDEO') return el; if (el.shadowRoot) { const x = videos(el.shadowRoot); if (x) return x; } } return null; })(document);
  return { has: !!r, words: r ? r.querySelectorAll('.word').length : 0, line: r?.querySelector('.line')?.textContent ?? '', t: v?.currentTime ?? 0, inShadow: host ? host.getRootNode() !== document : null };
};

/** Hovers the second word of the line and measures the popup against the screen and the line. Page-side. */
const PLACEMENT = async () => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const host = document.querySelector('[data-mitaii="overlay"]');
  const r = host.shadowRoot;
  const word = r.querySelectorAll('.word')[1];
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(900);
  const box = (el) => { const x = el.getBoundingClientRect(); return { left: Math.round(x.left), top: Math.round(x.top), right: Math.round(x.right), bottom: Math.round(x.bottom) }; };
  const p = r.querySelector('.popup');
  const out = { popup: box(p), line: box(r.querySelector('.line')), view: { width: innerWidth, height: innerHeight }, open: p.classList.contains('open') || getComputedStyle(p).display !== 'none', text: p.innerText.split('\n')[0], fullscreen: document.fullscreenElement?.id ?? null, hostInFullscreen: document.fullscreenElement ? document.fullscreenElement.contains(host) : null, stage: box(document.querySelector('[data-mitaii="stage"]') ?? host), video: box(document.querySelector('video')) };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  await pause(300);
  return out;
};
const inside = (a, view) => a.left >= 0 && a.top >= 0 && a.right <= view.width && a.bottom <= view.height;
const overlaps = (a, c) => a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom;

const SEEK = async ([s, play]) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return 1;
};

try {
  await sleep(2000);
  const origin = await h.extensionOrigin();

  // ------------------------------------------------------------------ card sound and frame
  if (h.wants('sound')) {
    h.step = 'mine';
    await h.open(`${site.origin}/timed.html`);
    await h.until(() => h.evaluate('timed.html', OVERLAY).then((o) => (o.has ? o : null)), 'no overlay over the timed video');
    // Play from a little before line 2 (5.0–8.5 s), so the rolling recording holds the whole line.
    // With E2E_SPEAKERS=1 Chromium starts without --mute-audio and the element is muted instead, so the
    // sound goes through the real output device without being heard (a check of the recording's clock).
    if (process.env.E2E_SPEAKERS) await h.evaluate('timed.html', () => { document.querySelector('video').muted = true; return 1; });
    await h.evaluate('timed.html', SEEK, [3, true]);
    const playing = await h.until(() => h.evaluate('timed.html', () => { const v = document.querySelector('video'); return v.currentTime > 6.9 ? { t: v.currentTime, muted: v.muted, paused: v.paused } : null; }), 'the timed video did not play to the middle of line 2', 20);
    const mined = await h.evaluate('timed.html', async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const line = r.querySelector('.line').textContent;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
      await new Promise((res) => setTimeout(res, 900));
      const c = new AudioContext();
      await Promise.race([c.resume(), new Promise((res) => setTimeout(res, 1000))]);
      await new Promise((res) => setTimeout(res, 300));
      const latency = { state: c.state, output: c.outputLatency ?? null, base: c.baseLatency ?? null };
      void c.close();
      return { line, at: document.querySelector('video').currentTime, toast: r.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '', latency };
    });
    assert.equal(mined.line, GERMAN_LINES[1], `mined the wrong line at ${playing.t}`);
    assert.match(mined.toast, /saved/i, `mining the line: ${mined.toast}`);
    // The clip is saved once the line's end (and a second after it) has played.
    await h.until(() => h.evaluate('timed.html', () => (document.querySelector('video').currentTime > 11 ? 1 : null)), 'the video stopped before the line ended', 20);
    await h.open(`${origin}/review.html`);
    const card = await h.until(async () => {
      const cards = await h.records('cards');
      const c = cards.find((x) => x.kind === 'sentence');
      if (c?.scenes[0]?.hasAudio) return c;
      const notes = await h.evaluate('timed.html', () => document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.toast')?.innerText ?? '').catch(() => '');
      return { error: `card ${c ? 'without sound yet' : 'missing'}; overlay says “${notes}”` };
    }, 'the mined card got no sound', 30);
    h.say('mine', `“${mined.line}” at ${mined.at.toFixed(2)} s (video muted: ${playing.muted}; ${hasEspeak ? 'spoken by espeak-ng' : 'a tone'}); ${mined.toast}; audio output latency ${JSON.stringify(mined.latency)}`);

    // ---- the clip decodes, has the line's length plus padding, is not silent and starts with the line
    h.step = 'clip';
    const clip = await h.evaluate('/review.html', async (sceneId) => {
      const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
      const media = await new Promise((res) => { const r = db.transaction('media').objectStore('media').get(sceneId); r.onsuccess = () => res(r.result); }); /* MINE-25: frames are files now */ for (const x of [media]) if (x && !x.data && x.frame instanceof Blob) x.data = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(x.frame); });
      db.close();
      const a = media.audio;
      const bytes = await (await fetch(a.data)).arrayBuffer();
      const size = bytes.byteLength;
      const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes);
      const ch = decoded.getChannelData(0), rate = decoded.sampleRate;
      const rms = (fromMs, toMs) => { const s = Math.max(0, Math.floor((fromMs / 1000) * rate)), e = Math.min(ch.length, Math.floor((toMs / 1000) * rate)); let sum = 0; for (let i = s; i < e; i++) sum += ch[i] * ch[i]; return e > s ? Math.sqrt(sum / (e - s)) : 0; };
      // Where the tone starts near the line's start: the first 10 ms window louder than a tenth of the line.
      const loud = rms(a.lineStartMs + 300, a.lineEndMs - 300);
      // The loud stretches of the whole recording, relative to the line's start: the tone plays exactly
      // while each line is spoken, so one should start at 0 and end at the line's length.
      const segments = [];
      let open = null;
      for (let t = 0; t < decoded.duration * 1000; t += 5) {
        const on = rms(t, t + 10) > loud / 10;
        if (on && open === null) open = t;
        if (!on && open !== null) { segments.push([open - a.lineStartMs, t - a.lineStartMs]); open = null; }
      }
      if (open !== null) segments.push([open - a.lineStartMs, decoded.duration * 1000 - a.lineStartMs]);
      // Pauses between words do not split a line's sound.
      for (let i = segments.length - 1; i > 0; i--) if (segments[i][0] - segments[i - 1][1] < 300) segments.splice(i - 1, 2, [segments[i - 1][0], segments[i][1]]);
      const own = segments.find(([s, e]) => e > 0 && s < 1000);
      const onset = own ? own[0] : null;
      // The frame: brightness of the top half (coarse time) and the bottom half (fine time).
      let frame = null;
      if (media.data) {
        const img = new Image();
        img.src = media.data;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const mean = (y0, y1) => { const d = g.getImageData(Math.round(c.width * 0.1), Math.round(c.height * y0), Math.round(c.width * 0.8), Math.round(c.height * (y1 - y0))).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; return s / (d.length / 4); };
        frame = { width: c.width, top: mean(0.1, 0.4), bottom: mean(0.6, 0.9) };
      }
      return { mime: a.mime, bytes: size, decodedMs: decoded.duration * 1000, durationMs: a.durationMs, clip: [a.clipStartMs, a.clipEndMs], line: [a.lineStartMs, a.lineEndMs], speech: a.speech, gainDb: a.gainDb, loudness: a.loudness, origin: a.origin, rmsClip: rms(a.clipStartMs, a.clipEndMs), rmsLine: loud, rmsBefore: rms(Math.max(0, a.lineStartMs - 450), a.lineStartMs - 50), onset, segments, frame };
    }, card.scenes[0].id);
    const clipMs = clip.clip[1] - clip.clip[0];
    assert.ok(Math.abs(clip.decodedMs - clip.durationMs) < 200, `the decoded clip is ${Math.round(clip.decodedMs)} ms, the card says ${clip.durationMs} ms`);
    assert.ok(Math.abs(clip.line[1] - clip.line[0] - LINE_MS) < 150, `the line in the clip is ${clip.line[1] - clip.line[0]} ms long, not ${LINE_MS}`);
    assert.ok(clipMs > 1000 && clipMs < LINE_MS + 2000, `the played part is ${clipMs} ms for a ${LINE_MS} ms line`);
    assert.ok(clip.rmsClip > 0.02, `the clip is silent (RMS ${clip.rmsClip})`);
    // What the learner hears: the whole of the line's sound inside the part the card plays.
    const own = clip.segments.find(([s, e]) => e > 0 && s < 1000);
    const playedPart = [clip.clip[0] - clip.line[0], clip.clip[1] - clip.line[0]];
    assert.ok(own && own[0] >= playedPart[0] && own[1] <= playedPart[1], `the card does not play the whole line: its sound is at ${JSON.stringify(own)} ms from the line's start, the card plays ${JSON.stringify(playedPart)}; all loud stretches ${JSON.stringify(clip.segments)}`);
    // The recording's clock against the video's (Chromium's tapped sound runs ahead: see soundLead in lib/capture/audio-tap.ts).
    assert.ok(clip.onset !== null && Math.abs(clip.onset) < 150, `the recording is ${-clip.onset} ms off the video's clock: the line's sound starts ${clip.onset} ms from where the clip places the line`);
    h.say('clip', `${clip.mime}, ${clip.bytes} bytes, decodes to ${Math.round(clip.decodedMs)} ms; plays ${Math.round(clipMs)} ms for a ${LINE_MS} ms line (speech found: ${clip.speech}); RMS ${clip.rmsClip.toFixed(3)} in the clip, ${clip.rmsBefore.toFixed(4)} just before the line; line's sound at ${JSON.stringify(own)} ms from its start, played ${JSON.stringify(playedPart.map(Math.round))}; levelled by ${clip.gainDb.toFixed(1)} dB from ${clip.loudness.toFixed(1)} LUFS; from the ${clip.origin}`);

    // ---- the frame was taken mid-line, read back from its brightness
    h.step = 'frame';
    assert.ok(clip.frame, 'the card has no picture');
    const coarse = (clip.frame.top - 10) / 4;
    const tri = Math.min(1, Math.max(0, (clip.frame.bottom - 20) / 200));
    // Times with that triangle value, the one nearest the coarse estimate.
    const candidates = [];
    for (let k = 0; k < 16; k++) candidates.push(4 * k + 2 * tri, 4 * k + 4 - 2 * tri);
    const frameAt = candidates.reduce((best, t) => (Math.abs(t - coarse) < Math.abs(best - coarse) ? t : best), Infinity);
    const lineStart = cueStart(1) / 1000;
    const middle = lineStart + LINE_MS / 2000;
    assert.ok(frameAt > lineStart && frameAt < lineStart + LINE_MS / 1000, `the picture is from ${frameAt.toFixed(2)} s, outside the line (${lineStart}–${lineStart + LINE_MS / 1000} s)`);
    h.say('frame', `${clip.frame.width} px wide, taken at ${frameAt.toFixed(2)} s (line ${lineStart}–${lineStart + LINE_MS / 1000} s, middle ${middle} s; mined at ${mined.at.toFixed(2)} s)`);

    // ---- the review page plays the line when the answer shows (SRS-24)
    h.step = 'review';
    await h.open(`${origin}/review.html`);
    await h.until(() => h.evaluate('/review.html', () => document.querySelector('.sentence')?.textContent || null), 'the review page shows no card');
    const played = await h.evaluate('/review.html', async () => {
      const calls = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () { const el = this; calls.push({ src: el.src.slice(0, 30), from: el.currentTime }); setTimeout(() => calls.push({ at: el.currentTime, paused: el.paused }), 1000); return play.call(this); };
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
      await new Promise((res) => setTimeout(res, 1600));
      return { calls, answer: !!document.querySelector('.answer') };
    });
    const started = played.calls.find((c) => c.src);
    const later = played.calls.find((c) => 'paused' in c);
    assert.ok(played.answer && started, `revealing the answer did not play the line: ${JSON.stringify(played)}`);
    assert.ok(later && later.at > started.from + 0.5, `the line did not keep playing: ${JSON.stringify(played.calls)}`);
    h.say('review plays the line', `${started.src}… from ${started.from.toFixed(2)} s, at ${later.at.toFixed(2)} s a second later`);
    await h.shot('/review.html', 'review');
  }

  // ------------------------------------------------------------------ a video in a shadow root
  if (h.wants('shadow')) {
    h.step = 'shadow';
    await h.open(`${site.origin}/shadow.html`);
    const o = await h.until(() => h.evaluate('shadow.html', OVERLAY).then((o) => (o.words > 2 ? o : null)), 'no subtitles over a video inside a shadow root', 40);
    h.say('shadow root', `“${o.line}” (overlay host ${o.inShadow ? 'inside' : 'outside'} the shadow root)`);
    await h.shot('shadow.html', 'shadow');
  }

  // ------------------------------------------------------------------ fullscreen
  if (h.wants('fullscreen')) {
    h.step = 'fullscreen';
    await h.open(`${site.origin}/timed.html`);
    await h.evaluate('timed.html', SEEK, [5.5, false]);
    await h.until(() => h.evaluate('timed.html', OVERLAY).then((o) => (o.words > 2 ? o : null)), 'no line before fullscreen');
    const normal = await h.evaluate('timed.html', PLACEMENT);
    assert.ok(inside(normal.popup, normal.view) && !overlaps(normal.popup, normal.line), `the popup is off screen or over the line: ${JSON.stringify(normal)}`);
    // A hidden window has no focus, and both browsers refuse fullscreen to an unfocused window: focus it.
    const win = await h.inExtension(async () => {
      const api = globalThis.browser ?? chrome;
      const [tab] = await api.tabs.query({ url: '*://127.0.0.1/timed.html*' });
      const within = (p) => Promise.race([p, new Promise((res) => setTimeout(res, 3000))]);
      if (tab) { await within(api.tabs.update(tab.id, { active: true })); await within(api.windows.update(tab.windowId, { focused: true })); }
      return tab ? { tab: tab.id, focused: (await api.windows.get(tab.windowId)).focused } : { focused: false };
    });
    await sleep(500);
    const entered = await h.evaluate('timed.html', async () => {
      window.focus();
      await new Promise((res) => setTimeout(res, 200));
      // The window manager may never answer for a window that is out of sight: do not wait forever.
      const asked = document.getElementById('box').requestFullscreen().then(() => 'granted', (e) => `denied: ${e.message}`);
      const answer = await Promise.race([asked, new Promise((res) => setTimeout(() => res('no answer within 5 s'), 5000))]);
      if (answer !== 'granted') return { error: answer, visibility: document.visibilityState, focus: document.hasFocus(), element: document.fullscreenElement?.id ?? null };
      await new Promise((res) => setTimeout(res, 1200));
      return { fullscreen: document.fullscreenElement?.id ?? null, view: [innerWidth, innerHeight] };
    });
    // Chromium enters fullscreen only in the focused window. On Hyprland a window on the hidden special
    // workspace gets focus only when nothing else holds it: while someone works in another window, the
    // check cannot run hidden. Say so rather than fail (run with --visible to check it then).
    const unfocusable = entered.error && h.browserName === 'chromium' && !win.focused;
    if (unfocusable) h.skip('fullscreen', `the hidden window could not get focus from the window manager (${entered.error}); run with --visible`);
    if (!unfocusable) {
      assert.ok(!entered.error && entered.fullscreen === 'box', `could not go fullscreen: ${JSON.stringify(entered)}`);
      await sleep(500);
      const full = await h.evaluate('timed.html', PLACEMENT);
      await h.shot('timed.html', 'fullscreen');
      assert.ok(full.hostInFullscreen, `the overlay did not move into the fullscreen element: ${JSON.stringify(full)}`);
      assert.ok(full.open && inside(full.popup, full.view), `the popup is not fully on screen in fullscreen: ${JSON.stringify(full)}`);
      assert.ok(inside(full.line, full.view), `the line is not fully on screen in fullscreen: ${JSON.stringify(full)}`);
      assert.ok(!overlaps(full.popup, full.line), `the popup covers the line in fullscreen: ${JSON.stringify(full)}`);
      assert.ok(Math.abs(full.stage.bottom - full.video.bottom) < 4 && Math.abs(full.stage.top - full.video.top) < 4, `the overlay does not follow the fullscreen video: stage ${JSON.stringify(full.stage)}, video ${JSON.stringify(full.video)}`);
      await h.evaluate('timed.html', async () => { await document.exitFullscreen().catch(() => {}); return 1; });
      h.say('fullscreen', `${full.view.width}×${full.view.height}: overlay inside the fullscreen element, popup ${JSON.stringify(full.popup)} clear of the line ${JSON.stringify(full.line)}; not fullscreen: popup ${normal.popup.top}–${normal.popup.bottom} above line ${normal.line.top}`);
    }
  }

  // ------------------------------------------------------------------ a 320×180 iframe player
  if (h.wants('small')) {
    h.step = 'small iframe';
    await h.open(`${site.origin}/small.html`);
    // Same origin, so the test can look inside the frame.
    await h.until(() => h.evaluate('small.html', () => { const w = document.getElementById('f').contentWindow; const r = w.document.querySelector('[data-mitaii="overlay"]')?.shadowRoot; return r && r.querySelectorAll('.word').length > 2 ? 1 : null; }), 'no subtitles in the small iframe', 40);
    const small = await h.evaluate('small.html', async () => {
      const w = document.getElementById('f').contentWindow, d = w.document;
      const pause = (ms) => new Promise((res) => setTimeout(res, ms));
      d.querySelector('video').pause();
      await pause(300);
      const r = d.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const word = r.querySelectorAll('.word')[1];
      r.querySelector('.stack').dispatchEvent(new w.MouseEvent('mouseenter'));
      word.dispatchEvent(new w.MouseEvent('mouseover', { bubbles: true }));
      await pause(900);
      const box = (el) => { const x = el.getBoundingClientRect(); return { left: Math.round(x.left), top: Math.round(x.top), right: Math.round(x.right), bottom: Math.round(x.bottom) }; };
      const p = r.querySelector('.popup');
      return { popup: box(p), line: box(r.querySelector('.line')), view: { width: w.innerWidth, height: w.innerHeight }, text: p.innerText.replace(/\n+/g, ' | ').slice(0, 60), scroll: [p.scrollHeight, p.clientHeight] };
    });
    await h.shot('small.html', 'small-iframe');
    assert.ok(inside(small.popup, small.view), `the popup leaves the 320×180 frame: ${JSON.stringify(small)}`);
    const covers = overlaps(small.popup, small.line);
    h.say('small iframe', `popup ${JSON.stringify(small.popup)} inside ${small.view.width}×${small.view.height}${covers ? ', over the line (no room either side)' : ', clear of the line'}; “${small.text}”`);
  }

  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nMedia checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll media checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
