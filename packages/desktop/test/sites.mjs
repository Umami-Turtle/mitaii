/**
 * PLAT-06: a video site in a window of the app's own. A small site is served here; it tries to reach
 * the app and must not, while mitaii's scripts show its subtitles, look words up and keep them.
 *
 *   node packages/desktop/test/sites.mjs [--only step] [--youtube <video id>]
 *
 * `--youtube` adds the real YouTube (network), which no other step needs.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { check, display, expect, OUT, sleep, start, until } from './harness.mjs';

const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
// A folder of its own for each run, so two can run at once.
const home = path.join(OUT, `home-sites-${process.pid}`);
fs.rmSync(home, { recursive: true, force: true });

const VTT = `WEBVTT

00:00.000 --> 00:04.000
Ich habe gestern einen Fehler gemacht.
`;
const PAGE = `<!doctype html><html lang="de"><meta charset="utf-8"><title>Ein Video</title>
<body style="margin:0;background:#222"><h1 style="color:#fff">Ein Video</h1>
<video id="v" width="960" height="540" muted loop autoplay src="/v.mp4"><track kind="subtitles" srclang="de" label="Deutsch" src="/s.vtt"></video>
<iframe id="f" src="/frame" width="300" height="80"></iframe>
<a id="new" href="/second" target="_blank" style="color:#fff">zweite Seite</a></body></html>`;
const video = fs.readFileSync(path.join(OUT, 'media/h264-aac.mp4'));
const server = http.createServer((req, res) => {
  const send = (type, body) => res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes' }).end(body);
  if (req.url === '/v.mp4') {
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    if (!range) return send('video/mp4', video);
    const [from, to] = [Number(range[1]), range[2] ? Number(range[2]) : video.length - 1];
    return res.writeHead(206, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${video.length}`, 'content-length': to - from + 1 }).end(video.subarray(from, to + 1));
  }
  if (req.url === '/s.vtt') return send('text/vtt; charset=utf-8', VTT);
  send('text/html; charset=utf-8', req.url === '/' ? PAGE : `<!doctype html><title>${req.url}</title><p>${req.url}</p>`);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const site = `http://127.0.0.1:${server.address().port}`;

const on = await display();
const app = await start({ home, on });
const main = (await app.page('/start.html')).id;
await app.waitFor(main, `document.querySelector('main[data-loaded]') && true`);
for (const w of await app.windows()) if (w.id !== main) await app.tell(w.id, `browser.tabs.remove(${w.id})`);
await app.run(main, `browser.storage.local.get('settings').then(({ settings }) => browser.storage.local.set({ settings: { ...settings, targetLang: 'de', nativeLang: 'en' } }))`);
/** What the overlay shows, without its stylesheets. */
const SHOWN = `[...document.querySelectorAll('*')].filter((e) => e.shadowRoot).map((e) => { const c = document.createElement('div'); c.append(...[...e.shadowRoot.childNodes].map((n) => n.cloneNode(true))); c.querySelectorAll('style').forEach((s) => s.remove()); return c.textContent; })`;
const OVERLAY = `[...document.querySelectorAll('*')].filter((e) => e.shadowRoot).map((e) => e.shadowRoot)`;
let id;

