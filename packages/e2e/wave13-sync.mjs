// Wave 13, W74: sync, profiles, Anki and problem reports, through the settings page in a real browser.
//
// - webdav     DATA-04, 05, 08, 11: sync set up against a strict WebDAV server on this computer (lib/webdav.mjs),
//              encrypted; nothing readable on the server; a round cut short, then finished;
// - profiles   DATA-12: a second person starts empty, and joins the same place as a second device: the wrong
//              passphrase is refused, the right one brings everything, both write and end up the same; then
//              switching back, and deleting the second person;
// - hold       a restored backup stops the sync until the learner says which data counts;
// - server     DATA-03: the same through mitaii's own server (`cargo build -p mitaii-sync`), started here;
// - folder     DATA-04 (Chromium): a folder. The browser's folder picker cannot be clicked from here, so it
//              answers with the extension's private folder: the same kind of handle;
// - anki       MINE-29, ONB-10: AnkiConnect on another port, and cards kept in step both ways, against a fake one;
// - problems   ENG-09: the report holds the error's kind and place and not its message.
//
//   packages/e2e/slot.sh wave13-sync <chromium|firefox> [--shots dir] [--only step,step]
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLICK, setUp, sleep } from './lib/harness.mjs';
import { startWebdav } from './lib/webdav.mjs';

const TARGET = fileURLToPath(new URL('../../target/', import.meta.url));
const BINARY = `${TARGET}debug/mitaii-sync`;
const h = await setUp('wave13-sync.mjs');
h.prefix = 'sync';
const { b, site } = h;
const base = Number(process.env.E2E_SITE_PORT ?? 8765) + 100;
const PASS = 'three small words';

// ------------------------------------------------------------------ page-side helpers

