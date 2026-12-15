// PLAT-10 on a real third-party site (W29): the any-site overlay run end to end by script, in a fresh
// profile with mitaii turned on for that site only, as a learner would have it. Two sites, both free
// of DRM and of login:
//
// - commons (default)  Wikimedia Commons. A file page plays the video in its own player (MediaWiki's
//   TimedMediaHandler, video.js) from upload.wikimedia.org, another origin without CORS, and lists the
//   subtitles the community wrote as <track> elements served by the wiki's API. The video is
//   “ADA-Video Mach mit bei Wikipedia” (Alexander Lehmann and Lena Schall for Wikimedia Deutschland,
//   CC BY-SA 4.0), spoken German with German subtitles. The page shows a picture with a play button;
//   the script clicks it, which opens the wiki's player. Because of the other origin, the card's
//   picture is the poster and it has no sound; the script checks that mitaii says why.
// - ard  ARD Mediathek, “Bettina Tietjen – die Talklady im Porträt” (NDR, online until 2028-08, not
//   geoblocked). The player fetches its subtitles as EBU-TT-D (TTML) from an address without a file
//   extension, which mitaii sniffs; the video is readable, so the card has a video frame and sound.
//   The script clicks the poster and the player's own “Untertitel einschalten”.
//
// The script then mutes, seeks and plays the video from script.
//
// - line    mitaii picks the German track from the page and shows its line over the video
// - lookup  hovering a word opens its popup with the dictionary meaning
// - mine    E while a line plays: a sentence card with a picture and a sound clip that decodes and is not
//           silent (or, where the browser refuses, what mitaii did instead and what it told the learner)
//
//   node real-site.mjs <chromium|firefox> [--site commons|ard] [--shots dir] [--no-build]
import assert from 'node:assert/strict';
import { setUp, sleep } from './lib/harness.mjs';

const SITES = {
  commons: {
  host: 'commons.wikimedia.org',
  url: 'https://commons.wikimedia.org/wiki/File:ADA-Video_Mach_mit_bei_Wikipedia.webm',
  part: 'ADA-Video_Mach_mit',
  // The first subtitle runs 6–13 s, the second 13–18 s (TimedText:ADA-Video Mach mit bei Wikipedia.webm.de.srt).
  first: { at: 7, starts: 'Also, es gibt da dieses' },
  mine: { from: 12.4, after: 14.5, end: 18.4, starts: 'Aber du fühlst dich' },
  // The video comes from upload.wikimedia.org without CORS: no page script may read its picture or sound.
  crossSite: true,
  word: 'Thema',
  // The file page shows a picture with a play button; the button opens the wiki's player (video.js)
  // with the video and its subtitle tracks, as a learner's click would.
  start: async () => {
    await h.until(() => h.evaluate(SITE.part, () => { const a = document.querySelector('.mw-tmh-play'); a?.click(); return a ? 1 : null; }), 'no play button on the page', 30);
    await h.until(() => h.evaluate(SITE.part, () => (document.querySelector('video.vjs-tech')?.currentSrc ? 1 : null)), 'the wiki\'s player did not open', 30);
  },
  },
  // ARD Mediathek, Germany's public broadcasters' media library: “Bettina Tietjen – die Talklady im
  // Porträt” (NDR, available until August 2028, not geo-blocked). HLS through Media Source (a blob: URL,
  // so frames and sound are readable), and the broadcaster's own German subtitles, which the player
  // fetches as WebVTT only once its subtitle button (“Untertitel einschalten”) is pressed.
  ard: {
    host: 'ardmediathek.de',
    url: 'https://www.ardmediathek.de/video/Y3JpZDovL25kci5kZS9wcm9wbGFuXzE5NjI0MjkwN19nYW56ZVNlbmR1bmc',
    part: 'ardmediathek.de/video',
    // Cue 5 runs 13.8–17.24 s, cue 8 22.8–25.84 s (player-service/subtitle/webvtt/urn:ard:subtitle:bca3502cd1bfe43a.vtt).
    first: { at: 15, starts: 'Ich kenne niemanden' },
    mine: { from: 21.6, after: 23.4, end: 26.4, starts: 'Bettina hat ihre Neugier' },
    crossSite: false,
    word: 'offen',
    start: async () => {
      // The page's own play button (on the poster), then the player's subtitle button.
      await h.until(() => h.evaluate(SITE.part, () => { const b = document.querySelector('.ardplayer-button-posterframe, [aria-label^="Wiedergabe"]'); b?.click(); return b ? 1 : null; }), 'no play button in the player', 30);
      await h.until(() => h.evaluate(SITE.part, () => (document.querySelector('video')?.currentSrc ? 1 : null)), 'the player did not start', 30);
      await h.until(() => h.evaluate(SITE.part, () => { const b = document.querySelector('[aria-label="Untertitel einschalten"]'); b?.click(); return b ? 1 : null; }), 'no subtitle button in the player', 20);
    },
  },
};

