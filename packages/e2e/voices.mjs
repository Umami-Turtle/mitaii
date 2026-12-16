// End-to-end check of mitaii's built-in computer voices (DICT-09, DICT-10, ONB-03) on a machine with
// no voices of its own, in a real browser:
//
// - start:    no device voices; before any download the word panel and the primer say where to get one.
// - settings: Settings → Dictionaries → Computer voices: sizes and licences; Download (the Hugging Face
//             hosts are granted in the test build, WXT_E2E_VOICES) runs through the CDN redirect, the
//             progress moves, every file is verified and stored; Test speaks (samples checked).
// - ort:      ONNX Runtime's WebAssembly under the extension's content security policy, in an extension
//             page (offscreen.html opened as a tab).
// - panel:    the pinned word panel on the local video page speaks with the built-in German voice,
//             labelled “Computer voice (built-in, Thorsten), not a recording”; first word and repeat.
// - csp:      the same on a page whose Content-Security-Policy allows only its own scripts and media.
// - cjk:      Chinese (Piper, 63 MB) and Japanese (Kokoro, 93 MB): download, first word, repeat; the
//             panel on Chinese and Japanese video pages (the reading passed, the voice warmed early).
// - primer:   the beginner primer: German examples, pinyin and the tone drill produce sound.
// - capture:  Chromium: the offscreen document shared with tab-sound recording: speech after
//             “Record this tab's sound”, and a recorded clip after speech.
// - reload:   the voice comes back after the page it runs in went away (Firefox: background script
//             terminated as when idle; Chromium: the offscreen document closed).
// - remove:   Remove in settings forgets the voice and its files.
// - terms:    (W22 voices) the Japanese voices, one row each (W28), and the terms box: Download disabled
//             until “I accept”, kept over a reload, withdrawn again; `tts:install` refuses without it.
// - captain:  Piper Hi-Fi-CAPTAIN, the recommended Japanese voice: download from the row, the accent
//             list in the build and in use in the background (橋 and 箸 differ), first word, first
//             sentence, repeat, Test, the word panel on the Japanese video page.
// - supertonic: Supertonic 3 (399 MB, Japanese, then German from the same stored files, W28):
//             download, storage estimate, memory of the browser's processes, timings, the panel, Use
//             for German without a download, Remove frees the storage once both are removed. Heavy
//             (about 400 MB): runs only when named in --only.
//
//   node voices.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only start,settings,...] [--no-build]
//
// The profile holds about 220 MB of voices: where /tmp is a small tmpfs, point TMPDIR at a disk.
//
// Needs the network (huggingface.co and its CDN). About 220 MB are downloaded per browser with `cjk`.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLICK, setUp, sleep } from './lib/harness.mjs';

// Chromium names an unpacked extension after its folder: the test lets it record a tab without a
// click on the toolbar button (`--allowlisted-extension-id`, Chromium's own switch for this).
const CHROME_DIR = fs.realpathSync(fileURLToPath(new URL('../extension/.output/', import.meta.url))) + '/chrome-mv3';
const unpackedId = (dir) => [...createHash('sha256').update(dir).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const CHROME_ID = unpackedId(CHROME_DIR);

const h = await setUp('voices.mjs', { env: { WXT_E2E_VOICES: '1' }, launch: { args: [`--allowlisted-extension-id=${CHROME_ID}`] } });
const { b, site } = h;
const chromium = b.name === 'chromium';
const timings = {};
const BUILT_IN = /Computer voice \(built-in, Thorsten\), not a recording/;
const POINTER = /Settings → Dictionaries → Computer voices/;

// ------------------------------------------------------------------ test pages

const vtt = (lines) => 'WEBVTT\n\n' + lines.map((text, i) => `00:00:${String(1 + i * 4).padStart(2, '0')}.000 --> 00:00:${String(4 + i * 4).padStart(2, '0')}.500\n${text}\n`).join('\n');
const videoPage = (title, lang, track, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8">${head}<title>${title}</title>
<style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head>
<body><video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="${lang}" label="${lang}" src="${track}" default></video></body></html>`;
fs.writeFileSync(path.join(site.dir, 'voices-de.vtt'), vtt(['Der Hund sucht seinen Stiefel.', 'Wir gehen morgen zusammen ins Kino.']));
fs.writeFileSync(path.join(site.dir, 'voices-zh.vtt'), vtt(['我们一起去看电影吧。', '今天天气很好。']));
fs.writeFileSync(path.join(site.dir, 'voices-ja.vtt'), vtt(['今日はいい天気ですね。', '明日は学校に行きます。']));
fs.writeFileSync(path.join(site.dir, 'voices.html'), videoPage('Voices', 'de', 'voices-de.vtt'));
// Only the site's own scripts, media and connections: the voice must still be heard (Web Audio, no URL).
fs.writeFileSync(path.join(site.dir, 'voices-csp.html'), videoPage('Voices, strict page', 'de', 'voices-de.vtt', `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; media-src 'self'; connect-src 'self'; style-src 'unsafe-inline'">`));
fs.writeFileSync(path.join(site.dir, 'voices-zh.html'), videoPage('Voices, Chinese', 'zh', 'voices-zh.vtt'));
fs.writeFileSync(path.join(site.dir, 'voices-ja.html'), videoPage('Voices, Japanese', 'ja', 'voices-ja.vtt'));

// ------------------------------------------------------------------ page-side helpers

/** Page-side: records every Web Audio buffer that starts playing, with its loudness. */
const HOOK = () => {
  if (globalThis.__voiceHook) return 1;
  globalThis.__voiceHook = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const buf = this.buffer;
    const d = buf ? buf.getChannelData(0) : new Float32Array(0);
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < d.length; i++) { sum += d[i] * d[i]; const v = Math.abs(d[i]); if (v > peak) peak = v; }
    const ctx = this.context;
    const entry = { seconds: buf ? Number(buf.duration.toFixed(2)) : 0, rate: buf?.sampleRate ?? 0, rms: Number(Math.sqrt(sum / Math.max(1, d.length)).toFixed(4)), peak: Number(peak.toFixed(3)), state: ctx.state, t0: ctx.currentTime };
    globalThis.__voiceHook.push(entry);
    setTimeout(() => { entry.advanced = Number((ctx.currentTime - entry.t0).toFixed(2)); entry.stateAfter = ctx.state; }, 500);
    return start.apply(this, args);
  };
  return 1;
};
const PLAYED = () => globalThis.__voiceHook ?? [];

const SEEK = async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  v.pause();
  return 1;
};
const LINE = () => document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line')?.textContent ?? '';

/** Hovers a word of the overlay's line and pins it with Enter. */
const PIN = async (text) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  await pause(200);
  // Chinese and Japanese words carry their reading (ruby): “电影diàn yǐng”.
  const words = [...r.querySelectorAll('.word')];
  const word = words.find((w) => w.textContent === text) ?? words.find((w) => w.textContent.startsWith(text));
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}” (${[...r.querySelectorAll('.word')].map((w) => w.textContent).join('|')})` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(800);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
  await pause(1000);
  const p = r.querySelector('.popup');
  return p?.classList.contains('pinned') && p.querySelector('.panel-head button.play') ? { pinned: true, head: p.querySelector('.panel-head')?.textContent } : { error: 'not pinned' };
};

/** What the pinned panel's audio part shows. */
const PANEL = () => {
  const p = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup');
  const label = p?.querySelector('.audio-label');
  return { busy: p?.querySelector('button.play')?.getAttribute('aria-busy') === 'true', line: label?.textContent ?? '', kind: label?.className ?? '' };
};

/** Clicks the panel's play button and times, in the page, how long until the line says what played. */
const TAP_PLAY = async () => {
  const popup = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup');
  const started = performance.now();
  popup.querySelector('.panel-head button.play').click();
  for (;;) {
    await new Promise((r) => setTimeout(r, 20));
    const label = popup.querySelector('.audio-label');
    const busy = popup.querySelector('button.play')?.getAttribute('aria-busy') === 'true';
    if (!busy && label?.textContent && !/Looking for/.test(label.textContent)) return { ms: Math.round(performance.now() - started), line: label.textContent };
    if (performance.now() - started > 15000) return { pending: true };
  }
};

/** Mono 16-bit base64 sound (the `tts:speak` answer) → length and loudness. */
function pcmStats(speech) {
  const buf = Buffer.from(speech.audio, 'base64');
  const n = buf.length >> 1;
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) { const v = buf.readInt16LE(i * 2) / 32768; sum += v * v; peak = Math.max(peak, Math.abs(v)); }
  return { seconds: Number((n / speech.sampleRate).toFixed(2)), rms: Number(Math.sqrt(sum / Math.max(1, n)).toFixed(4)), peak: Number(peak.toFixed(3)) };
}

/** Asks the background for speech, as the page does; checks it is real sound. */
async function speech(lang, text, reading) {
  const started = Date.now();
  // A cold Japanese sentence can take longer than the debugging port's usual 20 s wait in Firefox.
  await h.extensionOrigin();
  const s = await b.evaluate('e2e-helper', async (m) => {
    const reply = await (globalThis.browser ?? chrome).runtime.sendMessage(m);
    if (!reply?.ok) throw new Error(reply?.error ?? 'no reply');
    return reply.value ?? null;
  }, { type: 'tts:speak', lang, text, ...(reading ? { reading } : {}) }, { timeout: 120_000 });
  assert.ok(s?.audio, `no speech for ${text}: ${JSON.stringify(s)?.slice(0, 200)}`);
  const stats = pcmStats(s);
  assert.ok(stats.rms > 0.02 && stats.seconds > 0.2, `the ${lang} speech for “${text}” is silent or empty: ${JSON.stringify(stats)}`);
  return { ...stats, voice: s.voice, synthMs: s.ms, roundTripMs: Date.now() - started };
}

/**
 * Chromium: runs `fn` in the extension's content-script world of a tab (where the overlay plays its
 * sound), through the DevTools protocol. Firefox's debugging port has no such door.
 */
async function inContentScript(urlPart, fn, arg) {
  const page = (await b.browser.pages()).find((p) => p.url().includes(urlPart));
  if (!page) throw new Error(`no tab ${urlPart}`);
  const session = await page.createCDPSession();
  const contexts = [];
  session.on('Runtime.executionContextCreated', (e) => contexts.push(e.context));
  await session.send('Runtime.enable');
  await sleep(300);
  const frameId = page.mainFrame()._id;
  const ctx = contexts.find((c) => c.origin?.startsWith('chrome-extension://') && c.auxData?.frameId === frameId);
  if (!ctx) { await session.detach(); throw new Error(`no content-script world in ${urlPart}: ${contexts.map((c) => `${c.name}@${c.origin}`).join(', ')}`); }
  const reply = await session.send('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg ?? null)})`, contextId: ctx.id, awaitPromise: true, returnByValue: true });
  await session.detach();
  if (reply.exceptionDetails) throw new Error(`content script: ${reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text}`);
  return reply.result.value;
}