const failed = await check('sites in the app', {
  async open() {
    await app.run(main, `(() => { const i = document.querySelector('form.site input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '${site}/'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    await app.click(main, `document.querySelector('form.site button')`);
    const w = await until('the site’s window', async () => (await app.windows()).find((x) => x.site && x.title === 'Ein Video'));
    id = w.id;
    expect(w.url === `${site}/`, w.url);
  },
  async 'the page cannot reach the app'() {
    const names = ['__TAURI__', '__TAURI_INTERNALS__', '__TAURI_EVENT_PLUGIN_INTERNALS__', 'ipc', 'browser', 'mitaiiDesktop', '__MITAII_HOST__', 'chrome'];
    const seen = await app.site(id, `[...${JSON.stringify(names)}.filter((n) => n in window), ...['ipc', 'mitaii'].filter((n) => window.webkit?.messageHandlers?.[n])]`);
    expect(seen.length === 0, `the page sees ${seen}`);
    for (const url of ['mitaii://localhost/start.html', 'mitaii://localhost/desktop/install.js', 'ipc://localhost/windows', 'file:///etc/passwd'])
      expect((await app.site(id, `fetch('${url}').then((r) => 'got ' + r.status, () => 'refused')`)) === 'refused', `${url} is closed`);
    // Neither a frame nor the page itself can become one of mitaii's pages or a file.
    await app.site(id, `(() => { for (const u of ['mitaii://localhost/start.html', 'file:///etc/passwd']) { const f = document.createElement('iframe'); f.src = u; f.className = 'try'; document.body.append(f); } setTimeout(() => { location.href = 'mitaii://localhost/options.html' }, 10); setTimeout(() => { location.href = 'file:///etc/passwd' }, 200); return 1; })()`);
    await sleep(1200);
    expect((await app.windows()).find((w) => w.id === id).url === `${site}/`, 'the page stayed where it was');
    expect(await app.site(id, `[...document.querySelectorAll('iframe.try')].every((f) => { try { return !f.contentDocument || !f.contentDocument.body?.textContent } catch { return false } })`), 'the frames are empty');
    // Not from a frame of the site either, and what the page changes is not what mitaii's scripts use.
    expect(await app.site(id, `!document.getElementById('f').contentWindow.webkit?.messageHandlers?.mitaii && !document.getElementById('f').contentWindow.browser`), 'nor does a frame');
    await app.site(id, `(JSON.parse = () => { throw new Error('mine') }, Promise.prototype.then.call, 1)`);
    expect((await app.site(id, `JSON.parse('1')`, 'mitaii')) === 1, 'the script world is its own');
  },
  async 'mitaii works there'() {
    expect((await app.site(id, `browser.storage.local.get('settings').then((s) => s.settings.targetLang)`, 'mitaii')) === 'de', 'the scripts read the settings');
    await until('the subtitle line', () => app.site(id, `${OVERLAY}.some((s) => s.textContent.includes('Fehler'))`, 'mitaii'), 30_000);
    const words = await until('words in the line', () => app.site(id, `${OVERLAY}.flatMap((s) => [...s.querySelectorAll('span')]).filter((e) => e.textContent.trim() === 'Fehler').map((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })[0] ?? 0`, 'mitaii'));
    const [x, y] = await app.ask('site-place', { window: id });
    await app.ask('move', { x: Math.round(x + words[0]) - 30, y: Math.round(y + words[1]) - 60 });
    await app.ask('move', { x: Math.round(x + words[0]), y: Math.round(y + words[1]) });
    await until('the word’s meaning', () => app.site(id, `${SHOWN}.some((s) => /\\bmistake\\b|\\berror\\b/.test(s))`, 'mitaii'));
    await sleep(600);
    app.shot('site-word');
  },
  async 'its subtitles page'() {
    const { id: tracks } = await app.run(main, `browser.windows.create({ url: browser.runtime.getURL('/subtitles.html?tab=${id}'), width: 460, height: 720 })`);
    await app.waitFor(tracks, `document.body.textContent.includes('Deutsch')`);
    await sleep(1000);
    app.shot('site-subtitles');
    expect(await app.run(tracks, `document.body.textContent.includes('Deutsch')`), 'the list stays');
    await app.tell(tracks, `browser.tabs.remove(${tracks})`);
    await until('it to close', async () => !(await app.windows()).some((w) => w.id === tracks));
  },
  async 'a new window from a click'() {
    const [x, y] = await app.ask('site-place', { window: id });
    await app.site(id, `(addEventListener('click', (e) => { window.clicked = e.target.outerHTML.slice(0, 80) + e.defaultPrevented }, true), 1)`);
    const at = await app.site(id, `(() => { const e = document.getElementById('new'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await app.ask('click', { x: Math.round(x + at[0]), y: Math.round(y + at[1]) });
    const second = await until('the second page', async () => (await app.windows()).find((w) => w.url === `${site}/second`), 6000).catch(async (e) => { app.shot('site-click'); throw new Error(e.message + ' clicked ' + (await app.site(id, 'window.clicked'))); });
    await app.run(main, `browser.tabs.remove(${second.id})`);
    await until('it to close', async () => !(await app.windows()).some((w) => w.id === second.id));
  },
  /** PLAT-07: what cannot play here opens where it does. */
  async 'a protected site'() {
    await app.run(main, `window.__TAURI_INTERNALS__.invoke('open_site', { text: 'netflix.com/watch/1' }).then(() => 1)`);
    await until('the browser', async () => (await app.ask('outside')).includes('https://netflix.com/watch/1'));
    expect((await app.windows()).filter((w) => w.site).length === 1, 'no window for it');
  },
  async 'a link from mitaii'() {
    // Any link but a video goes to the browser.
    await app.run(main, `browser.tabs.create({ url: 'https://example.org/' }).then(() => 1)`);
    await until('the browser', async () => (await app.ask('outside')).includes('https://example.org/'));
    expect((await app.windows()).filter((w) => w.site).length === 1, 'no window for it');
  },
  ...(arg('--youtube') && {
    async youtube() {
      await app.run(main, `browser.tabs.update(${id}, { url: 'https://www.youtube.com/watch?v=${arg('--youtube')}' }).then(() => 1)`);
      await until('YouTube', async () => (await app.windows()).find((w) => w.id === id)?.title.includes('YouTube'), 40_000);
      await app.run(main, `browser.storage.local.get('settings').then(({ settings }) => browser.storage.local.set({ settings: { ...settings, targetLang: '${arg('--lang') ?? 'zh'}' } }))`);
      const state = () => app.site(id, `(() => { const v = document.querySelector('video'); return { ready: document.readyState, at: v?.currentTime, w: v?.videoWidth, paused: v?.paused, err: v?.error?.message, player: document.querySelector('.ytp-error')?.textContent, title: document.title }; })()`).catch((e) => e.message);
      const line = () => app.site(id, `(() => { const s = ${OVERLAY}.find((s) => s.querySelector('.line')); return { line: s?.querySelector('.line')?.textContent, note: s?.textContent.replace(s.querySelector('style')?.textContent ?? '', '').slice(0, 200) }; })()`, 'mitaii').catch((e) => e.message);
      const said = [];
      for (let n = 0; n < 14; n++) {
        await sleep(4000);
        // In Europe YouTube asks about cookies first.
        const no = await app.site(id, `(() => { const b = [...document.querySelectorAll('button')].find((b) => /^Reject/.test(b.textContent.trim()) && b.getBoundingClientRect().width); b?.click(); return Boolean(b); })()`).catch(() => false);
        said.push({ n, no, ...(await state()), ...(await line()) });
        app.shot(`youtube-${n}`);
        if (said.at(-1).at > 3 && said.at(-1).line) break;
      }
      expect(said.at(-1).at > 3 && said.at(-1).line, `plays with a line: ${JSON.stringify(said.at(-1))}`);
      return said.at(-1).line;
    },
  }),
  async close() {
    await app.run(main, `(globalThis.gone = [], browser.tabs.onRemoved.addListener((t) => gone.push(t)), 1)`);
    await app.run(0, `(globalThis.gone = [], browser.tabs.onRemoved.addListener((t) => gone.push(t)), 1)`);
    await app.run(main, `browser.tabs.remove(${id})`);
    await until('the background to hear of it', () => app.run(0, `gone.includes(${id})`));
    expect(await app.run(main, `browser.tabs.sendMessage(${id}, 'x').then(() => false, () => true)`), 'nobody answers');
  },
});
if (failed) console.log(app.log().slice(-3000));
await app.stop();
server.close();
server.closeAllConnections();
fs.rmSync(home, { recursive: true, force: true });
on.stop();
process.exit(failed ? 1 : 0);
