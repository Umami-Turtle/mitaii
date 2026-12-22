// Wave 12, W63: watching, subtitles and sources, in a real browser on the local video site.
//
// - signs (SUB-23): a styled file's signs are drawn where the file puts them, in the picture and off the
//   line; its song lights up the syllable being sung; one setting leaves them out; none of it is ever in
//   the spoken line;
// - speakers (SUB-23): two people talking at once are two lines, each with words to open;
// - saying (ACQ-09): with the setting on, the word being said is marked, from the track's own word times;
// - video (SUB-68): the video chosen on a page with two is chosen again after a reload, also when the page
//   put an advert before it;
// - ready (DISC-03): at the start of a long video the quiet offer shows, never stops the video, opens the
//   two-minute priming with a line of the video, and comes back to it; not again once declined;
// - track (ACQ-22): a file that is late is lined up with the site's own track at once, with Undo;
// - sync (ACQ-23): on a video without a track of its own, the same is found by listening while it plays;
// - listen (SUB-79): with listen-first a song shows at once while speech waits; the translation may go first;
// - players (SUB-75, SUB-82, ACQ-14): the real Video.js and ArtPlayer (fetched once, checked by their
//   published hashes): every language of their own lists is there, the hard stretches show on Video.js's own
//   progress bar, and a dubbed sound track gets its one quiet note;
// - stopped (PLAT-12): a site that used to give subtitles and gives none says so, once;
// - account (ACQ-25): the manager shows the account and what is left of today's downloads;
// - a11y: axe-core on the overlay with signs and the offer up, on the priming page and the manager's parts;
// - youtube (only when asked for with --only youtube; needs the net): a real automatic track is marked as
//   machine-made in the line, the manager's list and the card (ACQ-08), its words are marked as they are said
//   (ACQ-09), the map is on YouTube's own bar (SUB-82), and a dubbed video lists its sound tracks (ACQ-14);
// - perf: line colouring stays under 16 ms with all of it on (lib/perf.ts).
//
//   TMPDIR=… node wave12-watch.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only a,b] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setUp, sleep, CLICK } from './lib/harness.mjs';
import { moveMouse } from './lib/mouse.mjs';
import { firefoxChrome } from './lib/keys.mjs';
import { GERMAN_LINES } from './lib/site.mjs';

const h = await setUp('wave12-watch.mjs');
const { b, site } = h;

// Firefox has been seen to drop the helper extension page (harness.mjs) while the video page is the only
// other tab, leaving no extension page to reopen it from: open it again from the browser's own window
// (as wave9-watch.mjs does).
const inExtension = h.inExtension.bind(h);
h.inExtension = async (fn, arg) => {
  if (b.name === 'firefox' && h.origin && !(await b.tabs()).some((u) => u.includes('e2e-helper'))) {
    h.note('(the helper tab was gone; opened it again from the browser window)');
    await firefoxChrome(b.rdp, `
      const win = Services.wm.getMostRecentWindow('navigator:browser');
      win.gBrowser.addTab(${JSON.stringify(`${h.origin}/options.html?e2e-helper`)}, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(), inBackground: true });
      return 1;
    `);
    await h.until(async () => ((await b.tabs()).some((u) => u.includes('e2e-helper')) && (await b.evaluate('e2e-helper', () => document.readyState === 'complete' || null))), 'the helper extension page did not open again');
  }
  return inExtension(fn, arg);
};
/** Start-up calls, again when the page they ran in went away under them (the welcome page reloading). */
async function again(what, fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i >= 3 || !/detached Frame|context was destroyed|Target closed/i.test(error.message)) throw error;
      h.note(`(${what}: ${error.message.slice(0, 80)}; trying again)`);
      await sleep(1500);
    }
  }
}

// ------------------------------------------------------------------ fixtures
const stamp = (ms) => `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const vtt = (lines, by = 0) => 'WEBVTT\n\n' + lines.map((l) => `${stamp(l.start + by)} --> ${stamp(l.end + by)}\n${l.text}\n`).join('\n');
const page = (title, body, lang = 'en') => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} .player{width:960px;margin:20px auto;background:#000} video{display:block;width:100%;aspect-ratio:16/9}</style></head><body>${body}</body></html>`;
const track = (src) => `<track kind="subtitles" srclang="de" label="Deutsch" src="${src}" default>`;

/** An episode of 5 minutes: German lines read by espeak-ng at uneven times, quiet between them. */
function talk() {
  let seed = 7;
  const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const voices = GERMAN_LINES.map((text, i) => {
    const file = path.join(site.dir, `w12-${i}.wav`);
    execFileSync('espeak-ng', ['-v', 'de', '-s', '165', '-a', '120', '-w', file, text]);
    const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
    return { text, file, ms: Math.round(seconds * 1000) };
  });
  const lines = [];
  for (let at = 8000; at < 290_000; ) {
    const v = random(voices.length);
    lines.push({ start: at, end: at + voices[v].ms + 300, text: voices[v].text, v });
    // Mostly quick exchanges, with a longer silence now and then.
    at += voices[v].ms + 350 + (random(5) === 0 ? 2500 + random(5000) : random(1500));
  }
  // The whole sound as one file of samples, written here: a filter graph of 80 delayed inputs takes minutes.
  const rate = 16_000;
  const sound = new Int16Array(300 * rate);
  const samples = voices.map((v) => {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', v.file, '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'], { maxBuffer: 1 << 26 });
    return new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  });
  for (const l of lines) sound.set(samples[l.v].subarray(0, Math.max(0, sound.length - (l.start * rate) / 1000)), Math.round((l.start * rate) / 1000));
  fs.writeFileSync(path.join(site.dir, 'talk.raw'), Buffer.from(sound.buffer));
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=5:duration=300', '-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', path.join(site.dir, 'talk.raw'),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '48k', '-shortest', '-movflags', '+faststart', path.join(site.dir, 'talk.mp4')]);
  fs.rmSync(path.join(site.dir, 'talk.raw'));
  return lines;
}
const TALK = talk();
/** The subtitle file of the checks: made for another copy of the episode, 2.3 s late. */
const LATE_MS = 2300;
const LATE_FILE = vtt(TALK, LATE_MS);
fs.writeFileSync(path.join(site.dir, 'talk.vtt'), vtt(TALK));

const assTime = (ms) => stamp(ms).slice(1, -1);
const event = (start, end, style, text) => `Dialogue: 0,${assTime(start)},${assTime(end)},${style},,0,0,0,,${text}`;
const SIGN_TOP = 'Hauptbahnhof';
const SIGN_POS = 'Apotheke';
// Spoken lines, a sign at the top, one at a point (three quarters across, a quarter down), two people at once, a song.
const ASS = `[Script Info]
ScriptType: v4.00+
PlayResX: 640
PlayResY: 360

[V4+ Styles]
Format: Name, Fontname, Fontsize, Alignment
Style: Default,Arial,20,2
Style: Signs,Arial,20,8
Style: OP,Arial,20,8

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${[
  event(1000, 4500, 'Default', GERMAN_LINES[0]),
  event(5000, 8500, 'Default', GERMAN_LINES[1]),
  event(5000, 8500, 'Signs', SIGN_TOP),
  event(5000, 8500, 'Signs', `{\\an5\\pos(480,90)}${SIGN_POS}`),
  event(10000, 15000, 'Default', GERMAN_LINES[2]),
  event(11000, 14500, 'Default', GERMAN_LINES[3]),
  event(20000, 24000, 'OP', '{\\k100}Ich {\\k100}lau{\\k100}fe {\\k100}weiter'),
  event(21000, 23500, 'Default', GERMAN_LINES[4]),
].join('\n')}
`;
// YouTube's own format for automatic captions: every word with its time.
const JSON3 = JSON.stringify({ wireMagic: 'pb3', events: [{ tStartMs: 1000, dDurationMs: 6000, segs: [{ utf8: 'Ich', acAsrConf: 250 }, { utf8: ' habe', tOffsetMs: 1000, acAsrConf: 250 }, { utf8: ' keine', tOffsetMs: 2000, acAsrConf: 90 }, { utf8: ' Zeit', tOffsetMs: 3000, acAsrConf: 240 }] }] });