/**
 * Chromium: runs `fn` in the extension's service worker, where the background talks to the offscreen
 * document (a message from an extension page would be answered by the background first).
 */
async function inWorker(fn, arg) {
  await h.message({ type: 'tts:status' }); // wakes it
  const target = await h.until(async () => b.browser.targets().find((t) => t.type() === 'service_worker' && t.url().startsWith(`chrome-extension://${CHROME_ID}/`)), 'no service worker');
  const worker = await target.worker();
  return worker.evaluate(`(${fn})(${JSON.stringify(arg ?? null)})`);
}

/** Opens a video page, shows its first line and pins `word`. */
async function pinOn(page, word, lineAt = 2) {
  await h.open(`${site.origin}/${page}`);
  await h.until(() => h.evaluate(page, () => !!document.querySelector('[data-mitaii="overlay"]')?.shadowRoot || null), `no overlay on ${page}`, 40);
  await h.evaluate(page, SEEK, lineAt);
  await h.until(async () => ((await h.evaluate(page, LINE)).length > 3 ? 1 : null), `no subtitle line on ${page}`, 60);
  return h.until(() => h.evaluate(page, PIN, word), `could not pin “${word}” on ${page}`, 40);
}

/** Clicks the panel's play button and waits for the line under it; returns it with the time it took. */
async function playInPanel(page, expected) {
  const started = Date.now();
  const timed = await h.evaluate(page, TAP_PLAY);
  if (!timed.pending) {
    assert.match(timed.line, expected, `the panel on ${page} says “${timed.line}”`);
    return timed;
  }
  const shown = await h.until(async () => {
    const p = await h.evaluate(page, PANEL);
    return !p.busy && p.line && !/Looking for/.test(p.line) ? p : null;
  }, `the panel on ${page} never said what played`, 90);
  assert.match(shown.line, expected, `the panel on ${page} says “${shown.line}”`);
  return { ...shown, ms: Date.now() - started };
}

/** Sets part of the learner's settings (`settings` key). */
async function setTarget(lang) {
  await h.inExtension(async (lang) => {
    const api = globalThis.browser ?? chrome;
    const { settings = {} } = await api.storage.local.get('settings');
    await api.storage.local.set({ settings: { ...settings, targetLang: lang } });
    return 1;
  }, lang);
}

/**
 * Starts a voice download from the helper page without waiting for it there: a debugging-port
 * evaluation that stays open for the whole download holds up the next ones in Firefox. Failures show
 * in `tts:status`.
 */
const startInstall = (lang, voiceId) => h.inExtension(([lang, voiceId]) => { void (globalThis.browser ?? chrome).runtime.sendMessage({ type: 'tts:install', lang, ...(voiceId && { voiceId }) }).catch(() => {}); return 1; }, [lang, voiceId]);

/** Installs a voice by message, sampling the progress; returns how long it took and what was seen. */
async function install(lang, voiceId) {
  const started = Date.now();
  await startInstall(lang, voiceId);
  const seen = [];
  let peak = 0;
  await h.until(async () => {
    peak = Math.max(peak, browserMemory().total);
    const s = await h.message({ type: 'tts:status' });
    // A language may offer several voices: the one asked for, else the preselected one.
    const v = s.voices.find((x) => x.lang === lang && (voiceId ? x.id === voiceId : x.preferred));
    if (v.progress.state === 'error') throw new Error(v.progress.error);
    if (v.progress.state === 'downloading') seen.push(v.progress.received);
    // The background forgot the download (it was restarted): it will not finish.
    if (!v.installed && v.progress.state === 'idle' && seen.length) throw new Error(`the ${lang} download stopped without an error after ${seen.at(-1)} bytes`);
    return v.installed ? v : { error: `${v.progress.state} ${v.progress.received}/${v.progress.total}` };
  }, `the ${lang} voice did not install`, 600);
  return { seconds: Number(((Date.now() - started) / 1000).toFixed(1)), samples: seen.length, distinct: new Set(seen).size, peakMB: Math.round(peak / 1024) };
}

/** The stored voice: its record, and each file's size and checksum computed from the stored bytes. */
const STORED = async (lang) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-voices'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const get = (store, key) => new Promise((res, rej) => { const r = db.transaction(store).objectStore(store)[key === undefined ? 'getAll' : 'get'](key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    // Version 2 (W28): the language's voice in `voices`, its files listed in `downloaded`, stored by checksum in `blobs`.
    const record = await get('voices', lang);
    const downloaded = (await get('downloaded')).filter((v) => v.lang === lang);
    const refs = downloaded.find((v) => v.id === record?.id)?.files ?? [];
    const out = [];
    for (const f of refs) {
      const blob = await get('blobs', f.sha256);
      if (!blob) continue;
      const digest = await crypto.subtle.digest('SHA-256', blob.data);
      out.push({ role: f.role, bytes: blob.data.byteLength, sha256: f.sha256, computed: [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('') });
    }
    const blobs = await new Promise((res, rej) => { const r = db.transaction('blobs').objectStore('blobs').getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return { record: record ?? null, files: out, downloaded: downloaded.map((v) => v.id), blobs: blobs.length };
  } finally { db.close(); }
};

/** Unloads the page the voices run in: Chromium closes the offscreen document, Firefox stops the background script. */
async function unloadVoices() {
  if (chromium) {
    await h.inExtension(async () => { if ((await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length) await chrome.offscreen.closeDocument(); return 1; });
    return 'offscreen document closed';
  }
  const status = async () => (await b.rdp.request({ to: 'root', type: 'listAddons' })).addons.find((a) => a.id === 'mitaii@umami-turtle.github.io');
  const addon = await status();
  await b.rdp.request({ to: addon.actor, type: 'terminateBackgroundScript' });
  await sleep(1000);
  return `background script ${addon.backgroundScriptStatus ?? '?'} → ${(await status()).backgroundScriptStatus ?? '?'}`;
}

// ------------------------------------------------------------------ W23: the Japanese voices with terms

const CAPTAIN = 'ja-hi-fi-captain-medium-1';
const SUPERTONIC_JA = 'ja-supertonic3-f1-1';
const SUPERTONIC_DE = 'de-supertonic3-f1-1';
const CAPTAIN_LABEL = /Computer voice \(built-in, Hi-Fi-CAPTAIN\), not a recording/;
// The panel names the voice's licence with its sound (CC BY-NC-SA 4.0 asks for credit).
const CAPTAIN_PANEL = /Computer voice \(built-in, Hi-Fi-CAPTAIN\), not a recording · Hi-Fi-CAPTAIN corpus, NICT · CC BY-NC-SA 4\.0/;
const SUPERTONIC_LABEL = /Computer voice \(built-in, Supertonic 3 \(F1\)\), not a recording/;
const MB = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

/**
 * Resident memory (kB) of the test browser's processes, read from /proc: the whole tree and its
 * biggest processes, labelled by kind. Chromium's offscreen document lives in its extension renderer;
 * Firefox's background page in its extension process (labelled by the process type Firefox passes).
 */
function browserMemory() {
  const procs = [];
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      // Chromium rewrites its processes' command lines into one string: read them as one.
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim();
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      procs.push({ pid: Number(pid), ppid: Number(/PPid:\s+(\d+)/.exec(status)?.[1] ?? 0), rss: Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0), cmd });
    } catch { /* gone */ }
  }
  const mark = chromium ? '--remote-debugging-port=9333' : '--start-debugger-server 6080';
  const root = procs.find((p) => !/^(\S*\/)?(sh|timeout|flock)\s/.test(p.cmd) && p.cmd.includes(mark));
  if (!root) return { total: 0, top: [] };
  const tree = [root];
  for (let i = 0; i < tree.length; i++) for (const p of procs) if (p.ppid === tree[i].pid) tree.push(p);
  const kind = (p) => {
    if (p === root) return 'browser';
    const type = /--type=(\S+)/.exec(p.cmd)?.[1];
    if (type) return p.cmd.includes('--extension-process') ? 'extension renderer' : type;
    return p.cmd.split(' ').at(-1) || '?';
  };
  return { total: tree.reduce((n, p) => n + p.rss, 0), top: tree.map((p) => ({ pid: p.pid, kind: kind(p), rss: p.rss })).sort((a, b) => b.rss - a.rss) };
}

/** The extension process's resident memory (kB): Chromium's extension renderer, else Firefox's biggest content process. */
const memoryLine = (m) => m.top.slice(0, 4).map((p) => `${p.kind} ${Math.round(p.rss / 1024)} MB`).join(', ');
const extensionRss = (m) => (m.top.find((p) => p.kind === 'extension renderer' || p.kind === 'extension') ?? m.top.find((p) => p.kind !== 'browser'))?.rss ?? 0;

/** The origin's stored bytes, from an extension page. */
const estimate = () => h.inExtension(async () => { const e = await navigator.storage.estimate(); return { usage: e.usage, quota: e.quota, idb: e.usageDetails?.indexedDB ?? null }; });

/**
 * Page-side: a language's block of Settings → Computer voices (W28: a heading and one row per voice):
 * its text, its controls with roles and names as written in the DOM, and each voice row.
 */
const ROW = (lang) => {
  const row = document.getElementById(`voice-${lang}`)?.closest('.voice-language');
  if (!row) return null;
  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const name = (el) => el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => text(document.getElementById(id))).join(' ') || text(el.closest('label')) || text(el);
  const controls = [...row.querySelectorAll('[role="radiogroup"], [role="radio"], [role="checkbox"], [role="group"], [data-slot="button"], a[href]')].map((el) => ({
    role: el.getAttribute('role') ?? (el.matches('a') ? 'link' : 'button'),
    name: name(el),
    checked: el.getAttribute('aria-checked'),
    disabled: el.getAttribute('aria-disabled') === 'true' || el.disabled === true,
    href: el.getAttribute('href') ?? undefined,
  }));
  const voices = [...row.querySelectorAll('[data-voice-row]')].map((li) => ({ id: li.dataset.voiceRow, name: text(li.querySelector('.voice-name')), state: li.dataset.state, recommended: Boolean(li.querySelector('.voice-tag')), text: text(li) }));
  const said = (role) => [...row.querySelectorAll(`[role="${role}"]`)].map(text).filter(Boolean).join(' ');
  return { text: text(row), controls, voices, alert: said('alert'), status: said('status') };
};

