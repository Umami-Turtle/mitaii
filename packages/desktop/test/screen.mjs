/**
 * OCR-06, OCR-07: reading the screen. The desktop's portal is the test's own (test/portal.py), and gives
 * a drawn picture instead of the learner's screen. The reader's files (23 MB) are downloaded once into
 * the test's own data folder, which is kept.
 *
 *   node packages/desktop/test/screen.mjs [--only step]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, display, expect, mine, OUT, session, sleep, start, until } from './harness.mjs';

const home = path.join(OUT, 'home-screen');
const on = await display();
const current = path.join(OUT, 'screen-now.png');
const show = (lang) => fs.copyFileSync(fileURLToPath(new URL(`./screen-${lang}.png`, import.meta.url)), current);
show('de');
const bus = await session({ home, portal: ['--picture', current] });
const env = { DBUS_SESSION_BUS_ADDRESS: bus.address };
const app = await start({ home, on, env });
const main = (await app.page('/start.html')).id;
await app.waitFor(main, `document.querySelector('main[data-loaded]') && true`);
for (const w of await app.windows()) if (w.id !== main) await app.tell(w.id, `browser.tabs.remove(${w.id})`);
const learn = (lang) => app.run(main, `browser.storage.local.get('settings').then(({ settings }) => browser.storage.local.set({ settings: { ...settings, targetLang: '${lang}', nativeLang: 'en' } }))`);
await learn('de');
const command = (...args) => start({ home, on, env, args }).then(async (second) => (await second.stop(), 'a second one started'), (error) => error.message);
const texts = (id) => app.run(id, `[...document.querySelectorAll('.block')].map((b) => b.textContent)`);
const popup = `[...document.querySelectorAll('[data-mitaii=lookup]')].map((e) => e.shadowRoot.querySelector('.popup')?.textContent ?? '').join(' ')`;
const idle = (id) => app.waitFor(id, `!document.querySelector('.bar[data-busy]') && document.querySelector('.bar') && true`, 60_000);
/** Reads the screen with the pointer at a place, and says how long the text took from the key. */
async function open(x, y) {
  await app.ask('move', { x, y });
  const from = Date.now();
  await command('--read-screen');
  const { id } = await app.page('/screen.html');
  if (await app.waitFor(id, `document.querySelector('.bar')?.dataset.reader`) === 'download') {
    app.shot('screen-download');
    await app.click(id, `[...document.querySelectorAll('.bar button')].find((b) => b.textContent === 'Download')`);
    await app.waitFor(id, `[...document.querySelectorAll('.bar button')].some((b) => b.textContent === 'Read everything')`, 300_000);
  }
  await app.waitFor(id, `document.querySelector('.block') && true`, 20_000);
  return { id, ms: Date.now() - from };
}
const over = async (id, line, word) => {
  const at = await app.run(id, `(() => { for (const s of document.querySelectorAll('.block span')) { const i = s.textContent.indexOf('${word}'); if (i < 0 || !s.textContent.includes('${line}')) continue; const r = document.createRange(); r.setStart(s.firstChild, i); r.setEnd(s.firstChild, i + ${word.length}); const b = r.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; } })()`);
  await app.point(id, [at[0] + 4, at[1] - 40]);
  await app.point(id, at);
  return at;
};
const closed = (id) => until('the window to close', async () => !(await app.windows()).some((w) => w.id === id));

