// End-to-end check of mitaii on copy-protected (DRM) video, in both browsers (MINE-06, SUB-61, ENG-04).
//
// The video is Google's public Widevine test stream of the open film Sintel (the one the Shaka Player
// demo plays; licences from Google's free test licence server). A local page plays it with a tiny DASH
// player written here: it reads the manifest, asks for Widevine, gets a licence, feeds the encrypted
// segments to the video, and fetches and draws the German subtitle file itself, as streaming sites do.
// The page has a poster. Checked:
//
// - Widevine is there and the licence arrives; the video plays and mitaii sees it as protected.
// - The overlay shows the German line from the subtitle file the player fetched (the network watcher,
//   SUB-61) and lists the manifest's other languages.
// - Whether a frame of the protected video can be read back (the DRM spy draws it to a canvas).
// - Mining a line: the card's picture is the video frame when the frame is readable, and the poster
//   (orange) when it is black or unreadable (MINE-06); the sound note fits the browser.
//
//   node drm.mjs <chromium|firefox> [--shots <dir>] [--visible] [--no-build]
//
// Needs the network (the stream and the licence server) and Widevine on this machine (see
// lib/widevine.mjs); without Widevine it stops and says so.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDrmPage, FIRST_LINE } from './lib/drm-site.mjs';
import { setUp, sleep } from './lib/harness.mjs';
import { findWidevine } from './lib/widevine.mjs';

if (!findWidevine()) {
  console.error('No Widevine module on this machine: open a DRM video once in Chromium or Firefox (or set WIDEVINE_DIR to a WidevineCdm/<version> folder), then run again.');
  process.exit(2);
}

// --record (Chromium): the tab's sound is recorded while the protected video plays, as after a click on
// “Record this tab's sound for cards”. A test cannot click the toolbar, so Chromium's own switch lets the
// extension start (`--allowlisted-extension-id`, as in voices.mjs), with `tabCapture` granted in the build.
const record = process.argv.includes('--record');
if (record && process.argv[2] === 'firefox') {
  console.error('Firefox has no tabCapture: nothing to record with.');
  process.exit(2);
}
/** Chromium names an unpacked extension after its folder. */
function extensionId() {
  const dir = path.join(fs.realpathSync(process.env.E2E_EXTENSION_DIR ?? fileURLToPath(new URL('../extension/.output/', import.meta.url))), 'chrome-mv3');
  return [...createHash('sha256').update(dir).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}
// --mute-audio also empties what a tab recording hears (found with the control below), so this run goes without
// it and keeps quiet itself: capturing a tab takes its sound away from the speakers, the recorder's playback is
// cut below, nothing sounds before the capture runs, and everything is muted before it ends.
if (record) process.env.E2E_SPEAKERS = '1';
const h = await setUp('drm.mjs', {
  ...(record && { env: { WXT_E2E_VOICES: '1' } }),
  launch: {
    drm: true,
    extensions: [fileURLToPath(new URL('./drm-spy/', import.meta.url))],
    // Read at the start of the browser, when the build and its folder (which names the extension) are known.
    get args() { return record ? [`--allowlisted-extension-id=${extensionId()}`] : []; },
  },
});
const { b, site } = h;
console.log(`Widevine ${b.widevine ?? '(Firefox downloads it)'}`);

// Subtitles from the other local host, served with `Access-Control-Allow-Origin: *` like a CDN's.
await addDrmPage(site.dir, { subtitleOrigin: site.origin.replace('127.0.0.1', 'localhost') });

const PAGE = '/drm/player.html';
const OVERLAY = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  return { has: !!r, line: r?.querySelector('.line')?.textContent ?? '', words: r ? r.querySelectorAll('.word').length : 0, message: r?.querySelector('.message:not([hidden])')?.textContent ?? '', t: v.currentTime, player: window.__player, protected: !!v.mediaKeys, paused: v.paused };
};