const h = await setUp('real-site.mjs', { env: { WXT_E2E_ALL_SITES: '1' } });
const { b, site } = h;
const siteArg = process.argv.indexOf('--site');
const SITE = SITES[siteArg < 0 ? 'commons' : process.argv[siteArg + 1]];
if (!SITE) { console.error(`--site must be one of ${Object.keys(SITES).join(', ')}`); process.exit(2); }
h.prefix = `real-site-${siteArg < 0 ? 'commons' : process.argv[siteArg + 1]}`;

/** Page-side: the largest video, its tracks and mitaii's line. */
const STATE = () => {
  // The wiki keeps an empty placeholder <video> where the player was; the playing one has a source.
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc || x.src || x.querySelector('source')).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  // Toasts (with an action) and the message line (notes such as why a card has no sound).
  const message = r?.querySelector('.message:not([hidden])')?.textContent ?? '';
  const toast = [r?.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '', message].filter(Boolean).join(' / ');
  return {
    t: v?.currentTime ?? 0,
    paused: v?.paused ?? true,
    ready: v?.readyState ?? 0,
    src: (v?.currentSrc ?? '').slice(0, 120),
    crossOrigin: v?.crossOrigin ?? null,
    tracks: v ? [...v.textTracks].map((t) => `${t.language}:${t.mode}`) : [],
    overlay: Boolean(r),
    words: r ? r.querySelectorAll('.line .word').length : 0,
    line: r?.querySelector('.line')?.textContent ?? '',
    toast,
    // For diagnosis: subtitle files the page fetched, and what mitaii's message line says.
    subtitleRequests: performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /subtitle|\.vtt|\.srt|ttml|timedtext/i.test(u)).map((u) => u.slice(0, 110)),
    subtitleButtons: [...document.querySelectorAll('[aria-label*="ntertitel"]')].map((x) => x.getAttribute('aria-label')),
  };
};

/** Page-side: mutes the largest video, seeks and plays (or pauses). The wiki's player loads nothing before play (preload none). */
const PLAY = async ([at, play]) => {
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc || x.src || x.querySelector('source')).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  v.muted = true;
  if (v.readyState < 1) { await v.play().catch(() => {}); await new Promise((res) => { if (v.readyState >= 1) res(); v.addEventListener('loadedmetadata', res, { once: true }); setTimeout(res, 15000); }); }
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = at; setTimeout(done, 8000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return v.readyState;
};

/** Can a canvas read the video's picture? Run in the page, and (Chromium) in mitaii's content-script world. */
const CANVAS = () => {
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  try {
    const c = document.createElement('canvas');
    c.width = 16; c.height = 9;
    const x = c.getContext('2d');
    x.drawImage(v, 0, 0, 16, 9);
    const d = x.getImageData(0, 0, 16, 9).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    return `readable (mean ${Math.round(sum / (d.length / 4) / 3)})`;
  } catch (e) {
    return `${e.name}: ${e.message}`.slice(0, 140);
  }
};

/** Chromium: runs `fn` in the extension's content-script world of the tab (DevTools protocol). */
async function inContentScript(urlPart, fn) {
  const page = (await b.browser.pages()).find((p) => p.url().includes(urlPart));
  const session = await page.createCDPSession();
  const contexts = [];
  session.on('Runtime.executionContextCreated', (e) => contexts.push(e.context));
  await session.send('Runtime.enable');
  await sleep(300);
  const ctx = contexts.find((c) => c.origin?.startsWith('chrome-extension://') && c.auxData?.frameId === page.mainFrame()._id);
  if (!ctx) { await session.detach(); return 'no content-script world found'; }
  const reply = await session.send('Runtime.evaluate', { expression: `(${fn})()`, contextId: ctx.id, returnByValue: true });
  await session.detach();
  return reply.exceptionDetails ? `error ${reply.exceptionDetails.text}` : reply.result.value;
}