/** Types into the field labelled `label` (its start is enough). */
const TYPE = ([label, value, scope = 'body']) => {
  const field = [...document.querySelectorAll(`${scope} [data-slot="field"]`)].find((f) => f.querySelector('[data-slot="field-label"]')?.textContent.trim().startsWith(label));
  const input = field?.querySelector('input');
  if (!input) throw new Error(`no field ${label}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input.value;
};
const CHOOSE = async ([label, option]) => {
  const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => f.querySelector('[data-slot="field-label"]')?.textContent.trim() === label);
  if (!field) throw new Error(`no field ${label}`);
  const trigger = field.querySelector('[data-slot="select-trigger"]');
  trigger.click();
  let item;
  for (let i = 0; i < 20 && !item; i++) {
    await new Promise((r) => setTimeout(r, 100));
    item = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.trim().startsWith(option));
  }
  if (!item) throw new Error(`no option ${option} in ${label}`);
  item.click();
  await new Promise((r) => setTimeout(r, 200));
  return trigger.textContent;
};
const TOGGLE = (label) => {
  const field = [...document.querySelectorAll('.setting-row')].find((f) => f.querySelector('[data-slot="field-label"]')?.textContent.trim() === label);
  const sw = field?.querySelector('[role="switch"]');
  if (!sw) throw new Error(`no switch ${label}`);
  sw.click();
  return 1;
};
const PANEL = (title) => {
  const panel = [...document.querySelectorAll('.data-panel')].find((p) => p.getAttribute('aria-label') === title);
  if (!panel) return null;
  if (!window.__scrolled) { panel.scrollIntoView({ block: 'start' }); window.__scrolled = 1; }
  return panel.innerText;
};
const SYNC = 'section[aria-label="Sync with your other devices"]';
const PEOPLE = 'section[aria-label="People on this computer"]';

const page = 'options.html';
const panel = () => h.evaluate(page, PANEL, 'Sync with your other devices');
const click = (text, scope = 'body', on = page) => h.until(() => h.evaluate(on, CLICK, [text, scope]), `could not press ${text}`, 15);
const says = (pattern, what, seconds = 40) => h.until(async () => { const text = await panel(); return pattern.test(text ?? '') ? text : { error: text }; }, what, seconds);
const type = (label, value, scope, on = page) => h.until(() => h.evaluate(on, TYPE, [label, value, scope]), `could not type ${label}`, 15);
/** The driver's own tab, away from mitaii's pages: they close when it restarts. */
const away = () => h.open(`${site.origin}/plain.html`);
const openData = async () => {
  await away();
  await h.open(`${h.origin}/options.html#data`);
  await h.until(panel, 'no sync panel', 20);
};
const cards = () => h.inExtension(async () => {
  const api = globalThis.browser ?? chrome;
  const { profiles } = await api.storage.local.get('profiles');
  const name = `mitaii${profiles?.active ? `@${profiles.active}` : ''}`;
  if (!(await indexedDB.databases()).some((d) => d.name === name)) return { name, cards: [], reviews: 0, media: 0 };
  const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = (store) => new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const list = await all('cards');
    return { name, cards: list.map((c) => c.headword).sort(), notes: Object.fromEntries(list.map((c) => [c.headword, c.notes ?? ''])), anki: Object.fromEntries(list.map((c) => [c.headword, c.anki ?? null])), ids: Object.fromEntries(list.map((c) => [c.headword, c.id])), reviews: (await all('reviews')).length, media: (await all('media')).length };
  } finally { db.close(); }
});
const FRAME = `data:image/jpeg;base64,${Buffer.from(`${'Geheimbild '.repeat(400)}`).toString('base64')}`;
const mine = (headword, frame) => h.message({ type: 'mine', card: { lang: 'de', kind: 'word', itemKey: `${headword}|noun`, headword, gloss: `${headword} (meaning)`, ...(frame && { frame }), scene: { sentence: `Das ist mein ${headword}.`, marks: [[13, 13 + headword.length]], source: { site: 'web', id: 'plain', title: 'Geheimfilm', url: `${site.origin}/plain.html`, startMs: 0, endMs: 4000 } } } });
const answer = async (headword, rating = 'good') => h.message({ type: 'reviews:answer', id: (await cards()).ids[headword], rating });
const syncNow = async () => {
  await h.message({ type: 'datasync:now' });
  return h.message({ type: 'datasync:view' });
};
/** The extension has restarted: its pages are new ones. */
const restarted = async (part) => {
  await h.until(async () => (await b.tabs()).some((u) => u.startsWith(h.origin) && u.includes(part)) || { error: (await b.tabs()).join(' ') }, `mitaii did not come back with ${part}`, 40);
  await h.until(() => h.message({ type: 'datasync:view' }), 'the background did not answer after the restart', 30);
};

/** Fills in the set-up with a passphrase, or for a place that has data already. */
async function setUpSync({ kind, url, user, secret, name, encrypt, passphrase }) {
  await openData();
  await click('Set up sync', SYNC);
  if (kind) await h.evaluate(page, CHOOSE, ['Where the copy is kept', kind]);
  if (url) await type('Address', url, SYNC);
  if (user) await type('User name', user, SYNC);
  if (secret) await type(user ? 'Password' : 'Token', secret, SYNC);
  await click('^(Connect|Choose a folder…)$', SYNC);
  await says(/Connected\./, 'did not connect', 20);
  await type('Name of this browser', name, SYNC);
  if (encrypt) await h.evaluate(page, TOGGLE, 'Encrypt the copy with a passphrase');
  if (passphrase) {
    await type('Passphrase', passphrase, SYNC);
    if (encrypt) await type('The passphrase once more', passphrase, SYNC);
  }
}

const dav = await startWebdav({ port: base });
let server;
let anki;
const until = async (words) => h.until(async () => { const now = await cards(); return JSON.stringify(now.cards) === JSON.stringify(words) ? now : { error: JSON.stringify(now) }; }, `the cards are not ${words}`, 40);