/** Page-side: clicks the control (radio, checkbox) of the row whose name matches. */
const PICK = ([lang, role, pattern]) => {
  const row = document.getElementById(`voice-${lang}`)?.closest('.voice-language');
  const re = new RegExp(pattern);
  const el = [...(row?.querySelectorAll(`[role="${role}"]`) ?? [])].find((x) => re.test(x.getAttribute('aria-label') ?? '') || re.test(x.closest('label')?.textContent ?? ''));
  if (!el) throw new Error(`no ${role} /${pattern}/ in the ${lang} row`);
  el.click();
  return el.getAttribute('aria-label') || el.closest('label')?.textContent;
};

/** Chromium: the accessibility tree under the first node matching `match` (role, name), flattened to “role ‘name’ [state]” lines. */
async function axLines(urlPart, match) {
  const page = (await b.browser.pages()).find((p) => p.url().includes(urlPart));
  // Everything, not only “interesting” nodes: puppeteer would prune groups such as the radio group.
  const snap = await page.accessibility.snapshot({ interestingOnly: false });
  const find = (n) => (match(n) ? n : (n.children ?? []).map(find).find(Boolean));
  const out = [];
  const walk = (n) => {
    if (!['generic', 'none', 'StaticText', 'InlineTextBox', 'paragraph', 'LineBreak', 'list', 'LabelText', 'strong'].includes(n.role) && !(n.role === 'listitem' && !n.name)) {
      out.push(`${n.role} “${(n.name ?? '').slice(0, 70)}”${n.checked !== undefined ? ` checked=${n.checked}` : ''}${n.disabled ? ' disabled' : ''}`);
    }
    for (const c of n.children ?? []) walk(c);
  };
  const root = snap && find(snap);
  if (!root) {
    const seen = [];
    const list = (n, d = 0) => { if (d < 12) { if (n.role !== 'StaticText' && n.role !== 'generic') seen.push(`${n.role}:${(n.name ?? '').slice(0, 30)}`); for (const c of n.children ?? []) list(c, d + 1); } };
    if (snap) list(snap);
    throw new Error(`no such node in the accessibility tree; seen: ${seen.slice(0, 80).join(' | ')}`);
  }
  walk(root);
  return out;
}

const SETTINGS = 'options.html#dictionaries';
const control = (row, role, re) => row.controls.find((c) => c.role === role && re.test(c.name));

/** Opens Settings → Dictionaries and waits for the row of a language. */
async function openSettings(lang) {
  await h.open(`${await h.extensionOrigin()}/${SETTINGS}`);
  return h.until(() => h.evaluate(SETTINGS, ROW, lang), `Settings shows no ${lang} voice row`);
}

/** A voice's row in a language block (W28: every voice has its own row and buttons; nothing to pick first). */
const voiceRow = (row, id) => row.voices.find((v) => v.id === id);
/** The names the buttons use for a voice, as a pattern. */
const NAME = { 'de-thorsten-medium-1': 'Thorsten', [CAPTAIN]: 'Hi-Fi-CAPTAIN', [SUPERTONIC_JA]: 'Supertonic 3 \\(F1\\)', [SUPERTONIC_DE]: 'Supertonic 3 \\(F1\\)', 'ja-kokoro-jf-alpha-1': 'Alpha \\(Kokoro\\)' };

/** Ticks or unticks the row's “I accept” box and waits for the stored acceptance to follow. */
async function setAccepted(lang, voiceName, voiceId, on) {
  const row = await h.evaluate(SETTINGS, ROW, lang);
  const box = control(row, 'checkbox', new RegExp(`terms of the ${voiceName}`));
  assert.ok(box, `no “I accept” box for ${voiceName}: ${JSON.stringify(row.controls)}`);
  if ((box.checked === 'true') !== on) await h.evaluate(SETTINGS, PICK, [lang, 'checkbox', `terms of the ${voiceName}`]);
  await h.until(async () => {
    const stored = await h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('ttsTerms')).ttsTerms ?? {});
    return Boolean(stored[voiceId]) === on ? 1 : null;
  }, `the acceptance of ${voiceName} was not ${on ? 'stored' : 'withdrawn'}`, 10);
  return h.evaluate(SETTINGS, ROW, lang);
}

/**
 * Downloads the picked voice from its row's button, as the learner does (Firefox: the permission
 * request refuses a click sent over the debugging port, so the download is then started by message);
 * watches the progress and the browser's memory; returns timings.
 */
async function downloadFromRow(lang, language, voiceId) {
  // An error shown before the click (a refused `tts:install` earlier) is not this download's.
  const stale = (await h.evaluate(SETTINGS, ROW, lang))?.alert ?? '';
  const started = Date.now();
  await h.evaluate(SETTINGS, CLICK, [`^Download the ${language} voice ${NAME[voiceId]} `, '.voices-settings']);
  const seen = [];
  const ui = [];
  let byMessage = false;
  let failed;
  let peak = 0;
  await h.until(async () => {
    peak = Math.max(peak, browserMemory().total);
    const s = await h.message({ type: 'tts:status' });
    const v = s.voices.find((x) => x.id === voiceId);
    if (v.installed) return v;
    if (v.progress.state === 'downloading') seen.push(v.progress.received);
    const row = await h.evaluate(SETTINGS, ROW, lang);
    const m = /Downloading…? ([\d.]+) ?%/.exec(row?.text ?? '');
    if (m) ui.push(Number(m[1]));
    if (v.progress.state === 'error' && (byMessage || v.progress.error !== stale)) return (failed = `download failed: ${v.progress.error}`);
    if (row?.alert && row.alert !== stale && !byMessage && v.progress.state !== 'downloading') {
      h.note(`the button said: ${row.alert}`);
      if (chromium) return (failed = `the download failed in Chromium: ${row.alert}`);
      byMessage = true;
      await startInstall(lang, voiceId);
    }
    return { error: `${v.progress.state} ${v.progress.received}/${v.progress.total}; row: ${row?.text.slice(0, 160)}` };
  }, `the ${voiceId} voice did not download`, 900);
  if (failed) throw new Error(failed);
  // The open page polls only during a download it started itself: show it the result.
  if (byMessage) { await h.evaluate(SETTINGS, () => { location.reload(); return 1; }); await sleep(1000); await h.until(() => h.evaluate(SETTINGS, ROW, lang), 'the settings did not come back'); }
  const distinct = new Set(seen).size;
  assert.ok(distinct >= 3, `the progress did not move: ${[...new Set(seen)].join(', ')}`);
  return { seconds: Number(((Date.now() - started) / 1000).toFixed(1)), distinct, ui: [...new Set(ui)], byMessage, peakMB: Math.round(peak / 1024) };
}

/** Checks the stored files of a language against their checksums; returns a summary line. */
async function verifyStored(lang, voiceId, roles) {
  const stored = await h.inExtension(STORED, lang);
  assert.equal(stored.record?.id, voiceId, `no voice record: ${JSON.stringify(stored.record)}`);
  for (const f of stored.files) assert.equal(f.computed, f.sha256, `stored ${f.role} does not match its checksum`);
  assert.deepEqual(stored.files.map((f) => f.role).sort(), [...roles].sort(), `stored files: ${stored.files.map((f) => f.role)}`);
  return stored.files.map((f) => `${f.role} ${MB(f.bytes)}`).join(', ');
}

/** Firefox: the extension's background target (its page, console and memory actors). */
let ffWatcher;
let ffTarget;
async function firefoxBackground() {
  if (!ffWatcher) {
    const addon = (await b.rdp.request({ to: 'root', type: 'listAddons' })).addons.find((a) => a.id === 'mitaii@umami-turtle.github.io');
    // Firefox's descriptors give their targets through a watcher (its add-on descriptor has no
    // getTarget); the watcher announces each target once, and the new background page after a restart.
    ffWatcher = (await b.rdp.request({ to: addon.actor, type: 'getWatcher', isServerTargetSwitchingEnabled: true })).actor;
    await b.rdp.request({ to: ffWatcher, type: 'watchTargets', targetType: 'frame' });
  }
  for (;;) {
    const m = await b.rdp.wait((x) => x.type === 'target-available-form' && x.from === ffWatcher, ffTarget ? 300 : 5000).catch(() => null);
    if (!m) break;
    if (/background/.test(m.target?.url ?? '')) ffTarget = m.target;
  }
  if (!ffTarget) throw new Error('no background target');
  return ffTarget;
}

/** Firefox: evaluates an expression in the extension's background page. */
async function inFirefoxBackground(expr) {
  const target = await firefoxBackground();
  const started = await b.rdp.request({ to: target.consoleActor, type: 'evaluateJSAsync', text: expr });
  const res = await b.rdp.wait((m) => m.type === 'evaluationResult' && m.resultID === started.resultID);
  if (res.exception || res.hasException) throw new Error(`background: ${res.exceptionMessage}`);
  return res.result;
}

/** Lets memory settle: garbage is collected in every extension context (Firefox: the background's process), then a wait. */
async function settle() {
  if (chromium) {
    for (const t of b.browser.targets().filter((t) => t.url().startsWith(`chrome-extension://${CHROME_ID}/`))) {
      try { const c = await t.createCDPSession(); await c.send('HeapProfiler.collectGarbage'); await c.detach(); } catch { /* gone */ }
    }
  } else {
    try {
      const { memoryActor } = await firefoxBackground();
      if (memoryActor) for (const type of ['forceGarbageCollection', 'forceCycleCollection', 'forceGarbageCollection']) await b.rdp.request({ to: memoryActor, type });
    } catch {
      // Best effort: Firefox 162 often answers noSuchActor for the background's memory actor.
    }
  }
  await sleep(4000);
}

/**
 * What a loaded voice costs: the browser's resident memory with the voice loaded and just used, then
 * with the page it runs in unloaded (Chromium: offscreen document closed; Firefox: background
 * script stopped). Chromium runs the service worker, the offscreen document and the extension's
 * pages in one process, so that process and the whole browser are both given.
 */
