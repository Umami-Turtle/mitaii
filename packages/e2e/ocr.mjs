// End-to-end check of reading burned-in subtitles from the picture (SUB-44, W31), in a real browser.
//
// Three videos are made with ffmpeg and libass (lib/ocr-fixtures.mjs): German, Chinese and Japanese
// lines burned into a moving picture (Noto Sans CJK, white with a black outline, as most hard subs
// are). German lines count as read only with their spaces (W42); Chinese and Japanese ignore them. Then:
//
// - baseline: the German page plays 20 s without reading, to measure the browser's CPU without it.
// - settings: Settings → Reading from the picture shows the size and licence; its switch downloads
//   the text reader from Hugging Face (23 MB) into `mitaii-ocr`; the stored files hash to their names.
// - german: on a plain web page with no subtitle track (the generic adapter), reading starts by itself
//   ("start by itself" is on); each burned-in line shows in the overlay as words. Measured: lines read
//   exactly, how long after a line appears on screen it shows in mitaii, bands read, the recogniser's
//   time, CPU of the browser's processes against the baseline, dropped video frames, and (W42) how the
//   bands were read (with or without the detector) from the background's trace. A line shown with its
//   words run together fails the step.
// - lookup: paused in a read line, hovering a word opens its popup.
// - mine: E saves a card whose sentence is the read line.
// - kept: seeking back plays read stretches without reading again; after a reload the lines are there
//   from the store, with no new reading.
// - speed (W38): nothing kept, the German lines are read again at 1.5× and then at 2×.
// - pause (W38): seeking while paused into a line not read yet shows it.
// - fullscreen (W38): the box holding the video goes fullscreen; lines go on showing (skipped, and
//   said so, when the hidden window cannot get focus, as in media.mjs).
// - cross: a video from another site that does not allow reading its picture: a clear message.
// - chinese: Chinese as the target, the video file opened in the player page (no subtitle file): its
//   lines are read too.
// - japanese (W42): the same with Japanese lines (kana and kanji). `--only …,german-player` plays the
//   German video there too, to compare the plain page with the player page.
// - memory: the browser's processes while the reader is loaded.
// - idle: after 90 s without reading, the page the reader runs in is closed (memory given back).
// - bilibili (only with `--only bilibili`, needs the network and W30's adapter): a real bangumi episode
//   with burned-in Chinese, read from the picture.
//
//   TMPDIR=… node ocr.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only baseline,settings,german,…] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setUp, sleep } from './lib/harness.mjs';
import { burnFixtures, FIXTURE_LINES, LINE_MS, SPACED } from './lib/ocr-fixtures.mjs';
import { cueStart } from './lib/site.mjs';

// The Hugging Face hosts are granted in this build (as for the voices): a test cannot click a prompt.
// The Bilibili step needs mitaii turned on for every site, as bilibili.mjs builds it (W30).
const wantsBilibili = process.argv.some((a) => /\bbilibili(-auto)?\b/.test(a));
const h = await setUp('ocr.mjs', { env: { WXT_E2E_VOICES: '1', ...(wantsBilibili && { WXT_E2E_ALL_SITES: '1' }) } });
const { b, site } = h;
const chromium = h.browserName === 'chromium';

