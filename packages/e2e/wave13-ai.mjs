// Wave 13, W72: AI help that writes at the learner's level and corrects what they write, in a real
// browser against a local stand-in for an OpenAI-compatible service (site port + 100). No key, no cost;
// no real model is asked, so how good the texts are is not something this check can say.
//
// - recap    AI-13: a video watched part of the way; the after-watching page says what a recap sends and
//            costs, sends only the lines watched, shows it labelled; Stop ends one on its way; a second
//            visit sends nothing;
// - tutor    AI-11: a chat that knows the watched lines and the words in learning; Start over, Undo;
// - retell   OUT-03: the episode retold, corrected with notes; no subtitle is sent;
// - journal  OUT-02: write.html, today's words, kept over a reload, corrected, a word used well counted
//            once; an earlier entry removed and brought back; the page with AI help off;
// - easier   AI-12: a passage chosen in the reader, its easier version beside it, Esc; no control with
//            AI help off;
// - page     AI-16: a manga page read badly: the picture goes out only after "Send the picture", at the
//            size told; its text lies over the page, labelled; Undo brings the old text back;
// - german   the same pages in German, light theme.
// axe-core runs on every page as it stands at the end of its step.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { CLICK, setUp, sleep } from './lib/harness.mjs';
import { firefoxChrome } from './lib/keys.mjs';

const { strToU8, zipSync } = await import(createRequire(new URL('../extension/package.json', import.meta.url)).resolve('fflate'));

const h = await setUp('wave13-ai.mjs');
const { b, site } = h;

// Firefox has been seen to drop the helper extension page: open it again from the browser window.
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

// ------------------------------------------------------------------ the stand-in service (OpenAI shape)
const KEY = 'stub-key-not-a-secret';
const MODELS = ['stub-small', 'stub-large'];
const PRICES = { 'stub-small': { input: 1, output: 2 }, 'stub-large': { input: 3, output: 6 } };
const RECAP = 'Ein Mann hat heute keine Zeit. Sein Hund schläft im Garten.\n\nDann muss er nach Hause gehen.';
const EASIER = 'Am Rand vom Dorf stand ein alter Turm. Keiner wusste, wer ihn gebaut hat.';

/** Width and height of a JPEG, from its frame header. */
function jpegSize(bytes) {
  for (let i = 2; i < bytes.length; ) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    i += 2 + bytes.readUInt16BE(i + 2);
  }
  return null;
}