try {
  await h.extensionOrigin();
  await h.closeWelcome();
  // Switching people restarts mitaii. Chromium then loads this unpacked copy as one added by hand, which it
  // allows only in developer mode (a copy from the store is not concerned).
  if (b.name === 'chromium') {
    await b.goto('chrome://extensions');
    await h.until(() => h.evaluate('chrome://extensions', async () => { await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }); return 1; }), 'developer mode could not be turned on', 10);
  }

  // ---------------------------------------------------------------- WebDAV, encrypted
  if (h.wants('webdav') || h.wants('profiles') || h.wants('hold')) {
    await mine('Hund', FRAME);
    await mine('Katze');
    await answer('Hund');
    await setUpSync({ kind: 'WebDAV', url: dav.url, user: dav.user, secret: 'wrong', name: '' }).then(() => assert.fail('a wrong password connected'), () => {});
    await says(/refused the name, password or token/, 'a wrong password is not said', 5);
    await h.shot(page, 'webdav-refused');
    await setUpSync({ kind: 'WebDAV', url: dav.url, user: dav.user, secret: dav.password, name: 'Laptop', encrypt: true, passphrase: 'short' });
    await click('Start syncing', SYNC);
    await says(/At least \d+ characters/, 'a short passphrase is taken', 5);
    await type('Passphrase', PASS, SYNC);
    await type('The passphrase once more', PASS, SYNC);
    await h.shot(page, 'webdav-encrypt');
    await click('Start syncing', SYNC);
    await says(/encrypted\)\. Last synced/, 'the first round did not end');
    await h.shot(page, 'webdav-synced');
    const there = [...dav.files];
    assert.ok(there.some(([n]) => n.includes('/ops/')) && there.some(([n]) => n.includes('/media/')), `files: ${there.map(([n]) => n)}`);
    for (const [name, bytes] of there) for (const secret of ['Hund', 'Geheim', 'Laptop', PASS, dav.password]) assert.ok(!bytes.includes(Buffer.from(secret)) && !name.includes(secret), `${secret} can be read in ${name}`);
    const backups = await h.inExtension(async () => { const db = await new Promise((res) => { const r = indexedDB.open('mitaii-backups'); r.onsuccess = () => res(r.result); }); const store = [...db.objectStoreNames]; const rows = await Promise.all(store.map((s) => new Promise((res) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result.map((x) => x.reason)); }))); db.close(); return rows.flat(); });
    assert.ok(backups.includes('before-sync'), `backups: ${backups}`);
    h.say('sync set up over WebDAV, encrypted', `${there.length} files, nothing readable in them, a backup taken first`);

    // Cut short at each of the first requests, then finished.
    await mine('Maus');
    for (const n of [0, 1, 2, 3]) {
      dav.fail(n);
      await h.message({ type: 'datasync:now' });
      dav.heal();
    }
    dav.fail(0);
    await click('Sync now', SYNC);
    await says(/cannot be reached right now/, 'a lost connection is not said');
    await h.shot(page, 'webdav-offline');
    dav.heal();
    const requests = dav.log.length;
    const view = await syncNow();
    assert.ok(!view.status.error, JSON.stringify(view.status));
    await syncNow();
    h.say('rounds cut short, then finished', `${dav.log.length - requests} requests for one round with a change and one without`);
  }

  // ---------------------------------------------------------------- a second person, as a second device
  if (h.wants('profiles')) {
    await away();
    await h.inExtension(() => { location.hash = '#data'; return 1; });
    await h.until(() => h.evaluate('e2e-helper', PANEL, 'People on this computer'), 'no panel for people', 20);
    await click('Add a person', PEOPLE, 'e2e-helper');
    await type('Your own name', 'Ada', PEOPLE, 'e2e-helper');
    await type('Name of the new person', 'Mia', PEOPLE, 'e2e-helper');
    await h.shot('e2e-helper', 'people-add');
    await click('Add and switch', PEOPLE, 'e2e-helper');
    await restarted('/onboarding.html');
    const empty = await cards();
    assert.match(empty.name, /^mitaii@/);
    assert.deepEqual([empty.cards, empty.reviews, empty.media], [[], 0, 0]);
    assert.equal((await h.message({ type: 'datasync:view' })).place, undefined, 'the second person has the first one’s sync');
    h.say('a second person starts empty', empty.name);

    await setUpSync({ kind: 'WebDAV', url: dav.url, user: dav.user, secret: dav.password, name: 'Tablet', passphrase: 'not the right one' });
    await click('Start syncing', SYNC);
    await says(/The passphrase is not right/, 'a wrong passphrase is taken', 30);
    await h.shot(page, 'wrong-passphrase');
    assert.deepEqual((await cards()).cards, []);
    await type('Passphrase', PASS, SYNC);
    await click('Start syncing', SYNC);
    await says(/Last synced/, 'joining did not end');
    const joined = await until(['Hund', 'Katze', 'Maus']);
    assert.deepEqual([joined.reviews, joined.media], [1, 1]);
    await says(/Laptop[\s\S]*Tablet|Tablet[\s\S]*Laptop/, 'the devices are not listed', 20);
    await h.shot(page, 'devices');
    await mine('Vogel');
    await answer('Katze', 'hard');
    await syncNow();
    h.say('a second device joins with the passphrase', `${joined.cards.join(', ')}, with the picture and the answer`);

    // Back to the first person, whose own change is made before hearing of the other's.
    await away();
    await h.inExtension(() => { location.hash = '#data'; return 1; });
    await click('^Switch', PEOPLE, 'e2e-helper');
    await restarted('options.html#data');
    assert.equal((await cards()).name, 'mitaii');
    await mine('Pferd');
    await answer('Katze');
    await syncNow();
    const both = await until(['Hund', 'Katze', 'Maus', 'Pferd', 'Vogel']);
    assert.equal(both.reviews, 3, 'an answer was lost');
    h.say('both changed, nothing is lost', `${both.cards.length} cards, ${both.reviews} answers`);

    await openData();
    await h.until(() => h.evaluate(page, PANEL, 'People on this computer'), 'no panel for people', 20);
    await h.evaluate(page, (s) => { document.querySelector(s).scrollIntoView(); return 1; }, PEOPLE);
    await h.shot(page, 'people');
    await click('Delete Mia', PEOPLE);
    await h.until(() => h.evaluate(page, () => document.querySelector('.data-confirm')?.innerText ?? null), 'no question before deleting');
    await sleep(300);
    await h.shot(page, 'people-delete');
    await click('^Delete$', '.data-confirm');
    const left = await h.until(async () => { const l = await h.inExtension(async () => ({ dbs: (await indexedDB.databases()).map((d) => d.name).filter((n) => n.includes('@')), keys: Object.keys(await (globalThis.browser ?? chrome).storage.local.get(null)).filter((k) => k.startsWith('p:')) })); return l.dbs.length + l.keys.length ? { error: JSON.stringify(l) } : l; }, 'the deleted person left data', 20);
    assert.deepEqual(left, { dbs: [], keys: [] });
    assert.deepEqual((await cards()).cards, both.cards);
    h.say('deleting a person deletes theirs only');
  }

  // ---------------------------------------------------------------- a restored backup
  if (h.wants('hold')) {
    await openData();
    await mine('Zebra');
    await syncNow();
    await click('^Restore…$', 'body');
    await h.until(() => h.evaluate(page, () => document.querySelector('.data-confirm')?.innerText ?? null), 'no question before restoring');
    await sleep(300);
    await h.evaluate(page, () => { [...document.querySelectorAll('.data-confirm button')].at(-1).click(); return 1; });
    await h.until(async () => ((await cards()).cards.includes('Zebra') ? { error: 'not restored' } : 1), 'the backup was not restored');
    await syncNow();
    await says(/\(encrypted\)[\s\S]*You restored a backup/, 'sync did not stop after a restore');
    await h.evaluate(page, (s) => { document.querySelector(s).scrollIntoView(); return 1; }, SYNC);
    await h.shot(page, 'hold');
    await click('Get the synced data back', SYNC);
    await h.until(async () => ((await cards()).cards.includes('Zebra') ? 1 : { error: 'not back' }), 'the synced data did not come back', 40);
    h.say('a restored backup asks first', 'and the synced data came back');
    await says(/Last synced/, 'the round after it did not end');
    await click('Stop syncing here', SYNC);
    await says(/no longer syncs/, 'did not stop');
  }

  // ---------------------------------------------------------------- mitaii's own server
  if (h.wants('server')) {
    if (!fs.existsSync(BINARY)) h.skip('mitaii’s own server', 'target/debug/mitaii-sync is not built');
    else {
      if (!(await cards()).cards.includes('Hund')) await mine('Hund', FRAME);
      fs.mkdirSync(`${TARGET}tmp`, { recursive: true });
      const data = fs.mkdtempSync(path.join(TARGET, 'tmp', 'sync-e2e-'));
      const token = execFileSync(BINARY, ['user', 'add', 'ada', '--data', data], { encoding: 'utf8' }).trim();
      server = spawn(BINARY, ['serve', '--data', data, '--listen', `127.0.0.1:${base + 1}`], { stdio: 'inherit' });
      server.data = data;
      await h.until(async () => (await fetch(`http://127.0.0.1:${base + 1}/`)).ok, 'the server did not start', 10);
      await setUpSync({ kind: 'Your own', url: `http://127.0.0.1:${base + 1}`, secret: token, name: 'Laptop' });
      await h.shot(page, 'server-found');
      await click('Start syncing', SYNC);
      await says(/Synced through your server at[\s\S]*Last synced/, 'the round did not end');
      const list = execFileSync(BINARY, ['user', 'list', '--data', data], { encoding: 'utf8' }).trim();
      assert.match(list, /^ada\t[1-9]\d* files/);
      await click('Stop syncing here', SYNC);
      await says(/no longer syncs/, 'did not stop');
      const kept = await h.inExtension(async (token) => JSON.stringify(await (globalThis.browser ?? chrome).storage.local.get(null)).includes(token), token);
      assert.equal(kept, false, 'the token is still in the browser');
      h.say('sync through mitaii’s own server', list.replace(/\t/g, ', '));
    }
  }

  // ---------------------------------------------------------------- a folder
  if (h.wants('folder')) {
    if (b.name !== 'chromium') {
      await openData();
      await click('Set up sync', SYNC);
      await says(/Firefox cannot keep a folder open/, 'Firefox does not say why there is no folder');
      await h.shot(page, 'no-folder');
      h.say('Firefox says why there is no folder');
    } else {
      if (!(await cards()).cards.includes('Hund')) await mine('Hund', FRAME);
      await openData();
      await h.evaluate(page, () => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); return 1; });
      await click('Set up sync', SYNC);
      await h.shot(page, 'folder');
      await click('Choose a folder', SYNC);
      await says(/Connected\./, 'did not connect', 20);
      await click('Start syncing', SYNC);
      await says(/Synced through the folder[\s\S]*Last synced/, 'the round did not end');
      const files = await h.inExtension(async () => {
        const out = [];
        const walk = async (dir, at) => { for await (const e of dir.values()) e.kind === 'file' ? out.push(`${at}${e.name}`) : await walk(e, `${at}${e.name}/`); };
        await walk(await navigator.storage.getDirectory(), '');
        return out;
      });
      assert.ok(files.includes('mitaii-sync/mitaii-sync.json') && files.some((f) => /^mitaii-sync\/ops\//.test(f)), `files: ${files}`);
      assert.ok(!files.some((f) => /crswap|tmp/.test(f)), `files: ${files}`);
      await click('Stop syncing here', SYNC);
      await says(/no longer syncs/, 'did not stop');
      h.say('sync through a folder', `${files.length} files`);
    }
  }

  // ---------------------------------------------------------------- Anki
  if (h.wants('anki')) {
    const notes = new Map();
    const reviews = new Map();
    const NAMES = ['Wort', 'Bedeutung', 'Notizen'];
    anki = http.createServer((req, res) => {
      const cors = { 'Access-Control-Allow-Origin': req.headers.origin ?? '*', 'Access-Control-Allow-Headers': '*' };
      if (req.method === 'OPTIONS') return res.writeHead(200, cors).end();
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const { action, params: p = {} } = JSON.parse(body);
        const reply = (result, error = null) => res.writeHead(200, { 'Content-Type': 'application/json', ...cors }).end(JSON.stringify({ result, error }));
        if (/delete|remove/i.test(action)) throw new Error(`${action} was asked of Anki`);
        switch (action) {
          case 'version': return reply(6);
          case 'deckNames': return reply(['Deutsch']);
          case 'modelNames': return reply(['Karte']);
          case 'modelFieldNames': return reply(NAMES);
          case 'storeMediaFile': return reply(p.filename);
          case 'addNote': { const id = 7000 + notes.size; notes.set(id, { ...p.note.fields }); reviews.set(id + 500, []); return reply(id); }
          case 'notesInfo': return reply(p.notes.map((id) => (notes.has(id) ? { noteId: id, modelName: 'Karte', cards: [id + 500], fields: Object.fromEntries(NAMES.map((n, order) => [n, { value: notes.get(id)[n] ?? '', order }])) } : {})));
          case 'cardsInfo': return reply(p.cards.map((c) => ({ cardId: c, note: c - 500, queue: 2, type: 2, interval: 3, deckName: 'Deutsch', modelName: 'Karte', fields: {} })));
          case 'findCards': return reply([...reviews.keys()]);
          case 'getReviewsOfCards': return reply(Object.fromEntries(p.cards.map((c) => [c, reviews.get(Number(c)) ?? []])));
          case 'answerCards': for (const a of p.answers) reviews.get(a.cardId).push({ id: Date.now(), ease: a.ease, time: 0, type: 1 }); return reply(p.answers.map(() => true));
          case 'updateNoteFields': Object.assign(notes.get(p.note.id), p.note.fields); return reply(null);
          default: return reply(null, `unsupported action: ${action}`);
        }
      });
    });
    await new Promise((ok, fail) => { anki.once('error', fail); anki.listen(base + 2, '127.0.0.1', ok); });
    if (!(await cards()).cards.includes('Hund')) await mine('Hund');
    await away();
    await h.open(`${h.origin}/options.html#mining`);
    const anyPanel = () => h.evaluate(page, () => document.querySelector('.anki-panel')?.innerText ?? null);
    const reads = (pattern, what) => h.until(async () => { const t = await anyPanel(); return pattern.test(t ?? '') ? t : { error: t }; }, what, 20);
    await reads(/AnkiConnect port/, 'no field for the port');
    await type('AnkiConnect port', '99999', '.anki-panel');
    await reads(/from 1 to 65535/, 'a wrong port is taken');
    await type('AnkiConnect port', String(base + 2), '.anki-panel');
    await sleep(300);
    await click('Connect to Anki|Look again', '.anki-panel');
    await reads(/Connected to AnkiConnect 6/, 'not connected on the other port');
    await h.evaluate(page, CHOOSE, ['Deck', 'Deutsch']);
    await h.evaluate(page, CHOOSE, ['Note type', 'Karte']);
    await h.until(() => h.evaluate(page, () => document.querySelectorAll('.anki-fields [data-slot="field"]').length === 3 || null), 'no fields', 10);
    for (const [field, what] of [['Wort', 'Word'], ['Bedeutung', 'Meaning'], ['Notizen', 'Your notes']]) await h.evaluate(page, CHOOSE, [field, what]);
    await h.evaluate(page, TOGGLE, 'Keep the cards in Anki in step');
    await click('Send cards not in Anki yet', '.anki-panel');
    await reads(/Sent (one card|\d+ cards) to Anki/, 'nothing was sent');
    const step = async () => { await click('Bring in step now', '.anki-panel'); return reads(/In step: \d+ answers from Anki/, 'not in step'); };
    await step();
    await sleep(1100);
    const linked = (await cards()).anki.Hund.noteId;
    const before = (await cards()).reviews;
    reviews.get(linked + 500).push({ id: Date.now(), ease: 3, time: 3000, type: 1 });
    notes.get(linked).Notizen = 'aus Anki';
    await h.message({ type: 'reviews:edit', id: (await cards()).ids.Hund, changes: { gloss: 'hound' } });
    await h.evaluate(page, () => { [...document.querySelectorAll('.anki-panel [role="status"]')].at(-1).textContent; return 1; });
    await step();
    const after = await h.until(async () => { const now = await cards(); return now.reviews === before + 1 && now.notes.Hund === 'aus Anki' && /hound/.test(notes.get(linked).Bedeutung) ? now : { error: JSON.stringify([now.reviews, now.notes, notes.get(linked)]) }; }, 'the two are not in step', 20);
    await step();
    assert.equal((await cards()).reviews, after.reviews, 'an answer was taken twice');
    await h.evaluate(page, () => { [...document.querySelectorAll('.anki-panel h4')][0].scrollIntoView(); return 1; });
    await h.shot(page, 'anki');
    h.say('Anki on another port, in step both ways', `an answer and a note from Anki, a meaning to Anki`);
  }

  // ---------------------------------------------------------------- problems
  if (h.wants('problems')) {
    await away();
    await h.open(`${h.origin}/options.html#about`);
    await h.until(() => h.evaluate(page, TOGGLE, 'Keep a list of errors for a report'), 'no switch for the list', 20);
    await h.until(() => h.evaluate(page, () => /No errors so far/.test(document.body.innerText) || null), 'the list is not on', 10);
    await h.evaluate(page, () => { setTimeout(() => { throw new TypeError('Geheimwort https://example.test/Geheimwort'); }); Promise.reject(new RangeError('Geheimwort')); return 1; });
    await h.message({ type: 'reviews:answer', id: 'Geheimwort', rating: 'good' }).catch(() => {});
    const stored = await h.until(async () => { const p = await h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('problems')).problems); return p.list.some((e) => e.where === 'background') && p.list.some((e) => e.kind === 'TypeError') && p.list.some((e) => e.kind === 'RangeError') ? p : { error: JSON.stringify(p) }; }, 'nothing was kept', 10);
    assert.ok(!JSON.stringify(stored).includes('Geheim'), JSON.stringify(stored));
    await away();
    await h.open(`${h.origin}/options.html#about`);
    const report = await h.until(() => h.evaluate(page, () => { const r = document.querySelector('.problem-report'); r?.scrollIntoView(); return r?.textContent ?? null; }), 'no report', 15);
    assert.match(report, /^mitaii \d+\.\d+/);
    assert.match(report, /background\.js:\d+:\d+/);
    await h.shot(page, 'problems');
    h.note(report.replace(/\n+/g, ' | ').slice(0, 300));
    h.say('a report without content', `${stored.list.length} errors`);
  }
  console.log(`\nAll ${h.results.length} checks passed.`);
} catch (error) {
  console.error(`✗ after "${h.step}": ${error.stack}`);
  await h.shot(page, 'failed').catch(() => {});
  process.exitCode = 1;
} finally {
  server?.kill();
  if (server?.data) fs.rmSync(server.data, { recursive: true, force: true });
  anki?.close();
  await dav.stop().catch(() => {});
  await b.close?.().catch(() => {});
  site.close?.();
  setTimeout(() => process.exit(), 1500).unref();
}