// ------------------------------------------------------------------ fixtures
// German, Chinese and Japanese lines burned into a moving picture (lib/ocr-fixtures.mjs).
const DE = FIXTURE_LINES.de;
const ZH = FIXTURE_LINES.zh;
const JA = FIXTURE_LINES.ja;
try {
  burnFixtures(site.dir, ['de', 'zh', 'ja']);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
const cdn = path.join(site.dir, 'cdn');
const html = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:#111">${body}</body></html>`;
// No `controls` (W38): in the hidden test window Chromium's own controls hold the page to one frame a
// second, and the reader looks at every frame. In a box, for the fullscreen step.
fs.writeFileSync(path.join(site.dir, 'ocr-de.html'), html('Burned-in German', '<div id="box" style="width:960px;height:540px;background:#000"><video src="/cdn/de-burned.mp4" muted playsinline width="960" height="540" style="width:100%;height:100%"></video></div>'));
// Another site's video without CORS: drawn on a canvas, it taints it.
fs.writeFileSync(path.join(site.dir, 'ocr-cross.html'), html('Another site’s video', `<video src="http://localhost:8765/cdn-less/de-burned.mp4" muted playsinline controls width="960" height="540"></video>`));
fs.mkdirSync(path.join(site.dir, 'cdn-less'), { recursive: true });
fs.copyFileSync(path.join(cdn, 'de-burned.mp4'), path.join(site.dir, 'cdn-less', 'de-burned.mp4'));

// ------------------------------------------------------------------ helpers
const squash = (s) => s.normalize('NFKC').replace(/\s+/g, '');
/**
 * W42: lines are compared with their spaces (single, trimmed) in languages that write them: German
 * read as “Das Wetterist schön, aberkalt.” passed before, as whitespace was ignored. Chinese and
 * Japanese have none between words, so whitespace is ignored there.
 */
const same = (got, want, lang) => (SPACED(lang) ? got.normalize('NFKC').replace(/\s+/g, ' ').trim() === want.normalize('NFKC').replace(/\s+/g, ' ').trim() : squash(got) === squash(want));
/** Page-side: what the overlay shows (readings in <rt> left out). */
const OVERLAY = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  const lineEl = r?.querySelector('.line');
  let line = '';
  if (lineEl) { const c = lineEl.cloneNode(true); c.querySelectorAll('rt').forEach((x) => x.remove()); line = c.textContent; }
  const q = v?.getVideoPlaybackQuality?.();
  return { has: !!r, t: v?.currentTime ?? 0, paused: v?.paused ?? true, line, words: lineEl ? lineEl.querySelectorAll('.word').length : 0, message: r?.querySelector('.message:not([hidden])')?.textContent ?? '', toast: r?.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '', dropped: q?.droppedVideoFrames ?? null, frames: q?.totalVideoFrames ?? null };
};
const overlay = (page) => h.evaluate(page, OVERLAY);
const PLAY_FROM = async (s) => {
  const v = document.querySelector('video');
  if (Math.abs(v.currentTime - s) > 0.05) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  await v.play().catch(() => {});
  return v.paused ? 'paused' : 'playing';
};
const PAUSE_AT = async (s) => {
  const v = document.querySelector('video');
  v.pause();
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  return v.currentTime;
};
const status = (lang = 'de') => h.message({ type: 'ocr:status', lang });
/**
 * Makes the page's tab the one shown (W38): closing the welcome tab can leave the helper tab in
 * front, and a tab in the background is told of about one frame a second.
 */
const front = (page) => h.inExtension(async (p) => {
  const api = globalThis.browser ?? chrome;
  const tab = (await api.tabs.query({})).find((t) => t.url?.includes(p));
  if (tab) await api.tabs.update(tab.id, { active: true });
  return Boolean(tab);
}, page);
const RATE = (r) => { document.querySelector('video').playbackRate = r; return r; };

/** CPU ticks (1/100 s) and resident memory of the test browser's processes, from /proc. */
function browserProcs() {
  const procs = [];
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim();
      const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const fields = st.slice(st.lastIndexOf(')') + 2).split(' ');
      const statusText = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      procs.push({ pid: Number(pid), ppid: Number(fields[1]), ticks: Number(fields[11]) + Number(fields[12]), rss: Number(/VmRSS:\s+(\d+)/.exec(statusText)?.[1] ?? 0), cmd });
    } catch { /* gone */ }
  }
  const mark = chromium ? '--remote-debugging-port=9333' : '--start-debugger-server 6080';
  const root = procs.find((p) => !/^(\S*\/)?(sh|timeout|flock)\s/.test(p.cmd) && p.cmd.includes(mark));
  if (!root) return [];
  const tree = [root];
  for (let i = 0; i < tree.length; i++) for (const p of procs) if (p.ppid === tree[i].pid) tree.push(p);
  const kind = (p) => {
    if (p === root) return 'browser';
    const type = /--type=(\S+)/.exec(p.cmd)?.[1];
    if (type) return p.cmd.includes('--extension-process') ? 'extension' : type;
    return p.cmd.split(' ').at(-1) || '?';
  };
  return tree.map((p) => ({ pid: p.pid, kind: kind(p), ticks: p.ticks, rss: p.rss }));
}
/** Starts a CPU measurement; the returned function gives cores used since, in total and by process kind. */
function cpuMeter() {
  const before = new Map(browserProcs().map((p) => [p.pid, p]));
  const started = Date.now();
  return () => {
    const seconds = (Date.now() - started) / 1000;
    const byKind = {};
    let total = 0;
    for (const p of browserProcs()) {
      const d = p.ticks - (before.get(p.pid)?.ticks ?? 0);
      total += d;
      byKind[p.kind] = (byKind[p.kind] ?? 0) + d;
    }
    const cores = (ticks) => ticks / 100 / seconds;
    return { seconds, total: cores(total), byKind: Object.fromEntries(Object.entries(byKind).filter(([, d]) => d > 0).map(([k, d]) => [k, cores(d)]).sort((a, b) => b[1] - a[1])) };
  };
}
const pct = (x) => `${(x * 100).toFixed(0)} %`;
const cpuLine = (m) => `${pct(m.total)} of one core (${Object.entries(m.byKind).slice(0, 4).map(([k, v]) => `${k} ${pct(v)}`).join(', ')})`;
const memLine = () => browserProcs().sort((a, b) => b.rss - a.rss).slice(0, 5).map((p) => `${p.kind} ${Math.round(p.rss / 1024)} MB`).join(', ');

