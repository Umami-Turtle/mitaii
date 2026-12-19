// W44: a word panel on a line read from the picture must stay open while the video is paused.
//
// Reported: with Chinese subtitles read from the picture (SUB-44), the word panel opened on a line
// closed by itself a moment later, the video paused. The reader keeps sending its cues to the overlay
// whenever a read changes (the line on screen closing, a recheck, the next line read), and each copy
// used to redraw the line, which closes the panel. This plays the Chinese burned-in video in the
// player page, opens a word of a read line (a click pins the panel and pauses), then watches for
// 10 s: how often the cues came again (the transcript list is rebuilt from each copy) and whether the
// panel stayed open.
//
//   TMPDIR=… node ocr-pause.mjs <chromium|firefox> [--shots <dir>] [--visible] [--no-build]
import assert from 'node:assert/strict';
import { setUp, sleep } from './lib/harness.mjs';
import { burnFixtures, FIXTURE_LINES } from './lib/ocr-fixtures.mjs';

const h = await setUp('ocr-pause.mjs', { env: { WXT_E2E_VOICES: '1' } });
const { b, site } = h;
try {
  burnFixtures(site.dir, ['zh']);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
const ZH = FIXTURE_LINES.zh.map((l) => l.replace(/\s+/g, ''));

const STATE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  const lineEl = r?.querySelector('.line');
  let line = '';
  if (lineEl) { const c = lineEl.cloneNode(true); c.querySelectorAll('rt').forEach((x) => x.remove()); line = c.textContent.replace(/\s+/g, ''); }
  const p = r?.querySelector('.popup');
  return { has: !!r, t: v?.currentTime ?? 0, paused: v?.paused ?? true, line, words: lineEl ? lineEl.querySelectorAll('.word').length : 0, popup: !!p && p.classList.contains('open'), message: r?.querySelector('.message:not([hidden])')?.textContent ?? '', toast: r?.querySelector('.toast.open')?.innerText ?? '' };
};

try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();

  h.step = 'reader';
  await h.message({ type: 'ocr:install' });
  await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const { ocr } = await api.storage.local.get('ocr'); await api.storage.local.set({ ocr: { auto: true, band: 'auto', ...ocr, enabled: true } }); return 1; });
  await h.until(async () => {
    const s = await h.message({ type: 'ocr:status', lang: 'zh' });
    return s.installed && s.settings.enabled ? s : { error: `${s.progress.state} ${s.progress.received}/${s.progress.total}` };
  }, 'the text reader did not download', 180);
  await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const { settings } = await api.storage.local.get('settings'); await api.storage.local.set({ settings: { ...settings, targetLang: 'zh' } }); return 1; });
  h.say('reader', 'downloaded, reading on, Chinese as the target');

  h.step = 'read';
  const page = '/player.html';
  await h.open(`${origin}${page}`);
  await h.evaluate(page, async ([base, file]) => {
    const dt = new DataTransfer();
    dt.items.add(new File([await (await fetch(`${base}/cdn/${file}`)).arrayBuffer()], file));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return 1;
  }, [site.origin, 'zh-burned.mp4']);
  await h.until(() => h.evaluate(page, STATE).then((o) => (o.has ? o : null)), 'no overlay over the dropped video');
  await h.evaluate(page, () => { const v = document.querySelector('video'); v.currentTime = 0; v.play().catch(() => {}); return 1; });
  const read = await h.until(() => h.evaluate(page, STATE).then((o) => (o.words >= 2 && ZH.includes(o.line) ? o : { error: JSON.stringify(o) })), 'no Chinese line was read', 40);
  h.say('read', `“${read.line}” at ${read.t.toFixed(1)} s, ${read.words} words`);

  h.step = 'paused';
  // Count the copies of the cues from here on: each one rebuilds the transcript list.
  await h.evaluate(page, () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    globalThis.__copies = 0;
    new MutationObserver(() => globalThis.__copies++).observe(r.querySelector('.transcript-list'), { childList: true });
    return 1;
  });
  // A click on the second word pins its panel and pauses the video.
  await h.evaluate(page, () => { document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.line .word')[1].click(); return 1; });
  const opened = await h.until(() => h.evaluate(page, STATE).then((o) => (o.popup && o.paused ? o : { error: JSON.stringify(o) })), 'the click opened no word panel', 10);
  await h.shot(page, 'opened');
  const seen = [];
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    seen.push(await h.evaluate(page, () => ({ ...(() => { const p = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup'); return { popup: p.classList.contains('open') }; })(), copies: globalThis.__copies, paused: document.querySelector('video').paused })));
  }
  await h.shot(page, 'after-10s');
  const closedAt = seen.findIndex((s) => !s.popup);
  const copies = seen.at(-1).copies;
  h.note(`the cues came again ${copies} time(s) in 10 s while paused on “${opened.line}”`);
  assert.ok(seen.every((s) => s.paused), 'the video did not stay paused');
  assert.equal(closedAt, -1, `the word panel closed by itself ${((closedAt + 1) / 4).toFixed(2)} s after it opened (cues came again ${seen[closedAt]?.copies} time(s) by then)`);
  h.say('paused', `the word panel stayed open for 10 s (${copies} new copies of the cues meanwhile)`);
  console.log(`\nThe word panel on a line read from the picture stays open in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