async function voiceMemory(lang, text, reading) {
  await speech(lang, text, reading);
  await settle();
  const loaded = browserMemory();
  const how = await unloadVoices();
  await settle();
  const unloaded = browserMemory();
  const mb = (kb) => Math.round(kb / 1024);
  const lazy = chromium ? '' : ' (Firefox frees memory lazily, so this difference varies from run to run; the growth while the voice loads is the steadier figure)';
  return { line: `with the voice loaded ${mb(loaded.total)} MB in all (${memoryLine(loaded)}); ${how}: ${mb(unloaded.total)} MB (${memoryLine(unloaded)}); difference ${mb(loaded.total - unloaded.total)} MB in all, ${mb(extensionRss(loaded) - extensionRss(unloaded))} MB in the extension's process${lazy}`, delta: mb(loaded.total - unloaded.total) };
}

/** The voice's first word (cold: the voice page unloaded first), first sentence and its repeat. */
async function timeVoice(lang, word, reading, sentence) {
  const unloaded = await unloadVoices();
  const before = browserMemory();
  const w = await speech(lang, word, reading);
  const loaded = browserMemory();
  const s = await speech(lang, sentence);
  const r = await speech(lang, sentence);
  return { unloaded, word: w, sentence: s, repeat: r, before, loaded };
}

/**
 * The accent list in the build: a file of its own, or (the background is bundled as one file) a
 * base64 `data:` URL inside the background code. Returns where it is and its text.
 */
function accentInBuild() {
  const dir = fileURLToPath(new URL(`../extension/.output/${chromium ? 'chrome-mv3' : 'firefox-mv3'}/`, import.meta.url));
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(path.relative(dir, p)); } };
  walk(dir);
  const background = files.filter((f) => /^background.*\.js$|^chunks\/background/.test(f));
  const file = files.find((f) => /ja-accent.*\.txt$/.test(f));
  if (file) {
    const named = background.filter((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes(path.basename(file)));
    return { where: `${file}, named by ${named.join(', ') || 'no background code'}`, ok: named.length > 0, text: fs.readFileSync(path.join(dir, file), 'utf8'), url: `/${file}` };
  }
  // "# Pitch accent of common Japanese words", the file's first line, in base64.
  for (const f of background) {
    const code = fs.readFileSync(path.join(dir, f), 'utf8');
    const m = /data:text\/plain;base64,(IyBQaXRjaCBhY2NlbnQg[A-Za-z0-9+/=]+)/.exec(code);
    if (m) return { where: `inlined in ${f} as a data: URL (${MB(m[1].length)} of base64; ${f} is ${MB(code.length)})`, ok: true, text: Buffer.from(m[1], 'base64').toString('utf8') };
  }
  return { where: 'nowhere', ok: false, text: '' };
}

// ------------------------------------------------------------------ the run