/**
 * Plays `page` from `from` to `to` seconds, watching the overlay every 250 ms: for each expected line,
 * when it first showed exactly (and the closest reading otherwise).
 */
async function watchLines(page, lines, from, to, lang = 'de') {
  await h.evaluate(page, PLAY_FROM, from);
  const seen = new Map();
  const shown = [];
  const startQ = await overlay(page);
  let last = startQ;
  const deadline = Date.now() + (to - from + 15) * 1000;
  while (Date.now() < deadline) {
    const o = await overlay(page).catch(() => null);
    if (o) {
      last = o;
      if (o.line && shown[shown.length - 1] !== o.line) shown.push(o.line);
      lines.forEach((text, i) => { if (!seen.has(i) && same(o.line, text, lang)) seen.set(i, o.t); });
      if (o.t >= to || (o.paused && o.t > from + 1)) break;
    }
    await sleep(250);
  }
  const delays = [...seen].map(([i, t]) => t * 1000 - cueStart(i));
  return { seen, shown, delays, dropped: last.dropped != null && startQ.dropped != null ? last.dropped - startQ.dropped : null, frames: last.frames != null && startQ.frames != null ? last.frames - startQ.frames : null, last };
}

/**
 * W42: lines shown with words run together (the same letters as an expected line, a space missing or
 * extra): a fail even when the other lines are exact.
 */
const runTogether = (shown, lines, lang) => (SPACED(lang) ? shown.filter((l) => lines.some((t) => squash(t) === squash(l) && !same(l, t, lang))) : []);

/** The reads since `since` (`ocr:trace`, W38) in a few words: how they were read and how long it took. */
async function traceNote(since, seen) {
  const trace = ((await h.message({ type: 'ocr:trace' }).catch(() => [])) ?? []).slice(since);
  if (!trace.length) return { count: 0, text: 'no trace (an older build?)' };
  const median = (xs) => (xs.length ? Math.round([...xs].sort((a, c) => a - c)[Math.floor(xs.length / 2)]) : 0);
  const paths = {};
  for (const r of trace) (paths[r.path] ??= []).push(r);
  const first = trace.filter((r) => !r.recheck);
  const settle = first.map((r) => (r.time - r.start) * 1000);
  const parts = Object.entries(paths).map(([k, v]) => `${v.length} ${k === 'boxes' ? 'without the detector' : 'with the detector'} (${median(v.map((r) => r.ms))} ms)`);
  // Per line shown: the read that brought it (its change within 0.3 s of the line's start), and how
  // long after the reply came back the overlay showed it (the overlay is looked at every 250 ms).
  const after = [];
  for (const [i, t] of seen ?? []) {
    const r = first.find((x) => Math.abs(x.start - cueStart(i) / 1000) < 0.3);
    if (r) after.push(t * 1000 - (r.sent * 1000 + r.trip));
  }
  return { count: trace.length, trace, text: `${parts.join(', ')}; ${trace.length - first.length} rechecks; new lines: settled ${median(settle)} ms after the change, sent ${median(first.map((r) => (r.sent - r.time) * 1000))} ms after that, round trip ${median(first.map((r) => r.trip))} ms${after.length ? `, then shown ${median(after)} ms later` : ''} (medians)` };
}