function answer(task, user, size) {
  if (task === 'episode_recap') return { text: RECAP, words: [{ word: 'schlafen', meaning: 'to sleep' }] };
  if (task === 'easier_version') return { text: EASIER, words: [{ word: 'der Rand', meaning: 'edge' }] };
  if (task === 'tutor_reply') return { reply: 'Der Hund schläft gern im Garten. Hast du auch einen Hund?', correction: /der Hund\.?"$/.test(user) ? 'Ich mag den Hund.' : '' };
  if (task === 'writing_check') {
    const words = [...user.matchAll(/^(\d+)\. "([^"]+)"/gm)];
    const text = JSON.parse(user.slice(user.indexOf('Text:\n') + 6));
    const wrong = text.includes('lauft');
    return { correct: !wrong, corrected: text.replace('lauft', 'läuft'), notes: wrong ? [{ wrote: 'lauft', better: 'läuft', why: 'In “laufen” the a becomes ä after er, sie and es.' }] : [], used: words.filter((w) => text.includes(w[2])).map((w) => Number(w[1])) };
  }
  // Places in the picture as sent: the two bubbles of the page drawn below (at 1200 × 1700).
  if (task === 'page_text') {
    const k = size.width / 1200;
    return { blocks: [{ box: [200 * k, 200 * k, 1000 * k, 400 * k], vertical: false, side: false, lines: ['Der Hund schläft', 'noch im Garten.'] }, { box: [200 * k, 1200 * k, 1000 * k, 1300 * k], vertical: false, side: false, lines: ['Guten Morgen!'] }] };
  }
  return { gloss: 'stub translation' };
}

function startStub(port = Number(process.env.E2E_SITE_PORT ?? 8668) + 100) {
  const state = { requests: [], hold: false };
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on('data', (d) => parts.push(d));
    req.on('end', async () => {
      const url = new URL(req.url, `http://${req.headers.host}`);
      let body = {};
      try { body = JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { body = {}; }
      const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
      if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } });
      if (req.method === 'GET' && url.pathname === '/v1/models') return send(200, { object: 'list', data: MODELS.map((id) => ({ id, object: 'model', created: 1_700_000_000, owned_by: 'stub' })) });
      if (req.method !== 'POST' || url.pathname !== '/v1/chat/completions') return send(404, { error: { message: 'not found' } });
      const content = body.messages?.find((m) => m.role === 'user')?.content ?? '';
      const user = typeof content === 'string' ? content : content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      const picture = typeof content === 'string' ? undefined : content.find((c) => c.type === 'image_url')?.image_url.url;
      const size = picture && jpegSize(Buffer.from(picture.split(',')[1], 'base64'));
      const request = { task: body.response_format?.json_schema?.name ?? 'unknown', model: body.model, user, system: body.messages?.find((m) => m.role === 'system')?.content ?? '', picture: picture?.slice(0, 30), size, ended: '' };
      state.requests.push(request);
      res.on('close', () => { if (!request.ended) request.ended = 'cut off'; });
      while (state.hold && !request.ended) await sleep(50);
      if (request.ended) return;
      request.ended = 'answered';
      send(200, {
        id: `chatcmpl-stub${state.requests.length}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(answer(request.task, user, size)), refusal: null }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 },
      });
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ state, origin: `http://127.0.0.1:${port}`, close: () => server.close() })));
}
const stub = await startStub();
const asked = (task) => stub.state.requests.filter((r) => r.task === task);

// ------------------------------------------------------------------ fixtures
const stamp = (ms) => `00:${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const LINES = [
  'Guten Morgen, wie geht es dir heute?',
  'Ich habe heute leider keine Zeit für einen Kaffee.',
  'Der Hund schläft noch im Garten hinter dem Haus.',
  'Wir müssen jetzt wirklich nach Hause gehen.',
  'Kannst du mir bitte das Buch geben?',
  'Am Ende war es der Gärtner.',
];
fs.writeFileSync(path.join(site.dir, 'w13ai.vtt'), 'WEBVTT\n\n' + LINES.map((text, i) => `${stamp(1000 + i * 4000)} --> ${stamp(4500 + i * 4000)}\n${text}\n`).join('\n'));
fs.writeFileSync(path.join(site.dir, 'w13ai.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Der Garten</title><style>body{margin:0;background:#111} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body><video id="v" src="video.mp4" controls muted playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="w13ai.vtt" default></video></body></html>');
// A page of 1200 × 1700 with two bubbles: more than the size sent, so places must be scaled back.
const art = path.join(site.dir, 'w13ai-page.png');
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x9fb4c0:s=1200x1700', '-frames:v', '1', '-vf', 'drawbox=x=160:y=160:w=880:h=280:color=white:t=fill,drawbox=x=160:y=1160:w=880:h=180:color=white:t=fill', art]);
fs.writeFileSync(path.join(site.dir, 'w13ai.cbz'), Buffer.from(zipSync({
  '1.png': [new Uint8Array(fs.readFileSync(art)), { level: 0 }],
  'Garten.mokuro': strToU8(JSON.stringify({ version: '0.2.1', title: 'Garten', title_uuid: 't-w13', volume: 'Garten', volume_uuid: 'v-w13', mitaii: { format: 1, id: 'w13garten', series: 'Garten', title: 'Garten', lang: 'de' }, pages: [{ version: '0.2.1', img_width: 1200, img_height: 1700, img_path: '1.png', blocks: [{ box: [210, 210, 990, 300], vertical: false, font_size: 60, lines: ['Dcr Hvnd'], lines_coords: [[[210, 210], [990, 210], [990, 300], [210, 300]]] }] }] })),
})));

// ------------------------------------------------------------------ helpers
const storage = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
const read = (name) => h.inExtension(async (name) => (await (globalThis.browser ?? chrome).storage.local.get(name))[name] ?? null, name);
const aiSettings = (change = {}) => ({ enabled: true, provider: 'openai', providers: { openai: { baseUrl: `${stub.origin}/v1`, apiKey: KEY, wordModel: MODELS[0], explainModel: MODELS[1] } }, precompute: false, dailyLimit: 0, monthlyCapUsd: 50, depth: 'auto', explainInTarget: false, lineTranslation: false, lineTranslationAi: false, literal: 'off', prices: PRICES, ...change });

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
async function accessible(page, what) {
  if (!(await h.evaluate(page, () => typeof window.axe === 'object'))) await h.evaluate(page, `() => { ${AXE}\n; return 1; }`);
  const found = await h.evaluate(page, async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] });
    return r.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)) }));
  });
  assert.deepEqual(found, [], `axe-core, ${what}: ${JSON.stringify(found)}`);
}
const press = (page, pattern, scope = 'body', selector) => h.until(() => h.evaluate(page, CLICK, [pattern, scope, ...(selector ? [selector] : [])]), `nothing to press: ${pattern} in ${scope}`);
/** Page-side: types into a React field, as the browser would. */
const TYPE = ([selector, text]) => {
  const field = document.querySelector(selector);
  if (!field) throw new Error(`no field ${selector}`);
  field.focus();
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return field.value;
};
const type = (page, selector, text) => h.until(() => h.evaluate(page, TYPE, [selector, text]), `no field ${selector}`);
const textOf = (page, selector) => h.evaluate(page, (selector) => document.querySelector(selector)?.innerText.replace(/\s+/g, ' ').trim() || null, selector);
const untilText = (page, selector, re, what) => h.until(async () => { const text = await textOf(page, selector); return text && re.test(text) ? text : { error: `${selector}: ${text}` }; }, what);
/** Page-side: the page in one theme, as `light-dark()` is compiled (as ui-shots.mjs does it). */
const SCHEME = (scheme) => {
  const style = document.createElement('style');
  style.textContent = `html:root { color-scheme: ${scheme}; --lightningcss-light: ${scheme === 'light' ? 'initial' : ' '}; --lightningcss-dark: ${scheme === 'dark' ? 'initial' : ' '}; }`;
  document.head.append(style);
  return 1;
};
const E = '/episode.html';
const J = '/write.html';
const R = '/reader.html';
const M = '/manga.html';
const V = '/w13ai.html';

/** Watches the video to its fourth line with a word looked up, leaves, and gives the kept episode's id. */
let kept;
async function watchSome() {
  if (kept) return kept;
  const before = new Set(await h.message({ type: 'mining:episodeIds' }));
  await h.open(`${site.origin}${V}`);
  const line = (n, word) => h.until(() => h.evaluate(V, ([n, word]) => {
    const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
    const words = [...(r?.querySelectorAll('.line .word') ?? [])];
    return words.length > 2 && r.querySelector('.line').textContent.includes(n) && (!word || words.some((w) => w.textContent === word)) ? 1 : { error: r?.querySelector('.line')?.textContent ?? 'no overlay' };
  }, [n, word]), `the line “${n}” did not come`, 40);
  const go = (at, play) => h.evaluate(V, async ([at, play]) => {
    const v = document.querySelector('video');
    v.pause();
    await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = at; setTimeout(done, 3000); });
    if (play) await v.play();
    return 1;
  }, [at, play]);
  await go(9.5, false);
  await line('Hund', 'Garten');
  await h.evaluate(V, () => { [...document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.line .word')].find((w) => w.textContent === 'Garten').click(); return 1; });
  await h.until(() => h.evaluate(V, () => { const p = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup'); return p?.classList.contains('open') || (p && !p.hidden && p.textContent) ? 1 : null; }), 'the word did not open');
  await h.evaluate(V, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })); return 1; });
  await go(12.8, true);
  await line('nach Hause');
  // (a line counts as watched after a moment on screen)
  await h.until(() => h.evaluate(V, () => (document.querySelector('video').currentTime > 15.6 ? 1 : null)), 'the video does not play');
  await h.evaluate(V, () => { document.querySelector('video').pause(); return 1; });
  await h.open(`${h.origin}/options.html?left`);
  kept = await h.until(async () => (await h.message({ type: 'mining:episodeIds' })).find((id) => !before.has(id)) ?? null, 'the episode was not kept');
  return kept;
}
const openEpisode = async () => {
  const id = await watchSome();
  await h.open(`${h.origin}${E}?${Date.now()}#${encodeURIComponent(id)}`);
  return h.until(() => h.evaluate(E, () => document.querySelector('.ai-after h2')?.textContent ?? null), 'the page offers no AI help');
};
const part = (name) => `[data-part="${name}"]`;
const openPart = (name) => press(E, '.', part(name), '[data-slot="collapsible-trigger"]');
const knowledgeOf = async (key) => (await h.records('knowledge')).find((k) => JSON.stringify(k).includes(key)) ?? null;

try {
  await again('the extension’s address', () => { h.origin = undefined; return h.extensionOrigin(); });
  const origin = h.origin;
  await again('closing the welcome page', () => h.closeWelcome());
  await storage({ settings: { ...((await read('settings')) ?? {}), targetLang: 'de', nativeLang: 'en' }, watching: { ...((await read('watching')) ?? {}), theme: 'dark' }, ai: aiSettings(), aiSpend: null });
  const status = await h.message({ type: 'ai:status' });
  assert.ok(status.enabled && !status.problem, `AI help is not ready: ${status.problem}`);
  // Two words in learning: answered yesterday, due tomorrow.
  const now = Date.now();
  await h.message({ type: 'reviews:queue', lang: 'de' });
  await h.inExtension(async (cards) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    try {
      const tx = db.transaction('cards', 'readwrite');
      for (const c of cards) tx.objectStore('cards').put(c);
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      return cards.length;
    } finally { db.close(); }
  }, [['Hund', 'dog'], ['Bahnhof', 'station']].map(([headword, gloss], i) => ({ id: `w13-${i}`, lang: 'de', kind: 'word', itemKey: `${headword}|noun`, headword, gloss, scenes: [], created: now - 5 * 86_400_000, status: 'review', due: now + (i + 1) * 86_400_000, memory: { stability: 3, difficulty: 5, stabilityFast: 3, lastReview: now - 86_400_000, due: now + (i + 1) * 86_400_000, reps: 2, lapses: 0 } })));
  h.say('setup', `${status.provider} at ${stub.origin}, two words in learning`);

  if (h.wants('recap')) {
    h.step = 'recap';
    await watchSome(); // (looking a word up asks for its meaning in the line, as ever)
    const before = stub.state.requests.length;
    await openEpisode();
    await openPart('recap');
    assert.equal(stub.state.requests.length, before, 'opening the page sent a request');
    const sends = await untilText(E, part('recap'), /Sends the \d+ lines you watched to stub-large \(about \$/, 'no cost before a recap');
    // Stop on its way: the request is cut off and nothing is shown.
    stub.state.hold = true;
    await press(E, '^Write a recap$', part('recap'));
    await h.until(async () => asked('episode_recap').length || null, 'the recap was not asked for');
    await press(E, '^Stop$', part('recap'));
    await untilText(E, part('recap'), /Stopped\./, 'it does not say that it stopped');
    await h.until(async () => asked('episode_recap')[0].ended === 'cut off' || null, 'the request was not cut off');
    stub.state.hold = false;
    await press(E, '^Write a recap$', part('recap'));
    const recap = await untilText(E, part('recap'), /Dann muss er nach Hause gehen\./, 'no recap');
    assert.match(recap, /\bAI\b.*schlafen to sleep/);
    const request = asked('episode_recap')[1];
    for (const l of LINES.slice(0, 4)) assert.ok(request.user.includes(l), `not sent: ${l}`);
    for (const l of LINES.slice(4)) assert.ok(!request.user.includes(l), `sent, but not watched: ${l}`);
    assert.match(request.user, /Looked up: "Garten"/);
    assert.equal(await h.evaluate(E, (s) => document.querySelector(`${s} .ai-levelled p[lang]`).lang, part('recap')), 'de');
    await h.shot(E, 'recap');
    await accessible(E, 'the recap');
    await openEpisode();
    await openPart('recap');
    await untilText(E, part('recap'), /Dann muss er nach Hause gehen\./, 'the recap was not kept');
    assert.equal(asked('episode_recap').length, 2, 'a kept recap was asked for again');
    h.say('recap', `“${sends.replace(/^.*Sends/, 'Sends')}”; stopped once; 4 of ${LINES.length} lines sent; kept`);
  }

  if (h.wants('tutor')) {
    h.step = 'tutor';
    await openEpisode();
    await openPart('tutor');
    await untilText(E, part('tutor'), /a message\)/, 'no cost before a message');
    await type(E, `${part('tutor')} input`, 'Ich mag der Hund.');
    await press(E, '^Send$', part('tutor'));
    const talk = await untilText(E, part('tutor'), /Hast du auch einen Hund\?/, 'no answer from the tutor');
    assert.match(talk, /Better: Ich mag den Hund\./);
    const [first] = asked('tutor_reply');
    assert.match(first.user, /Words being learned: .*"Hund".*"Bahnhof"/);
    assert.ok(first.user.includes(LINES[3]) && !first.user.includes(LINES[5]), 'the wrong lines were sent');
    await type(E, `${part('tutor')} input`, 'Ja, er heißt Max.');
    await press(E, '^Send$', part('tutor'));
    await h.until(async () => ((await h.evaluate(E, (s) => document.querySelectorAll(`${s} .ai-talk li`).length, part('tutor'))) === 4 ? 1 : null), 'no second answer');
    assert.match(asked('tutor_reply')[1].user, /Conversation so far:\nLearner: "Ich mag der Hund\."/);
    await h.shot(E, 'tutor');
    await accessible(E, 'the tutor');
    await press(E, '^Start over$', part('tutor'));
    await untilText(E, part('tutor'), /Conversation removed\./, 'starting over said nothing');
    await press(E, '^Undo$', part('tutor'));
    await untilText(E, part('tutor'), /Ja, er heißt Max\./, 'Undo did not bring the conversation back');
    h.say('tutor', `“${talk.slice(0, 110)}…”; it knew the words in learning, the lines watched and the conversation`);
  }

  if (h.wants('retell')) {
    h.step = 'retell';
    await openEpisode();
    await openPart('retell');
    await type(E, `${part('retell')} textarea`, 'Ein Hund lauft im Garten.');
    await press(E, '^Check with AI help$', part('retell'));
    const checked = await untilText(E, `${part('retell')} .writing-check`, /Ein Hund läuft im Garten\./, 'no correction');
    assert.match(checked, /lauft läuft In “laufen” the a becomes ä/);
    assert.match(checked, /One word counts as met once more\./);
    const [request] = asked('writing_check').slice(-1);
    for (const l of LINES) assert.ok(!request.user.includes(l), `a subtitle was sent: ${l}`);
    assert.match(request.user, /1\. "Garten"/);
    await h.shot(E, 'retell');
    await accessible(E, 'the retelling');
    h.say('retell', checked.slice(0, 160));
  }

  if (h.wants('journal')) {
    h.step = 'journal';
    await h.open(`${origin}${J}`);
    const today = await untilText(J, '.writing-words', /Hund dog/, 'no words in learning offered');
    assert.match(today, /Bahnhof station/);
    await type(J, '.writing-box textarea', 'Mein Hund lauft zum Park.');
    // Kept by itself, and there again after a reload.
    const saved = async () => (await h.message({ type: 'ai:writings', lang: 'de' })).find((w) => w.kind === 'journal')?.text;
    await h.until(async () => (await saved()) === 'Mein Hund lauft zum Park.' || null, 'the entry was not saved');
    await h.open(`${origin}${J}?again`);
    await h.until(() => h.evaluate(J, () => document.querySelector('.writing-box textarea')?.value === 'Mein Hund lauft zum Park.' || null), 'the entry was gone after a reload');
    const before = asked('writing_check').length;
    await press(J, '^Check with AI help$');
    const checked = await untilText(J, '.writing-check', /Mein Hund läuft zum Park\.[\s\S]*One word counts/, 'no correction');
    await untilText(J, '.writing-words', /✓ used well/, 'the word is not marked as used');
    await h.until(() => knowledgeOf('Hund|noun'), 'the word used well was not counted as met');
    // Checked again after a change: the word is not counted twice.
    await type(J, '.writing-box textarea', 'Mein Hund läuft zum Park.');
    await press(J, '^Check with AI help$');
    await untilText(J, '.writing-check', /Right as it is/, 'a right text is not called right');
    assert.equal(asked('writing_check').length, before + 2);
    assert.ok(!/counts/.test(await textOf(J, '.writing-check')), 'a word was counted twice');
    // An entry of an earlier day.
    const entry = (await h.message({ type: 'ai:writings', lang: 'de' })).find((w) => w.kind === 'journal');
    await h.message({ type: 'ai:saveWriting', writing: { ...entry, key: `${entry.key}-old`, day: '2026-12-20', at: entry.at - 2 * 86_400_000, text: 'Es regnet.', check: undefined } });
    await h.open(`${origin}${J}?earlier`);
    await untilText(J, '.write-entries', /December 20, 2026.*Es regnet\./, 'the earlier entry is not listed');
    await h.shot(J, 'journal');
    await accessible(J, 'the journal');
    await press(J, '^Remove the entry of Sunday, December 20, 2026$');
    await h.until(async () => !/Es regnet/.test((await textOf(J, '.write-page')) ?? '') || null, 'the entry was not removed');
    await press(J, '^Undo$');
    await untilText(J, '.write-entries', /Es regnet\./, 'Undo did not bring the entry back');
    // Without AI help the page still keeps the text and looks for the words.
    await storage({ ai: aiSettings({ enabled: false }) });
    await h.open(`${origin}${J}?off`);
    await h.until(() => h.evaluate(J, TYPE, ['.writing-box textarea', 'Der Bahnhof ist alt.']), 'no field');
    await press(J, '^Look for the words$');
    await untilText(J, '.writing-words', /Bahnhof station ✓ in your text/, 'the word was not found in the text');
    assert.equal(asked('writing_check').length, before + 2, 'something was sent with AI help off');
    await h.shot(J, 'journal-off');
    await storage({ ai: aiSettings() });
    h.say('journal', `${today}; ${checked.slice(0, 90)}…; kept, counted once, Undo; works with AI help off`);
  }

  if (h.wants('easier')) {
    h.step = 'easier';
    await h.open(`${origin}${R}`);
    await h.until(() => h.evaluate(R, () => (document.querySelector('textarea') ? 1 : null)), 'the start screen did not draw');
    await type(R, 'textarea', 'Am Rand des Dorfes stand ein alter Leuchtturm. Niemand wusste, wer ihn gebaut hatte.\n\nAnna ging am Abend hinunter zum Hafen.');
    await press(R, '^Read this text$');
    await h.until(() => h.evaluate(R, () => document.querySelectorAll('.reader-content span.w').length > 10 || null), 'the text did not open', 60);
    const select = () => h.evaluate(R, () => {
      const s = getSelection();
      s.removeAllRanges();
      s.selectAllChildren(document.querySelector('.reader-content .rblock'));
      return s.toString();
    });
    await select();
    await press(R, '^Show an easier version', '.selection-bar', '[data-slot]');
    const panel = await untilText(R, '.easier-panel', /Keiner wusste, wer ihn gebaut hat\./, 'no easier version');
    assert.match(panel, /Original Am Rand des Dorfes stand ein alter Leuchtturm/);
    assert.match(panel, /der Rand edge/);
    const [request] = asked('easier_version');
    assert.ok(!request.user.includes('Hafen'), 'more than the passage was sent');
    await h.shot(R, 'easier');
    await accessible(R, 'the easier version');
    await h.evaluate(R, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return 1; });
    await h.until(() => h.evaluate(R, () => !document.querySelector('.easier-panel') || null), 'Esc did not close the panel');
    assert.ok(await h.evaluate(R, () => document.querySelectorAll('.reader-content span.w').length > 10), 'Esc closed the text as well');
    await storage({ ai: aiSettings({ enabled: false }) });
    const at = await h.evaluate(R, () => location.search);
    await h.open(`${origin}${R}${at}&off`);
    await h.until(() => h.evaluate(R, () => document.querySelectorAll('.reader-content span.w').length > 10 || null), 'the text did not open again', 60);
    await select();
    const bar = await untilText(R, '.selection-bar', /note/, 'no bar over the selection');
    assert.ok(!/Easier/.test(bar), `offered with AI help off: ${bar}`);
    await storage({ ai: aiSettings() });
    h.say('easier', `${panel.slice(0, 150)}…; Esc closes it; not offered with AI help off`);
  }

  if (h.wants('page')) {
    h.step = 'page';
    const db = (fn, arg) => h.evaluate(M, `async (arg) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-manga'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const ask = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      try { return await (${fn})(db, ask, arg); } finally { db.close(); }
    }`, arg);
    const textNow = () => db('async (db, ask) => (await ask(db.transaction("texts").objectStore("texts").getAll()))[0] ?? null');
    await h.open(`${origin}${M}`);
    await h.until(() => h.evaluate(M, async ([selector, url]) => {
      const input = document.querySelector(selector);
      if (!input) throw new Error('no file input');
      const dt = new DataTransfer();
      dt.items.add(new File([await (await fetch(url)).blob()], 'w13ai.cbz'));
      input.files = dt.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return 1;
    }, ['.import input[type=file]', `${site.origin}/w13ai.cbz`]), 'the manga page has no file input');
    const row = await h.until(textNow, 'the volume was not imported', 60);
    // As if the reader on this computer had read it, badly.
    await db('async (db, ask, row) => { const tx = db.transaction("texts", "readwrite"); await ask(tx.objectStore("texts").put(row)); return 1; }', { ...row, text: { ...row.text, source: 'ocr', engine: 'test', blocks: row.text.blocks.map((x) => ({ ...x, confidence: 0.2 })) } });
    await h.open(`${origin}${M}?v=${encodeURIComponent(row.volume)}`);
    await press(M, '^Read this page with AI help');
    const says = await untilText(M, '.ai-read-page', /The picture of page 1 is sent to .+ \(stub-large, about \$/, 'it does not say what is sent');
    assert.equal(asked('page_text').length, 0, 'the picture went out before “Send the picture”');
    await h.shot(M, 'page-ask');
    await accessible(M, 'the offer to read a page');
    await press(M, '^Send the picture$');
    await h.until(async () => ((await textNow()).text.engine === 'ai stub-large' ? 1 : null), 'the text was not kept');
    const [request] = asked('page_text');
    assert.match(request.picture, /^data:image\/jpeg;base64,/);
    assert.ok(request.size.width < 1200 && Math.abs(request.size.width / request.size.height - 1200 / 1700) < 0.002, `sent at ${JSON.stringify(request.size)}`);
    assert.ok(request.system.includes(`${request.size.width} pixels wide and ${request.size.height} high`), 'the size told is not the size sent');
    const { blocks } = (await textNow()).text;
    assert.deepEqual(blocks.map((x) => x.lines.join(' ')), ['Der Hund schläft noch im Garten.', 'Guten Morgen!']);
    blocks[0].box.forEach((n, i) => assert.ok(Math.abs(n - [200, 200, 1000, 400][i]) <= 2, `the bubble is at ${blocks[0].box}`));
    await h.until(() => h.evaluate(M, () => document.querySelectorAll('.mpage .mblock').length === 2 || null), 'the text is not over the page');
    await h.until(() => h.evaluate(M, () => /Text on this page was read by AI/.test(document.body.innerText) || null), 'the text is not labelled as read by AI');
    assert.ok(!(await h.evaluate(M, () => /Read this page with AI help/.test(document.body.innerText))), 'offered again for a page read by AI');
    await h.shot(M, 'page-read');
    await accessible(M, 'a page read by AI');
    await press(M, '^Undo');
    await h.until(async () => ((await textNow()).text.engine === 'test' ? 1 : null), 'Undo did not bring the old text back');
    h.say('page', `“${says.slice(0, 90)}”; sent at ${request.size.width} × ${request.size.height}; two bubbles in their places; Undo`);
  }

  if (h.wants('german')) {
    h.step = 'german';
    await storage({ interfaceLanguage: 'de' });
    const id = await watchSome();
    await h.open(`${origin}${E}?de#${encodeURIComponent(id)}`);
    await untilText(E, '.ai-after h2', /^Mit KI-Hilfe$/, 'the page is not in German');
    for (const name of ['recap', 'tutor', 'retell']) await openPart(name);
    await untilText(E, part('tutor'), /pro Nachricht\)/, 'the tutor is not in German');
    await untilText(E, part('retell'), /Mit KI-Hilfe prüfen/, 'the retelling is not in German');
    await h.evaluate(E, SCHEME, 'light');
    await h.evaluate(E, () => { document.querySelector('.ai-after').scrollIntoView(); return 1; });
    await h.shot(E, 'german-episode');
    await accessible(E, 'the after-watching page, light');
    await h.open(`${origin}${J}?de`);
    await untilText(J, '.write-page', /^Tagebuch Deutsch Heute/, 'the journal is not in German');
    await h.evaluate(J, SCHEME, 'light');
    await h.shot(J, 'german-journal');
    await accessible(J, 'the journal, light');
    await storage({ interfaceLanguage: 'en' });
    h.say('german', 'both pages, light theme');
  }
  console.log(`\nAll checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  console.error(`  requests to the stand-in: ${JSON.stringify(stub.state.requests.map((r) => `${r.task} (${r.ended})`))}`);
  for (const page of [E, J, R, M]) if ((await b.tabs().catch(() => [])).some((u) => u.includes(page) && !u.includes('helper'))) await h.shot(page, 'failed');
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
  stub.close();
}