const failed = await check('reading the screen', {
  async pointer() {
    const { id, ms } = await open(500, 740);
    const [x, y, h] = await app.ask('place', { window: `page-${id}` });
    expect(x === 0 && y === 0 && h >= 900, `over the whole screen: ${x},${y} ${h}`);
    const found = (await texts(id)).join(' | ');
    expect(found.includes('Der alte Mann öffnete langsam die Tür.') && found.includes('Draußen war es dunkel und still.'), found);
    expect(!found.includes('Schlüssel'), 'only near the pointer');
    const at = await over(id, 'Draußen', 'dunkel');
    expect(Math.abs(at[1] - 750) < 14, `the word is where it is drawn: ${at}`);
    await app.waitFor(id, `/dark/.test(${popup})`);
    await sleep(500);
    app.shot('screen-word');
    const copies = [...bus.said().matchAll(/picture (\S+)/g)].map((m) => m[1]);
    expect(copies.length && copies.every((f) => !fs.existsSync(f)), 'the picture file is gone');
    await app.key('Escape');
    await app.waitFor(id, `!document.querySelector('[data-mitaii=lookup]').shadowRoot.querySelector('.popup.open') && true`);
    expect((await app.windows()).some((w) => w.id === id), 'the first Escape only closes the word');
    await app.key('Escape');
    await closed(id);
    return `${ms} ms from the key to the text`;
  },
  async frame() {
    const { id } = await open(500, 740);
    await app.ask('drag', { from: [95, 115], to: [635, 235] });
    await app.waitFor(id, `[...document.querySelectorAll('.block')].some((b) => b.textContent.includes('Küche'))`, 60_000);
    await idle(id);
    const found = (await texts(id)).join(' | ');
    expect(found.includes('Hast du gestern den Schlüssel gefunden?') && found.includes('Vielleicht liegt er noch'), found);
    expect(!found.includes('Morgen') && found.includes('Der alte Mann'), `the frame only, and what was there stays: ${found}`);
    await app.ask('click', { x: 800, y: 500 });
    await idle(id);
    await app.key('Enter');
    const from = Date.now();
    await app.waitFor(id, `[...document.querySelectorAll('.block')].some((b) => b.textContent.includes('Morgen'))`, 60_000);
    const all = (await texts(id)).join(' | ');
    expect(all.includes('Morgen fangen wir früher an.'), all);
    app.shot('screen-all');
    await command('--read-screen');
    await closed(id);
    return `everything in ${Date.now() - from} ms`;
  },
  async japanese() {
    show('ja');
    await learn('ja');
    const { id, ms } = await open(400, 740);
    const found = (await texts(id)).join(' | ');
    expect(found.includes('先生に会いました') && found.includes('食べませんか'), found);
    await over(id, '昨日', '先生');
    await app.waitFor(id, `/teacher/.test(${popup})`);
    await sleep(400);
    app.shot('screen-ja');
    await app.run(main, `browser.tabs.remove(${id})`);
    await closed(id);
    return `${ms} ms`;
  },
  /** OCR-10: a copied picture on the manga page. */
  async copied() {
    await learn('de');
    await app.run(main, `(location.href = '/manga.html', 1)`).catch(() => {});
    await app.waitFor(main, `location.pathname === '/manga.html' && document.querySelector('h1') && true`);
    await sleep(800);
    await app.ask('copy-picture', { file: fileURLToPath(new URL('./screen-de.png', import.meta.url)) });
    await app.click(main, `document.querySelector('h1')`);
    await app.key('Ctrl+v');
    // Read by itself after the paste; then the words can be pointed at.
    const from = Date.now();
    const word = `[...document.querySelectorAll('.mblock .w')].find((w) => w.textContent === 'Schlüssel')`;
    await app.waitFor(main, `${word} && true`, 60_000);
    const ms = Date.now() - from;
    const at = await app.run(main, `(() => { const r = ${word}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await app.point(main, [at[0], at[1] + 90]);
    await app.point(main, at);
    await app.waitFor(main, `/key/.test([...document.querySelectorAll('*')].filter((e) => e.shadowRoot).map((e) => e.shadowRoot.querySelector('.popup')?.textContent ?? '').join(' '))`);
    app.shot('screen-copied');
    return `read in ${ms} ms`;
  },
  /** OCR-10: a picture dragged from another program's window onto the manga page. */
  async dropped() {
    await learn('de');
    await app.run(main, `(location.href = '/manga.html', 1)`).catch(() => {});
    await app.waitFor(main, `location.pathname === '/manga.html' && document.querySelector('h1') && true`);
    await sleep(800);
    // The test's data is kept, and a file that is there already is not added again.
    const file = path.join(OUT, `dropped-${Date.now()}.png`);
    fs.copyFileSync(fileURLToPath(new URL('./screen-ja.png', import.meta.url)), file);
    const other = mine(spawn('python3', [fileURLToPath(new URL('./drop.py', import.meta.url)), '1200', '20', file], { env: { ...process.env, DISPLAY: on.name, GDK_BACKEND: 'x11', DBUS_SESSION_BUS_ADDRESS: bus.address }, stdio: ['ignore', 'pipe', 'ignore'] }));
    let said = '';
    other.stdout.on('data', (d) => (said += d));
    await until('the file to drag', () => said.includes('ready'));
    await sleep(300);
    await app.ask('drag', { from: [1230, 50], to: [600, 450] });
    await until('the drop', () => said.includes('dropped'));
    const name = path.basename(file);
    await app.waitFor(main, `document.body.textContent.includes('${name}')`).finally(() => app.shot('screen-dropped'));
    other.kill();
    fs.rmSync(file);
  },
  async refused() {
    bus.tell('refuse');
    await sleep(200);
    await command('--read-screen');
    await sleep(1200);
    expect(!(await app.windows()).some((w) => w.url.includes('screen')), 'no is an answer');
    bus.tell('allow');
  },
});
if (failed) app.shot('screen-fail');
if (failed) console.log(app.log().slice(-2500), bus.said());
await app.stop();
bus.stop();
on.stop();
process.exit(failed ? 1 : 0);
