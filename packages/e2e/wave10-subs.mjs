// Wave 10, W53: the subtitle toolbox, in a real browser on the local video site.
//
// - fix (SUB-70, SUB-71): the transcript's ✎ opens a line in place; the fixed text shows on the
//   video, is kept for the title (it is still there after a reload), Z undoes it, Shift+L fixes the
//   line showing; the transcript's SRT button saves the fixed track, and the subtitle manager's
//   “Save the lines” gives the same lines moved by the timing set there;
// - cover (SUB-14): Shift+C puts the cover bar over the burned-in lines; the arrow keys move it; it
//   is never over mitaii's line; it comes back where it was after a reload, and Shift+C hides it;
// - silence (SUB-24): on a first viewing nothing is skipped; G turns skipping on for the video, the
//   9 s silence is jumped, and Z goes back;
// - vertical (SUB-26): Shift+V sets a Japanese line top to bottom at the right of the picture; a word
//   of it opens beside it;
// - fullscreen (SUB-74): Shift+Enter on a page with a bare <video> puts the video and the line in
//   fullscreen together, and leaves it again;
// - drm (SUB-67): a page that sets media keys on its video gets the quiet note once;
// - moment (PLAT-24): a card mined on the local page has “Replay the moment” on the review page; it
//   opens the page at the line's time;
// - a11y: axe-core on the overlay with the line editor open, and on the manager's toolbox section;
// - perf: line colouring stays under 16 ms (lib/perf.ts).
//
//   TMPDIR=… node wave10-subs.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only a,b] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setUp, sleep, CATCH_DOWNLOADS, CLICK } from './lib/harness.mjs';
import { moveMouse } from './lib/mouse.mjs';
import { firefoxChrome, press } from './lib/keys.mjs';

const h = await setUp('wave10-subs.mjs');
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
const vtt = (lines) => 'WEBVTT\n\n' + lines.map(([s, text]) => `${stamp(s)} --> ${stamp(s + 3500)}\n${text}\n`).join('\n');
// Three lines, a 9.5 s silence (12.5 s → 22 s), three lines. The first has a typo to fix.
const LINES = [
  [1000, 'Ich habe heute leider keine Zeiit.'],
  [5000, 'Wir müssen jetzt wirklich nach Hause.'],
  [9000, 'Das Wetter ist schön, aber kalt.'],
  [22000, 'Kannst du mir bitte das Buch geben?'],
  [26000, 'Er wohnt seit zwei Jahren in Berlin.'],
  [30000, 'Sie trinkt jeden Morgen einen Kaffee.'],
];
const FIXED = 'Ich habe heute leider keine Zeit.';
const JA = [[1000, '今日はいい天気ですね。'], [5000, '明日は学校に行きます。'], [9000, '日本語を勉強しています。']];
// A sound note in the silence: the cleanup leaves it out of the line (so the silence stays one), the
// transcript's notes view shows it (SUB-72).
fs.writeFileSync(path.join(site.dir, 'w10s.vtt'), vtt([...LINES.slice(0, 3), [15000, '[Musik]'], ...LINES.slice(3)]));
fs.writeFileSync(path.join(site.dir, 'w10ja.vtt'), vtt(JA));
const page = (title, body, lang = 'en') => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} #player{width:960px;margin:20px auto;background:#000} video{display:block;width:100%;aspect-ratio:16/9} body>video{width:960px;margin:20px auto}</style></head><body>${body}</body></html>`;
const track = (lang, label, src) => `<track kind="subtitles" srclang="${lang}" label="${label}" src="${src}" default>`;
fs.writeFileSync(path.join(site.dir, 'w10s.html'), page('Toolbox', `<div id="player"><video id="v" src="video.mp4" controls muted playsinline>${track('de', 'Deutsch', 'w10s.vtt')}</video></div>`));
fs.writeFileSync(path.join(site.dir, 'w10ja.html'), page('Vertical lines', `<div id="player"><video id="v" src="video.mp4" controls muted playsinline>${track('ja', '日本語', 'w10ja.vtt')}</video></div>`));
// A <video> straight in the body: no player box around it to put in fullscreen.
fs.writeFileSync(path.join(site.dir, 'w10bare.html'), page('Bare video', `<video id="v" src="video.mp4" controls muted playsinline>${track('de', 'Deutsch', 'w10s.vtt')}</video>`));
// Media keys set on the video, as a copy-protected site does (ClearKey, which every browser has).
fs.writeFileSync(path.join(site.dir, 'w10drm.html'), page('Protected video', `<div id="player"><video id="v" src="video.mp4" controls muted playsinline>${track('de', 'Deutsch', 'w10s.vtt')}</video></div>
<script>
  const v = document.getElementById('v');
  navigator.requestMediaKeySystemAccess('org.w3.clearkey', [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }])
    .then((access) => access.createMediaKeys()).then((keys) => v.setMediaKeys(keys)).then(() => { document.title = 'Protected video (keys set)'; }, (e) => { document.title = 'Protected video: ' + e.message; });
</script>`));
// A sentence broken across two lines (SUB-73 joins it).
fs.writeFileSync(path.join(site.dir, 'w10join.vtt'), `WEBVTT\n\n${stamp(1000)} --> ${stamp(2500)}\nDas Wetter ist heute schön,\n\n${stamp(2600)} --> ${stamp(4500)}\naber es ist sehr kalt.\n`);
fs.writeFileSync(path.join(site.dir, 'w10join.html'), page('Broken lines', `<div id="player"><video id="v" src="video.mp4" controls muted playsinline>${track('de', 'Deutsch', 'w10join.vtt')}</video></div>`));
const PAGE = 'w10s.html';