try {
  const origin = await h.extensionOrigin();

  // ---- start: nothing to speak with yet
  if (h.wants('start')) {
    h.step = 'start';
    const voices = await h.inExtension(async () => {
      const synth = globalThis.speechSynthesis;
      if (!synth) return { synth: false, voices: [] };
      await new Promise((r) => setTimeout(r, 1500));
      return { synth: true, voices: synth.getVoices().map((v) => `${v.name} (${v.lang})`) };
    });
    if (voices.voices.length) h.note(`this machine HAS device voices: ${voices.voices.slice(0, 5).join(', ')}: the built-in voice is preferred below to test it`);
    h.say('no device voices', voices.voices.length ? `${voices.voices.length} found` : `speechSynthesis ${voices.synth ? 'exists, with no voices' : 'is missing'}`);
    if (voices.voices.length) await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.set({ tts: { preferBuiltIn: true } }); return 1; });

    // The primer, with no voice at all, says where to download one.
    await h.open(`${origin}/onboarding.html?step=beginner&lang=de`);
    const note = await h.until(() => h.evaluate('step=beginner', () => {
      const text = document.querySelector('.primer')?.textContent ?? '';
      return /Download mitaii’s built-in voice|synthesised voice/.test(text) ? text.match(/[^.]*(Download mitaii’s built-in voice|synthesised voice)[^.]*\./)[0] : null;
    }), 'the German primer shows no voice note');
    if (!voices.voices.length) assert.match(note, /Settings → Dictionaries/, `the primer's note does not point to the download: ${note}`);
    h.say('primer before download', note.trim());

    // The word panel, with no voice at all, says where to download one.
    await pinOn('voices.html', 'Hund');
    const none = await playInPanel('voices.html', /./);
    if (!voices.voices.length) assert.match(none.line, POINTER, `the panel does not point to the download: ${none.line}`);
    h.say('panel before download', none.line);
  }

  // ---- settings: download, verify, test
  if (h.wants('settings')) {
    h.step = 'settings';
    await h.open(`${origin}/options.html#dictionaries`);
    const PAGE = 'options.html#dictionaries';
    const rows = await h.until(() => h.evaluate(PAGE, () => {
      const items = [...document.querySelectorAll('.voice-language')].map((li) => ({ text: li.textContent, links: [...li.querySelectorAll('a')].map((a) => a.href) }));
      return items.length >= 3 ? items : null;
    }), 'Settings → Dictionaries shows no computer voices');
    const de = rows.find((r) => /German/.test(r.text));
    const ja = rows.find((r) => /Japanese/.test(r.text));
    const zh = rows.find((r) => /Chinese/.test(r.text));
    assert.match(de.text, /63(\.\d)? MB/, `German size: ${de.text}`);
    assert.match(zh.text, /63(\.\d)? MB/, `Chinese size: ${zh.text}`);
    // Japanese lists Kokoro (93 MB) or, where another voice is preselected, that one.
    if (/Kokoro/.test(ja.text)) assert.match(ja.text, /9[23](\.\d)? MB/, `Japanese size: ${ja.text}`);
    assert.match(de.text, /CC0/, `German licence: ${de.text}`);
    assert.match(ja.text, /Licen[cs]e: \S/, `Japanese licence: ${ja.text}`);
    assert.ok(de.links.some((l) => l.includes('huggingface.co')), `no licence link: ${de.links}`);
    h.say('voice list', rows.map((r) => r.text.replace(/\s+/g, ' ').slice(0, 110)).join(' | '));
    await h.shot(PAGE, 'settings');

    // Where the files really come from: Hugging Face answers with a redirect to its CDN.
    const head = await fetch('https://huggingface.co/rhasspy/piper-voices/resolve/58a8b9408e89ae616f72cdef2df05ebce43aa58d/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx', { method: 'HEAD', redirect: 'manual' });
    const cdn = head.headers.get('location') ? new URL(head.headers.get('location'), 'https://huggingface.co').host : '(no redirect)';
    h.note(`the model's address answers ${head.status} → ${cdn}`);

    // Download from the button: the host permission is granted in this build, so no prompt shows.
    await h.evaluate(PAGE, HOOK);
    const started = Date.now();
    await h.evaluate(PAGE, CLICK, ['^Download the German voice Thorsten', '.voices-settings']);
    const ui = [];
    const status = [];
    let byMessage = false;
    const done = await h.until(async () => {
      const shown = await h.evaluate(PAGE, () => {
        const row = document.querySelector('[data-voice-row="de-thorsten-medium-1"]');
        return { text: row.textContent, state: row.dataset.state, bar: !!row.querySelector('[role="progressbar"]'), value: row.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow') ?? null, alert: row.querySelector('[role="alert"]')?.textContent ?? '' };
      });
      if (shown.alert && !byMessage) {
        // Firefox: a click sent over the debugging port is no user input, so permissions.request() refuses
        // although the host is granted: the download is then started the way the button would.
        h.note(`the button said: ${shown.alert}`);
        assert.ok(!chromium, `the download failed in Chromium: ${shown.alert}`);
        byMessage = true;
        await startInstall('de');
        await h.evaluate(PAGE, () => { location.reload(); return 1; });
        await sleep(1500);
        return null;
      }
      const m = /Downloading…? ([\d.]+) ?%/.exec(shown.text);
      if (m) ui.push(Number(m[1]));
      const s = await h.message({ type: 'tts:status' });
      const v = s.voices.find((x) => x.id === 'de-thorsten-medium-1');
      if (v.progress.state === 'downloading') status.push(v.progress.received);
      if (v.progress.state === 'error') throw new Error(`download failed: ${v.progress.error}`);
      return v.installed && v.inUse && shown.state === 'inUse' && /In use/.test(shown.text) ? shown : null;
    }, 'the German voice did not finish downloading', 600);
    timings.download = (Date.now() - started) / 1000;
    const distinct = [...new Set(status)];
    assert.ok(distinct.length >= 3, `the progress did not move: ${distinct.join(', ')}`);
    h.say('download', `63 MB in ${timings.download.toFixed(1)} s${byMessage ? ' (started by message: see above)' : ' from the button'}, through ${cdn}; progress seen at ${distinct.length} points, the page showed ${[...new Set(ui)].slice(0, 6).join('%, ')}%`);
    assert.ok(/In use/.test(done.text));

    const stored = await h.inExtension(STORED, 'de');
    assert.equal(stored.record?.id, 'de-thorsten-medium-1', `no voice record: ${JSON.stringify(stored.record)}`);
    for (const f of stored.files) assert.equal(f.computed, f.sha256, `stored ${f.role} does not match its checksum`);
    assert.deepEqual(stored.files.map((f) => f.role).sort(), ['config', 'model']);
    h.say('verified and stored', stored.files.map((f) => `${f.role} ${(f.bytes / 1e6).toFixed(2)} MB sha256 ${f.computed.slice(0, 12)}… matches`).join(', '));

    // Test: the first word ever spoken (ONNX Runtime, eSpeak NG and the model all load now).
    await h.evaluate(PAGE, HOOK);
    const testStart = Date.now();
    await h.evaluate(PAGE, CLICK, ['^Test the German voice', '.voices-settings']);
    const said = await h.until(async () => {
      const t = await h.evaluate(PAGE, () => { const li = document.querySelector('[data-voice-row="de-thorsten-medium-1"]'); return li?.querySelector('[role="alert"]')?.textContent || li?.querySelector('[role="status"]')?.textContent || ''; });
      return t && !/Speaking…/.test(t) ? t : null;
    }, 'Test did not finish', 90);
    timings.firstWord = Date.now() - testStart;
    assert.match(said, BUILT_IN, `Test says: ${said}`);
    const played = await h.until(async () => { const p = await h.evaluate(PAGE, PLAYED); return p.length && p.at(-1).advanced !== undefined ? p : null; }, 'no sound started on the settings page');
    const last = played.at(-1);
    assert.ok(last.rms > 0.02 && last.seconds > 0.5, `the test sound is silent: ${JSON.stringify(last)}`);
    h.say('test speaks', `“${said}” after ${timings.firstWord} ms (first word: runtime and model loaded); ${last.seconds} s at ${last.rate} Hz, RMS ${last.rms}, peak ${last.peak}, audio context ${last.state}→${last.stateAfter}, clock moved ${last.advanced} s`);
    await h.shot(PAGE, 'settings-test');
  }

  // ---- ort: ONNX Runtime in an extension page, under the extension's content security policy
  if (h.wants('ort')) {
    h.step = 'ort';
    await h.open(`${origin}/offscreen.html`);
    const direct = await h.until(() => h.evaluate('/offscreen.html', async () => {
      const host = globalThis.mitaiiTtsHost;
      if (!host) return null;
      const started = performance.now();
      const reply = await host.handle({ type: 'ttsHost:synth', request: { voiceId: 'de-thorsten-medium-1', input: { kind: 'text', text: 'Der Hund sucht seinen Stiefel.' }, speed: 0.95 } });
      if (reply.error) return { error: reply.error };
      const bin = atob(reply.audio);
      let sum = 0;
      for (let i = 0; i + 1 < bin.length; i += 2) { let v = bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8); if (v > 32767) v -= 65536; sum += (v / 32768) ** 2; }
      return { ms: Math.round(performance.now() - started), seconds: Number((bin.length / 2 / reply.sampleRate).toFixed(2)), rms: Number(Math.sqrt(sum / (bin.length / 2)).toFixed(4)), isolated: crossOriginIsolated };
    }), 'the voice page could not speak', 60);
    assert.ok(direct.rms > 0.02, `silent: ${JSON.stringify(direct)}`);
    h.say('onnxruntime under the extension CSP', `offscreen.html as a tab: ${direct.seconds} s of speech, RMS ${direct.rms}, in ${direct.ms} ms (cold in this page, cross-origin isolated: ${direct.isolated}, so one thread)`);
  }

  // ---- panel: the word panel on a video page
  if (h.wants('panel')) {
    h.step = 'panel';
    await pinOn('voices.html', 'Hund');
    if (chromium) await inContentScript('voices.html', HOOK);
    const first = await playInPanel('voices.html', BUILT_IN);
    await sleep(800);
    const second = await playInPanel('voices.html', BUILT_IN);
    timings.panelFirst = first.ms;
    timings.panelRepeat = second.ms;
    let sound = 'not observable in Firefox content scripts (no debugging door into their world): the label is set only once playback started';
    if (chromium) {
      const played = await inContentScript('voices.html', PLAYED);
      assert.ok(played.length >= 2, `no Web Audio playback in the content script: ${JSON.stringify(played)}`);
      const p = played.at(-1);
      assert.ok(p.rms > 0.02, `the panel's sound is silent: ${JSON.stringify(p)}`);
      sound = `content script played ${played.length} buffers, last ${p.seconds} s at ${p.rate} Hz, RMS ${p.rms}, audio context ${p.state}${p.stateAfter ? `→${p.stateAfter}` : ''}, clock moved ${p.advanced ?? '?'} s`;
    }
    const bg = await speech('de', 'Hund');
    h.say('panel speaks German', `“${first.line}”; play→label ${first.ms} ms, again ${second.ms} ms; ${sound}; tts:speak “Hund”: ${bg.seconds} s, RMS ${bg.rms}, synthesis ${bg.synthMs} ms`);
    await h.shot('voices.html', 'panel');
  }

  // ---- csp: the same on a strict page
  if (h.wants('csp')) {
    h.step = 'csp';
    await pinOn('voices-csp.html', 'Stiefel');
    if (chromium) await inContentScript('voices-csp.html', HOOK);
    const shown = await playInPanel('voices-csp.html', BUILT_IN);
    let sound = '';
    if (chromium) {
      const p = (await inContentScript('voices-csp.html', PLAYED)).at(-1);
      assert.ok(p?.rms > 0.02, `silent on the strict page: ${JSON.stringify(p)}`);
      sound = `; ${p.seconds} s, RMS ${p.rms}, context ${p.state}`;
    }
    h.say('strict-CSP page', `“${shown.line}” in ${shown.ms} ms${sound} (page CSP: default-src/script-src/media-src/connect-src 'self')`);
  }

  // ---- cjk: Chinese and Japanese
  if (h.wants('cjk')) {
    h.step = 'cjk';
    const zhInstall = await install('zh');
    h.say('Chinese voice download', `63 MB in ${zhInstall.seconds} s, progress at ${zhInstall.distinct} points`);
    const zhFirst = await speech('zh', '我们一起去看电影吧。');
    const zhRepeat = await speech('zh', '我们一起去看电影吧。');
    const zhReading = await speech('zh', '电影', 'diàn yǐng');
    timings.zh = { download: zhInstall.seconds, first: zhFirst.roundTripMs, repeat: zhRepeat.roundTripMs };
    h.say('Chinese speech', `first sentence ${zhFirst.roundTripMs} ms (synthesis ${zhFirst.synthMs} ms, ${zhFirst.seconds} s, RMS ${zhFirst.rms}); repeat ${zhRepeat.roundTripMs} ms; 电影 with its pinyin ${zhReading.roundTripMs} ms, ${zhReading.seconds} s, RMS ${zhReading.rms}`);

    // Kokoro by name: Japanese may offer other voices first (one with terms to accept).
    const jaInstall = await install('ja', 'ja-kokoro-jf-alpha-1');
    h.say('Japanese voice download', `93 MB in ${jaInstall.seconds} s, progress at ${jaInstall.distinct} points`);
    const jaFirst = await speech('ja', '今日はいい天気ですね。');
    const jaRepeat = await speech('ja', '今日はいい天気ですね。');
    const jaReading = await speech('ja', '天気', 'てんき');
    timings.ja = { download: jaInstall.seconds, first: jaFirst.roundTripMs, repeat: jaRepeat.roundTripMs };
    h.say('Japanese speech', `first sentence ${jaFirst.roundTripMs} ms (synthesis ${jaFirst.synthMs} ms, ${jaFirst.seconds} s, RMS ${jaFirst.rms}); repeat ${jaRepeat.roundTripMs} ms; 天気 with its kana ${jaReading.roundTripMs} ms, RMS ${jaReading.rms}`);

    // The panels: the reading goes with the word, and Kokoro warms while the panel is open.
    await setTarget('zh');
    await pinOn('voices-zh.html', '电影');
    const zhPanel = await playInPanel('voices-zh.html', /Computer voice \(built-in, 超文 \(Chaowen\)\), not a recording/);
    h.say('Chinese panel', `“${zhPanel.line}” in ${zhPanel.ms} ms`);
    await setTarget('ja');
    // The voice page is unloaded first, so only the panel's warm-up can have loaded Kokoro before the click.
    await unloadVoices();
    await pinOn('voices-ja.html', '天気');
    await sleep(4000);
    const jaPanel = await playInPanel('voices-ja.html', /Computer voice \(built-in, Alpha \(Kokoro\)\), not a recording/);
    h.say('Japanese panel', `“${jaPanel.line}” in ${jaPanel.ms} ms, with the voice page unloaded before the panel opened and the panel open 4 s (warmed; cold first word above: ${jaFirst.roundTripMs} ms)`);
    await h.shot('voices-ja.html', 'panel-ja');
    await setTarget('de');
  }

  // ---- terms: the Japanese voice choice and the terms to accept before a download (W22)
  if (h.wants('terms')) {
    h.step = 'terms';
    let row = await openSettings('ja');
    // W28: one row per voice, the recommended one first; a voice in use says so.
    assert.deepEqual(row.voices.map((v) => v.name), ['Hi-Fi-CAPTAIN', 'Alpha (Kokoro)', 'Supertonic 3 (F1)'], `the Japanese voices: ${JSON.stringify(row.voices)}`);
    assert.ok(row.voices[0].recommended && !row.voices[1].recommended, 'Hi-Fi-CAPTAIN is not the recommended one');
    const installedBefore = (await h.message({ type: 'tts:status' })).voices.find((v) => v.lang === 'ja' && v.inUse);
    if (installedBefore) assert.equal(voiceRow(row, installedBefore.id)?.state, 'inUse', `the voice in use: ${JSON.stringify(row.voices)}`);
    h.say('Japanese voices', row.voices.map((v) => `“${v.name}”${v.recommended ? ' (recommended)' : ''} ${v.state}`).join(', '));

    // Hi-Fi-CAPTAIN: non-commercial terms, the box unticked, Download disabled.
    await setAccepted('ja', 'Hi-Fi-CAPTAIN', CAPTAIN, false);
    row = await h.evaluate(SETTINGS, ROW, 'ja');
    const terms = control(row, 'group', /Terms of the Hi-Fi-CAPTAIN voice/);
    const box = control(row, 'checkbox', /I accept the terms of the Hi-Fi-CAPTAIN voice/);
    const download = control(row, 'button', /^Download the Japanese voice Hi-Fi-CAPTAIN/);
    const licence = row.controls.find((c) => c.role === 'link' && /Read the full licence \(CC BY-NC-SA 4\.0\)/.test(c.name));
    assert.ok(terms, `no terms group: ${JSON.stringify(row.controls)}`);
    assert.match(row.text, /Free for non-commercial use only \(CC BY-NC-SA 4\.0\)/);
    assert.ok(licence?.href?.includes('creativecommons.org'), `no link to the licence: ${JSON.stringify(licence)}`);
    assert.equal(box?.checked, 'false', `the box: ${JSON.stringify(box)}`);
    assert.ok(download?.disabled, `Download is not disabled before “I accept”: ${JSON.stringify(download)}`);
    assert.match(voiceRow(row, CAPTAIN).text, /Accept the terms below to download this voice\./);
    assert.match(row.text, /Credit: Voice “ja_JP-hi_fi_captain-medium”.*Hi-Fi-CAPTAIN corpus by the National Institute/);
    // A click on the disabled button (sent past the harness's own disabled check) starts nothing.
    await h.evaluate(SETTINGS, () => { [...document.querySelectorAll('.voices-settings [data-slot="button"]')].find((x) => /^Download the Japanese voice Hi-Fi-CAPTAIN/.test(x.getAttribute('aria-label') ?? '')).click(); return 1; });
    await sleep(1500);
    const afterClick = (await h.message({ type: 'tts:status' })).voices.find((v) => v.id === CAPTAIN);
    assert.equal(afterClick.progress.state, 'idle', `the disabled Download button started something: ${JSON.stringify(afterClick.progress)}`);
    h.say('Hi-Fi-CAPTAIN terms', `group “${terms.name}”; “${download.name}” disabled; box “${box.name}” unticked; note “Accept the terms below…”; licence link ${licence.href}; credit under “About this voice”`);
    await h.shot(SETTINGS, 'terms-captain');

    // The background refuses too, whoever asks: the default Japanese voice, and each voice by id.
    for (const voiceId of [undefined, CAPTAIN, SUPERTONIC_JA, SUPERTONIC_DE]) {
      const lang = voiceId === SUPERTONIC_DE ? 'de' : 'ja';
      // The answer comes back as a value: Firefox's debugging port turns a rejected evaluation into undefined.
      const refused = await h.inExtension(async (m) => {
        try {
          const reply = await (globalThis.browser ?? chrome).runtime.sendMessage(m);
          return reply?.ok ? `answered ${JSON.stringify(reply.value)}` : String(reply?.error);
        } catch (e) { return String(e); }
      }, { type: 'tts:install', lang, ...(voiceId && { voiceId }) });
      assert.match(refused, /This voice has terms to accept first/, `tts:install ${voiceId ?? lang} was not refused: ${refused}`);
    }
    const stray = (await h.inExtension(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-voices'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      try { return await new Promise((res) => { const r = db.transaction('downloaded').objectStore('downloaded').getAllKeys(); r.onsuccess = () => res(r.result); }); } finally { db.close(); }
    })).filter((id) => [CAPTAIN, SUPERTONIC_JA, SUPERTONIC_DE].includes(id));
    assert.deepEqual(stray, [], `files of a refused voice were stored: ${stray}`);
    h.say('tts:install refused without “I accept”', 'Japanese (default), Hi-Fi-CAPTAIN, Supertonic ja and de: “This voice has terms to accept first…”, nothing stored');

    // Supertonic: OpenRAIL-M's restrictions listed.
    row = await h.evaluate(SETTINGS, ROW, 'ja');
    const openrail = control(row, 'group', /Terms of the Supertonic 3 \(F1\) voice/);
    assert.ok(openrail, 'no Supertonic terms group');
    assert.match(row.text, /OpenRAIL-M licence, which does not allow using the voice:/);
    const points = await h.evaluate(SETTINGS, (id) => document.querySelectorAll(`[data-voice-row="${id}"] .voice-terms li`).length, SUPERTONIC_JA);
    assert.equal(points, 12, `OpenRAIL-M restrictions listed: ${points}`);
    assert.match(row.text, /Credit: Supertonic 3 by Supertone Inc\./);
    const stDownload = control(row, 'button', /^Download the Japanese voice Supertonic 3 \(F1\) \(39[89]/);
    // Downloaded already (its files came with the German one) is fine too: then Use waits for “I accept”.
    const stUse = control(row, 'button', /^Use Supertonic 3 \(F1\) as the Japanese voice/);
    assert.ok((stDownload ?? stUse)?.disabled, `Supertonic Download: ${JSON.stringify(row.controls.filter((c) => c.role === 'button'))}`);
    h.say('Supertonic terms', `group “${openrail.name}”, ${points} restrictions (collapsed under “What the licence does not allow”), “${(stDownload ?? stUse).name}” disabled, credit under “About this voice”`);
    await h.shot(SETTINGS, 'terms-supertonic');

    // “I accept” turns Download on, survives a reload, and can be withdrawn.
    row = await setAccepted('ja', 'Hi-Fi-CAPTAIN', CAPTAIN, true);
    assert.equal(control(row, 'button', /^Download the Japanese voice Hi-Fi-CAPTAIN/)?.disabled, false, 'Download stays disabled after “I accept”');
    assert.doesNotMatch(voiceRow(row, CAPTAIN).text, /Accept the terms below/);
    await h.evaluate(SETTINGS, () => { location.reload(); return 1; });
    await sleep(1000);
    await h.until(() => h.evaluate(SETTINGS, ROW, 'ja'), 'the settings did not come back after the reload');
    row = await h.evaluate(SETTINGS, ROW, 'ja');
    assert.equal(control(row, 'checkbox', /Hi-Fi-CAPTAIN/)?.checked, 'true', 'the acceptance was forgotten on reload');
    assert.equal(control(row, 'button', /^Download the Japanese voice Hi-Fi-CAPTAIN/)?.disabled, false, 'Download disabled after the reload');
    row = await setAccepted('ja', 'Hi-Fi-CAPTAIN', CAPTAIN, false);
    assert.ok(control(row, 'button', /^Download the Japanese voice Hi-Fi-CAPTAIN/)?.disabled, 'Download enabled after withdrawing');
    row = await setAccepted('ja', 'Hi-Fi-CAPTAIN', CAPTAIN, true);
    h.say('“I accept”', 'Download enabled once ticked, still ticked and enabled after a reload (storage ttsTerms), disabled again when unticked');

    if (chromium) {
      const ax = await axLines(SETTINGS, (n) => n.role === 'list' && /^Japanese voices/.test(n.name ?? ''));
      h.say('accessibility tree (Chromium)', ax.join(' · '));
      for (const re of [/^listitem “Hi-Fi-CAPTAIN”/, /^listitem “Alpha \(Kokoro\)”/, /^listitem “Supertonic 3 \(F1\)”/, /^group “Terms of the Hi-Fi-CAPTAIN voice”/, /^checkbox “I accept the terms of the Hi-Fi-CAPTAIN voice”/, /^button “Download the Japanese voice Hi-Fi-CAPTAIN/, /^button “About this voice: Hi-Fi-CAPTAIN, Japanese”/]) {
        assert.ok(ax.some((l) => re.test(l)), `not in the accessibility tree: ${re}`);
      }
    }
  }

  // ---- captain: Piper Hi-Fi-CAPTAIN, the recommended Japanese voice
  if (h.wants('captain')) {
    h.step = 'captain';
    let row = await openSettings('ja');
    await setAccepted('ja', 'Hi-Fi-CAPTAIN', CAPTAIN, true);
    const dl = await downloadFromRow('ja', 'Japanese', CAPTAIN);
    const files = await verifyStored('ja', CAPTAIN, ['config', 'model']);
    timings.captain = { download: dl.seconds };
    h.say('Hi-Fi-CAPTAIN download', `76.8 MB in ${dl.seconds} s${dl.byMessage ? ' (started by message after the button’s refusal)' : ' from the button'}, progress at ${dl.distinct} points (page: ${dl.ui.slice(0, 5).join('%, ')}%), browser memory peak ${dl.peakMB} MB; stored and hashed: ${files}`);
    row = await h.until(async () => { const r = await h.evaluate(SETTINGS, ROW, 'ja'); return voiceRow(r, CAPTAIN)?.state === 'inUse' && control(r, 'button', /^Test the Japanese voice \(Hi-Fi-CAPTAIN\)/) ? r : null; }, 'the row does not say In use');
    // W28: a voice downloaded before (Kokoro, from `cjk`) is kept; switching to it and back fetches nothing.
    const KOKORO = 'ja-kokoro-jf-alpha-1';
    if (voiceRow(row, KOKORO)?.state === 'downloaded') {
      const usage = (await estimate()).usage;
      const switchTo = async (pattern, id) => {
        const t0 = Date.now();
        await h.evaluate(SETTINGS, CLICK, [pattern, '.voices-settings']);
        await h.until(async () => (voiceRow(await h.evaluate(SETTINGS, ROW, 'ja'), id)?.state === 'inUse' ? 1 : null), `${id} did not become the Japanese voice`, 20);
        return Date.now() - t0;
      };
      const toKokoro = await switchTo('^Use Alpha \\(Kokoro\\) as the Japanese voice', KOKORO);
      const kokoroSaid = await speech('ja', '天気', 'てんき');
      assert.equal(kokoroSaid.voice, 'Alpha (Kokoro)', `after Use: ${JSON.stringify(kokoroSaid)}`);
      const back = await switchTo('^Use Hi-Fi-CAPTAIN as the Japanese voice', CAPTAIN);
      const s = await h.message({ type: 'tts:status' });
      assert.ok(s.voices.every((v) => v.progress.state !== 'downloading'), 'a switch started a download');
      assert.ok(Math.abs((await estimate()).usage - usage) < 5e6, 'the storage changed on a switch');
      h.say('kept and switched (W28)', `Kokoro kept next to Hi-Fi-CAPTAIN; Use Kokoro in ${toKokoro} ms (spoke “${kokoroSaid.voice}”), back to Hi-Fi-CAPTAIN in ${back} ms; no download, storage unchanged (${MB(usage)}; downloaded voices take ${MB(s.storage)})`);
      row = await h.evaluate(SETTINGS, ROW, 'ja');
    } else h.skip('kept and switched (W28)', 'Kokoro was not downloaded before (run with cjk)');
    assert.match(row.text, /Plays: the built-in voice \(Hi-Fi-CAPTAIN\)/);
    assert.match(row.text, /Credit: Voice “ja_JP-hi_fi_captain-medium”.*Hi-Fi-CAPTAIN corpus by the National Institute.*CC BY-NC-SA 4\.0.*Hi-Fi TTS dataset.*CC BY 4\.0/);

    // The accent list: in the build, next to the background code that loads it, and fetched there.
    const built = accentInBuild();
    assert.ok(built.ok, `the accent list is not in the build: ${built.where}`);
    // A file of its own, fetched on first use, not a data: URL parsed with the background code (W32).
    assert.ok(!/^inlined/.test(built.where), `the accent list is inlined in the background code: ${built.where}`);
    assert.match(built.text, /^橋\tはし\t2$/m, 'the accent list in the build lacks 橋');
    const lines = built.text.split('\n').filter((l) => l && !l.startsWith('#')).length;
    // In use: 橋 (accent 2) and 箸 (accent 1) read はし differ only by pitch. Without the list both are
    // said flat: the same phonemes, so the second would come back from the voice's cache unchanged.
    const bridge = await speech('ja', '橋', 'はし');
    const chopsticks = await speech('ja', '箸', 'はし');
    const raw = async (text) => (await h.message({ type: 'tts:speak', lang: 'ja', text, reading: 'はし' })).audio;
    const same = (await raw('橋')) === (await raw('箸'));
    assert.ok(!same, '橋 and 箸 sound the same: the accent list did not load in the background');
    h.say('accent list in the background', `${built.where}, ${lines} words; 橋 はし ${bridge.seconds} s vs 箸 はし ${chopsticks.seconds} s: different sounds (pitch accents applied)`);

    // Timings: first word (the voice page unloaded first), first sentence, repeat.
    const t = await timeVoice('ja', '天気', 'てんき', '今日はいい天気ですね。');
    Object.assign(timings.captain, { firstWord: t.word.roundTripMs, firstSentence: t.sentence.roundTripMs, repeat: t.repeat.roundTripMs });
    h.say('Hi-Fi-CAPTAIN speech', `${t.unloaded}; first word 天気 ${t.word.roundTripMs} ms (synthesis ${t.word.synthMs} ms, ${t.word.seconds} s, RMS ${t.word.rms}); first sentence ${t.sentence.roundTripMs} ms (synthesis ${t.sentence.synthMs} ms, ${t.sentence.seconds} s, RMS ${t.sentence.rms}); repeat ${t.repeat.roundTripMs} ms; extension process ${Math.round(extensionRss(t.before) / 1024)} → ${Math.round(extensionRss(t.loaded) / 1024)} MB`);

    // Test in settings.
    await h.evaluate(SETTINGS, HOOK);
    await h.evaluate(SETTINGS, CLICK, ['^Test the Japanese voice', '.voices-settings']);
    const said = await h.until(async () => { const r = await h.evaluate(SETTINGS, ROW, 'ja'); const s = r.status || r.alert; return s && !/Speaking…/.test(s) ? s : null; }, 'Test did not finish', 90);
    assert.match(said, CAPTAIN_LABEL, `Test says: ${said}`);
    const played = await h.until(async () => { const p = await h.evaluate(SETTINGS, PLAYED); return p.length ? p : null; }, 'Test made no sound');
    assert.ok(played.at(-1).rms > 0.02, `silent: ${JSON.stringify(played.at(-1))}`);
    h.say('Test in settings', `“${said}”; ${played.at(-1).seconds} s at ${played.at(-1).rate} Hz, RMS ${played.at(-1).rms}`);
    await h.shot(SETTINGS, 'captain-settings');
    const capMem = await voiceMemory('ja', '今日はいい天気ですね。');
    h.say('Hi-Fi-CAPTAIN memory', capMem.line);

    // The word panel on the Japanese video page.
    await setTarget('ja');
    await unloadVoices();
    await pinOn('voices-ja.html', '天気');
    if (chromium) await inContentScript('voices-ja.html', HOOK);
    const first = await playInPanel('voices-ja.html', CAPTAIN_PANEL);
    await sleep(800);
    const again = await playInPanel('voices-ja.html', CAPTAIN_PANEL);
    const panelText = await h.evaluate('voices-ja.html', () => document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup')?.textContent ?? '');
    let sound = 'Firefox: content-script sound not observable (the background’s samples are checked above)';
    if (chromium) {
      const p = (await inContentScript('voices-ja.html', PLAYED)).at(-1);
      assert.ok(p?.rms > 0.02, `the panel's sound is silent: ${JSON.stringify(p)}`);
      sound = `content script played ${p.seconds} s at ${p.rate} Hz, RMS ${p.rms}`;
    }
    timings.captain.panelFirst = first.ms;
    timings.captain.panelRepeat = again.ms;
    h.say('Japanese panel with Hi-Fi-CAPTAIN', `“${first.line}” in ${first.ms} ms (voice page unloaded before the panel opened), again ${again.ms} ms; ${sound}; credit in the panel: ${/Hi-Fi-CAPTAIN corpus|NICT/.test(panelText) ? 'yes' : 'no (named only; the credit line is in Settings)'}`);
    await h.shot('voices-ja.html', 'panel-captain');
    await setTarget('de');
  }

  // ---- supertonic: Supertonic 3 (~400 MB), Japanese and German. Heavy: only with --only supertonic.
  if (h.only?.includes('supertonic')) {
    h.step = 'supertonic';
    const empty = await estimate();
    const memStart = browserMemory();
    h.note(`storage before: ${MB(empty.usage)} of ${MB(empty.quota)} quota; browser memory ${Math.round(memStart.total / 1024)} MB (${memoryLine(memStart)})`);
    let row = await openSettings('ja');
    const before = (await h.message({ type: 'tts:status' })).voices.find((v) => v.lang === 'ja' && v.inUse);
    row = await setAccepted('ja', 'Supertonic 3 \\(F1\\)', SUPERTONIC_JA, true);
    const dl = await downloadFromRow('ja', 'Japanese', SUPERTONIC_JA);
    const files = await verifyStored('ja', SUPERTONIC_JA, ['config', 'durations', 'encoder', 'indexer', 'model', 'style', 'vocoder']);
    const full = await estimate();
    timings.supertonic = { download: dl.seconds };
    // W28: the voice used before stays downloaded.
    if (before) assert.ok((await h.inExtension(STORED, 'ja')).downloaded.includes(before.id), `${before.name} was not kept`);
    h.say('Supertonic 3 download', `398.7 MB in ${dl.seconds} s${dl.byMessage ? ' (started by message after the button’s refusal)' : ' from the button'}, progress at ${dl.distinct} points; ${before ? `${before.name} kept, no longer in use` : 'no other voice'}; browser memory peak ${dl.peakMB} MB; stored and hashed: ${files}; storage ${MB(empty.usage)} → ${MB(full.usage)} (quota ${MB(full.quota)})`);

    const t = await timeVoice('ja', '天気', 'てんき', '今日はいい天気ですね。');
    assert.equal(t.word.voice, 'Supertonic 3 (F1)');
    timings.supertonic.ja = { firstWord: t.word.roundTripMs, firstSentence: t.sentence.roundTripMs, repeat: t.repeat.roundTripMs };
    const memJa = browserMemory();
    h.say('Supertonic 3 Japanese speech', `${t.unloaded}; first word 天気 ${t.word.roundTripMs} ms (synthesis ${t.word.synthMs} ms, ${t.word.seconds} s at 44.1 kHz, RMS ${t.word.rms}); first sentence ${t.sentence.roundTripMs} ms (synthesis ${t.sentence.synthMs} ms, ${t.sentence.seconds} s, RMS ${t.sentence.rms}); repeat ${t.repeat.roundTripMs} ms`);
    const stMem = await voiceMemory('ja', '今日はいい天気ですね。');
    h.say('Supertonic 3 memory (loaded vs unloaded)', stMem.line);
    h.say('Supertonic 3 memory', `extension process ${Math.round(extensionRss(t.before) / 1024)} MB before loading → ${Math.round(extensionRss(t.loaded) / 1024)} MB after the first word → ${Math.round(extensionRss(memJa) / 1024)} MB after the sentence; browser total ${Math.round(t.before.total / 1024)} → ${Math.round(memJa.total / 1024)} MB (${memoryLine(memJa)})`);

    // The panel names it.
    await setTarget('ja');
    await pinOn('voices-ja.html', '天気');
    const panel = await playInPanel('voices-ja.html', SUPERTONIC_LABEL);
    h.say('Japanese panel with Supertonic 3', `“${panel.line}” in ${panel.ms} ms (the voice page was unloaded just before; warmed while the panel opened)`);
    await setTarget('de');

    // German: the same files (W28: stored once), so the German entry is downloaded already; Use, after its own “I accept”.
    row = await openSettings('de');
    assert.equal(voiceRow(row, SUPERTONIC_DE)?.state, 'downloaded', `German Supertonic after the Japanese download: ${JSON.stringify(row.voices)}`);
    row = await setAccepted('de', 'Supertonic 3 \\(F1\\)', SUPERTONIC_DE, true);
    const useStart = Date.now();
    await h.evaluate(SETTINGS, CLICK, ['^Use Supertonic 3 \\(F1\\) as the German voice', '.voices-settings']);
    await h.until(async () => (voiceRow(await h.evaluate(SETTINGS, ROW, 'de'), SUPERTONIC_DE)?.state === 'inUse' ? 1 : null), 'Use did not make Supertonic the German voice', 20);
    await verifyStored('de', SUPERTONIC_DE, ['config', 'durations', 'encoder', 'indexer', 'model', 'style', 'vocoder']);
    const both = await estimate();
    timings.supertonic.deUse = (Date.now() - useStart) / 1000;
    assert.ok(both.usage < full.usage + 50e6, `the German entry stored the files again: ${MB(full.usage)} → ${MB(both.usage)}`);
    h.say('Supertonic 3 for German', `no download: Use took ${timings.supertonic.deUse} s; storage ${MB(full.usage)} → ${MB(both.usage)} (the files are stored once)`);
    const td = await timeVoice('de', 'Hund', undefined, 'Wir gehen morgen zusammen ins Kino.');
    timings.supertonic.de = { firstWord: td.word.roundTripMs, firstSentence: td.sentence.roundTripMs, repeat: td.repeat.roundTripMs };
    const memDe = browserMemory();
    h.say('Supertonic 3 German speech', `first word Hund ${td.word.roundTripMs} ms (synthesis ${td.word.synthMs} ms, RMS ${td.word.rms}); first sentence ${td.sentence.roundTripMs} ms (synthesis ${td.sentence.synthMs} ms, ${td.sentence.seconds} s, RMS ${td.sentence.rms}); repeat ${td.repeat.roundTripMs} ms; extension process ${Math.round(extensionRss(memDe) / 1024)} MB with the German voice loaded`);

    // Remove frees the storage.
    row = await openSettings('ja');
    await h.evaluate(SETTINGS, CLICK, ['^Remove the Japanese voice Supertonic 3', '.voices-settings']);
    await h.until(async () => (/Supertonic 3 \(F1\) was removed\./.test((await h.evaluate(SETTINGS, ROW, 'ja')).text) ? 1 : null), 'Remove (Japanese) did not finish');
    await sleep(2000);
    const afterJa = await estimate();
    // German still uses the files.
    assert.equal((await h.inExtension(STORED, 'de')).files.length, 7, 'removing the Japanese entry took the German one’s files');
    await h.evaluate(SETTINGS, CLICK, ['^Remove the German voice Supertonic 3', '.voices-settings']);
    await h.until(async () => (/Supertonic 3 \(F1\) was removed\./.test((await h.evaluate(SETTINGS, ROW, 'de')).text) ? 1 : null), 'Remove (German) did not finish');
    await sleep(2000);
    const afterDe = await estimate();
    for (const lang of ['ja', 'de']) {
      const s = await h.inExtension(STORED, lang);
      assert.ok(!s.downloaded.some((id) => id.includes('supertonic')), `Supertonic for ${lang} left: ${s.downloaded}`);
      assert.ok(!String(s.record?.id).includes('supertonic'), `${lang} still uses Supertonic: ${s.record?.id}`);
    }
    // With no voice loaded any more the voice page closes and gives its memory back (W23).
    let page = '';
    if (!chromium) {
      // The background page's hidden frame that ran the voice is gone.
      await h.until(async () => (Number(await inFirefoxBackground(`document.querySelectorAll('iframe[src*="offscreen.html"]').length`)) === 0 ? 1 : null), 'the voice frame stayed in the background page after the last voice was removed', 20);
      page = 'the background page’s hidden voice frame removed';
    } else {
      await h.until(async () => ((await h.inExtension(async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length)) === 0 ? 1 : null), 'the offscreen document stayed open after the last voice was removed', 20);
      page = 'offscreen document closed';
    }
    await settle();
    const memEnd = browserMemory();
    assert.ok(memDe.total - memEnd.total > 300 * 1024, `the memory did not come back after Remove: ${Math.round(memDe.total / 1024)} → ${Math.round(memEnd.total / 1024)} MB`);
    h.say('Supertonic 3 removed', `storage ${MB(both.usage)} → ${MB(afterJa.usage)} (Japanese removed) → ${MB(afterDe.usage)} (German removed); ${page}; extension process ${Math.round(extensionRss(memDe) / 1024)} → ${Math.round(extensionRss(memEnd) / 1024)} MB, browser ${Math.round(memDe.total / 1024)} → ${Math.round(memEnd.total / 1024)} MB`);
    if (afterDe.usage > empty.usage + 50e6) h.note(`the storage estimate did not fall back (${MB(afterDe.usage)} vs ${MB(empty.usage)} at the start): checking again in 15 s`);
    if (afterDe.usage > empty.usage + 50e6) { await sleep(15000); h.note(`then: ${MB((await estimate()).usage)}`); }
  }

  // ---- primer: German, pinyin and tones
  if (h.wants('primer')) {
    h.step = 'primer';
    await h.open(`${origin}/onboarding.html?step=beginner&lang=de`);
    await h.until(() => h.evaluate('lang=de', () => (document.querySelector('.primer .sound-list') ? 1 : null)), 'no German primer');
    await h.evaluate('lang=de', HOOK);
    const note = await h.until(() => h.evaluate('lang=de', () => document.querySelector('.primer p.muted')?.textContent || null), 'no voice note');
    const clicked = await h.evaluate('lang=de', CLICK, ['^Hear', '.primer .sound-list']);
    const de = await h.until(async () => { const p = await h.evaluate('lang=de', PLAYED); return p.length ? p : null; }, 'the German primer made no sound', 60);
    assert.ok(de[0].rms > 0.02, `silent: ${JSON.stringify(de[0])}`);
    h.say('German primer', `“${clicked}”: ${de[0].seconds} s, RMS ${de[0].rms}, context ${de[0].state}; note: ${note}`);

    const zhInstalled = (await h.message({ type: 'tts:status' })).voices.find((v) => v.lang === 'zh').installed;
    if (!zhInstalled) h.skip('Chinese primer', 'the Chinese voice is not downloaded in this run (run with cjk)');
    else {
      await h.open(`${origin}/onboarding.html?step=beginner&lang=zh`);
      await h.until(() => h.evaluate('lang=zh', () => (document.querySelector('.primer .sound-list') ? 1 : null)), 'no Chinese primer');
      await h.evaluate('lang=zh', HOOK);
      const tone = await h.evaluate('lang=zh', CLICK, ['^Hear', '.primer .sound-list']);
      await h.until(async () => ((await h.evaluate('lang=zh', PLAYED)).length >= 1 ? 1 : null), 'the tone button made no sound', 60);
      const drill = await h.evaluate('lang=zh', CLICK, ['^Play a word$', '.primer .quiz']);
      const zh = await h.until(async () => { const p = await h.evaluate('lang=zh', PLAYED); return p.length >= 2 ? p : null; }, 'the tone drill made no sound', 60);
      for (const p of zh) assert.ok(p.rms > 0.02, `silent: ${JSON.stringify(p)}`);
      h.say('Chinese primer', `“${tone}”: ${zh[0].seconds} s, RMS ${zh[0].rms}; “${drill}”: ${zh[1].seconds} s, RMS ${zh[1].rms}`);
    }
  }

  // ---- capture: the Chromium offscreen document, shared with tab-sound recording
  if (h.wants('capture')) {
    h.step = 'capture';
    if (!chromium) h.skip('tab sound and voice together', 'Firefox has no tab-sound recording (no tabCapture); its voice runs in the background page');
    else {
      await pinOn('voices.html', 'Hund');
      const tabId = await h.inExtension(async (url) => (await chrome.tabs.query({})).find((t) => t.url?.includes(url))?.id, 'voices.html');
      const offscreen = () => h.inExtension(async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length);
      // 1. Recording first: the document is created for tab sound, then the voice uses it.
      await h.inExtension(async () => { if ((await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length) await chrome.offscreen.closeDocument(); return 1; });
      const started = await h.message({ type: 'capture:tabStart', tabId });
      assert.equal(started?.running, true, `recording did not start: ${JSON.stringify(started)}`);
      assert.equal(await offscreen(), 1);
      await inContentScript('voices.html', HOOK);
      const wallFrom = Date.now();
      const spoken = await playInPanel('voices.html', BUILT_IN);
      await sleep(2500);
      const wallTo = Date.now();
      const rec = await inWorker(async () => chrome.runtime.sendMessage({ type: 'captureOffscreen:status' }));
      assert.equal(rec?.tabId, tabId, `the recording stopped when the voice spoke: ${JSON.stringify(rec)}`);
      h.say("speech after “Record this tab's sound”", `“${spoken.line}” in ${spoken.ms} ms, one offscreen document, still recording tab ${rec.tabId}`);
      // 2. A clip of the time the voice spoke: the tab's sound holds the voice.
      const clip = await inWorker(async ([tabId, wallFrom, wallTo]) => chrome.runtime.sendMessage({ type: 'captureOffscreen:clip', tabId, pieces: [{ mediaFrom: 0, mediaTo: wallTo - wallFrom, wallFrom, wallTo, rate: 1 }], startMs: 0, endMs: wallTo - wallFrom }), [tabId, wallFrom, wallTo]);
      if (clip?.data) h.say('capture after speech', `${clip.mime}, ${clip.durationMs} ms recorded around the spoken word`);
      else h.skip('capture after speech (sound content)', `the clip came back empty (${JSON.stringify(clip)?.slice(0, 120)}): the browser runs with --mute-audio, so the tab's sound may be silence; recording itself kept running`);
      await h.message({ type: 'capture:tabStop', tabId });
      // 3. Voice first, then recording: the voice made the document (both reasons), recording joins it.
      await h.inExtension(async () => { await chrome.offscreen.closeDocument(); return 1; });
      const again = await playInPanel('voices.html', BUILT_IN);
      const restarted = await h.message({ type: 'capture:tabStart', tabId });
      assert.equal(restarted?.running, true, `recording did not start after speech: ${JSON.stringify(restarted)}`);
      assert.equal(await offscreen(), 1);
      const third = await playInPanel('voices.html', BUILT_IN);
      await h.message({ type: 'capture:tabStop', tabId });
      h.say('recording after speech', `voice made the document (${again.ms} ms, cold), recording started in it, the voice spoke again in ${third.ms} ms`);
    }
  }

  // ---- reload: the page the voice runs in went away
  if (h.wants('reload')) {
    h.step = 'reload';
    if (chromium) {
      await h.inExtension(async () => { if ((await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length) await chrome.offscreen.closeDocument(); return 1; });
      const s = await speech('de', 'Guten Morgen');
      h.say('voice after the offscreen document closed', `${s.roundTripMs} ms (reloaded), RMS ${s.rms}`);
    } else {
      const addons = (await b.rdp.request({ to: 'root', type: 'listAddons' })).addons;
      const addon = addons.find((a) => a.id === 'mitaii@umami-turtle.github.io');
      const before = addon.backgroundScriptStatus;
      await b.rdp.request({ to: addon.actor, type: 'terminateBackgroundScript' });
      await sleep(1000);
      const after = (await b.rdp.request({ to: 'root', type: 'listAddons' })).addons.find((a) => a.id === 'mitaii@umami-turtle.github.io').backgroundScriptStatus;
      const s = await speech('de', 'Guten Morgen');
      const back = (await b.rdp.request({ to: 'root', type: 'listAddons' })).addons.find((a) => a.id === 'mitaii@umami-turtle.github.io').backgroundScriptStatus;
      assert.ok(String(after ?? '').toUpperCase() !== 'RUNNING', `the background did not stop: ${after}`);
      h.say('voice after the background script stopped', `background ${before} → ${after} → ${back}; “Guten Morgen” ${s.roundTripMs} ms (woken, frame and voice reloaded), RMS ${s.rms}`);
      await pinOn('voices.html', 'Hund');
      const panel = await playInPanel('voices.html', BUILT_IN);
      h.say('panel after the reload', `“${panel.line}” in ${panel.ms} ms`);
    }
  }

  // ---- remove
  if (h.wants('remove')) {
    h.step = 'remove';
    await h.open(`${origin}/options.html#dictionaries`);
    const PAGE = 'options.html#dictionaries';
    await h.until(() => h.evaluate(PAGE, () => (document.querySelector('[aria-label="Remove the German voice Thorsten"]') ? 1 : null)), 'no Remove button for Thorsten');
    await h.evaluate(PAGE, CLICK, ['^Remove the German voice Thorsten', '.voices-settings']);
    await h.until(() => h.evaluate(PAGE, () => (document.querySelector('[data-voice-row="de-thorsten-medium-1"]')?.dataset.state === 'notDownloaded' ? 1 : null)), 'Remove did not finish');
    const stored = await h.inExtension(STORED, 'de');
    assert.equal(stored.record, null);
    assert.equal(stored.files.length, 0);
    const after = await h.message({ type: 'tts:speak', lang: 'de', text: 'Hund' });
    assert.equal(after, null, 'the removed voice still speaks');
    h.say('remove', 'the record and both files are gone; tts:speak answers null; the row offers Download again');
  }

  console.log(`\nTimings: ${JSON.stringify(timings)}`);
  console.log(`\nVoice checks passed in ${b.version}.`);
} catch (e) {
  console.error(`\n✗ ${h.step}: ${e.message}`);
  if (Object.keys(timings).length) console.log(`Timings so far: ${JSON.stringify(timings)}`);
  process.exitCode = 1;
} finally {
  await sleep(100);
  await b.close();
  site.close();
}