try {
  await sleep(1500);
  const origin = await h.extensionOrigin();
  // Turned on for this site only (the test build holds every host, so no prompt is needed).
  await h.inExtension(async (host) => { await (globalThis.browser ?? chrome).storage.local.set({ sites: { hosts: [host], all: false } }); return 1; }, SITE.host);
  await sleep(1000);

  h.step = 'line';
  const t0 = Date.now();
  await h.open(SITE.url);
  await SITE.start();
  await h.evaluate(SITE.part, PLAY, [SITE.first.at, false]);
  const first = await h.until(() => h.evaluate(SITE.part, STATE).then((s) => (s.words > 2 && s.line.startsWith(SITE.first.starts) ? s : { error: JSON.stringify(s) })), `no German line over the video (wanted “${SITE.first.starts}…”)`, 60);
  h.say('line', `“${first.line}” at ${first.t.toFixed(1)} s; tracks ${first.tracks.join(', ')}; video ${first.src} (crossorigin ${first.crossOrigin}) (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  await h.shot(SITE.part, 'line');

  h.step = 'lookup';
  const popup = await h.evaluate(SITE.part, async (wanted) => {
    const pause = (ms) => new Promise((res) => setTimeout(res, ms));
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const word = [...r.querySelectorAll('.line .word')].find((w) => w.textContent === wanted) ?? r.querySelectorAll('.line .word')[2];
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
    word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await pause(1200);
    const p = r.querySelector('.popup');
    return { word: word.textContent, open: Boolean(p && getComputedStyle(p).display !== 'none' && p.innerText.trim()), text: p?.innerText.split('\n').slice(0, 4).join(' | ') ?? '' };
  }, SITE.word);
  assert.ok(popup.open, `hovering “${popup.word}” opened no popup`);
  h.say('lookup', `${popup.word}: ${popup.text}`);
  await h.shot(SITE.part, 'lookup');
  await h.evaluate(SITE.part, async () => { const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave')); await new Promise((res) => setTimeout(res, 500)); return 1; });

  h.step = 'mine';
  // Play from just before the second line, so the rolling recording holds all of it.
  await h.evaluate(SITE.part, PLAY, [SITE.mine.from, true]);
  const playing = await h.until(() => h.evaluate(SITE.part, STATE).then((s) => (s.t > SITE.mine.after && s.line.startsWith(SITE.mine.starts) ? s : { error: JSON.stringify(s) })), `the video did not play into “${SITE.mine.starts}…”`, 40);
  const mined = await h.evaluate(SITE.part, async () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const line = r.querySelector('.line').textContent;
    const started = performance.now();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
    // The first card from a video whose picture cannot be read waits for the poster.
    let toast = '';
    while (!/saved/i.test(toast) && performance.now() - started < 8000) {
      await new Promise((res) => setTimeout(res, 100));
      toast = r.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '';
    }
    return { line, toast, ms: Math.round(performance.now() - started) };
  });
  assert.match(mined.toast, /saved/i, `mining the line: “${mined.toast}”`);
  // Everything mitaii says while the line plays out (a toast about the picture or the sound).
  const toasts = new Set([mined.toast]);
  await h.until(async () => { const st = await h.evaluate(SITE.part, STATE); if (st.toast) toasts.add(st.toast); return st.t > SITE.mine.end ? st : { error: JSON.stringify(st) }; }, 'the video stopped before the line ended', 30);
  await h.until(async () => ((await h.records('cards')).some((x) => x.kind === 'sentence') ? 1 : null), 'the mined card was not saved', 20);
  // The sound is added once the line has played out; give it time, then take the card as it is.
  let card;
  for (let i = 0; i < 40; i++) {
    card = (await h.records('cards')).find((x) => x.kind === 'sentence');
    if (card.scenes[0].hasAudio !== undefined) break;
    const st = await h.evaluate(SITE.part, STATE);
    if (st.toast) toasts.add(st.toast);
    await sleep(500);
  }
  const after = await h.evaluate(SITE.part, STATE);
  if (after.toast) toasts.add(after.toast);
  const scene = card.scenes[0];
  const media = await h.inExtension(async (sceneId) => {
    const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
    const m = await new Promise((res) => { const r = db.transaction('media').objectStore('media').get(sceneId); r.onsuccess = () => res(r.result); }); /* MINE-25: frames are files now */ for (const x of [m]) if (x && !x.data && x.frame instanceof Blob) x.data = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(x.frame); });
    db.close();
    const out = { frame: (m?.data ?? '').slice(0, 23), frameSource: m?.frameSource ?? 'video' };
    if (m?.data) {
      // How bright the picture is: a black frame (a refused read) would be near 0.
      const img = await createImageBitmap(await (await fetch(m.data)).blob());
      const canvas = new OffscreenCanvas(64, 36);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, 64, 36);
      const px = ctx.getImageData(0, 0, 64, 36).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
      out.brightness = Math.round(sum / (px.length / 4));
      out.size = [img.width, img.height];
    }
    if (m?.audio?.data) {
      const bytes = await (await fetch(m.audio.data)).arrayBuffer();
      const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes);
      const ch = decoded.getChannelData(0);
      let sum = 0;
      for (const x of ch) sum += x * x;
      Object.assign(out, { mime: m.audio.mime, ms: Math.round(decoded.duration * 1000), rms: Number(Math.sqrt(sum / ch.length).toFixed(4)) });
    }
    return out;
  }, scene.id);
  h.note(`canvas read of the video: page ${await h.evaluate(SITE.part, CANVAS)}${b.name === 'chromium' ? `; mitaii's content script ${await inContentScript(SITE.part, CANVAS)}` : ''}`);
  h.note(`card: “${scene.sentence}”, source ${JSON.stringify({ site: scene.source?.site, title: scene.source?.title, url: scene.source?.url?.slice(0, 80) })}, hasFrame ${scene.hasFrame}, hasAudio ${scene.hasAudio}, flags ${JSON.stringify(card.flags ?? [])}`);
  h.note(`media: ${JSON.stringify(media)}; toasts: ${[...toasts].filter(Boolean).map((x) => `“${x}”`).join(', ')}`);
  assert.ok(scene.sentence.startsWith(SITE.mine.starts), `the card holds “${scene.sentence}”`);
  assert.ok(scene.hasFrame && /^data:image\//.test(media.frame), 'the card has no picture');
  assert.ok(media.brightness > 8, `the card's picture is black (brightness ${media.brightness})`);
  const said = [...toasts].join(' ');
  if (SITE.crossSite) {
    // The video comes from another site without CORS: the browser lets nobody on the page copy its
    // picture or sound. mitaii uses the poster and says so; for the sound it says why there is none.
    assert.equal(media.frameSource, 'poster', 'the picture of a cross-site video is not the poster');
    assert.match(said, /does not let extensions copy pictures/, `nothing said why the picture is the poster: ${said}`);
    assert.ok(!scene.hasAudio, 'a cross-site video gave sound after all: update this check');
    // Chromium refuses to capture the stream; Firefox captures it but hands over silence.
    assert.match(said, /does not let mitaii record its sound|recording was silent/, `nothing said why the card has no sound: ${said}`);
    h.say('mine', `“${mined.line}”: saved in ${mined.ms} ms; picture = the video's poster ${media.size?.join('×')} (brightness ${media.brightness}), explained; no sound, explained (“${/recording was silent/.test(said) ? 'The recording was silent…' : 'This video does not let mitaii record its sound…'}”) (the video is served from another site without CORS, so the browser refuses both)`);
  } else {
    assert.ok(scene.hasAudio && media.rms > 0.005, `the card's sound is missing or silent (${JSON.stringify(media)})`);
    h.say('mine', `“${mined.line}”: saved in ${mined.ms} ms; picture ${media.size?.join('×')} (${media.frameSource}, brightness ${media.brightness}), ${media.mime} ${media.ms} ms, RMS ${media.rms}; line played to ${playing.t.toFixed(1)} s when E was pressed`);
  }

  console.log(`\nThe overlay ran end to end on ${SITE.host} in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  await h.shot(SITE.part, 'failure').catch(() => {});
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
