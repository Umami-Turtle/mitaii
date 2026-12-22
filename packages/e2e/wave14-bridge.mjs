// Wave 14, W84 (PLAT-05, PLAT-07): the desktop app and the extension in a real browser, with the same words
// and cards through the browser's native messaging. Both run in a home folder made for the test: nothing
// is written beside the learner's own browsers.
//
// - off        the browser says plainly that the app does not answer, before it was switched on there;
// - together   switched on in the app, then chosen in the browser: the cards of both are in both;
// - news       a card made in the browser is in the open app soon after a round, one made in the app comes back;
// - alone      with the app closed the browser goes on syncing, and the app catches up when it starts;
// - stopped    switched off in the app, the browser's file is gone; each keeps its cards.
//
// Needs the desktop app: packages/desktop/README.md, "Building" (with `--features driver`).
// The browsers' own permission prompt cannot be clicked: this build has `nativeMessaging` from the start.
//
//   packages/e2e/slot.sh wave14-bridge <chromium|firefox> [--shots dir]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { display, start as startApp } from '../desktop/test/harness.mjs';
import { CLICK, setUp, sleep } from './lib/harness.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const browserName = process.argv[2];
const home = path.join(ROOT, 'target/tmp', `bridge-${browserName}`);
fs.rmSync(home, { recursive: true, force: true });
// The folders a browser of the learner's would have: they say which browsers there are.
for (const dir of ['.mozilla/firefox', 'config/chromium']) fs.mkdirSync(path.join(home, dir), { recursive: true });
// The browser is started with that home folder; its profile is the harness's own.
const wrapper = path.join(home, 'browser.sh');
const real = process.env[browserName.toUpperCase()] ?? browserName;
fs.writeFileSync(wrapper, `#!/bin/sh\nexport HOME='${home}' XDG_CONFIG_HOME='${home}/config' XDG_DATA_HOME='${home}/data' XDG_CACHE_HOME='${home}/cache'\nexec ${real} "$@"\n`, { mode: 0o755 });
process.env[browserName.toUpperCase()] = wrapper;

const h = await setUp('wave14-bridge.mjs', {
  env: { WXT_E2E_NATIVE: '1' },
  // Chromium looks for such programs in its data folder: here the usual one of that home.
  launch: browserName === 'chromium' ? { profile: path.join(home, 'config/chromium') } : {},
});
h.prefix = 'bridge';
const { b, site } = h;
const on = await display();
let app;

const page = 'options.html';
const TITLE = 'Sync with your other devices';
const SYNC = `section[aria-label="${TITLE}"]`;
const panelText = `document.querySelector('${SYNC}')?.innerText ?? ''`;
const CHOOSE = async ([label, option]) => {
  const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => f.querySelector('[data-slot="field-label"]')?.textContent.trim() === label);
  if (!field) throw new Error(`no field ${label}`);
  field.querySelector('[data-slot="select-trigger"]').click();
  let item;
  for (let i = 0; i < 20 && !item; i++) {
    await new Promise((r) => setTimeout(r, 100));
    item = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.trim().startsWith(option));
  }
  if (!item) throw new Error(`no option ${option}`);
  item.click();
  return 1;
};
const CARDS = async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    return await new Promise((res, rej) => { const r = db.transaction('cards').objectStore('cards').getAll(); r.onsuccess = () => res(r.result.map((c) => c.headword).sort()); r.onerror = () => rej(r.error); });
  } finally { db.close(); }
};
const card = (headword) => ({ type: 'mine', card: { lang: 'de', kind: 'word', itemKey: `${headword}|noun`, headword, gloss: `${headword} (meaning)`, scene: { sentence: `Das ist mein ${headword}.`, marks: [[13, 13 + headword.length]], source: { site: 'web', id: 'plain', title: 'Test', url: `${site.origin}/plain.html`, startMs: 0, endMs: 4000 } } } });

const inBrowser = {
  cards: () => h.inExtension(CARDS),
  mine: (word) => h.message(card(word)),
  sync: () => h.message({ type: 'datasync:now' }),
  text: () => h.evaluate(page, (s) => document.querySelector(s)?.innerText ?? '', SYNC),
  click: (text) => h.until(() => h.evaluate(page, CLICK, [text, SYNC]), `could not press ${text}`, 15),
};
let main;
const inApp = {
  cards: () => app.run(main, `(${CARDS})()`),
  mine: (word) => app.run(main, `browser.runtime.sendMessage(${JSON.stringify(card(word))})`),
  sync: () => app.run(main, `browser.runtime.sendMessage({ type: 'datasync:now' })`),
  text: () => app.run(main, panelText),
  // A real click: the app opens itself to the browsers only from one.
  click: (text) => app.click(main, `[...document.querySelectorAll('${SYNC} button')].find((b) => b.textContent.trim() === '${text}')`),
};
const says = (side, pattern, what, seconds = 40) => h.until(async () => { const text = await side.text(); return pattern.test(text) ? text : { error: text }; }, what, seconds);
const have = (side, words, what) => h.until(async () => { const now = await side.cards(); return JSON.stringify(now) === JSON.stringify(words) ? now : { error: JSON.stringify(now) }; }, what, 50);

async function openApp() {
  app = await startApp({ home: path.join(home), on, env: { XDG_CONFIG_HOME: path.join(home, 'config'), MITAII_CHROMIUM_IDS: chromiumId } });
  main = (await app.page('/start.html')).id;
  await app.waitFor(main, `document.querySelector('main[data-loaded]') && true`);
  for (const w of await app.windows()) if (w.id !== main) await app.tell(w.id, `browser.tabs.remove(${w.id})`);
}
async function settingsInApp() {
  await app.run(main, `(location.href = '/options.html#data', 1)`).catch(() => {});
  await app.waitFor(main, `${panelText}.length > 0`);
}