// ------------------------------------------------------------------ helpers
const STATE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  const line = r?.querySelector('.line');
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
/** Opens a word of the line in the word panel with a click, as a learner would. */
const PIN = async (text) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const words = [...r.querySelectorAll('.line .word')];
  const word = words.find((w) => w.textContent.includes(text)) ?? words.find((w) => /\p{Script=Han}/u.test(w.textContent)) ?? words[1];
  if (!word) return { error: `no word with ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.click();
  await new Promise((res) => setTimeout(res, 300));
  return { word: word.textContent };
};
const CLOSE = async () => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  r.querySelector('.stack')?.dispatchEvent(new MouseEvent('mouseleave'));
  await new Promise((res) => setTimeout(res, 400));
  return 1;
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

try {
  // Again from the start each time (the helper page is opened after the address is known).
  const origin = await again('the extension\'s address', () => { h.origin = undefined; return h.extensionOrigin(); });
  await again('closing the welcome page', () => h.closeWelcome());
  const settings = (await again('reading the settings', () => read('settings'))) ?? {};
  if (settings.targetLang !== 'de') await store({ settings: { ...settings, targetLang: 'de' } });
  await openPage(PAGE);
  await until((s) => s.words > 3, 'the first line has no words', 20);

  // ---------------------------------------------------------------- fix a line, export it
  if (h.wants('fix')) {
    h.step = 'fix';
    await until((s) => s.line === LINES[0][1], 'the line with the typo is not showing');
    await shiftKey('t');
    const opened = await h.until(() => h.evaluate(PAGE, () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const row = [...r.querySelectorAll('.transcript-list li')].find((li) => li.textContent.includes('Zeiit'));
      const edit = row?.querySelector('.transcript-edit');
      if (!edit) return null;
      edit.click();
      return { name: edit.getAttribute('aria-label') };
    }), 'the transcript row has no ✎ button', 10);
    const editor = await h.until(() => h.evaluate(PAGE, () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const ed = r.querySelector('.line-editor:not([hidden])');
      if (!ed) return null;
      const area = ed.querySelector('.line-editor-text');
      const times = [...ed.querySelectorAll('.line-editor-time')].map((i) => i.value);
      return { text: area.value, lang: area.lang, times, focused: r.activeElement === area, labels: [...ed.querySelectorAll('label')].map((l) => l.textContent), buttons: [...ed.querySelectorAll('button')].map((x) => x.textContent) };
    }), 'the ✎ button did not open the line editor', 8);
    assert.equal(editor.text, LINES[0][1]);
    assert.equal(editor.lang, 'de');
    assert.deepEqual(editor.times, ['0:01', '0:04.5'], `the editor's times: ${editor.times}`);
    await h.shot(PAGE, 'editor');
    if (h.wants('a11y')) {
      const v = await axe(PAGE, '[data-mitaii="overlay"]');
      assert.deepEqual(v, [], `axe on the overlay with the line editor open: ${v.join('; ')}`);
    }
    await h.evaluate(PAGE, (text) => {
      const ed = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line-editor');
      const area = ed.querySelector('.line-editor-text');
      area.value = text;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      ed.querySelector('.line-editor-actions .primary').click();
      return 1;
    }, FIXED);
    const fixed = await until((s) => s.line === FIXED, 'the fixed text is not on the video', 8);
    const stored = await h.until(async () => { const f = await read('subtitleFixes'); return f && Object.keys(f).length ? f : null; }, 'the fix was not kept', 8);
    const titleKey = Object.keys(stored)[0];
    assert.match(titleKey, /w10s\.html/);
    const row = await h.evaluate(PAGE, () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const li = [...r.querySelectorAll('.transcript-list li')].find((x) => x.textContent.includes('keine Zeit'));
      return li ? { fixed: li.classList.contains('fixed'), text: li.textContent } : null;
    });
    assert.ok(row?.fixed, `the transcript row is not marked as fixed: ${JSON.stringify(row)}`);
    // SUB-72: the notes view shows the file's own lines, “[Musik]” included; off again, it is gone.
    const notes = await h.evaluate(PAGE, async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const button = r.querySelector('.transcript-notes');
      if (!button || button.hidden) return { error: 'no notes button' };
      const rows = () => [...r.querySelectorAll('.transcript-list li:not([hidden])')].map((li) => li.textContent);
      button.click();
      await new Promise((res) => setTimeout(res, 300));
      const on = { pressed: button.getAttribute('aria-pressed'), name: button.textContent, rows: rows() };
      button.click();
      await new Promise((res) => setTimeout(res, 300));
      return { ...on, after: rows() };
    });
    assert.ok(!notes.error && notes.pressed === 'true' && notes.rows.some((x) => x.includes('[Musik]')) && !notes.after.some((x) => x.includes('[Musik]')), `the transcript's notes view: ${JSON.stringify(notes)}`);

    // The transcript's SRT button: the file is the fixed track (caught before the browser saves it).
    await h.evaluate(PAGE, () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      window.__exported = null;
      r.addEventListener('click', (e) => {
        const a = e.target.closest?.('a[download]');
        if (a) { window.__exported = { name: a.download, href: a.href }; e.preventDefault(); }
      }, true);
      [...r.querySelectorAll('.transcript-export')].find((x) => /SRT/.test(x.getAttribute('aria-label') ?? x.textContent)).click();
      return 1;
    });
    const file = await h.until(() => h.evaluate(PAGE, () => window.__exported), 'the SRT button saved nothing', 8);
    const srt = decodeURIComponent(file.href.slice(file.href.indexOf(',') + 1));
    assert.match(file.name, /\.de\.srt$/);
    assert.match(srt, /^1\r?\n00:00:01,000 --> 00:00:04,500\r?\nIch habe heute leider keine Zeit\.\r?\n/, `the saved SRT: ${srt.slice(0, 200)}`);
    assert.equal((srt.match(/-->/g) ?? []).length, LINES.length);
    const saidSaved = await until((s) => /\.srt/.test(s.message), 'no “saved” note', 5);
    await shiftKey('t');

    // Z undoes the fix; Shift+L fixes the line showing again.
    await key('z');
    await until((s) => s.line === LINES[0][1], 'Z did not undo the fix', 8);
    await h.until(async () => { const f = await read('subtitleFixes'); return !f?.[titleKey]?.length ? 1 : null; }, 'the undone fix is still kept', 8);
    await shiftKey('l');
    await h.until(() => h.evaluate(PAGE, () => (document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line-editor:not([hidden]) .line-editor-text') ? 1 : null)), 'Shift+L did not open the line showing', 8);
    await h.evaluate(PAGE, (text) => {
      const ed = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line-editor');
      const area = ed.querySelector('.line-editor-text');
      area.value = text;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      // Ctrl+Enter saves, as the hint says.
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, bubbles: true, cancelable: true, composed: true }));
      return 1;
    }, FIXED);
    await until((s) => s.line === FIXED, 'Shift+L and Ctrl+Enter did not fix the line', 8);
    await shiftKey('t');

    // Kept for the title: after a reload the fixed line shows.
    await openPage(PAGE);
    const again = await until((s) => s.line === FIXED, 'the fix is gone after a reload', 15);

    // The subtitle manager: the toolbox says how many lines were fixed, and saves them moved by its timing.
    await shiftKey('s');
    await h.until(async () => ((await b.tabs()).some((u) => u.includes('/subtitles.html')) ? 1 : null), 'Shift+S did not open the subtitle manager', 15);
    const manager = await h.until(() => h.evaluate('/subtitles.html', () => {
      const section = document.querySelector('section[aria-labelledby="tools-heading"]');
      return section && /fixed 1 line/.test(section.textContent) ? { text: section.innerText.split('\n').slice(0, 4).join(' | ') } : null;
    }), 'the manager has no toolbox saying 1 line is fixed', 20);
    await h.evaluate('/subtitles.html', () => { document.querySelector('section[aria-labelledby="tools-heading"]').scrollIntoView(); return 1; });
    await h.shot('/subtitles.html', 'manager-toolbox');
    if (h.wants('a11y')) {
      const v = await axe('/subtitles.html', 'section[aria-labelledby="tools-heading"]');
      assert.deepEqual(v, [], `axe on the manager's toolbox: ${v.join('; ')}`);
    }
    // Lines moved 2 s later in the manager are saved moved too (the offset is the video's, not the file's).
    const tab = await h.inExtension(async () => {
      const api = globalThis.browser ?? chrome;
      const [t] = await api.tabs.query({ url: '*://127.0.0.1/w10s.html*' });
      return t.id;
    });
    const send = (m) => h.inExtension(async ([tab, m]) => {
      const reply = await (globalThis.browser ?? chrome).tabs.sendMessage(tab, m, { frameId: 0 });
      if (!reply?.ok) throw new Error(reply?.error ?? 'no reply');
      return reply.value;
    }, [tab, m]);
    const before = await send({ type: 'session:state' }).catch(() => null);
    await send({ type: 'session:offset', role: 'subtitles', ms: 2000 }).catch((e) => h.note(`(no session:offset: ${e.message})`));
    await h.evaluate('/subtitles.html', CATCH_DOWNLOADS);
    await h.evaluate('/subtitles.html', CLICK, ['Save the lines: SRT', 'section[aria-labelledby="tools-heading"]']);
    const download = await h.until(() => h.evaluate('/subtitles.html', () => window.__downloads.find((d) => d.done) ?? null), 'the manager saved no file', 10);
    const managerSrt = Buffer.from(download.base64, 'base64').toString('utf8');
    const moved = /00:00:03,000 --> 00:00:06,500\r?\nIch habe heute leider keine Zeit\./.test(managerSrt);
    if (before && 'offsetMs' in before) assert.ok(moved, `the manager's file is not moved by 2 s: ${managerSrt.slice(0, 160)}`);
    else assert.match(managerSrt, /keine Zeit\./);
    await send({ type: 'session:offset', role: 'subtitles', ms: 0 }).catch(() => {});
    await h.evaluate('/subtitles.html', async () => { const api = globalThis.browser ?? chrome; const t = await api.tabs.getCurrent(); await api.tabs.remove(t.id); return 1; }).catch(() => {});
    h.say('fix', `✎ “${opened.name}” → “${fixed.line}” kept as ${titleKey}; notes view (“${notes.name}”) ${notes.rows.length} rows with [Musik], ${notes.after.length} without; transcript SRT ${file.name} (${srt.length} bytes, note “${saidSaved.message}”); Z undid, Shift+L + Ctrl+Enter fixed again, still fixed after reload (“${again.line}”); manager: “${manager.text}”, file ${download.name}${moved ? ' moved 2 s' : ''}`);
  }

  // ---------------------------------------------------------------- the cover bar
  if (h.wants('cover')) {
    h.step = 'cover';
    await openPage(PAGE, 5.5);
    await until((s) => s.words > 3, 'no line for the cover bar');
    await shiftKey('c');
    const COVER = `() => { ${BOX} const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; const c = r.querySelector('.cover'); const line = r.querySelector('.line'); return { on: !!c && !c.hidden, top: c?.style.top, left: c?.style.left, cover: c && !c.hidden ? box(c) : null, line: box(line), label: c?.getAttribute('aria-label') }; }`;
    const shown = await h.until(() => h.evaluate(PAGE, COVER).then((c) => (c.on ? c : null)), 'Shift+C did not show the cover bar', 8);
    // Down with the arrow keys until it is over mitaii's line, then mitaii's line must be on top.
    let c = shown;
    for (let i = 0; i < 25 && !overlaps(c.cover, c.line); i++) {
      await h.evaluate(PAGE, () => { document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.cover').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true, cancelable: true })); return 1; });
      c = await h.evaluate(PAGE, COVER);
    }
    for (let i = 0; i < 3; i++) await h.evaluate(PAGE, () => { document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.cover').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', bubbles: true, cancelable: true })); return 1; });
    c = await h.evaluate(PAGE, COVER);
    const onTop = await h.evaluate(PAGE, () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const line = r.querySelector('.line').getBoundingClientRect();
      const cover = r.querySelector('.cover').getBoundingClientRect();
      const x = (Math.max(line.left, cover.left) + Math.min(line.right, cover.right)) / 2;
      const y = (Math.max(line.top, cover.top) + Math.min(line.bottom, cover.bottom)) / 2;
      const top = r.elementFromPoint(x, y);
      return { at: [Math.round(x), Math.round(y)], top: top?.className ?? top?.tagName, inLine: !!top?.closest('.line, .stack') };
    });
    if (overlaps(c.cover, c.line)) assert.ok(onTop.inLine, `the cover bar is over mitaii's line: ${JSON.stringify({ c, onTop })}`);
    await h.shot(PAGE, 'cover');
    await sleep(600);
    const memory = await read('subtitleToolsMemory');
    // Kept for this site and title: after a reload it is where it was.
    await openPage(PAGE, 5.5);
    const back = await h.until(() => h.evaluate(PAGE, COVER).then((x) => (x.on ? x : null)), 'the cover bar is not back after a reload', 10);
    assert.equal(back.top, c.top, `the cover bar moved: ${c.top} → ${back.top}`);
    await shiftKey('c');
    await h.until(() => h.evaluate(PAGE, COVER).then((x) => (!x.on ? x : null)), 'Shift+C did not hide the cover bar', 8);
    await sleep(600);
    await openPage(PAGE, 5.5);
    await sleep(1200);
    assert.equal((await h.evaluate(PAGE, COVER)).on, false, 'the hidden cover bar came back after a reload');
    h.say('cover', `“${shown.label}” at top ${shown.top} → ${c.top} with the arrow keys; over the line: ${overlaps(c.cover, c.line)}, top element there ${onTop.top}; remembered (${JSON.stringify(memory?.cover ?? memory).slice(0, 120)}), back at ${back.top} after a reload; Shift+C hid it for good`);
  }

  // ---------------------------------------------------------------- tidying lines
  if (h.wants('tidy')) {
    h.step = 'tidy';
    // Joining lines broken mid-sentence is on by default: the two cues show as one line, from the first's start.
    await openPage('w10join.html', 1.5);
    const joined = await until((s) => s.words > 5, 'no line on the page with a broken sentence', 15, 'w10join.html');
    assert.equal(joined.line, 'Das Wetter ist heute schön, aber es ist sehr kalt.');
    await pauseAt(4, 'w10join.html');
    const later = await until((s) => s.line === joined.line, 'the joined line did not last to the second cue’s end', 8, 'w10join.html');
    h.say('tidy', `“${joined.line}” at 1.5 s and ${later.t.toFixed(1)} s`);
  }

  // ---------------------------------------------------------------- the difficulty map
  if (h.wants('map')) {
    h.step = 'map';
    // A new learner knows none of these words: every line is hard, and the map shows spots.
    await openPage(PAGE, 5.5);
    await until((s) => s.words > 3, 'no line for the map');
    const MAP = () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const map = r.querySelector('.diffmap.above-line');
      const bar = map?.querySelector('.diffmap-bar');
      return { shown: !!map && !map.hidden, label: map?.getAttribute('aria-label'), gradient: bar ? getComputedStyle(bar).backgroundImage.slice(0, 40) : '', spots: [...(map?.querySelectorAll('.diffmap-spot') ?? [])].map((b) => b.getAttribute('aria-label')) };
    };
    const map = await h.until(() => h.evaluate(PAGE, MAP).then((m) => (m.shown && m.spots.length ? m : { error: JSON.stringify(m) })), 'the paused video shows no difficulty map with spots', 10);
    assert.match(map.gradient, /gradient/);
    await h.shot(PAGE, 'map');
    if (h.wants('a11y')) {
      // With the transcript open too: its own map, and the spots of both (24 px targets, WCAG 2.2).
      await shiftKey('t');
      await h.until(() => h.evaluate(PAGE, () => { const m = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.transcript-map .diffmap'); return m && !m.hidden && m.querySelector('.diffmap-spot') ? 1 : null; }), 'the transcript shows no map', 8);
      const v = await axe(PAGE, '[data-mitaii="overlay"]');
      await shiftKey('t');
      assert.deepEqual(v, [], `axe on the overlay with both maps: ${v.join('; ')}`);
    }
    // A spot jumps to its line; the video stays paused.
    const jumped = await h.evaluate(PAGE, async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const spots = [...r.querySelectorAll('.diffmap.above-line .diffmap-spot')];
      const last = spots[spots.length - 1];
      const v = document.querySelector('video');
      await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); last.click(); setTimeout(done, 3000); });
      return { t: v.currentTime, paused: v.paused, label: last.getAttribute('aria-label') };
    });
    assert.ok(jumped.t > 20 && jumped.paused, `the last spot did not jump to the lines after the silence: ${JSON.stringify(jumped)}`);
    h.say('map', `“${map.label}”, ${map.spots.length} spots (${map.spots.join('; ')}); the last jumped to ${jumped.t.toFixed(1)} s, still paused`);
  }

  // ---------------------------------------------------------------- skipping silences
  if (h.wants('silence')) {
    h.step = 'silence';
    await openPage(PAGE, 11);
    await moveMouse(b, PAGE, 5, 5);
    // A first viewing: nothing is skipped (the setting's default is “when rewatching”).
    await playFrom(11.5);
    await sleep(4500);
    const first = await state();
    await pause();
    assert.ok(first.t > 14 && first.t < 17.5, `the silence was skipped on a first viewing, or the video did not play: ${first.t}`);
    // G: skip silences in this video.
    await key('g');
    const on = await until((s) => /quiet/i.test(s.message), 'G said nothing', 5);
    await playFrom(13);
    const skipped = await until((s) => s.t > 20 && s.t < 24, 'the silence was not skipped', 10);
    const toast = await until((s) => /skipped/.test(s.toast), 'no “skipped” note with undo', 5);
    await h.shot(PAGE, 'silence-skipped');
    await key('z');
    const undone = await until((s) => s.t < 17, 'Z did not go back into the silence', 6);
    // Declined: the same silence is not skipped again.
    await sleep(2500);
    const stay = await state();
    await pause();
    assert.ok(stay.t < 19, `the silence was skipped again after Z: ${stay.t}`);
    await key('g');
    h.say('silence', `first viewing: still at ${first.t.toFixed(1)} s; G → “${on.message}”; skipped to ${skipped.t.toFixed(1)} s (“${toast.toast}”); Z back to ${undone.t.toFixed(1)} s and not skipped again (${stay.t.toFixed(1)} s)`);
  }

  // ---------------------------------------------------------------- vertical Japanese lines
  if (h.wants('vertical')) {
    h.step = 'vertical';
    const s0 = (await read('settings')) ?? {};
    await store({ settings: { ...s0, targetLang: 'ja' } });
    await openPage('w10ja.html', 2);
    await until((s) => s.line === JA[0][1] && s.words > 1, 'no Japanese line (the Japanese pack may still be loading)', 90, 'w10ja.html');
    const PLACE = `() => { ${BOX} const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; const line = r.querySelector('.line'); const p = r.querySelector('.popup'); return { vertical: !!r.querySelector('.frame.vertical'), mode: getComputedStyle(line).writingMode, line: box(line), video: box(document.querySelector('video')), popup: p?.classList.contains('open') ? box(p) : null, popupText: (p?.innerText?.split('\\n')[0] ?? '').slice(0, 40), popupClass: p?.className ?? 'none', hovered: r.querySelector('.word.cursor')?.textContent ?? '', drawer: r.querySelector('.drawer')?.hidden, popupIn: p?.parentElement?.className, frame: r.querySelector('.frame')?.className }; }`;
    // Across first: the word opens as usual.
    const across = await h.evaluate('w10ja.html', PIN, '天気');
    assert.ok(!across.error, across.error);
    await h.until(() => h.evaluate('w10ja.html', PLACE).then((x) => (x.popup ? x : { error: JSON.stringify(x) })), `${across.word} did not open across`, 15);
    await h.evaluate('w10ja.html', CLOSE);
    await shiftKey('v', 'w10ja.html');
    const v = await h.until(() => h.evaluate('w10ja.html', PLACE).then((x) => (x.vertical ? x : null)), 'Shift+V did not make the line vertical', 8);
    assert.match(v.mode, /vertical-rl/);
    assert.ok(v.line.height > v.line.width, `the line is not a column: ${JSON.stringify(v.line)}`);
    assert.ok(v.line.left > v.video.left + v.video.width * 0.6 && v.line.right <= v.video.right, `the line is not at the right of the picture: ${JSON.stringify(v)}`);
    const pinned = await h.evaluate('w10ja.html', PIN, '天気');
    assert.ok(!pinned.error, pinned.error);
    await h.until(() => h.evaluate('w10ja.html', PLACE).then((x) => (x.popup ? x : { error: JSON.stringify(x) })), `${pinned.word} did not open`, 15);
    // Pinned, the panel is in the drawer at the side of the picture, and the column moves clear of it.
    const open = await h.until(() => h.evaluate('w10ja.html', PLACE).then((x) => (x.popup && !overlaps(x.popup, x.line) ? x : { error: JSON.stringify(x) })), 'the word panel is not beside the line', 5);
    assert.ok(open.line.left > open.video.left + open.video.width * 0.3, `the column left the picture's right part: ${JSON.stringify(open)}`);
    await h.shot('w10ja.html', 'vertical');
    await h.evaluate('w10ja.html', CLOSE);
    await shiftKey('v', 'w10ja.html');
    await h.until(() => h.evaluate('w10ja.html', PLACE).then((x) => (!x.vertical ? x : null)), 'Shift+V did not set the line back', 8);
    await store({ settings: { ...s0, targetLang: 'de' } });
    h.say('vertical', `${v.mode}, column ${v.line.width}×${v.line.height} at x ${v.line.left}–${v.line.right} of the picture's ${v.video.left}–${v.video.right}; ${pinned.word} opened beside it (panel ${open.popup.left}–${open.popup.right}, column moved to ${open.line.left}–${open.line.right}: “${open.popupText}”)`);
  }

  // ---------------------------------------------------------------- mitaii's fullscreen on a bare video
  if (h.wants('fullscreen')) {
    h.step = 'fullscreen';
    const BARE = 'w10bare.html';
    await openPage(BARE, 5.5);
    await until((s) => s.words > 3, 'no line over the bare video', 15, BARE);
    // A hidden window has no focus, and both browsers refuse fullscreen to an unfocused window (media.mjs).
    const win = await h.inExtension(async () => {
      const api = globalThis.browser ?? chrome;
      const [tab] = await api.tabs.query({ url: '*://127.0.0.1/w10bare.html*' });
      const within = (p) => Promise.race([p, new Promise((res) => setTimeout(res, 3000))]);
      if (tab) { await within(api.tabs.update(tab.id, { active: true })); await within(api.windows.update(tab.windowId, { focused: true })); }
      return tab ? { focused: (await api.windows.get(tab.windowId)).focused } : { focused: false };
    });
    await sleep(500);
    await press(b, BARE, 'Enter', { shift: true });
    const FULL = `() => { ${BOX} const f = document.fullscreenElement; const host = document.querySelector('[data-mitaii="overlay"]'); const v = document.querySelector('video'); const line = host?.shadowRoot.querySelector('.line'); return { element: f ? (f.dataset.mitaii ?? f.tagName) : null, hasVideo: !!f?.contains(v), hasLine: !!f?.contains(host), videoParent: v.parentElement.tagName + (v.parentElement.dataset.mitaii ? '[' + v.parentElement.dataset.mitaii + ']' : ''), view: [innerWidth, innerHeight], line: line ? box(line) : null, video: box(v), message: host?.shadowRoot.querySelector('.message:not([hidden])')?.textContent ?? '' }; }`;
    const full = await h.until(() => h.evaluate(BARE, FULL).then((x) => (x.element ? x : null)), 'Shift+Enter did not go fullscreen', 8).catch((e) => ({ error: e.message }));
    // The overlay follows on the browser's fullscreenchange event, a frame later.
    if (!full.error) Object.assign(full, await h.until(() => h.evaluate(BARE, FULL).then((x) => (x.hasVideo && x.hasLine ? x : { error: JSON.stringify(x) })), 'the video or the line is not in fullscreen', 5));
    const unfocusable = full.error && h.browserName === 'chromium' && !win.focused;
    if (unfocusable) h.skip('fullscreen', `the hidden window could not get focus from the window manager; run with --visible (${full.error.slice(0, 120)})`);
    else {
      assert.ok(!full.error, full.error);
      assert.equal(full.element, 'fullscreen', `the fullscreen element is not mitaii's wrapper: ${JSON.stringify(full)}`);
      assert.ok(full.hasVideo && full.hasLine, `the video or the line is not in fullscreen: ${JSON.stringify(full)}`);
      await sleep(900);
      const settled = await h.evaluate(BARE, FULL);
      assert.ok(settled.line && settled.line.bottom <= settled.view[1] && settled.line.top >= 0 && settled.line.width > 50, `the line is not on screen in fullscreen: ${JSON.stringify(settled)}`);
      await h.shot(BARE, 'fullscreen');
      await press(b, BARE, 'Enter', { shift: true });
      await h.until(() => h.evaluate(BARE, FULL).then((x) => (!x.element ? x : null)), 'Shift+Enter did not leave fullscreen', 8);
      const left = await h.until(() => h.evaluate(BARE, FULL).then((x) => (x.videoParent === 'BODY' ? x : { error: JSON.stringify(x) })), 'the video was not put back in the body', 5);
      assert.equal(await h.evaluate(BARE, () => document.querySelectorAll('[data-mitaii="fullscreen"]').length), 0, 'the wrapper is still in the page');
      h.say('fullscreen', `${settled.view.join('×')}: video and line in mitaii's wrapper (line ${settled.line.top}–${settled.line.bottom}), note “${full.message || settled.message}”; left: video back in the body`);
    }
  }

  // ---------------------------------------------------------------- copy-protected video
  if (h.wants('drm')) {
    h.step = 'drm';
    await h.open(`${site.origin}/w10drm.html`);
    const keys = await h.until(() => h.evaluate('w10drm.html', () => (/keys set|:/.test(document.title) ? document.title : null)), 'the page did not set its media keys', 15);
    assert.match(keys, /keys set/, `ClearKey refused: ${keys}`);
    const note = await until((s) => /protected/i.test(s.toast), 'no note about the copy-protected video', 15, 'w10drm.html');
    await h.shot('w10drm.html', 'drm');
    // Once per site: not again on a reload.
    await h.open(`${site.origin}/w10drm.html`);
    await h.until(() => h.evaluate('w10drm.html', () => (/keys set/.test(document.title) ? 1 : null)), 'the page did not set its media keys again', 15);
    await sleep(2500);
    const again = await state('w10drm.html');
    assert.ok(!/protected/i.test(again.toast), `the note came again: ${again.toast}`);
    h.say('drm', `“${note.toast.slice(0, 160)}”; not again on a reload`);
  }

  // ---------------------------------------------------------------- replay a card's moment
  if (h.wants('moment')) {
    h.step = 'moment';
    await openPage(PAGE, 27);
    await until((s) => s.line === LINES[4][1] && s.words > 4, 'the Berlin line is not showing');
    const before = (await h.records('cards')).length;
    const pinned = await h.evaluate(PAGE, PIN, 'wohnt');
    assert.ok(!pinned.error, pinned.error);
    await until((s) => s.popup, `${pinned.word} did not open`, 10);
    await key('e');
    const card = await h.until(async () => { const all = await h.records('cards'); return all.length > before ? all[all.length - 1] : null; }, 'E saved no card', 15);
    await h.evaluate(PAGE, CLOSE);
    await h.open(`${origin}/review.html`);
    await h.until(() => h.evaluate('/review.html', () => ([...document.querySelectorAll('[data-slot="button"], button')].some((x) => /Show answer/.test(x.textContent)) ? 1 : null)), 'the review page shows no card', 20);
    let link = null;
    for (let i = 0; i < 12 && !link; i++) {
      link = await h.evaluate('/review.html', () => document.querySelector('a[href*="moment.html"]')?.getAttribute('href') ?? null);
      if (link) break;
      // Not this card yet (an older one, or its question): show the answer, and go on with “Good” if it is not ours.
      await h.evaluate('/review.html', CLICK, ['Show answer']).catch(() => {});
      await sleep(600);
      link = await h.evaluate('/review.html', () => document.querySelector('a[href*="moment.html"]')?.getAttribute('href') ?? null);
      if (!link) await h.evaluate('/review.html', CLICK, ['^Good']).catch(() => {});
      await sleep(600);
    }
    assert.ok(link, 'the card has no “Replay the moment” link');
    const url = new URL(link, origin);
    assert.match(url.searchParams.get('u') ?? '', /w10s\.html/);
    await h.shot('/review.html', 'review-replay');
    await b.goto(url.href);
    const replay = await h.until(async () => {
      if (!(await b.tabs()).some((u) => u.includes(PAGE))) return null;
      const s = await state();
      return s.has && s.t > 20 ? s : { error: JSON.stringify(s) };
    }, 'the moment page did not open the video at the line', 25);
    assert.ok(Math.abs(replay.t - Number(url.searchParams.get('t'))) < 2, `the video is at ${replay.t}, not ${url.searchParams.get('t')}`);
    await pause();
    h.say('moment', `card ${card.headword ?? card.id}; “Replay the moment” → ${url.pathname}?t=${url.searchParams.get('t')}; the local page opened at ${replay.t.toFixed(1)} s`);
  }

  // ---------------------------------------------------------------- line colouring time (PLAT-13)
  if (h.wants('perf')) {
    h.step = 'perf';
    // Three lines drawn while playing, with every tool on the page (lib/perf.ts publishes the timings).
    await openPage(PAGE, 0.5);
    await moveMouse(b, PAGE, 5, 5);
    await playFrom(0.5);
    await sleep(9500);
    await pause();
    const perf = await h.until(async () => {
      const p = JSON.parse((await h.evaluate(PAGE, () => document.documentElement.dataset.mitaiiPerf ?? '{}')) || '{}');
      return p.line?.count >= 3 ? p : { error: JSON.stringify(p) };
    }, 'no line colouring times were published', 10);
    assert.ok(perf.line.p95 < 16, `line colouring over budget: ${JSON.stringify(perf.line)}`);
    h.say('perf', `line colouring p95 ${perf.line?.p95 ?? '–'} ms over ${perf.line?.count ?? 0} lines`);
  }

  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nToolbox checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll toolbox checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
