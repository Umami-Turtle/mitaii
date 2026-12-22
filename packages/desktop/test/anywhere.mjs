/**
 * DICT-15: looking up what is selected in another program, by the desktop's global key (a portal of the
 * test's own, on a bus of its own) and by the command a learner binds. Nothing of the learner's desktop
 * is touched.
 *
 *   node packages/desktop/test/anywhere.mjs [--only step]
 */
import fs from 'node:fs';
import path from 'node:path';
import { check, display, expect, OUT, session, sleep, start, until } from './harness.mjs';

const home = path.join(OUT, 'home-anywhere');
fs.rmSync(home, { recursive: true, force: true });
const on = await display();
const bus = await session({ home });
/** Waits for a page to show something; says what it shows when it does not. */
const shows = (id, what) => app.waitFor(id, `${what}.test(${shown})`, 12_000).catch(async (e) => { app.shot('anywhere-fail'); throw new Error(`${what}: ${await app.run(id, shown)}`); });
const env = { DBUS_SESSION_BUS_ADDRESS: bus.address };
let app = await start({ home, on, env });
let main = (await app.page('/start.html')).id;
await app.waitFor(main, `document.querySelector('main[data-loaded]') && true`);
for (const w of await app.windows()) if (w.id !== main) await app.tell(w.id, `browser.tabs.remove(${w.id})`);
await app.run(main, `browser.storage.local.get('settings').then(({ settings }) => browser.storage.local.set({ settings: { ...settings, targetLang: 'de', nativeLang: 'en' } }))`);
/** What a page shows, the popup's shadow root too, without styles. */
const shown = `(() => { const c = document.createElement('div'); c.append(document.body.cloneNode(true)); for (const e of document.querySelectorAll('*')) if (e.shadowRoot) c.append(...[...e.shadowRoot.childNodes].map((n) => n.cloneNode(true))); c.querySelectorAll('style').forEach((s) => s.remove()); const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); const all = []; while (w.nextNode()) all.push(w.currentNode.data.trim()); return all.filter(Boolean).join(' '); })()`;
const command = (...args) => start({ home, on, env, args }).then(async (second) => (await second.stop(), 'a second one started'), (error) => error.message);
let window;

const failed = await check('in other programs', {
  async word() {
    await app.ask('select', { text: 'Fehler', primary: true });
    await app.ask('select', { text: 'kopiert' });
    await app.ask('move', { x: 700, y: 200 });
    expect(/ended with 0/.test(await command('--lookup')), 'the second start hands over');
    window = (await app.page('/lookup.html')).id;
    await shows(window, '/\\bmistake\\b|\\berror\\b/');
    await sleep(1500);
    app.shot('lookup-word');
    const [x, y] = await app.ask('place', { window: `page-${window}` });
    expect(Math.abs(x - 712) < 40 && Math.abs(y - 218) < 60, `beside the pointer: ${x}, ${y}`);
  },
  async sentence() {
    await app.ask('select', { text: 'Ich habe gestern einen Fehler gemacht.', primary: true });
    await command('--lookup');
    await app.waitFor(window, `document.querySelector('.found-text')?.textContent.includes('gestern')`);
    expect((await app.windows()).filter((w) => w.url.includes('lookup')).length === 1, 'in the same window');
    const at = await app.run(window, `(() => { const n = document.querySelector('.found-text').firstChild; const r = document.createRange(); r.setStart(n, 24); r.setEnd(n, 29); const b = r.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
    await app.point(window, [at[0] - 20, at[1] + 60]);
    await app.point(window, at);
    await shows(window, '/\\bmistake\\b|\\berror\\b/');
    await sleep(500);
    app.shot('lookup-sentence');
  },
  async given() {
    await command('--lookup', 'das', 'Haus');
    await app.waitFor(window, `document.querySelector('.found-text')?.textContent === 'das Haus'`);
    await app.ask('select', { text: ' ', primary: true });
    await app.ask('select', { text: 'Baum' });
    await command('--lookup');
    await shows(window, '/\\btree\\b/');
    return 'the clipboard, where nothing is selected';
  },
  async clipboard() {
    await app.ask('select', { text: 'Hund' });
    await sleep(700);
    expect(!(await app.run(window, `/\\bdog\\b/.test(${shown})`)), 'copied text is not read');
    await app.click(window, `document.querySelector('.follow [data-slot=switch]')`);
    await app.waitFor(window, `document.querySelector('.follow [data-slot=switch]').getAttribute('aria-checked') === 'true'`);
    await app.ask('select', { text: 'Katze' });
    await shows(window, '/\\bcat\\b/');
    await app.key('Escape');
    await until('the window to close', async () => !(await app.windows()).some((w) => w.id === window));
    // Open again: the switch is off, and so is the watching.
    await command('--lookup', 'Haus');
    window = (await app.page('/lookup.html')).id;
    await shows(window, '/\\bhouse\\b/');
    await app.ask('select', { text: 'Vogel' });
    await sleep(700);
    expect(!(await app.run(window, `/\\bbird\\b/.test(${shown})`)), 'closing ends it');
    await app.run(main, `browser.tabs.remove(${window})`);
  },
  async key() {
    await app.ask('menu', { item: 'page:anywhere.html' });
    await app.waitFor(main, `document.querySelector('.anywhere h1')?.textContent`);
    const flip = async () => app.click(main, `document.querySelector('.anywhere [data-slot=switch]')`);
    const is = (v) => app.waitFor(main, `document.querySelector('.anywhere [data-slot=switch]').getAttribute('aria-checked') === '${v}'`);
    bus.tell('refuse');
    await sleep(200);
    await flip();
    await sleep(600);
    await is(false);
    expect(!(await app.run(main, `Boolean(document.querySelector('[role=alert]'))`)), 'no is an answer');
    bus.tell('allow');
    await sleep(200);
    await flip();
    await is(true);
    await app.waitFor(main, `document.querySelector('[role=status]')?.textContent.includes('Super+SHIFT+d')`);
    await sleep(400);
    app.shot('anywhere');
    await app.ask('select', { text: 'Baum', primary: true });
    bus.tell('press lookup');
    window = (await app.page('/lookup.html')).id;
    await shows(window, '/\\btree\\b/');
  },
  async stays() {
    for (const w of await app.windows()) await app.run(0, `browser.tabs.remove(${w.id})`);
    await sleep(800);
    expect((await app.windows()).length === 0, 'no window');
    await app.ask('select', { text: 'Hund', primary: true });
    bus.tell('press lookup');
    window = (await app.page('/lookup.html')).id;
    await shows(window, '/\\bdog\\b/');
    await app.stop();
    app = await start({ home, on, env, args: ['--lookup', 'Haus'] });
    window = (await app.page('/lookup.html')).id;
    await shows(window, '/\\bhouse\\b/');
    expect((await app.windows()).length === 1, 'only the small window');
    await until('the key again', () => (bus.said().match(/bound/g) ?? []).length === 2);
    await app.run(0, `browser.tabs.create({ url: '/anywhere.html' }).then(() => 1)`);
    main = (await app.page('/anywhere.html')).id;
    await app.click(main, `document.querySelector('.anywhere [data-slot=switch]')`);
    await until('the key to be given back', () => bus.said().includes('closed'));
  },
});
if (failed) console.log(app.log().slice(-2500), bus.said());
await app.stop();
bus.stop();
on.stop();
process.exit(failed ? 1 : 0);