try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  const DE_PAGE = 'ocr-de.html';
  const deUrl = `${site.origin}/${DE_PAGE}`;
  let baseline;

  // ------------------------------------------------------------------ baseline: playing without reading
  if (h.wants('baseline')) {
    h.step = 'baseline';
    await h.open(deUrl);
    await sleep(1500);
    const meter = cpuMeter();
    const watched = await watchLines(DE_PAGE, DE, 0, 20);
    baseline = meter();
    assert.equal(watched.seen.size, 0, 'lines showed before the text reader was downloaded');
    h.say('baseline', `20 s of playback without reading: ${cpuLine(baseline)}; dropped frames ${watched.dropped}/${watched.frames}`);
  }

  // ------------------------------------------------------------------ settings: download from the switch
  if (h.wants('settings') || h.wants('german') || h.wants('chinese') || h.wants('japanese') || h.wants('german-player')) {
    h.step = 'settings';
    const PAGE = 'options.html';
    await h.open(`${origin}/options.html#picture`);
    const text = await h.until(() => h.evaluate(PAGE, () => {
      const panel = [...document.querySelectorAll('[role="tabpanel"]')].find((p) => /Reading from the picture/.test(p.querySelector('h2')?.textContent ?? ''));
      return panel && /Downloads a text reader once/.test(panel.textContent) ? panel.textContent : null;
    }), 'Settings has no “Reading from the picture” section');
    assert.match(text, /\(23 MB\)/, `size: ${text}`);
    assert.match(text, /Apache-2\.0/, `licence: ${text}`);
    assert.match(text, /appear the moment they are shown in the video; read live, a line appears about a quarter of a second after it/, 'the delay is not explained');
    const started = Date.now();
    // The section's first switch: "Read subtitles from the picture" (named by its label).
    const name = await h.evaluate(PAGE, () => {
      const sw = document.querySelector('.ocr-settings [role="switch"]');
      const label = document.getElementById(sw.getAttribute('aria-labelledby') ?? '')?.textContent ?? sw.getAttribute('aria-label') ?? '';
      sw.click();
      return label;
    });
    assert.equal(name, 'Read subtitles from the picture', 'the first switch is not the reading switch');
    let byMessage = false;
    const done = await h.until(async () => {
      const page = await h.evaluate(PAGE, () => ({ alert: document.querySelector('.ocr-settings [role="alert"]')?.textContent ?? '', bar: !!document.querySelector('.ocr-settings [role="progressbar"]'), text: document.querySelector('.ocr-settings')?.textContent ?? '' }));
      if (page.alert && !byMessage) {
        // A click sent over the debugging port is no user input: permissions.request() refuses even a
        // granted host. Start the download the way the switch would.
        h.note(`the switch said: ${page.alert}`);
        byMessage = true;
        await h.message({ type: 'ocr:install' });
        await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const { ocr } = await api.storage.local.get('ocr'); await api.storage.local.set({ ocr: { auto: true, band: 'auto', ...ocr, enabled: true } }); return 1; });
      }
      const s = await status();
      return s.installed && s.settings.enabled ? s : { error: `${s.progress.state} ${s.progress.received}/${s.progress.total}` };
    }, 'the text reader did not download', 180);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const files = await h.inExtension(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-ocr'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const all = await new Promise((res) => { const r = db.transaction('blobs').objectStore('blobs').getAll(); r.onsuccess = () => res(r.result); });
      db.close();
      const hex = async (data) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((x) => x.toString(16).padStart(2, '0')).join('');
      return Promise.all(all.map(async (f) => ({ name: f.sha256, ok: (await hex(f.data)) === f.sha256, size: f.data.byteLength })));
    });
    assert.equal(files.length, 3, `stored files: ${JSON.stringify(files)}`);
    assert.ok(files.every((f) => f.ok), 'a stored file does not match its checksum');
    h.say('settings', `downloaded ${(done.size / 1e6).toFixed(1)} MB in ${seconds} s${byMessage ? ' (started by message after the switch’s refusal)' : ' from the switch'}; 3 files stored, hashes match`);
    await h.shot(PAGE, 'settings');
  }

  // ------------------------------------------------------------------ German on a plain page
  if (h.wants('german')) {
    h.step = 'german';
    const before = await status();
    const traced = ((await h.message({ type: 'ocr:trace' }).catch(() => [])) ?? []).length;
    await h.open(deUrl);
    await front(DE_PAGE);
    // The generic adapter waits 6 s for a track; reading then starts by itself and says how it works.
    const started = await h.until(() => overlay(DE_PAGE).then((o) => (/just after it is shown/.test(o.toast) || /Reading the picture/.test(o.message) ? o : null)), 'reading did not start by itself', 20);
    h.note(`started: “${started.toast || started.message}”`);
    const meter = cpuMeter();
    const watched = await watchLines(DE_PAGE, DE, 0, 25);
    const cpu = meter();
    const after = await status();
    const reads = after.reads.count - before.reads.count;
    const ms = after.reads.ms - before.reads.ms;
    const exact = watched.seen.size;
    h.note(`shown: ${watched.shown.map((l) => `“${l}”`).join(', ')}`);
    if (exact < 5) h.note(`diagnostics: ${reads} bands read, ${after.reads.failed - before.reads.failed} failed${after.reads.lastError ? ` (last: ${after.reads.lastError})` : ''}; overlay message “${watched.last.message}”, toast “${watched.last.toast}”`);
    const trace = await traceNote(traced, watched.seen);
    h.note(`reads: ${trace.text}`);
    assert.ok(exact >= 5, `only ${exact} of ${DE.length} German lines were read exactly (with their spaces)`);
    const merged = runTogether(watched.shown, DE, 'de');
    assert.equal(merged.length, 0, `German lines shown with words run together or split: ${merged.map((l) => `“${l}”`).join(', ')}`);
    const delays = watched.delays.sort((a, c) => a - c);
    h.say('german', `${exact}/${DE.length} lines exact; shown ${Math.round(delays[0])}–${Math.round(delays.at(-1))} ms after they appear (median ${Math.round(delays[Math.floor(delays.length / 2)])}); ${reads} bands read in 25 s, ${Math.round(ms / Math.max(1, reads))} ms each in the recogniser`);
    h.note(`CPU while reading: ${cpuLine(cpu)}${baseline ? `; without: ${pct(baseline.total)}` : ''}; dropped frames ${watched.dropped}/${watched.frames}`);
    h.note(`memory: ${memLine()}`);
    await h.shot(DE_PAGE, 'german');
  }

  // ------------------------------------------------------------------ a lookup on a read line
  if (h.wants('german') && h.wants('lookup')) {
    h.step = 'lookup';
    await h.evaluate(DE_PAGE, PAUSE_AT, (cueStart(1) + 1500) / 1000);
    const o = await h.until(() => overlay(DE_PAGE).then((x) => (x.words > 2 ? x : null)), 'no words in the read line while paused');
    assert.ok(same(o.line, DE[1], 'de'), `the paused line reads “${o.line}”, not “${DE[1]}”`);
    const popup = await h.evaluate(DE_PAGE, async () => {
      const pause = (ms) => new Promise((res) => setTimeout(res, ms));
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
      r.querySelectorAll('.line .word')[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await pause(900);
      const p = r.querySelector('.popup');
      const out = { open: p.classList.contains('open') || getComputedStyle(p).display !== 'none', text: p.innerText.split('\n').slice(0, 3).join(' | ') };
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
      return out;
    });
    assert.ok(popup.open && popup.text.trim(), `hovering a word of the read line opened no popup: ${JSON.stringify(popup)}`);
    h.say('lookup', `“${o.line}”: ${popup.text}`);
  }

  // ------------------------------------------------------------------ a card from a read line
  if (h.wants('german') && h.wants('mine')) {
    h.step = 'mine';
    await h.evaluate(DE_PAGE, PLAY_FROM, cueStart(2) / 1000 + 0.3);
    await h.until(() => overlay(DE_PAGE).then((x) => (same(x.line, DE[2], 'de') ? x : null)), 'line 3 did not show');
    const mined = await h.evaluate(DE_PAGE, async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
      await new Promise((res) => setTimeout(res, 900));
      return document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '';
    });
    assert.match(mined, /saved/i, `mining the read line: ${mined}`);
    const card = await h.until(async () => (await h.records('cards')).find((c) => c.kind === 'sentence') ?? { error: 'no card' }, 'no sentence card was saved');
    assert.ok(same(card.scenes[0].sentence, DE[2], 'de'), `the card’s sentence “${card.scenes[0].sentence}” is not the read line`);
    h.say('mine', `card “${card.scenes[0].sentence}”, picture ${card.scenes[0].hasFrame ? 'yes' : 'no'}`);
  }

  // ------------------------------------------------------------------ kept: no reading twice
  if (h.wants('german') && h.wants('kept')) {
    h.step = 'kept';
    const before = (await status()).reads.count;
    const watched = await watchLines(DE_PAGE, DE, 0.5, 12);
    const again = (await status()).reads.count - before;
    assert.ok(watched.seen.size >= 2, `seeking back showed ${watched.seen.size} lines`);
    assert.equal(again, 0, `seeking back into read video read ${again} bands again`);
    await h.open(deUrl);
    await h.evaluate(DE_PAGE, PAUSE_AT, (cueStart(3) + 1500) / 1000);
    const o = await h.until(() => overlay(DE_PAGE).then((x) => (same(x.line, DE[3], 'de') ? x : null)), 'after a reload the read line did not come back', 20);
    const afterReload = (await status()).reads.count - before;
    assert.equal(afterReload, 0, `after a reload ${afterReload} bands were read again`);
    h.say('kept', `seeking back: ${watched.seen.size} lines shown, 0 bands read; after a reload “${o.line}” shown from the store, 0 bands read`);
  }

  // ------------------------------------------------------------------ W38: faster playback
  if (h.wants('german') && h.wants('speed')) {
    h.step = 'speed';
    // Nothing kept: the lines are read again, at 1.5× and then at 2×.
    await h.message({ type: 'ocr:clearReadings' });
    await h.open(deUrl);
    await front(DE_PAGE);
    await h.until(() => overlay(DE_PAGE).then((o) => (o.has ? o : null)), 'no overlay after reopening the page', 20);
    // Reading starts by itself 6 s after the page loads (no track): wait for it past the lines
    // watched (paused at 25.5 s), so the first line at 1.5× is not over before reading begins.
    await h.evaluate(DE_PAGE, PAUSE_AT, 25.5);
    await h.until(() => overlay(DE_PAGE).then((o) => (/just after it is shown/.test(o.toast) || /Reading the picture/.test(o.message) ? o : null)), 'reading did not start', 25);
    const found = [];
    for (const [rate, from, to] of [[1.5, 0, 12.5], [2, 12.5, 25]]) {
      await h.evaluate(DE_PAGE, RATE, rate);
      const watched = await watchLines(DE_PAGE, DE, from, to);
      const lines = DE.map((_, i) => i).filter((i) => cueStart(i) / 1000 >= from - 0.5 && (cueStart(i) + LINE_MS) / 1000 <= to + 0.5);
      const got = lines.filter((i) => watched.seen.has(i));
      found.push(`${rate}×: ${got.length}/${lines.length} lines exact`);
      assert.ok(got.length >= lines.length - 1, `at ${rate}× only ${got.length} of ${lines.length} lines showed: ${watched.shown.join(' | ')}`);
    }
    await h.evaluate(DE_PAGE, RATE, 1);
    h.say('speed', found.join('; '));
  }

  // ------------------------------------------------------------------ W38: pausing and seeking while paused
  if (h.wants('german') && h.wants('pause')) {
    h.step = 'pause';
    await h.message({ type: 'ocr:clearReadings' });
    await h.open(deUrl);
    await front(DE_PAGE);
    await h.until(() => overlay(DE_PAGE).then((o) => (o.has ? o : null)), 'no overlay after reopening the page', 20);
    // Reading starts by itself 6 s after the page loads (no track): wait for it before seeking.
    await h.evaluate(DE_PAGE, PLAY_FROM, 0.2);
    await h.until(() => overlay(DE_PAGE).then((o) => (/just after it is shown/.test(o.toast) || /Reading the picture/.test(o.message) || o.line ? o : null)), 'reading did not start', 25);
    const seen = [];
    // Who plays the video while it should stay paused (for the message if it does).
    await h.evaluate(DE_PAGE, () => {
      const v = document.querySelector('video');
      window.__plays = [];
      v.addEventListener('play', () => window.__plays.push({ t: +v.currentTime.toFixed(2), hover: [...document.querySelectorAll(':hover')].map((e) => e.id || e.tagName.toLowerCase()).join('>'), stack: (new Error().stack ?? '').split('\n').slice(1, 4).join(' / ') }));
      return 1;
    });
    for (const i of [4, 2]) {
      await h.evaluate(DE_PAGE, PAUSE_AT, (cueStart(i) + 1500) / 1000);
      const o = await h.until(() => overlay(DE_PAGE).then((x) => (same(x.line, DE[i], 'de') ? x : { error: x.line })), `seeking while paused into line ${i + 1} did not show it`, 15);
      assert.ok(o.paused, `the video played by itself: ${JSON.stringify(await h.evaluate(DE_PAGE, () => window.__plays))}`);
      seen.push(`“${o.line}”`);
    }
    h.say('pause', `seeking while paused showed ${seen.join(', ')}`);
  }

  // ------------------------------------------------------------------ W38: fullscreen
  if (h.wants('german') && h.wants('fullscreen')) {
    h.step = 'fullscreen';
    // A hidden window has no focus, and both browsers refuse fullscreen to an unfocused window: focus it (as media.mjs).
    const win = await h.inExtension(async () => {
      const api = globalThis.browser ?? chrome;
      const [tab] = await api.tabs.query({ url: '*://127.0.0.1/ocr-de.html*' });
      const within = (p) => Promise.race([p, new Promise((res) => setTimeout(res, 3000))]);
      if (tab) { await within(api.tabs.update(tab.id, { active: true })); await within(api.windows.update(tab.windowId, { focused: true })); }
      return tab ? { focused: (await api.windows.get(tab.windowId)).focused } : { focused: false };
    });
    await sleep(500);
    const entered = await h.evaluate(DE_PAGE, async () => {
      window.focus();
      await new Promise((res) => setTimeout(res, 200));
      const asked = document.getElementById('box').requestFullscreen().then(() => 'granted', (e) => `denied: ${e.message}`);
      const answer = await Promise.race([asked, new Promise((res) => setTimeout(() => res('no answer within 5 s'), 5000))]);
      return answer === 'granted' ? { ok: true } : { error: answer };
    });
    if (entered.error && h.browserName === 'chromium' && !win.focused) {
      h.skip('fullscreen', `the hidden window could not get focus from the window manager (${entered.error}); run with --visible`);
    } else {
      assert.ok(!entered.error, `could not go fullscreen: ${entered.error}`);
      // Lines not read yet in this session (the pause step read two): played in fullscreen, each shows.
      const watched = await watchLines(DE_PAGE, DE, cueStart(3) / 1000 - 0.3, (cueStart(5) + LINE_MS) / 1000);
      const inFull = await h.evaluate(DE_PAGE, () => Boolean(document.fullscreenElement));
      await h.evaluate(DE_PAGE, async () => { await document.exitFullscreen().catch(() => {}); return 1; });
      assert.ok(inFull, 'fullscreen ended while playing');
      assert.ok([3, 5].every((i) => watched.seen.has(i)), `in fullscreen the lines showed as ${watched.shown.join(' | ')}`);
      h.say('fullscreen', `${watched.seen.size} lines shown in fullscreen: ${watched.shown.map((l) => `“${l}”`).join(', ')}`);
    }
  }

  // ------------------------------------------------------------------ a picture that cannot be read
  if (h.wants('cross')) {
    h.step = 'cross';
    await h.open(`http://127.0.0.1:8765/ocr-cross.html`);
    await h.evaluate('ocr-cross.html', PLAY_FROM, 0);
    const o = await h.until(() => overlay('ocr-cross.html').then((x) => (/can’t be read/.test(x.message) ? x : null)), 'no message for another site’s video', 30);
    h.say('cross', `“${o.message}”`);
  }

  // ------------------------------------------------------------------ Chinese and Japanese, in the player page
  // The video file opened in the player page (no subtitle file), the language set as the target.
  // `german-player` (only when asked for): the German video the same way, to compare with a page.
  for (const [step, lang, lines, name] of [['chinese', 'zh', ZH, 'Chinese'], ['japanese', 'ja', JA, 'Japanese'], ['german-player', 'de', DE, 'German']]) {
    if (!h.wants(step) || (step === 'german-player' && !h.only?.includes(step))) continue;
    h.step = step;
    await h.inExtension(async (l) => { const api = globalThis.browser ?? chrome; const { settings } = await api.storage.local.get('settings'); await api.storage.local.set({ settings: { ...settings, targetLang: l } }); return 1; }, lang);
    const traced = ((await h.message({ type: 'ocr:trace' }).catch(() => [])) ?? []).length;
    const page = '/player.html';
    await h.open(`${origin}${page}`);
    await h.evaluate(page, async ([base, file]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([await (await fetch(`${base}/cdn/${file}`)).arrayBuffer()], file));
      document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      return 1;
    }, [site.origin, `${lang}-burned.mp4`]);
    await h.until(() => overlay(page).then((o) => (o.has ? o : null)), 'no overlay over the dropped video');
    await h.until(() => overlay(page).then((o) => (/just after it is shown/.test(o.toast) || /Reading the picture/.test(o.message) ? o : null)), 'reading did not start in the player page', 25);
    const meter = cpuMeter();
    const watched = await watchLines(page, lines, 0, 25, lang);
    const cpu = meter();
    h.note(`shown: ${watched.shown.map((l) => `“${l}”`).join(', ')}`);
    h.note(`reads: ${(await traceNote(traced, watched.seen)).text}`);
    assert.ok(watched.seen.size >= 5, `only ${watched.seen.size} of ${lines.length} ${name} lines were read exactly`);
    const delays = watched.delays.sort((a, c) => a - c);
    h.say(step, `${watched.seen.size}/${lines.length} lines exact; shown ${Math.round(delays[0])}–${Math.round(delays.at(-1))} ms after they appear (median ${Math.round(delays[Math.floor(delays.length / 2)])}); CPU ${cpuLine(cpu)}`);
    await h.shot(page, step);
  }

  if (h.wants('memory')) {
    h.say('memory', memLine());
  }

  // ------------------------------------------------------------------ idle: the reader's page closes
  if (h.wants('idle') && (h.wants('german') || h.wants('chinese') || h.wants('japanese'))) {
    h.step = 'idle';
    for (const tab of await b.tabs()) if (/player\.html|ocr-de\.html/.test(tab)) await h.evaluate(tab, () => { document.querySelector('video')?.pause(); return 1; }).catch(() => {});
    // Asked of the background itself: the offscreen document (Chromium) or its hidden frame (Firefox).
    const open = async () => (await status()).hostOpen;
    const was = await open();
    const closed = await h.until(async () => ((await open()) ? { error: 'still open' } : true), 'the reader’s page stayed open after 90 s without reading', 150);
    h.say('idle', `the reader’s page was ${was ? 'open' : 'already closed'} and ${closed ? 'closed itself after the idle time' : '?'}; ${memLine()}`);
  }

  // ------------------------------------------------------------------ a real Bilibili episode (opt-in)
  if (h.only?.includes('bilibili')) {
    h.step = 'bilibili';
    await h.open(`${origin}/options.html#picture`); // an extension page for the helper (Firefox)
    if (!(await status('zh')).installed) {
      // Run alone (`--only bilibili`): download the reader by message, as the switch would.
      await h.message({ type: 'ocr:install' });
      await h.until(async () => ((await status('zh')).installed ? true : { error: 'not yet' }), 'the text reader did not download', 180);
    }
    await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const { ocr } = await api.storage.local.get('ocr'); await api.storage.local.set({ ocr: { auto: true, band: 'auto', ...ocr, enabled: true } }); return 1; });
    await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const { settings } = await api.storage.local.get('settings'); await api.storage.local.set({ settings: { ...settings, targetLang: 'zh' } }); return 1; });
    const url = 'https://www.bilibili.com/bangumi/play/ep32374';
    await h.open(url);
    await sleep(8000);
    const tabState = await h.inExtension(async (u) => {
      const api = globalThis.browser ?? chrome;
      // The episode's address can change after loading (another episode id, extra parameters).
      const tabs = await api.tabs.query({ url: '*://*.bilibili.com/*' });
      const tab = tabs.find((t) => t.url?.startsWith(u)) ?? tabs[0];
      if (!tab) return { reply: { ok: false, error: `no Bilibili tab (${u})` } };
      const reply = await api.tabs.sendMessage(tab.id, { type: 'session:state' }).catch((e) => ({ ok: false, error: String(e) }));
      return { tabId: tab.id, url: tab.url, reply };
    }, url);
    h.note(`tab: ${tabState.url}`);
    const sources = tabState.reply?.value?.sources ?? [];
    const picture = sources.find((s) => s.origin === 'picture');
    if (!picture) {
      h.skip('bilibili', `no “Read from the picture” track in the session (${JSON.stringify(tabState.reply).slice(0, 300)})`);
    } else {
      await h.inExtension(async ([tabId, id]) => (globalThis.browser ?? chrome).tabs.sendMessage(tabId, { type: 'session:select', role: 'subtitles', id }), [tabState.tabId, picture.id]);
      await h.evaluate('bilibili.com', () => { document.querySelector('video')?.play(); return 1; });
      const watched = await h.until(async () => {
        const o = await h.evaluate('bilibili.com', OVERLAY);
        return /\p{Script=Han}{3,}/u.test(o.line) ? o : { error: JSON.stringify(o) };
      }, 'no Chinese line was read from the episode', 90);
      h.say('bilibili', `read “${watched.line}” at ${watched.t.toFixed(1)} s`);
    }
  }

  // ------------------------------------------------------------------ an episode with no track starts reading by itself (opt-in)
  // W30 + W31 seam: on a Bilibili episode without a subtitle track, the adapter calls
  // offerPictureReading('no-track'); with the reader installed and "start by itself" on, the picture
  // track is chosen without the learner doing anything. Episode: --episode epNNN, else W30's.
  if (h.only?.includes('bilibili-auto')) {
    h.step = 'bilibili-auto';
    await h.open(`${origin}/options.html#picture`);
    if (!(await status('zh')).installed) {
      await h.message({ type: 'ocr:install' });
      await h.until(async () => ((await status('zh')).installed ? true : { error: 'not yet' }), 'the text reader did not download', 180);
    }
    await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const { ocr } = await api.storage.local.get('ocr'); await api.storage.local.set({ ocr: { band: 'auto', ...ocr, auto: true, enabled: true } }); return 1; });
    await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const { settings } = await api.storage.local.get('settings'); await api.storage.local.set({ settings: { ...settings, targetLang: 'zh' } }); return 1; });
    const arg = process.argv.indexOf('--episode');
    const episode = arg > 0 ? process.argv[arg + 1] : b.name === 'firefox' ? 'ep1840773' : 'ep277090';
    const url = `https://www.bilibili.com/bangumi/play/${episode}`;
    await h.open(url);
    const state = async () => h.inExtension(async () => {
      const api = globalThis.browser ?? chrome;
      const [tab] = await api.tabs.query({ url: '*://*.bilibili.com/*' });
      if (!tab) return { error: 'no Bilibili tab' };
      const reply = await api.tabs.sendMessage(tab.id, { type: 'session:state' }).catch((e) => ({ ok: false, error: String(e) }));
      return { url: tab.url, value: reply?.value, error: reply?.error };
    });
    const chosen = await h.until(async () => {
      const st = await state();
      const v = st.value;
      if (!v) return { s: st };
      const picked = v.sources?.find((x) => x.id === v.subtitles);
      return picked?.origin === 'picture' ? { picked, sources: v.sources.map((x) => x.origin), url: st.url } : { s: { subtitles: v.subtitles, origins: v.sources?.map((x) => x.origin), message: v.message } };
    }, 'the picture track was not chosen by itself on an episode with no track', 60);
    if (!chosen.picked) throw new Error(`not chosen: ${JSON.stringify(chosen.s).slice(0, 300)}`);
    h.say('bilibili-auto', `${episode}: “${chosen.picked.label}” chosen by itself (tracks: ${chosen.sources.join(', ')})`);
    await h.evaluate('bilibili.com', () => { document.querySelector('video')?.play(); return 1; });
    const read = await h.until(async () => {
      const o = await h.evaluate('bilibili.com', OVERLAY);
      return /\p{Script=Han}{2,}/u.test(o.line) ? { o } : { error: JSON.stringify(o) };
    }, 'no line read', 90).catch(() => null);
    h.note(read ? `read “${read.o.line}” at ${read.o.t.toFixed(1)} s` : 'no burned-in line was read in 90 s (the episode may have none early on)');
  }

  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nReading checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll reading-from-the-picture checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