try {
  await sleep(2000);
  const origin = await h.extensionOrigin();

  // ---------------------------------------------------------------- Widevine plays
  h.step = 'widevine';
  await h.open(`${site.origin}${PAGE}`);
  // Firefox starts its Widevine plugin process on first use, and the player loads ~50 s of video first.
  const playing = await h.until(() => h.evaluate(PAGE, () => {
    const v = document.querySelector('video');
    if (String(window.__player).startsWith('failed')) throw new Error(`the player ${window.__player}`);
    return v.currentTime > 105 && !v.paused ? { t: v.currentTime, protected: !!v.mediaKeys, size: [v.videoWidth, v.videoHeight] } : { error: `player: ${window.__player}, t=${v.currentTime}` };
  }).then((x) => x ?? { error: 'no answer from the page' }), 'the protected video did not play', 120);
  const spy = await h.evaluate(PAGE, () => window.__e2eDrmNow());
  assert.ok(playing.protected, 'the video has no MediaKeys: it is not protected');
  assert.ok(spy.keySystems.some((k) => k.keySystem === 'com.widevine.alpha' && k.result === 'granted'), `Widevine not granted: ${JSON.stringify(spy.keySystems)}`);
  assert.ok(spy.events.some((e) => /licence accepted/.test(e)), `no licence: ${spy.events.join(' | ')}`);
  h.say('widevine', `licence accepted, playing at ${playing.t.toFixed(1)} s, ${playing.size.join('×')}, protected (MediaKeys set)`);

  // ---------------------------------------------------------------- subtitles from the player's request
  h.step = 'subtitles';
  const shown = await h.until(() => h.evaluate(PAGE, OVERLAY).then((o) => (FIRST_LINE.test(o.line) ? o : { error: JSON.stringify(o) })), 'the overlay did not show the first German line', 40);
  await h.shot(PAGE, 'line');
  const sources = await h.inExtension(async () => {
    const all = await (globalThis.browser ?? chrome).storage.session.get(null);
    return Object.values(all).filter(Array.isArray).flat().flatMap((f) => f.state?.sources ?? []).map((s) => `${s.origin}:${s.lang ?? '?'}${s.lines != null ? `:${s.lines}` : ''}${s.error ? `:ERROR ${s.error}` : ''}`);
  });
  h.say('subtitles', `“${shown.line}” (${shown.words} words) at ${shown.t.toFixed(1)} s; sources ${sources.join(', ')}`);

  if (record) {
    // ---------------------------------------------------------------- a card with the protected line's sound
    h.step = 'record';
    const tabId = await h.inExtension(async (page) => (await chrome.tabs.query({})).find((t) => t.url?.includes(page)).id, PAGE);
    // The recorder's own document, opened first so that its level can be watched beside it.
    await h.inExtension(async () => { await chrome.offscreen.createDocument({ url: '/offscreen.html', reasons: ['USER_MEDIA'], justification: 'check' }); return 1; });
    const recorder = await h.until(async () => (await b.browser.targets().find((t) => t.url().includes('/offscreen.html'))?.asPage()) ?? null, 'the recorder page did not open', 15);
    const recorderSaid = [];
    recorder.on('console', (m) => recorderSaid.push(m.text().slice(0, 200)));
    await recorder.evaluate(() => {
      // What the background asks of the recorder, for a run that fails.
      globalThis.__asked = [];
      chrome.runtime.onMessage.addListener((m) => { if (m?.type?.startsWith('captureOffscreen:')) globalThis.__asked.push({ now: Date.now(), ...m, streamId: undefined }); return false; });
      const make = AudioContext.prototype.createMediaStreamSource;
      AudioContext.prototype.createMediaStreamSource = function (stream) {
        const source = make.call(this, stream);
        // The recorder plays the tab back for the learner; here nobody is to hear it.
        const connect = source.connect.bind(source);
        source.connect = (to, ...rest) => (to === this.destination ? to : connect(to, ...rest));
        const meter = this.createAnalyser();
        meter.fftSize = 32768;
        source.connect(meter);
        globalThis.__meter = { meter, context: this, track: stream.getAudioTracks()[0] };
        return source;
      };
    });
    const level = () => recorder.evaluate(() => {
      const m = globalThis.__meter;
      if (!m) return 'nothing opened';
      const x = new Float32Array(m.meter.fftSize);
      m.meter.getFloatTimeDomainData(x);
      return { rms: +Math.sqrt(x.reduce((n, v) => n + v * v, 0) / x.length).toFixed(5), context: m.context.state, rate: m.context.sampleRate, track: m.track.readyState, muted: m.track.muted };
    });
    const started = await h.message({ type: 'capture:tabStart', tabId });
    assert.equal(started?.running, true, `recording did not start: ${JSON.stringify(started)}`);
    assert.equal((await level()).track, 'live', 'the capture is not running: no sound is started');
    try {
    // The page starts its video muted, as sites must; a muted video gives a tab without sound. (The browser
    // itself runs with --mute-audio: nothing comes out of this computer's speakers.)
    await h.evaluate(PAGE, () => { const v = document.querySelector('video'); v.muted = false; v.volume = 0.15; return v.play().then(() => 1); });
    // What the recorder makes of the last seconds, asked from the background as the product does (asked from a
    // page, the background answers first).
    const worker = await (await b.browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith(origin))).worker();
    const raw = async () => ({
      level: await level(),
      page: await h.evaluate(PAGE, () => { const v = document.querySelector('video'); return { muted: v.muted, paused: v.paused, t: v.currentTime, heard: v.webkitAudioDecodedByteCount, buffered: v.buffered.length ? v.buffered.end(v.buffered.length - 1) : 0 }; }),
      clip: await worker.evaluate(async (tabId) => {
        const wallTo = Date.now() - 500;
        const clip = await chrome.runtime.sendMessage({ type: 'captureOffscreen:clip', tabId, pieces: [{ mediaFrom: 0, mediaTo: 4000, wallFrom: wallTo - 4000, wallTo, rate: 1 }], startMs: 0, endMs: 4000, options: { targetLufs: null } });
        return clip ? { ...clip, data: clip.data?.length } : clip;
      }, tabId).catch((e) => e.message),
    });
    // The control: sounds without protection in the same tab, with the film stopped. Without it a silent film
    // could as well be this browser's --mute-audio or a recorder that hears nothing.
    const control = {};
    await h.evaluate(PAGE, () => { document.querySelector('video').pause(); return 1; });
    await sleep(1500);
    control.nothing = (await level()).rms;
    await h.evaluate(PAGE, async () => {
      const c = (window.__tone = new AudioContext());
      await c.resume();
      const o = c.createOscillator();
      const g = c.createGain();
      g.gain.value = 0.02;
      o.connect(g).connect(c.destination);
      o.start();
      return c.state;
    });
    await sleep(2000);
    control.tone = (await level()).rms;
    await h.evaluate(PAGE, async () => {
      await window.__tone.close();
      const rate = 16000, n = rate * 8, wav = new DataView(new ArrayBuffer(44 + n * 2));
      const text = (at, t) => [...t].forEach((ch, i) => wav.setUint8(at + i, ch.charCodeAt(0)));
      text(0, 'RIFF'); wav.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
      wav.setUint32(24, rate, true); wav.setUint32(28, rate * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); text(36, 'data'); wav.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) wav.setInt16(44 + i * 2, Math.sin((i / rate) * 2 * Math.PI * 330) * 600, true);
      const a = (window.__plain = new Audio(URL.createObjectURL(new Blob([wav.buffer], { type: 'audio/wav' }))));
      await a.play();
      return 1;
    });
    await sleep(2500);
    control.plainAudio = (await level()).rms;
    await h.evaluate(PAGE, async () => { window.__plain.pause(); await document.querySelector('video').play(); return 1; });
    h.note(`  the same tab without protection, as recorded: ${JSON.stringify(control)}`);
    assert.ok(control.nothing < 0.0005 && control.tone > 0.002 && control.plainAudio > 0.002, `the recorder does not hear this tab at all, so nothing can be said about the film: ${JSON.stringify(control)}`);
    await sleep(6000);
    h.note(`  4 s of the tab from the recorder: ${JSON.stringify(await raw())}`);
    // A whole line has to be played while recording: the next one, from its start.
    const before = await h.evaluate(PAGE, OVERLAY);
    const next = await h.until(() => h.evaluate(PAGE, OVERLAY).then((o) => (o.line && o.line !== before.line && o.words > 1 ? o : { error: JSON.stringify(o) })), 'no next line while recording', 60);
    await sleep(1200);
    await h.evaluate(PAGE, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
      window.__notes = [];
      setInterval(() => { const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot; const m = [r?.querySelector('.message:not([hidden])')?.textContent, r?.querySelector('.toast.open')?.innerText].filter(Boolean).join(' / '); if (m && window.__notes.at(-1) !== m) window.__notes.push(m); }, 200);
      return 1; });
    const card = await h.until(async () => (await h.records('cards')).find((c) => c.kind === 'sentence') ?? { error: 'no card' }, 'the card was not saved', 20);
    const heard = await h.until(() => h.inExtension(async (sceneId) => {
      const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
      const clip = (await new Promise((res) => { const r = db.transaction('media').objectStore('media').get(sceneId); r.onsuccess = () => res(r.result); }))?.audio;
      db.close();
      if (!clip) return { error: 'no sound with the card yet' };
      const bytes = clip.data instanceof Blob ? await clip.data.arrayBuffer() : typeof clip.data === 'string' ? await (await fetch(clip.data)).arrayBuffer() : clip.data;
      const size = bytes.byteLength;
      const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes);
      const x = audio.getChannelData(0);
      let sum = 0, peak = 0;
      for (const v of x) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
      return { mime: clip.mime, size, seconds: +audio.duration.toFixed(2), rms: +Math.sqrt(sum / x.length).toFixed(4), peak: +peak.toFixed(3) };
    }, card.scenes[0].id), 'the card got no sound', 40).catch(async (e) => {
      const c = (await h.records('cards')).find((x) => x.id === card.id);
      const note = await h.evaluate(PAGE, OVERLAY);
      throw new Error(`${e.message}; missing: ${c?.scenes[0]?.audioMissing}; scene: ${JSON.stringify(c?.scenes[0]?.source)}; notes: ${JSON.stringify(await h.evaluate(PAGE, () => window.__notes))}; asked: ${JSON.stringify(await recorder.evaluate(() => globalThis.__asked.slice(-6)))}; recorder said: ${JSON.stringify(recorderSaid)}; note: ${note.message}; recorder: ${JSON.stringify(await raw())}`);
    });
    const scene = (await h.records('cards')).find((c) => c.id === card.id).scenes[0];
    assert.equal(scene.audioMissing, undefined, `the card says its sound is missing: ${scene.audioMissing}`);
    assert.ok(heard.seconds > 0.5, JSON.stringify(heard));
    assert.ok(heard.rms > 0.002, `the recorded sound is silence: ${JSON.stringify(heard)}`);
    const status = await h.message({ type: 'capture:tabStatus', tabId });
    assert.ok(status.running && status.protectedVideo, JSON.stringify(status));
    h.say('record', `“${next.line}” saved with its sound from the protected tab: ${JSON.stringify(heard)}; recording was started by the test's switch, not by a click`);
    } finally {
      // Quiet first: when the capture ends, the tab is heard again.
      await h.evaluate(PAGE, () => { document.querySelector('video').muted = true; document.querySelector('video').pause(); window.__plain?.pause(); void window.__tone?.close?.().catch(() => {}); return 1; }).catch(() => {});
      await h.message({ type: 'capture:tabStop', tabId }).catch(() => {});
    }
    console.log(`\nall ${h.results.length} checks passed in ${b.version}`);
  } else {
  // ---------------------------------------------------------------- can the frame be read?
  h.step = 'frame';
  const frame = (await h.evaluate(PAGE, () => window.__e2eDrmNow())).videos[0]?.frame ?? 'no video';
  h.say('frame', `a canvas copy of the protected video reads as: ${frame}`);

  // ---------------------------------------------------------------- mining: picture or poster, sound note
  h.step = 'mine';
  await h.until(() => h.evaluate(PAGE, OVERLAY).then((o) => (o.words > 0 && !o.paused ? o : { error: JSON.stringify(o) })), 'no line to mine', 40);
  const mined = await h.evaluate(PAGE, async () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const line = r.querySelector('.line').textContent;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
    // The toast says the card was saved; notes about the picture and the sound come in the message line.
    const notes = new Set();
    let toast = '';
    for (let i = 0; i < 25; i++) {
      await new Promise((res) => setTimeout(res, 200));
      toast ||= r.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '';
      const m = r.querySelector('.message:not([hidden])')?.textContent;
      if (m) notes.add(m);
    }
    return { line, toast, notes: [...notes].join(' / ') };
  });
  assert.match(mined.toast, /saved/i, `mining the line: ${mined.toast}`);
  const card = await h.until(async () => {
    const cards = await h.records('cards');
    return cards.find((c) => c.kind === 'sentence') ?? { error: 'no sentence card yet' };
  }, 'the mined card was not saved', 20);
  const picture = await h.inExtension(async (sceneId) => {
    const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
    const media = await new Promise((res) => { const r = db.transaction('media').objectStore('media').get(sceneId); r.onsuccess = () => res(r.result); }); /* MINE-25: frames are files now */ for (const x of [media]) if (x && !x.data && x.frame instanceof Blob) x.data = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(x.frame); });
    db.close();
    if (!media?.data) return { source: media?.frameSource ?? null, colour: null, media: media ? Object.keys(media) : null };
    const img = new Image();
    img.src = media.data;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) { sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; }
    const n = d.length / 4;
    return { source: media.frameSource ?? null, colour: sum.map((x) => Math.round(x / n)), size: [c.width, c.height] };
  }, card.scenes[0].id);
  const orange = picture.colour && picture.colour[0] > 200 && picture.colour[1] > 100 && picture.colour[1] < 170 && picture.colour[2] < 60;
  if (/^picture/.test(frame)) {
    assert.equal(picture.source, 'video', `the frame was readable, yet the card's picture is ${JSON.stringify(picture)}`);
    assert.ok(!orange, 'the frame was readable, yet the card shows the poster');
  } else {
    assert.equal(picture.source, 'poster', `the frame reads as “${frame}”, so the card should show the poster, not ${JSON.stringify(picture)} (toast: ${mined.toast}; notes: ${mined.notes}; scene: ${JSON.stringify(card.scenes[0]).slice(0, 300)})`);
    assert.ok(orange, `the card's picture is not the orange poster: average colour ${picture.colour}`);
    // The learner is told once why the picture is the poster (the note may be replaced by the sound note at once).
    const explained = await h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('capture')).capture?.explainedBlackFrames ?? false);
    assert.ok(explained, 'the black-frame explanation was not given');
  }
  const soundNote = b.name === 'firefox' ? /cannot record the sound of protected/i : /Record this tab/i;
  assert.match(mined.notes, soundNote, `the sound note for a protected video in ${b.name}: ${mined.notes}`);
  h.say('mine', `“${mined.line}”; ${mined.toast}; the card's picture: ${picture.source} (${picture.size?.join('×') ?? 'none'}, average colour ${picture.colour}); notes: ${mined.notes}`);

  // ---------------------------------------------------------------- the sound: what the card and the toolbar say (W32)
  h.step = 'sound';
  const reason = b.name === 'firefox' ? 'protectedFirefox' : 'protectedNeedsTab';
  const noted = await h.until(async () => {
    const c = (await h.records('cards')).find((x) => x.id === card.id);
    return c?.scenes[0]?.audioMissing ? c : { error: `the card has no reason for its missing sound: ${JSON.stringify(c?.scenes[0])}` };
  }, 'the card did not keep why it has no sound', 20);
  assert.equal(noted.scenes[0].audioMissing, reason);
  assert.ok(noted.flags?.includes('audio'), `the inbox flag is not raised: ${JSON.stringify(noted.flags)}`);
  const toolbar = await h.inExtension(async (page) => {
    const api = globalThis.browser ?? chrome;
    const tab = (await api.tabs.query({})).find((t) => t.url?.includes(page));
    const reply = await api.runtime.sendMessage({ type: 'capture:tabStatus', tabId: tab.id });
    const status = reply?.value ?? reply; // module replies come wrapped as { ok, value }
    const action = api.action;
    return { status, badge: action?.getBadgeText ? await action.getBadgeText({ tabId: tab.id }) : null, title: action?.getTitle ? await action.getTitle({ tabId: tab.id }) : null };
  }, PAGE);
  assert.equal(toolbar.status?.protectedVideo, true, `the background does not know the tab plays a protected video: ${JSON.stringify(toolbar)}`);
  // What this Firefox offers for recording a tab (MINE-06 asks again with every version).
  const routes = await h.inExtension(async () => {
    const api = globalThis.browser ?? chrome;
    return { tabCapture: typeof api.tabCapture, captureTab: typeof api.tabs?.captureTab, getDisplayMedia: typeof navigator.mediaDevices?.getDisplayMedia };
  });
  h.say('routes', `in ${b.version}: tabCapture ${routes.tabCapture}, tabs.captureTab ${routes.captureTab} (pictures only), getDisplayMedia ${routes.getDisplayMedia} (needs the screen-sharing prompt)`);
  // The badge may show the due cards' count (SRS-31, wave 7); only the recording marks are wrong here.
  if (b.name === 'firefox') assert.ok(!/[♪●]/.test(toolbar.badge ?? ''), `Firefox cannot record a tab, yet the button shows “${toolbar.badge}”`);
  else {
    assert.equal(toolbar.badge, '♪', `the toolbar button does not offer recording: ${JSON.stringify(toolbar)}`);
    assert.match(toolbar.title, /record this tab’s sound/i);
  }
  h.say('sound', `card: “${reason}”, inbox flag raised; toolbar ${toolbar.badge ? `“${toolbar.badge}” “${toolbar.title}”` : 'unmarked'}; status ${JSON.stringify(toolbar.status)}`);
  await h.open(`${origin}/review.html`).catch(() => {});
  console.log(`\nall ${h.results.length} checks passed in ${b.version}`);
  }
} catch (error) {
  console.error(`✗ ${h.step}: ${error.message}`);
  await h.shot(PAGE, `failed-${h.step}`).catch(() => {});
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
