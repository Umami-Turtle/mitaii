/**
 * PLAT-04 in the real app on a hidden display: it starts, the extension's background answers, pages
 * open in windows, what is stored is there after a restart, requests go through the native side and
 * not to private addresses, and only one runs at a time.
 *
 *   node packages/desktop/test/app.mjs [--only step,step]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { check, display, expect, OUT, sleep, start, until } from './harness.mjs';

const home = path.join(OUT, 'home-app');
fs.rmSync(home, { recursive: true, force: true });
const on = await display();
let app = await start({ home, on });
const served = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    served.push({ url: req.url, headers: req.headers, body });
    if (req.url === '/slow') return void res.writeHead(200).write('first');
    res.writeHead(200, { 'content-type': 'text/plain', 'x-any': 'yes' }).end(`${req.method} ${body}`);
  });
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const local = `http://127.0.0.1:${server.address().port}`;
let main;

const failed = await check('desktop app', {
  async start() {
    main = (await app.page('/start.html')).id;
    await app.waitFor(main, `document.querySelector('main[data-loaded]') && true`);
    // A first start opens the welcome page, as installing the extension does.
    const welcome = await app.page('/onboarding.html');
    await app.waitFor(welcome.id, `document.querySelector('h1')?.textContent`);
    app.shot('welcome');
    await app.tell(welcome.id, `browser.tabs.remove(${welcome.id})`);
    await until('the welcome page to close', async () => (await app.windows()).length === 1);
    app.shot('start-empty');
  },
  async background() {
    await app.run(main, `browser.runtime.sendMessage({ type: 'reviewCounts', lang: 'de' })`);
    const began = Date.now();
    const answer = await app.run(main, `browser.runtime.sendMessage({ type: 'analyze', lang: 'de', lines: ['Ich habe gestern einen Fehler gemacht.'] })`);
    expect(answer.ok && answer.value.lines[0].some((t) => t.itemKey?.includes('Fehler')), JSON.stringify(answer).slice(0, 300));
    return `a line analysed in ${Date.now() - began} ms, dictionary loaded`;
  },
  async storage() {
    await app.run(main, `(globalThis.heard = [], browser.storage.onChanged.addListener((c, a) => heard.push([a, c])), 1)`);
    await app.run(0, `browser.storage.local.set({ 'desktop-test': { n: 1 } })`);
    await app.waitFor(main, `heard.some(([a, c]) => a === 'local' && c['desktop-test']?.newValue.n === 1)`);
    await app.run(main, `browser.storage.session.set({ 'desktop-test-session': 1 })`);
  },
  async windows() {
    const id = await app.run(main, `browser.tabs.create({ url: '/reader.html' }).then((t) => t.id)`);
    await app.page('/reader.html');
    await app.waitFor(id, `document.querySelector('h1')?.textContent`);
    expect((await app.run(main, `browser.tabs.query({ url: browser.runtime.getURL('/reader.html') })`))[0].id === id, 'the reader is found by its address');
    // tabs.sendMessage reaches that window.
    await app.run(id, `(browser.runtime.onMessage.addListener((m) => (m === 'ping' ? Promise.resolve('pong ' + location.pathname) : undefined)), 1)`);
    expect((await app.run(main, `browser.tabs.sendMessage(${id}, 'ping')`)) === 'pong /reader.html', 'the reader answers');
    await app.run(main, `browser.tabs.remove(${id})`);
    await until('the reader to close', async () => !(await app.windows()).some((w) => w.id === id));
    await until('no answer from a closed window', () => app.run(main, `browser.tabs.sendMessage(${id}, 'ping').then(() => false, () => true)`));
  },
  async links() {
    await app.click(main, `document.querySelector('[data-place="dictionary"]')`);
    await until('the dictionary in the same window', async () => (await app.windows()).find((w) => w.id === main)?.url.includes('/dictionary.html'));
    await app.waitFor(main, `document.querySelector('h1')?.textContent`);
    app.shot('dictionary');
    await app.key('Alt+Home');
    await app.page('/start.html');
    await app.waitFor(main, `document.querySelector('main[data-loaded]') && true`);
    await app.run(main, `(document.body.insertAdjacentHTML('beforeend', '<a id=out target=_blank href="https://example.org/x">out</a> <a id=here href="https://example.org/y">here</a> <a id=file href="file:///etc/passwd">file</a>'), 1)`);
    for (const id of ['out', 'here', 'file']) await app.click(main, `document.getElementById('${id}')`);
    await until('links to go to the browser', async () => (await app.ask('outside')).length === 2);
    expect((await app.windows()).length === 1 && (await app.windows())[0].url.endsWith('/start.html'), 'the page stayed');
    return (await app.ask('outside')).join(' ');
  },
  async shortcut() {
    await app.key('Alt+Shift+R');
    const review = await app.page('/review.html');
    await app.waitFor(review.id, `document.querySelector('h1, h2')?.textContent`);
    app.shot('review');
    await app.run(main, `browser.tabs.remove(${review.id})`);
  },
  async network() {
    const refused = await app.run(main, `fetch('${local}/a').then(() => 'open', (e) => e.message)`);
    expect(/private network/.test(refused), `this computer is closed: ${refused}`);
    expect(served.length === 0, 'nothing was sent');
    // Permission needs a click, as in a browser. What the test runs counts as one for a few seconds.
    const without = `new Promise((r) => setTimeout(() => browser.permissions.request({ origins: ['http://127.0.0.1/*'] }).then(() => r('granted'), (e) => r(e.message)), 6500))`;
    expect(/user input/.test(await app.run(main, without)), 'no grant without a click');
    await app.run(main, `(document.body.insertAdjacentHTML('beforeend', '<button id=ask>ask</button>'), document.getElementById('ask').onclick = () => { globalThis.asked = browser.permissions.request({ origins: ['http://127.0.0.1/*'] }); }, 1)`);
    await app.click(main, `document.getElementById('ask')`);
    // Running something in the page counts as a click for WebKit, and takes the real one with it when it ends.
    await sleep(1500);
    expect((await app.waitFor(main, `globalThis.asked`)) === true, 'granted from a click');
    const answer = await app.run(main, `fetch('${local}/a', { method: 'POST', headers: { 'User-Agent': 'mitaii test', 'X-Key': 'é'.length ? 'k' : '' }, body: 'häß' }).then(async (r) => [r.status, r.url, r.headers.get('x-any'), await r.text()])`);
    expect(JSON.stringify(answer) === JSON.stringify([200, `${local}/a`, 'yes', 'POST häß']), JSON.stringify(answer));
    expect(served[0].headers['user-agent'] === 'mitaii test' && !served[0].headers.origin && !served[0].headers.cookie, JSON.stringify(served[0].headers));
    const stopped = await app.run(main, `(async () => { const c = new AbortController(); const p = fetch('${local}/slow', { signal: c.signal }); setTimeout(() => c.abort(), 300); return p.then((r) => r.text()).then(() => 'came', (e) => e.name); })()`);
    expect(stopped === 'AbortError', stopped);
    // The page itself cannot go around it.
    expect(await app.run(main, `new Promise((r) => { const s = document.createElement('script'); s.src = '${local}/s.js'; s.onload = () => r(false); s.onerror = () => r(true); document.head.append(s); })`), 'no foreign scripts');
    expect((await app.run(main, `(() => { try { return (0, eval)('1') } catch (e) { return 'refused' } })()`)) === 'refused', 'no eval in a page');
  },
  async player() {
    const media = path.join(OUT, 'media');
    fs.mkdirSync(media, { recursive: true });
    fs.writeFileSync(path.join(media, 'h264-aac.srt'), '1\n00:00:00,000 --> 00:00:04,000\nIch habe gestern einen Fehler gemacht.\n');
    const id = await app.run(main, `browser.tabs.create({ url: '/player.html' }).then((t) => t.id)`);
    await app.choose(id, `document.querySelector('input[type=file]')`, [path.join(media, 'h264-aac.mkv'), path.join(media, 'h264-aac.srt')]);
    await app.waitFor(id, `document.querySelector('video')?.videoWidth === 320`);
    await app.run(id, `(document.querySelector('video').loop = true, document.querySelector('video').muted = true, document.querySelector('video').play())`);
    await app.waitFor(id, `document.querySelector('video').currentTime > 0.5`);
    await app.waitFor(id, `[...document.querySelectorAll('*')].some((e) => e.shadowRoot?.querySelector('.line')?.textContent.includes('Fehler'))`);
    await sleep(500);
    app.shot('player');
    await app.run(main, `browser.tabs.remove(${id})`);
    return 'an MKV file with its subtitles';
  },
  async look() {
    // In German, light and dark.
    await app.run(main, `browser.storage.local.set({ interfaceLanguage: 'de' })`);
    await app.waitFor(main, `document.documentElement.lang === 'de' && document.body.textContent.includes('Auf einer Website ansehen')`);
    await sleep(800);
    app.shot('start-de');
    const dark = await start({ home: path.join(OUT, 'home-dark'), on, env: { GTK_THEME: 'Adwaita:dark' } });
    const page = await dark.page('/start.html');
    await dark.waitFor(page.id, `document.querySelector('main[data-loaded]') && matchMedia('(prefers-color-scheme: dark)').matches`);
    await sleep(800);
    dark.shot('start-dark');
    await dark.stop();
    await app.run(main, `browser.storage.local.set({ interfaceLanguage: 'en' })`);
  },
  async download() {
    await app.run(main, `(document.body.insertAdjacentHTML('beforeend', '<a id=save download="cards.csv">save</a>'), document.getElementById('save').href = URL.createObjectURL(new Blob(['a,b'])), 1)`);
    await app.click(main, `document.getElementById('save')`);
    const file = await until('the file', () => [path.join(home, 'Downloads/cards.csv'), path.join(home, 'cards.csv')].find((f) => fs.existsSync(f) && fs.statSync(f).size));
    expect(fs.readFileSync(file, 'utf8') === 'a,b', 'the file is whole');
    return path.relative(home, file);
  },
  async once() {
    // A second start hands over to the first and ends.
    const again = await start({ home, on, env: { DBUS_SESSION_BUS_ADDRESS: app.env.DBUS_SESSION_BUS_ADDRESS } }).then(
      async (second) => (await second.stop(), 'a second one started'),
      (error) => error.message,
    );
    expect(/ended with 0/.test(again), again);
    expect((await app.windows()).length === 1, 'still one window');
  },
  async restart() {
    await app.stop();
    app = await start({ home, on });
    main = (await app.page('/start.html')).id;
    await app.waitFor(main, `document.querySelector('main[data-loaded]') && true`);
    const kept = await app.run(main, `browser.storage.local.get('desktop-test').then((v) => v['desktop-test'])`);
    expect(kept?.n === 1, `kept: ${JSON.stringify(kept)}`);
    expect((await app.run(main, `browser.storage.session.get('desktop-test-session').then((v) => Object.keys(v).length)`)) === 0, 'session storage is new');
    expect((await app.run(main, `browser.permissions.contains({ origins: ['http://127.0.0.1/*'] })`)) === true, 'the grant is kept');
    expect(!(await app.windows()).some((w) => w.url.includes('onboarding')), 'the welcome page came once');
  },
  async quit() {
    await app.tell(main, `browser.tabs.remove(${main})`);
    const code = await Promise.race([app.ended, new Promise((r) => setTimeout(r, 8000, 'still running'))]);
    expect(code === 0, `closing the last window ends the app: ${code}`);
  },
});
if (failed) console.log(app.log().slice(-3000));
await app.stop();
server.close();
server.closeAllConnections();
on.stop();
process.exit(failed ? 1 : 0);