let chromiumId = '';
const manifest = path.join(home, browserName === 'firefox' ? '.mozilla/native-messaging-hosts' : 'config/chromium/NativeMessagingHosts', 'io.github.umami_turtle.mitaii.json');
try {
  const origin = await h.extensionOrigin();
  if (browserName === 'chromium') chromiumId = new URL(origin).host;
  await h.closeWelcome();
  await openApp();
  await inBrowser.mine('Hund');
  await inApp.mine('Katze');

  await h.open(`${origin}/options.html#data`);
  await inBrowser.click('Set up sync');
  await h.evaluate(page, CHOOSE, ['Where the copy is kept', 'The mitaii app on this computer']);
  await h.shot(page, 'choose');
  await inBrowser.click('Connect');
  await says(inBrowser, /did not answer/, 'the browser does not say that the app is not there', 20);
  await h.shot(page, 'off');
  assert.ok(!fs.existsSync(manifest), 'the browser was told of the app before the learner switched it on');
  h.say('off', 'the browser says the app does not answer');

  await settingsInApp();
  await inApp.click('Set up sync');
  await says(inApp, /mitaii in the browser/, 'the app does not offer the browser first', 10);
  await sleep(300);
  app.shot('bridge-choose');
  await inApp.click('Connect');
  await says(inApp, /Connected\./, 'the app did not connect', 20);
  const about = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  assert.ok(fs.existsSync(about.path), about.path);
  await inApp.click('Start syncing');
  await says(inApp, /Last synced/, 'the app’s first round did not end');
  await inBrowser.click('Connect');
  await says(inBrowser, /Connected\./, 'the browser did not connect', 30);
  await inBrowser.click('Start syncing');
  await says(inBrowser, /Last synced/, 'the browser’s first round did not end');
  await have(inBrowser, ['Hund', 'Katze'], 'the browser does not have the app’s card');
  await have(inApp, ['Hund', 'Katze'], 'the app does not have the browser’s card');
  await says(inApp, /app on[\s\S]*this app|this app/, 'the devices are not listed', 20);
  await h.shot(page, 'together');
  app.shot('bridge-together');
  h.say('together', 'the cards of both are in both');

  await inBrowser.mine('Maus');
  await inBrowser.sync();
  await have(inApp, ['Hund', 'Katze', 'Maus'], 'the open app did not notice');
  await inApp.mine('Vogel');
  await inApp.sync();
  await inBrowser.sync();
  await have(inBrowser, ['Hund', 'Katze', 'Maus', 'Vogel'], 'the browser did not get the app’s new card');
  h.say('news', 'both ways, the open app by itself');

  await app.stop();
  await inBrowser.mine('Fisch');
  await inBrowser.sync();
  const view = await h.message({ type: 'datasync:view' });
  assert.ok(!view.status.error, JSON.stringify(view.status));
  assert.deepEqual(await inBrowser.cards(), ['Fisch', 'Hund', 'Katze', 'Maus', 'Vogel']);
  await openApp();
  await have(inApp, ['Fisch', 'Hund', 'Katze', 'Maus', 'Vogel'], 'the app did not catch up by itself after its start');
  h.say('alone', 'the browser goes on without the app');

  // What the program answers is what the sync wrote, byte for byte, also for a file of several pieces.
  const big = Buffer.alloc(1_400_000, 'mitaii');
  const folder = fs.readdirSync(path.join(home, 'data')).map((d) => path.join(home, 'data', d, 'browser/mitaii-sync')).find((d) => fs.existsSync(d));
  fs.mkdirSync(path.join(folder, 'media/zz'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'media/zz/big'), big);
  const read = await h.inExtension(async () => {
    const port = (globalThis.browser ?? chrome).runtime.connectNative('io.github.umami_turtle.mitaii');
    let from = 0;
    let text = '';
    try {
      for (let id = 1; ; id++) {
        const answer = await new Promise((done, fail) => { const l = (m) => (port.onMessage.removeListener(l), done(m)); port.onMessage.addListener(l); port.onDisconnect.addListener(() => fail(new Error('gone'))); port.postMessage({ id, op: 'get', name: 'media/zz/big', from }); });
        const piece = atob(answer.ok.bytes);
        text += piece;
        from += piece.length;
        if (from >= answer.ok.size) break;
      }
    } finally { port.disconnect(); }
    const hash = await crypto.subtle.digest('SHA-256', Uint8Array.from(text, (c) => c.charCodeAt(0)));
    return [...new Uint8Array(hash)].map((v) => v.toString(16).padStart(2, '0')).join('');
  });
  assert.equal(read, createHash('sha256').update(big).digest('hex'));
  h.say('large files', '1.4 MB in pieces');

  await settingsInApp();
  await inApp.click('Stop syncing here');
  await h.until(() => Promise.resolve(!fs.existsSync(manifest)), 'the browsers are still told of the app', 15);
  await inBrowser.sync();
  await h.open(`${origin}/options.html#data`);
  await says(inBrowser, /did not answer/, 'the browser does not say that the app is switched off', 20);
  assert.equal((await inBrowser.cards()).length, 5);
  assert.equal((await inApp.cards()).length, 5);
  await h.shot(page, 'stopped');
  h.say('stopped', 'each keeps its cards');
} catch (error) {
  app?.shot('bridge-fail');
  console.log(app?.log().slice(-1500));
  await h.fail?.(error, page);
  console.error(error);
  process.exitCode = 1;
}
await app?.stop();
on.stop();
await b.close?.();
site.close?.();
console.log(process.exitCode ? 'FAILED' : 'passed');
process.exit();