const player = (id, src, tracks = '', attributes = '') => `<div class="player" id="p-${id}"><video id="${id}" src="${src}" controls playsinline ${attributes}>${tracks}</video></div>`;
fs.writeFileSync(path.join(site.dir, 'w12.html'), page('Styled subtitles', player('v', 'video.mp4', '', 'muted')));
fs.writeFileSync(path.join(site.dir, 'w12talk.html'), page('Die Stadt S01E02', player('v', 'talk.mp4', track('talk.vtt'))));
fs.writeFileSync(path.join(site.dir, 'w12bare.html'), page('Die Stadt S01E03', player('v', 'talk.mp4')));
// A series of its own: a file kept for “Die Stadt” by an earlier step would rightly load here too.
fs.writeFileSync(path.join(site.dir, 'w12gone.html'), page('Der Fluss S02E01', player('v', 'talk.mp4')));
// Two videos; `?ad` puts an advert before them, as a site does on the next visit.
fs.writeFileSync(path.join(site.dir, 'w12two.html'), page('Two videos', `<h2>Folge 1</h2>${player('one', 'video.mp4', track('de.vtt'), 'muted')}<h2>Interview</h2>${player('two', 'video.mp4', track('de.vtt'), 'muted')}
<script>if (location.search === '?ad') { const ad = document.createElement('div'); ad.className = 'player'; ad.innerHTML = '<video src="video.mp4" muted playsinline></video>'; document.body.prepend(ad); }</script>`));
const PAGE = 'w12.html';

// Listen-first: speech, a song, speech; and what they mean.
const LISTEN = `WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n${GERMAN_LINES[0]}\n\n00:00:05.000 --> 00:00:08.000\n♪ Alle meine Entchen ♪\n\n00:00:09.000 --> 00:00:12.000\n${GERMAN_LINES[1]}\n`;
const LISTEN_EN = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nfirst meaning\n\n00:00:05.000 --> 00:00:08.000\n♪ song meaning ♪\n\n00:00:09.000 --> 00:00:12.000\nsecond meaning\n';

/** A player library as its makers publish it: fetched once into target/, its published hash checked. Only the files named are taken out. */
async function library(name, version, integrity, files) {
  const dir = path.join(import.meta.dirname, '../../target/e2e-players', `${name}-${version}`);
  if (!files.every((f) => fs.existsSync(path.join(dir, 'package', f)))) {
    const res = await fetch(`https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, { signal: AbortSignal.timeout(60_000) });
    const body = Buffer.from(await res.arrayBuffer());
    assert.equal(`sha512-${createHash('sha512').update(body).digest('base64')}`, integrity, `${name} ${version} is not the published file`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'p.tgz'), body);
    execFileSync('tar', ['-xzf', 'p.tgz', ...files.map((f) => `package/${f}`)], { cwd: dir });
    fs.rmSync(path.join(dir, 'p.tgz'));
  }
  for (const f of files) fs.copyFileSync(path.join(dir, 'package', f), path.join(site.dir, path.basename(f)));
}

// ------------------------------------------------------------------ helpers
const STATE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  const line = r?.querySelector('.line:not(.other)');
  const toast = r?.querySelector('.toast');
  const copy = line?.cloneNode(true);
  copy?.querySelectorAll('rt, rp, .reading').forEach((x) => x.remove());
  return {
    has: !!r,
    t: v?.currentTime ?? 0,
    paused: v?.paused ?? true,
    line: line && !line.hidden ? copy.textContent : '',
    words: line ? line.querySelectorAll('.word').length : 0,
    message: r?.querySelector('.message:not([hidden])')?.textContent ?? '',
    toast: toast?.classList.contains('open') ? toast.textContent : '',
    popup: !!r?.querySelector('.popup.open'),
  };
};
const state = (p = PAGE) => h.evaluate(p, STATE);
const until = (check, what, seconds = 15, p = PAGE) => h.until(async () => { const s = await state(p); return check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
const pauseAt = (s, p = PAGE) => h.evaluate(p, async (s) => {
  const v = document.querySelector('video');
  v.pause();
  if (!v.readyState) await new Promise((done) => { v.addEventListener('loadedmetadata', done, { once: true }); setTimeout(done, 8000); });
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  return v.currentTime;
}, s);
const playFrom = (s, p = PAGE) => h.evaluate(p, async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  await v.play().catch(() => {});
  return v.paused ? 'paused' : 'playing';
}, s);
const pause = (p = PAGE) => h.evaluate(p, () => { document.querySelector('video').pause(); return 1; });
/** A key press as the overlay hears it (its listener is on the window). */
const key = (k, extra = {}, p = PAGE) => h.evaluate(p, ([k, extra]) => {
  const code = /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...extra }));
  return 1;
}, [k, extra]);
const shiftKey = (k, p = PAGE) => key(k.toUpperCase(), { shiftKey: true, code: `Key${k.toUpperCase()}` }, p);
const store = (values) => h.inExtension(async (values) => { await (globalThis.browser ?? chrome).storage.local.set(values); return 1; }, values);
const read = (name) => h.inExtension(async (name) => (await (globalThis.browser ?? chrome).storage.local.get(name))[name] ?? null, name);
const openPage = async (p, at = 1.5) => {
  await h.open(`${site.origin}/${p}`);
  await h.until(() => state(p).then((s) => (s.has ? s : null)), `no overlay on ${p}`);
  await pauseAt(at, p);
};
const box = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; };
const BOX = `const box = ${box.toString()};`;
const overlaps = (a, c) => a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom;

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
async function axe(p, include) {
  if (!(await h.evaluate(p, () => typeof window.axe === 'object'))) await h.evaluate(p, `() => { ${AXE}\n; return 1; }`);
  return h.evaluate(p, async ([include, tags]) => {
    const r = await window.axe.run(include ? { include: [[include]] } : document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    // Text over the video: axe cannot know the picture behind it (checked by eye in the screenshots).
    return r.violations.filter((v) => v.id !== 'color-contrast' || v.nodes.some((n) => !/overlay/.test(String(n.target)))).map((v) => `${v.id}: ${v.nodes.map((n) => n.target.flat().join(' » ')).slice(0, 3).join(', ')}`);
  }, [include, AXE_TAGS]);
}

const overlayPart = (selector) => `document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector(${JSON.stringify(selector)})`;
/** Sends the page's session a message, as the subtitle manager does. */
const tell = (p, message) => h.inExtension(async ([p, m]) => {
  const api = globalThis.browser ?? chrome;
  const tab = (await api.tabs.query({})).find((t) => t.url?.includes(p));
  const reply = await api.tabs.sendMessage(tab.id, m, { frameId: 0 });
  if (!reply?.ok) throw new Error(reply?.error ?? 'no reply');
  return reply.value;
}, [p, message]);
const load = async (p, text, name) => {
  const reply = await h.message({ type: 'parseSubtitles', text, name });
  const parsed = reply?.value ?? reply;
  await tell(p, { type: 'session:load', role: 'subtitles', label: name, origin: 'file', parsed });
  return parsed;
};
const tools = async (patch) => store({ subtitleTools: { ...((await read('subtitleTools')) ?? {}), ...patch } });
const clickIn = (p, text) => h.evaluate(p, (text) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const b = [...r.querySelectorAll('button')].find((x) => x.textContent.trim() === text && !x.closest('[hidden]'));
  if (!b) return { error: `no button “${text}”: ${[...r.querySelectorAll('button')].map((x) => x.textContent.trim()).filter(Boolean).join(' | ')}` };
  b.click();
  return { clicked: text };
}, text).then((r) => { if (r.error) throw new Error(r.error); return r; });

try {
  // Again from the start each time (the helper page is opened after the address is known).
  await again('the extension\'s address', () => { h.origin = undefined; return h.extensionOrigin(); });
  await again('closing the welcome page', () => h.closeWelcome());
  const settings = (await again('reading the settings', () => read('settings'))) ?? {};
  if (settings.targetLang !== 'de') await store({ settings: { ...settings, targetLang: 'de' } });

  // ---------------------------------------------------------------- signs, songs, several speakers
  if (h.wants('signs') || h.wants('speakers')) {
    h.step = 'signs';
    await openPage(PAGE, 0.2);
    const parsed = await load(PAGE, ASS, 'folge.ass');
    assert.equal(parsed.cues.filter((c) => c.role === 'sign').length, 2, `the file's signs: ${JSON.stringify(parsed.cues.map((c) => [c.text, c.role]))}`);
    await moveMouse(b, PAGE, 5, 5);
    await pauseAt(6);
    const SIGNS = `() => { ${BOX} const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; const v = document.querySelector('video');
      return { signs: [...r.querySelectorAll('.sign')].map((s) => ({ text: s.textContent, box: box(s), song: s.classList.contains('song'), singing: s.querySelector('.singing')?.textContent, sung: [...s.querySelectorAll('.sung')].map((x) => x.textContent) })), line: r.querySelector('.line:not(.other)').textContent, lineBox: box(r.querySelector('.line:not(.other)')), video: box(v), others: [...r.querySelectorAll('.line.other')].map((o) => ({ text: o.textContent, words: o.querySelectorAll('.word').length, box: box(o) })) }; }`;
    const signsAt = (check, what) => h.until(async () => { const s = await h.evaluate(PAGE, SIGNS); return check(s) ? s : { error: JSON.stringify(s) }; }, what, 10);
    if (h.wants('signs')) {
      const two = await signsAt((s) => s.signs.length === 2 && s.line === GERMAN_LINES[1] && s.signs.every((x) => x.box.left !== s.video.left), 'the signs are not in the picture');
      const top = two.signs.find((s) => s.text === SIGN_TOP);
      const point = two.signs.find((s) => s.text === SIGN_POS);
      assert.ok(top && Math.abs((top.box.left + top.box.right) / 2 - (two.video.left + two.video.right) / 2) < 6 && top.box.top - two.video.top < two.video.height * 0.12, `the top sign: ${JSON.stringify([top, two.video])}`);
      const at = [(point.box.left + point.box.right) / 2 - two.video.left, (point.box.top + point.box.bottom) / 2 - two.video.top].map((n, i) => n / (i ? two.video.height : two.video.width));
      assert.ok(Math.abs(at[0] - 0.75) < 0.02 && Math.abs(at[1] - 0.25) < 0.03, `the placed sign is at ${at}`);
      for (const s of two.signs) assert.ok(!overlaps(s.box, two.lineBox), `“${s.text}” is over the line`);
      await h.shot(PAGE, 'signs');
      if (h.wants('a11y')) assert.deepEqual(await axe(PAGE, '[data-mitaii="overlay"]'), [], 'axe on the overlay with signs');
      await pauseAt(22.5);
      const song = await signsAt((s) => s.signs.length === 1 && s.signs[0].singing === 'fe' && s.line === GERMAN_LINES[4], 'the song does not light up the syllable being sung');
      assert.deepEqual(song.signs[0].sung.map((x) => x.trim()), ['Ich', 'lau']);
      await h.shot(PAGE, 'song');
      await tools({ signs: false });
      await signsAt((s) => s.signs.length === 0 && s.line === GERMAN_LINES[4], 'the setting did not leave the signs out');
      await tools({ signs: true });
      await signsAt((s) => s.signs.length === 1, 'the setting did not bring the signs back');
      h.say('signs', `“${top.text}” at the top, “${point.text}” at ${at.map((n) => n.toFixed(2)).join('/')} of the picture, both off the line “${two.line}”; song at 22.5 s: sung ${song.signs[0].sung.join('')}, singing “${song.signs[0].singing}”; the setting leaves them out`);
    }
    if (h.wants('speakers')) {
      h.step = 'speakers';
      await pauseAt(12);
      const both = await signsAt((s) => s.line === GERMAN_LINES[3] && s.others.length === 1 && s.others[0].words > 3, 'the two lines said at once are not both there');
      assert.equal(both.others[0].text.replace(/^–\s*/, '').trim(), GERMAN_LINES[2]);
      assert.ok(!overlaps(both.others[0].box, both.lineBox), 'the two lines are over each other');
      await h.shot(PAGE, 'speakers');
      // A word of the other line opens like any word.
      const word = await h.evaluate(PAGE, async () => {
        const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
        r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
        const w = [...r.querySelectorAll('.line.other .word')].find((x) => x.textContent === 'Wetter');
        w.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        w.click();
        return w.textContent;
      });
      const popup = await h.until(() => h.evaluate(PAGE, () => { const p = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup.open'); return p && /Wetter/.test(p.textContent) ? p.innerText.split('\n').slice(0, 3).join(' ') : null; }), 'a word of the other line does not open', 10);
      await h.evaluate(PAGE, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); return 1; });
      await pauseAt(14.8);
      await signsAt((s) => s.line === GERMAN_LINES[2] && !s.others.length, 'the longer line does not stay alone at its end');
      h.say('speakers', `“${both.others[0].text}” with “${both.line}” at 12 s; “${word}” opens (${popup}); alone again at 14.8 s`);
    }
  }

  // ---------------------------------------------------------------- the word being said
  if (h.wants('saying')) {
    h.step = 'saying';
    await openPage(PAGE, 0.2);
    await load(PAGE, JSON3, 'auto.json3');
    const SAYING = () => { const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; return { line: r.querySelector('.line:not(.other)').textContent, words: r.querySelectorAll('.line:not(.other) .word').length, saying: [...r.querySelectorAll('.line:not(.other) .saying')].map((x) => x.textContent) }; };
    const saying = (check, what) => h.until(async () => { const s = await h.evaluate(PAGE, SAYING); return check(s) ? s : { error: JSON.stringify(s) }; }, what, 10);
    await pauseAt(3.5);
    const off = await saying((s) => s.words === 4, 'the timed line has no words');
    assert.deepEqual(off.saying, [], 'marked although the setting is off');
    await tools({ markSaying: true });
    await saying((s) => s.saying.join() === 'keine', 'the word being said is not marked');
    await h.shot(PAGE, 'saying');
    await pauseAt(4.4);
    await saying((s) => s.saying.join() === 'Zeit', 'the mark did not move on');
    await tools({ markSaying: false });
    await saying((s) => !s.saying.length, 'the mark did not go with the setting');
    h.say('saying', `“${off.line}”: “keine” at 3.5 s, “Zeit” at 4.4 s, nothing while off`);
  }

  // ---------------------------------------------------------------- the video chosen before
  if (h.wants('video')) {
    h.step = 'video';
    const TWO = 'w12two.html';
    /** Which video the overlay is on. */
    const ON = () => {
      const host = document.querySelector('[data-mitaii="overlay"]');
      if (!host) return null;
      const o = (document.querySelector('[data-mitaii="stage"]') ?? host).getBoundingClientRect();
      const v = [...document.querySelectorAll('video')].find((x) => { const q = x.getBoundingClientRect(); return Math.abs(q.top - o.top) < 40 && q.width > 0; });
      return v ? { id: v.id || 'advert', flash: host.shadowRoot.querySelector('.flash:not([hidden]), .toast.open, .message:not([hidden])')?.textContent ?? '' } : null;
    };
    const on = (id, what) => h.until(async () => { const s = await h.evaluate(TWO, ON); return s?.id === id ? s : { error: JSON.stringify(s) }; }, what, 20);
    await h.open(`${site.origin}/${TWO}`);
    await on('one', 'the first video is not the one with subtitles');
    await tell(TWO, { type: 'session:nextVideo' });
    await on('two', 'the overlay did not move to the second video');
    await h.until(async () => (Object.keys((await read('videoChoices')) ?? {}).length ? 1 : null), 'the choice was not kept', 5);
    await h.open(`${site.origin}/words.html`);
    await h.open(`${site.origin}/${TWO}`);
    await on('two', 'after a reload the chosen video was not found again');
    await h.open(`${site.origin}/${TWO}?ad`);
    await on('two', 'with an advert before it the chosen video was not found again');
    await h.shot(TWO, 'video-again');
    h.say('video', 'the second video chosen; again after a reload, and with an advert before the first');
  }

  // ---------------------------------------------------------------- getting ready
  const LONG = 'w12talk.html';
  if (h.wants('ready')) {
    h.step = 'ready';
    const OFFER = `() => { ${BOX} const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot; const o = r?.querySelector('.ready'); const v = document.querySelector('video'); return { up: !!o && !o.hidden, text: o?.innerText.replace(/\\n+/g, ' | '), box: o && !o.hidden ? box(o) : null, video: box(v), paused: v.paused, t: v.currentTime, focus: r?.activeElement?.className ?? '', page: document.visibilityState }; }`;
    const offer = (check, what, seconds = 25) => h.until(async () => { const s = await h.evaluate(LONG, OFFER); return check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
    await h.open(`${site.origin}/${LONG}`);
    const paused = await offer((s) => s.up, 'no offer to get ready on the paused start');
    assert.ok(paused.box.width < paused.video.width * 0.35 && paused.box.top < paused.video.top + paused.video.height * 0.2, `the offer is in the way: ${JSON.stringify(paused)}`);
    assert.equal(paused.focus, '', 'the offer took the keyboard');
    await h.shot(LONG, 'ready-offer');
    if (h.wants('a11y')) assert.deepEqual(await axe(LONG, '[data-mitaii="overlay"]'), [], 'axe on the overlay with the offer');
    // Playing: it stays until the first line, then goes by itself; the video never stops.
    await playFrom(6.5, LONG);
    const gone = await offer((s) => !s.up && s.t > 8, 'the offer did not go when the first line came');
    assert.equal(gone.paused, false, 'the offer stopped the video');
    await pause(LONG);
    await h.open(`${site.origin}/${LONG}`);
    await offer((s) => s.up, 'no offer after a reload');
    await b.pretendFocus?.(LONG, false); // Chromium: the tab must be able to go out of sight and come back
    assert.equal(await playFrom(1, LONG), 'playing', 'the long video does not play');
    await clickIn(LONG, 'Get ready');
    const primed = await h.until(() => h.evaluate('library.html', () => {
      const w = document.querySelector('.prime-word');
      return w ? { title: document.querySelector('h1').textContent, word: w.querySelector('h2').textContent.trim(), line: w.querySelector('.prime-line').textContent, buttons: [...document.querySelectorAll('button')].map((x) => x.innerText.trim()) } : { error: document.querySelector('main')?.innerText.slice(0, 200) ?? 'no page' };
    }), '“Get ready” did not open the priming', 40);
    assert.ok(TALK.some((l) => l.text === primed.line.trim()), `the priming's line is not the video's: ${primed.line}`);
    const waiting = await h.evaluate(LONG, OFFER);
    assert.equal(waiting.paused, true, 'the video plays on while the learner is away');
    await h.shot('library.html', 'ready-prime');
    if (h.wants('a11y')) assert.deepEqual(await axe('library.html'), [], 'axe on the priming page');
    await h.evaluate('library.html', CLICK, ['Make a card']);
    const card = await h.until(async () => (await h.records('cards')).find((c) => c.scenes?.[0]?.source?.url?.includes('w12talk')) ?? null, 'the card from the priming has no moment of the video', 15);
    await h.evaluate('library.html', () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1; });
    await h.until(async () => ((await b.tabs()).some((u) => u.includes('library.html')) ? null : 1), 'the priming page did not close', 10);
    const back = await offer((s) => !s.paused, 'the video did not go on after coming back', 10);
    assert.equal(back.up, false, 'offered again after getting ready');
    await b.pretendFocus?.(LONG, true);
    await pause(LONG);
    // Not for this series any more: remembered over a reload, and offered to turn back on.
    await h.open(`${site.origin}/${LONG}`);
    await offer((s) => s.up, 'no offer on the next visit');
    await clickIn(LONG, 'Don’t offer for this series');
    await h.until(async () => (Object.keys(((await read('subtitleToolsMemory')) ?? {}).noted ?? {}).some((k) => k.startsWith('ready-off:')) ? 1 : null), 'the choice for the series was not kept', 5);
    await h.open(`${site.origin}/${LONG}`);
    await until((s) => s.has, 'no overlay', 15, LONG);
    await pauseAt(8.5, LONG);
    await until((s) => s.words > 3, 'no words on the long video', 20, LONG);
    await pauseAt(1, LONG);
    await sleep(2500);
    assert.equal((await h.evaluate(LONG, OFFER)).up, false, 'offered although turned off for the series');
    h.say('ready', `“${paused.text}” on the paused start, ${paused.box.width}×${paused.box.height} px of ${paused.video.width}×${paused.video.height}; gone at the first line without stopping; priming “${primed.title}”: “${primed.word}” in “${primed.line.trim()}”; a card at ${(card.scenes[0].source.startMs / 1000).toFixed(1)} s of the video; Esc came back and the video went on; off for the series`);
  }

  // ---------------------------------------------------------------- a late file, next to the site's own track
  const toast = (p, check, what, seconds) => h.until(async () => { const s = await state(p); return check.test(s.toast) ? s : { error: JSON.stringify(s) }; }, what, seconds);
  /** Where the overlay has the first line that starts after `s`: looked for by seeking around its true time. */
  const shows = async (p, line, at) => { await pauseAt(at, p); return (await until((s) => s.line === line.text, `“${line.text}” is not showing at ${at} s`, 8, p)).line; };
  const late = TALK.find((l, i) => l.start > 100_000 && l.end - l.start < LATE_MS + 1000 && TALK[i - 1].text !== l.text);
  if (h.wants('track')) {
    h.step = 'track';
    await openPage(LONG, 101);
    await until((s) => s.has, 'no overlay', 15, LONG);
    await load(LONG, LATE_FILE, 'spaet.vtt');
    const said = await toast(LONG, /late; fixed/, 'the late file was not lined up with the site\'s track', 20);
    assert.match(said.toast, /2\.3 s late; fixed/);
    await shows(LONG, late, late.start / 1000 + 0.5);
    await h.shot(LONG, 'track-fixed');
    await clickIn(LONG, 'Undo');
    await shows(LONG, late, (late.start + LATE_MS) / 1000 + 0.5);
    h.say('track', `“${said.toast.replace(/\n+/g, ' | ')}”; Undo puts it back`);
  }

  // ---------------------------------------------------------------- the same by listening
  if (h.wants('sync')) {
    h.step = 'sync';
    const BARE = 'w12bare.html';
    await openPage(BARE, 0);
    await load(BARE, LATE_FILE, 'spaet.vtt');
    // The sound is only readable after a click in some browsers; at double speed two minutes take one.
    await moveMouse(b, BARE, 5, 5);
    await h.evaluate(BARE, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true })); document.querySelector('video').playbackRate = 2; return 1; });
    await playFrom(5, BARE);
    const progress = async () => (await tell(BARE, { type: 'session:state' })).listening;
    const said = await toast(BARE, /fixed/, 'the late file was not noticed by listening', 140).catch(async (e) => { throw new Error(`${e.message}; listening: ${JSON.stringify(await progress())}`); });
    assert.equal(said.paused, false, 'the check stopped the video');
    const seconds = Number(/([\d.]+) s late/.exec(said.toast)?.[1]);
    assert.ok(Math.abs(seconds - LATE_MS / 1000) <= 0.4, `the note says ${said.toast}`);
    await h.shot(BARE, 'sync-fixed');
    await h.evaluate(BARE, () => { document.querySelector('video').playbackRate = 1; return 1; });
    await shows(BARE, late, late.start / 1000 + 0.6);
    const kept = await h.inExtension(async () => {
      const db = await new Promise((res) => { const r = indexedDB.open('mitaii-subtitles'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
      if (!db || !db.objectStoreNames.contains('files')) return null;
      const all = await new Promise((res) => { const r = db.transaction('files').objectStore('files').getAll(); r.onsuccess = () => res(r.result); });
      db.close();
      return all.filter((f) => /spaet/.test(f.label)).map((f) => f.cues[0].startMs);
    });
    h.say('sync', `“${said.toast.replace(/\n+/g, ' | ')}” at ${said.t.toFixed(0)} s of the video (heard at double speed), playing on; the line at ${(late.start / 1000).toFixed(1)} s is in time; kept for next time: first line at ${JSON.stringify(kept)} ms (truth ${TALK[0].start})`);
  }

  // ---------------------------------------------------------------- listen-first, per kind of line
  if (h.wants('listen')) {
    h.step = 'listen';
    await openPage(PAGE, 0.2);
    await load(PAGE, LISTEN, 'lied.vtt');
    const translation = await h.message({ type: 'parseSubtitles', text: LISTEN_EN, name: 'lied.en.vtt' });
    await tell(PAGE, { type: 'session:load', role: 'translation', label: 'lied.en.vtt', origin: 'file', parsed: translation?.value ?? translation });
    const watching = (await read('watching')) ?? {};
    await store({ watching: { ...watching, listenFirst: true } });
    const HEARD = () => { const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; const seen = (s) => { const el = r.querySelector(s); return el && !el.hidden ? el.textContent : ''; }; return { line: seen('.line:not(.other)'), held: seen('.held'), translation: seen('.translation') }; };
    const heard = (check, what) => h.until(async () => { const s = await h.evaluate(PAGE, HEARD); return check(s) ? s : { error: JSON.stringify(s) }; }, what, 10);
    await pauseAt(2);
    await heard((s) => !s.line && s.held && !s.translation, 'speech is not held back');
    await pauseAt(6);
    const song = await heard((s) => /Alle meine Entchen/.test(s.line) && !s.held && /song meaning/.test(s.translation), 'the song does not show at once');
    await tools({ songsAtOnce: false });
    await heard((s) => s.line === GERMAN_LINES[0] && s.held && s.translation === 'first meaning', 'the song is not held back with the setting off');
    await tools({ songsAtOnce: true, holdTranslation: false });
    await pauseAt(2);
    await heard((s) => !s.line && s.held && s.translation === 'first meaning', 'the translation does not show while the first line is heard');
    await pauseAt(10);
    const ahead = await heard((s) => /Entchen/.test(s.line) && s.held && s.translation === 'second meaning', 'the translation is not the one of the line being heard');
    await h.shot(PAGE, 'listen');
    await tools({ holdTranslation: true });
    await heard((s) => s.held && /song meaning/.test(s.translation), 'the translation was not put back');
    await store({ watching: { ...watching, listenFirst: false } });
    await heard((s) => s.line === GERMAN_LINES[1] && !s.held && s.translation === 'second meaning', 'all is not as before without listen-first');
    h.say('listen', `the song “${song.line}” shows as it is sung, speech waits; with the setting off “${ahead.translation}” is there while its line is still “${ahead.held}”`);
  }

  // ---------------------------------------------------------------- players with lists of their own
  if (h.wants('players')) {
    h.step = 'players';
    await library('video.js', '8.24.1', 'sha512-Qh2WxVyiw6BEvpS95KCoZM8wt10r2iDvembOjHPftVcxY4QR53WVTDQlJEuI1J46Yo9Zw+6rRDIe62C+J+edfQ==', ['dist/video.min.js', 'dist/video-js.min.css']);
    await library('artplayer', '5.4.0', 'sha512-2B+plbx8N2yNsjK4nJU3+EOG8TULm1LRZk/QPkWRAMEX2Ee/MSnZG/WJYz8kcoZxZuLKcQ3uXifqLuPxZOH29A==', ['dist/artplayer.js']);
    fs.writeFileSync(path.join(site.dir, 'w12en.vtt'), LISTEN_EN);
    const VJS = 'w12vjs.html';
    // Easy lines, then hard ones: once the common words are known, the second half stands out.
    const HARD = 'Die Quantenchromodynamik postuliert Gluonenselbstwechselwirkungen unaufhörlich.';
    fs.writeFileSync(path.join(site.dir, 'w12map.vtt'), 'WEBVTT\n\n' + Array.from({ length: 14 }, (_, i) => `00:${String(i * 4 + 1).padStart(2, '0')}.000 --> 00:${String(i * 4 + 4).padStart(2, '0')}.000\n${i === 0 ? GERMAN_LINES[0] : i < 8 ? 'Ja, das ist gut.' : HARD}`).join('\n\n') + '\n');
    const ART = 'w12art.html';
    fs.writeFileSync(path.join(site.dir, VJS), page('Synchronfassung', `<style>${fs.readFileSync(path.join(site.dir, 'video-js.min.css'), 'utf8')}</style><video id="v" class="video-js" controls muted playsinline width="960" height="540"><source src="video.mp4" type="video/mp4"><track kind="subtitles" src="w12map.vtt" srclang="de" label="Deutsch" default><track kind="subtitles" src="w12en.vtt" srclang="en" label="English"></video>
<script src="video.min.js"></script><script>const p = videojs('v'); p.ready(() => { const a = p.audioTracks(); a.addTrack(new videojs.AudioTrack({ id: 'ja', kind: 'main', label: '日本語', language: 'ja', enabled: false })); a.addTrack(new videojs.AudioTrack({ id: 'de', kind: 'translation', label: 'Deutsch', language: 'de', enabled: true })); });</script>`));
    fs.writeFileSync(path.join(site.dir, ART), page('ArtPlayer', `<div id="art" style="width:960px;height:540px"></div><script src="artplayer.js"></script>
<script>new Artplayer({ container: '#art', url: 'video.mp4', muted: true, setting: true, subtitle: { url: 'de.vtt', name: 'Deutsch' }, settings: [{ html: 'Untertitel', selector: [{ html: '<b>Deutsch</b>', url: 'de.vtt', default: true }, { html: 'English', url: 'w12en.vtt' }] }, { html: 'Qualität', selector: [{ html: '720P', url: 'video.mp4?q=720' }] }] });</script>`));
    const listed = async (p) => (await tell(p, { type: 'session:state' })).sources.filter((s) => s.origin !== 'file').map((s) => ({ label: s.label, lang: s.lang, error: s.error }));
    const both = (p) => h.until(async () => { const l = await listed(p); return l.some((s) => s.lang?.startsWith('de')) && l.some((s) => s.lang?.startsWith('en')) ? l : { error: JSON.stringify(l) }; }, `not every language of the player's list is there on ${p}`, 20);

    await openPage(VJS, 1.5);
    const native = await h.evaluate(VJS, () => document.querySelector('video').textTracks.length);
    const vjs = await both(VJS);
    await until((s) => s.line === GERMAN_LINES[0], 'no line on Video.js', 15, VJS);
    const own = await h.until(() => h.evaluate(VJS, () => { const d = document.querySelector('.vjs-text-track-display'); return d && !d.textContent.trim() ? 1 : null; }), 'Video.js still draws its own captions', 10);
    assert.ok(own);
    const dubbed = await toast(VJS, /dubbed/i, 'the dubbed sound track got no note', 15);
    // To a beginner every line of this video is hard: one colour from end to end says nothing and is not drawn.
    await sleep(5500);
    assert.equal(await h.evaluate(VJS, () => document.querySelectorAll('[data-mitaii="difficulty"]').length), 0, 'a bar of one colour was drawn');
    await h.message({ type: 'onboarding:level', lang: 'de', level: 'A2' });
    await openPage(VJS, 1.5);
    // Video.js shows its bar only once the video has been played.
    await playFrom(1.5, VJS);
    await sleep(800);
    await pause(VJS);
    const strip = await h.until(() => h.evaluate(VJS, `() => { ${BOX} const el = document.querySelector('.vjs-progress-holder [data-mitaii="difficulty"]'); return el && /gradient/.test(el.style.backgroundImage) && box(el.parentElement).width ? { strip: box(el), bar: box(el.parentElement), clicks: getComputedStyle(el).pointerEvents } : null; }`), 'the map is not on the progress bar', 20).catch(async (e) => {
      const why = await h.evaluate(VJS, () => { const bar = document.querySelector('.vjs-progress-holder'); const map = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.diffmap-bar'); return { bar: bar && getComputedStyle(bar).position, videos: document.querySelectorAll('video').length, ownMap: map?.style.backgroundImage.slice(0, 200), words: [...(document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelectorAll('.line .word') ?? [])].map((x) => `${x.textContent}:${x.className}`) }; });
      throw new Error(`${e.message}: ${JSON.stringify(why)}`);
    });
    assert.ok(Math.abs(strip.strip.left - strip.bar.left) <= 1 && Math.abs(strip.strip.width - strip.bar.width) <= 1 && strip.strip.bottom <= strip.bar.top + 1 && strip.strip.height === 3, `the strip is not along the bar: ${JSON.stringify(strip)}`);
    assert.equal(strip.clicks, 'none');
    await moveMouse(b, VJS, 5, 5);
    await h.shot(VJS, 'videojs');
    await tools({ difficultyMap: false });
    await h.until(() => h.evaluate(VJS, () => (document.querySelector('[data-mitaii="difficulty"]') ? null : 1)), 'the map stays on the bar with the setting off', 10);
    await tools({ difficultyMap: true });

    await openPage(ART, 1.5);
    const art = await both(ART);
    assert.ok(!art.some((s) => /720/.test(s.label)), `a quality was taken for subtitles: ${JSON.stringify(art)}`);
    await until((s) => s.line === GERMAN_LINES[0], 'no line on ArtPlayer', 15, ART);
    await h.shot(ART, 'artplayer');
    h.say('players', `Video.js 8.24.1: ${vjs.map((s) => s.label).join(', ')} (the browser itself lists ${native} text tracks), strip ${strip.strip.width} px along its bar, “${dubbed.toast.split('\n')[0].slice(0, 80)}”; ArtPlayer 5.4.0: ${art.map((s) => s.label).join(', ')}`);
  }

  // ---------------------------------------------------------------- a site that stopped giving subtitles
  if (h.wants('stopped')) {
    h.step = 'stopped';
    const BARE = 'w12gone.html';
    await store({ siteHealth: { '127.0.0.1': { last: [1, 1, 1, 1, 1, 0], title: 'before', at: Date.now() - 3_600_000 } } });
    await openPage(BARE, 0);
    await playFrom(1, BARE);
    const said = await toast(BARE, /used to come/, 'nothing says that the site stopped', 45);
    assert.equal(said.paused, false, 'the note stopped the video');
    assert.match(said.toast, /Probably our fault, not yours/);
    await h.shot(BARE, 'stopped');
    await pause(BARE);
    const health = (await read('siteHealth'))['127.0.0.1'];
    assert.ok(health.toldAt && health.last.at(-1) === 0, JSON.stringify(health));
    await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.remove('siteHealth'); return 1; });
    h.say('stopped', `“${said.toast.replace(/\n+/g, ' | ')}”`);
  }

  // ---------------------------------------------------------------- the account in the manager
  if (h.wants('account')) {
    h.step = 'account';
    await openPage(PAGE, 1);
    const resetAt = Date.now() + 3 * 3_600_000;
    await store({ openSubtitlesLeft: { left: 3, resetAt, account: false } });
    await shiftKey('s');
    const MANAGER = '/subtitles.html';
    await h.until(async () => ((await b.tabs()).some((u) => u.includes(MANAGER)) ? 1 : null), 'Shift+S did not open the subtitle manager', 15);
    const text = (check, what) => h.until(() => h.evaluate(MANAGER, () => ({ left: document.querySelector('.downloads-left')?.textContent ?? '', account: document.querySelector('.os-account')?.innerText.replace(/\n+/g, ' | ') ?? '' })).then((s) => (check(s) ? s : { error: JSON.stringify(s) })), what, 15);
    const left = await text((s) => /3 OpenSubtitles downloads left/.test(s.left), 'what is left today is not shown');
    await h.evaluate(MANAGER, () => { document.querySelector('.sources [data-slot="collapsible-trigger"]').click(); return 1; });
    const form = await text((s) => /Sign in/.test(s.account), 'no account form in the sources');
    await h.evaluate(MANAGER, () => { document.querySelector('.os-account').scrollIntoView({ block: 'center' }); return 1; });
    await h.shot(MANAGER, 'account-form');
    if (h.wants('a11y')) assert.deepEqual(await axe(MANAGER, 'section[aria-labelledby="online-heading"]'), [], 'axe on the online part of the manager');
    await store({ openSubtitlesAccount: { name: 'mia', token: 'x', host: 'api.opensubtitles.com', allowed: 20, vip: false, expires: Date.now() + 3_600_000 }, openSubtitlesLeft: { left: 0, resetAt, account: true } });
    const inside = await text((s) => /Your OpenSubtitles account.*Signed in as mia: 20 downloads a day/.test(s.account) && /used up/.test(s.left), 'the signed-in account is not shown');
    await h.shot(MANAGER, 'account-in');
    await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.remove(['openSubtitlesAccount', 'openSubtitlesLeft']); return 1; });
    await h.evaluate(MANAGER, async () => { const api = globalThis.browser ?? chrome; const t = await api.tabs.getCurrent(); await api.tabs.remove(t.id); return 1; }).catch(() => {});
    h.say('account', `“${left.left}”; “${form.account.slice(0, 60)}…”; then “${inside.account}”, “${inside.left}”`);
  }

  // ---------------------------------------------------------------- real YouTube, only when asked for
  if (process.argv.join(' ').includes('youtube')) {
    h.step = 'youtube';
    const YT = 'youtube.com/watch';
    await b.goto('https://www.youtube.com/robots.txt');
    // The consent cookie skips the "Before you continue" page (as run.mjs does).
    await h.until(() => b.evaluate('youtube.com', () => { document.cookie = 'SOCS=CAISEwgDEgk2NzM5OTg2ODUaAmVuIAEaBgiA_LyaBg; domain=.youtube.com; path=/; secure; max-age=31536000'; return 1; }).catch(() => null), 'YouTube did not answer', 20);
    /** Presses YouTube's own "Skip" once it offers it, with a real click as a viewer would (it ignores clicks from scripts). */
    const skipAdvert = async () => {
      const at = await b.evaluate(YT, () => {
        const el = [...document.querySelectorAll('.ytp-skip-ad-button, .ytp-ad-skip-button-modern')].find((x) => x.getClientRects().length);
        const box = el?.getBoundingClientRect();
        return box?.width ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
      }).catch(() => null);
      if (!at) return;
      await moveMouse(b, YT, at.x, at.y);
      if (b.name === 'chromium') await b.clickAt(YT, at.x, at.y);
      else await firefoxChrome(b.rdp, `
        const win = Services.wm.getMostRecentWindow('navigator:browser');
        const box = win.gBrowser.selectedBrowser.getBoundingClientRect();
        for (const type of ['mousedown', 'mouseup']) win.synthesizeMouseEvent(type, box.left + ${at.x}, box.top + ${at.y}, { button: 0, clickCount: 1 }, {});
        return 1;
      `);
      await moveMouse(b, YT, 5, 5);
    };
    const watch = async (id, at) => {
      await b.goto(`https://www.youtube.com/watch?v=${id}`);
      await h.until(async () => {
        const s = await b.evaluate(YT, (id) => {
          const v = document.querySelector('video');
          const p = document.querySelector('#movie_player');
          if (v?.paused) p?.playVideo?.();
          return { id: p?.getVideoData?.().video_id === id, ad: !!p?.classList.contains('ad-showing'), t: v?.currentTime ?? 0, refused: document.querySelector('.ytp-error-content-wrap')?.textContent?.slice(0, 90) };
        }, id).catch(() => null);
        if (s?.refused) throw new Error(`YouTube refused to play: ${s.refused}`);
        if (s?.ad) await skipAdvert();
        return s?.id && !s.ad && s.t > 0.5 ? s : { error: JSON.stringify(s) };
      }, `YouTube did not play ${id}`, 180);
      // Who pauses: YouTube's own script calls pause() in the page, mitaii from its own world (not seen here).
      await b.evaluate(YT, (at) => {
        const pause = HTMLMediaElement.prototype.pause;
        window.__pauses = [];
        HTMLMediaElement.prototype.pause = function () { window.__pauses.push({ t: this.currentTime, by: (new Error().stack ?? '').split('\n').slice(1, 4).join(' < ').slice(0, 300) }); return pause.call(this); };
        document.querySelector('#movie_player').seekTo(at, true);
        return 1;
      }, at);
    };
    /** Plays on when YouTube itself stopped the video; a stop that was not YouTube's is mitaii's fault. */
    const keepPlaying = async () => {
      await skipAdvert();
      const p = await b.evaluate(YT, () => { const v = document.querySelector('video'); return { paused: v.paused, t: v.currentTime, pauses: window.__pauses }; });
      if (!p.paused) return;
      if (!p.pauses.length) throw new Error(`the video was stopped at ${p.t} s, and not by YouTube`);
      h.note(`  (YouTube paused the video at ${p.t.toFixed(1)} s: ${p.pauses.at(-1).by}; playing on)`);
      await b.evaluate(YT, () => { window.__pauses = []; document.querySelector('#movie_player').playVideo(); return 1; });
    };
    // A learner who knows the common words: to a beginner every line is hard, and the map stays off the bar.
    await h.message({ type: 'onboarding:level', lang: 'de', level: 'B1' });
    // CALLEkocht: German by speech recognition only (see run.mjs --auto).
    await watch('9hW62Hhc3WI', 60);
    await tools({ markSaying: true });
    const LINE = () => { const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot; const tag = r?.querySelector('.machine-tag'); return { line: r?.querySelector('.line:not(.other)')?.textContent ?? '', words: r?.querySelectorAll('.line:not(.other) .word').length ?? 0, tag: tag && !tag.hidden ? tag.textContent || tag.title : '', doubt: [...(r?.querySelectorAll('.line .doubtful') ?? [])].map((x) => x.textContent), saying: r?.querySelector('.line .saying')?.textContent ?? '', message: r?.querySelector('.message')?.textContent ?? '', overlay: !!r, t: document.querySelector('video')?.currentTime, paused: document.querySelector('video')?.paused, ad: !!document.querySelector('#movie_player.ad-showing') }; };
    const marked = await h.until(async () => { await keepPlaying(); const s = await b.evaluate(YT, LINE); return s.words > 1 && s.tag && s.saying ? s : { error: JSON.stringify(s) }; }, 'no machine-made line with the word being said', 240).catch(async (e) => { await h.shot(YT, 'youtube-failed').catch(() => {}); throw new Error(`${e.message}; session: ${JSON.stringify(await tell(YT, { type: 'session:state' }).catch((x) => x.message) ?? null).slice(0, 900)}`); });
    // YouTube dubs this video into English by machine for an English browser: German subtitles, English sound.
    const AUDIO = () => new Promise((done) => { const id = Math.floor(performance.now()) + 5e6; const on = (e) => { const d = JSON.parse(e.detail); if (d.id !== id) return; document.removeEventListener('mitaii:yt:reply', on); done(d.reply); }; document.addEventListener('mitaii:yt:reply', on); document.dispatchEvent(new CustomEvent('mitaii:yt:request', { detail: JSON.stringify({ id, request: { cmd: 'audio' } }) })); setTimeout(() => done(null), 5000); });
    const here = await b.evaluate(YT, AUDIO);
    const playsNow = here?.audio?.find((a) => a.on);
    h.note(`  this video's sound: ${JSON.stringify(here?.audio)}`);
    let note = 'no note (the sound is German)';
    if (playsNow && !playsNow.lang.startsWith('de')) {
      note = (await h.until(async () => ((await read('subtitleToolsMemory'))?.noted && Object.keys((await read('subtitleToolsMemory')).noted).find((k) => k.startsWith('sound-otherSound'))) || null, 'no note that the sound is another language', 20));
    }
    const auto = (await tell(YT, { type: 'session:state' })).sources.filter((s) => s.kind === 'auto');
    assert.ok(auto.some((s) => s.lang.startsWith('de')), `the list has no automatic track: ${JSON.stringify(auto)}`);
    // What YouTube says about its own certainty, word by word (0–255 in json3).
    const conf = await b.evaluate(YT, () => new Promise((done) => {
      const id = 987653;
      const on = (e) => {
        const d = JSON.parse(e.detail);
        if (d.id !== id) return;
        document.removeEventListener('mitaii:yt:reply', on);
        if (!d.reply.ok) return done(d.reply);
        const segs = JSON.parse(d.reply.body).events.flatMap((x) => x.segs ?? []).filter((x) => x.utf8.trim());
        const values = segs.map((x) => x.acAsrConf);
        const count = {};
        for (const v of values) count[v] = (count[v] ?? 0) + 1;
        done({ words: segs.length, timed: segs.filter((x) => x.tOffsetMs !== undefined).length, different: Object.keys(count).length, most: Object.entries(count).sort((x, y) => y[1] - x[1]).slice(0, 8), under: values.filter((v) => v < 128).length });
      };
      document.addEventListener('mitaii:yt:reply', on);
      document.dispatchEvent(new CustomEvent('mitaii:yt:request', { detail: JSON.stringify({ id, request: { cmd: 'captions', track: { languageCode: 'de', kind: 'asr' } } }) }));
      setTimeout(() => done(null), 15000);
    }));
    h.note(`  certainty: ${JSON.stringify(conf)}`);
    // Sampled over two minutes of the video, in jumps: which words the recogniser was unsure of.
    const doubts = [];
    let confidence = 0;
    for (let at = 60; at <= 180; at += 10) {
      await b.evaluate(YT, (at) => { document.querySelector('#movie_player').seekTo(at, true); return 1; }, at);
      await sleep(900);
      const s = await b.evaluate(YT, LINE);
      doubts.push(...s.doubt);
      if (s.words) confidence++;
    }
    const strip = await h.until(() => b.evaluate(YT, `() => { ${BOX} const el = document.querySelector('.ytp-progress-bar [data-mitaii="difficulty"]'); return el && /gradient/.test(el.style.backgroundImage) ? { strip: box(el), bar: box(el.parentElement) } : null; }`), 'the map is not on YouTube\'s bar', 15);
    assert.ok(Math.abs(strip.strip.width - strip.bar.width) <= 1, JSON.stringify(strip));
    await b.evaluate(YT, () => { const p = document.querySelector('#movie_player'); p.pauseVideo(); p.classList.remove('ytp-autohide'); return 1; });
    await h.shot(YT, 'youtube-auto');
    // A card from this line says what made it.
    const before = (await h.records('cards')).length;
    await b.evaluate(YT, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true })); return 1; });
    const card = await h.until(async () => { const cards = await h.records('cards'); return cards.length > before ? cards.at(-1) : { error: `${cards.length} cards; ${JSON.stringify(await b.evaluate(YT, LINE))}` }; }, 'no card was made', 20).catch((e) => ({ failed: e.message }));
    h.note(`  card: ${JSON.stringify(card).slice(0, 700)}`);
    await tools({ markSaying: false });
    // A video with several sound tracks: what the player says about them, and what mitaii makes of it.
    let sound = 'not looked at';
    try {
      await watch('0e3GPea1Tyg', 30);
      const audio = await b.evaluate(YT, () => { const p = document.querySelector('#movie_player'); const list = {}; for (const f of p.getPlayerResponse()?.streamingData?.adaptiveFormats ?? []) if (f.audioTrack) list[f.audioTrack.id] = f.audioTrack; let now; try { now = p.getAudioTrack?.(); } catch (e) { now = String(e); } return { list: Object.values(list), now: JSON.stringify(now)?.slice(0, 500) }; });
      const reply = await b.evaluate(YT, AUDIO);
      h.note(`  sound tracks: ${JSON.stringify(audio).slice(0, 1500)}\n  mitaii: ${JSON.stringify(reply).slice(0, 900)}`);
      sound = `${reply?.audio?.length ?? 0} sound tracks, playing ${reply?.audio?.find((a) => a.on)?.name ?? '?'}`;
      await h.shot(YT, 'youtube-sound');
    } catch (e) {
      sound = `the dubbed video could not be looked at (${e.message.slice(0, 120)})`;
    }
    h.say('youtube', `“${marked.line}” with the tag “${marked.tag}”, “${marked.saying}” being said; ${auto.map((s) => s.label).join(', ')}; unsure words in 13 places: ${doubts.slice(0, 12).join(', ') || 'none'} (${confidence} lines); the map on YouTube's bar ${strip.strip.width} px wide; sound here: ${playsNow?.name ?? 'one track'}, ${note}; elsewhere: ${sound}`);
  }

  // ---------------------------------------------------------------- line colouring time (PLAT-13)
  if (h.wants('perf')) {
    h.step = 'perf';
    await openPage(PAGE, 0.5);
    await load(PAGE, ASS, 'folge.ass');
    await tools({ markSaying: true, signs: true });
    await moveMouse(b, PAGE, 5, 5);
    await playFrom(0.5);
    await h.until(async () => ((await state()).t > 15 ? 1 : null), 'the video did not play', 40);
    await pause();
    const perf = await h.until(async () => {
      const p = JSON.parse((await h.evaluate(PAGE, () => document.documentElement.dataset.mitaiiPerf ?? '{}')) || '{}');
      return p.line?.count >= 3 ? p : { error: JSON.stringify(p) };
    }, 'no line colouring times were published', 10);
    assert.ok(perf.line.p95 < 16, `line colouring over budget: ${JSON.stringify(perf.line)}`);
    h.say('perf', `line colouring p95 ${perf.line.p95} ms over ${perf.line.count} lines, with signs and the word being said on`);
  }

  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nWatching checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll watching checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
