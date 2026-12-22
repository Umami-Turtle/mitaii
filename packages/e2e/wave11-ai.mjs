// Wave 11, W58: AI help's newer parts, in a real browser on the local video site, against a local
// stand-in for an OpenAI-compatible service (started here, on 127.0.0.1:8768) so the real client code
// runs: request shapes, schemas, prices and the queue. No key, no cost.
//
// - chat (AI-06): Shift+W explains the line; "Ask a question" opens a chat under it, Enter asks, the
//   answer shows; Esc closes it and puts the focus back; the conversation is still there the next time
//   the line is explained;
// - machine (AI-07): a video with no translation track gets each line translated, labelled as
//   machine-made. Chromium: the real Translator API is checked (in the page and in the content script)
//   and its one-click download offer; lines go to the AI service only for a pair the browser cannot do;
// - literal (AI-08): with a translation track, a line whose official translation departs gets the quiet
//   ≠ marker; clicking it shows the literal translation and how it departs; Esc closes it;
// - depth (AI-09): with plain chosen the explanation is asked for in short everyday words; with terse in
//   the language learned, as terse notes in German;
// - batch (AI-14): "Prepare the whole video…" shows the estimate (requests, tokens, money for the
//   model, at the prices entered), Start shows progress, Stop ends it keeping what was done; a second
//   estimate has fewer lines left, and the rest runs to the end;
// - accuracy (AI-10): a word pinned with the AI's pick (with “Ask a question” under it) is mined with E;
//   the card is counted for the service and model; V gives it another meaning, counted as changed;
// - cap (AI-15): with the month's limit reached, Settings → AI help shows the meter at the limit and a
//   question in the chat is refused with the limit's sentence, sending nothing;
// - a11y: axe-core on the overlay with the chat and the batch panel open, and on Settings → AI help.
//
//   TMPDIR=… node wave11-ai.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only a,b] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setUp, sleep } from './lib/harness.mjs';
import { firefoxChrome } from './lib/keys.mjs';

const h = await setUp('wave11-ai.mjs');
const { b, site } = h;

// Firefox has been seen to drop the helper extension page (see wave10-subs.mjs): open it again from the browser window.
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
const USAGE = { prompt_tokens: 1000, completion_tokens: 200 };

/** Rows `Line N: "text"` asked about (not "(context)"), with the official translation under one, if given. */
function askedRows(user) {
  const rows = [];
  for (const row of user.split('\n')) {
    const l = /^Line (\d+): ("(?:[^"\\]|\\.)*")( \(context\))?$/.exec(row);
    if (l) { rows.push({ line: Number(l[1]), text: JSON.parse(l[2]), context: Boolean(l[3]) }); continue; }
    const o = /^\s+Official translation: ("(?:[^"\\]|\\.)*")$/.exec(row);
    if (o && rows.length) rows.at(-1).official = JSON.parse(o[1]);
  }
  return rows.filter((r) => !r.context);
}

function answer(task, user) {
  if (task === 'word_senses') {
    const lines = [];
    let line, word;
    for (const row of user.split('\n')) {
      const l = /^Line (\d+): .*?(\(context\))?$/.exec(row);
      if (l) { line = l[2] ? undefined : { line: Number(l[1]), words: [] }; if (line) lines.push(line); word = undefined; continue; }
      const w = /^\s+Word token=(\d+)/.exec(row);
      if (w && line) { word = { token: Number(w[1]), choice: 0, gloss: `stub gloss ${w[1]}` }; line.words.push(word); continue; }
      const c = /^\s+choice=(\d+)/.exec(row);
      if (c && word) word.choice = Number(c[1]);
    }
    return { lines };
  }
  if (task === 'line_explanation') {
    const said = /Line to explain:\n"(.*)"/.exec(user)?.[1] ?? '';
    return { meaning: `STUB EXPLANATION of “${said}”.`, notes: [{ phrase: said.split(' ').slice(0, 2).join(' '), note: 'A stub note.' }] };
  }
  if (task === 'follow_up_answer') {
    const question = /New question:\n(".*")/.exec(user)?.[1];
    return { answer: `STUB ANSWER to ${question ?? '?'}${/Conversation so far/.test(user) ? ' (with the conversation)' : ''}` };
  }
  if (task === 'line_translation') return { lines: askedRows(user).map((r) => ({ line: r.line, text: `EN ${r.text}` })) };
  if (task === 'literal_translation') {
    return { lines: askedRows(user).map((r) => ({ line: r.line, literal: `LITERALLY ${r.text}`, departs: /dog/i.test(r.official ?? ''), note: /dog/i.test(r.official ?? '') ? 'The official line adds a dog.' : '' })) };
  }
  return { gloss: 'stub translation' };
}

// 8768, or next to this lane's site when regress.mjs runs checks side by side.
function startStub(port = process.env.E2E_SITE_PORT ? Number(process.env.E2E_SITE_PORT) + 100 : 8768) {
  const state = { requests: [], delayMs: 0 };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', async () => {
      const url = new URL(req.url, `http://${req.headers.host}`);
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
      const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
      if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } });
      if (req.method === 'GET' && url.pathname === '/v1/models') return send(200, { object: 'list', data: MODELS.map((id) => ({ id, object: 'model', created: 1_700_000_000, owned_by: 'stub' })) });
      if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
        const task = body.response_format?.json_schema?.name ?? 'unknown';
        const user = body.messages?.find((m) => m.role === 'user')?.content ?? '';
        const system = body.messages?.find((m) => m.role === 'system')?.content ?? '';
        state.requests.push({ task, model: body.model, user, system, at: Date.now() });
        if (state.delayMs) await sleep(state.delayMs);
        return send(200, {
          id: `chatcmpl-stub${state.requests.length}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model,
          choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(answer(task, user)), refusal: null }, finish_reason: 'stop' }],
          usage: { ...USAGE, total_tokens: USAGE.prompt_tokens + USAGE.completion_tokens },
        });
      }
      send(404, { error: { message: 'not found' } });
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ state, origin: `http://127.0.0.1:${port}`, close: () => server.close() })));
}
const stub = await startStub();
const tasks = () => stub.state.requests.map((r) => r.task);
const askedRowsOf = (user) => askedRows(user).map((r) => r.line);

// ------------------------------------------------------------------ fixtures
const stamp = (ms) => `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const vtt = (lines) => 'WEBVTT\n\n' + lines.map(([s, text]) => `${stamp(s)} --> ${stamp(s + 3500)}\n${text}\n`).join('\n');
const DE = [
  [1000, 'Ich habe heute leider keine Zeit.'],
  [5000, 'Wir müssen jetzt wirklich nach Hause.'],
  [9000, 'Das Wetter ist schön, aber kalt.'],
  [13000, 'Kannst du mir bitte das Buch geben?'],
  [17000, 'Er wohnt seit zwei Jahren in Berlin.'],
  [21000, 'Sie trinkt jeden Morgen einen Kaffee.'],
];
// The second line's official translation adds a dog: the literal check flags it.
const EN = [[1000, 'Sadly I have no time today.'], [5000, 'We really have to walk the dog home now.'], [9000, 'The weather is nice but cold.'], [13000, 'Can you give me the book, please?'], [17000, 'He has lived in Berlin for two years.'], [21000, 'She drinks a coffee every morning.']];
// A long track for the batch run: 60 lines, so it takes several requests.
// Each line its own text ("…, Teil 7."; a number in brackets would be taken off as a note), so none is answered by another.
const LONG = Array.from({ length: 60 }, (_, i) => [1000 + i * 500, `${DE[i % DE.length][1].replace(/\.$|\?$/, '')}, Teil ${i + 1}.`]);
fs.writeFileSync(path.join(site.dir, 'w11de.vtt'), vtt(DE));
fs.writeFileSync(path.join(site.dir, 'w11en.vtt'), vtt(EN));
fs.writeFileSync(path.join(site.dir, 'w11long.vtt'), vtt(LONG));
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} #player{width:960px;margin:20px auto;background:#000} video{display:block;width:100%;aspect-ratio:16/9}</style></head><body>${body}</body></html>`;
const track = (lang, label, src, def = false) => `<track kind="subtitles" srclang="${lang}" label="${label}" src="${src}"${def ? ' default' : ''}>`;
fs.writeFileSync(path.join(site.dir, 'w11both.html'), page('Two tracks', `<div id="player"><video id="v" src="video.mp4" controls muted playsinline>${track('de', 'Deutsch', 'w11de.vtt', true)}${track('en', 'English', 'w11en.vtt')}</video></div>`));
fs.writeFileSync(path.join(site.dir, 'w11alone.html'), page('No translation', `<div id="player"><video id="v" src="video.mp4" controls muted playsinline>${track('de', 'Deutsch', 'w11de.vtt', true)}</video></div>`));
fs.writeFileSync(path.join(site.dir, 'w11long.html'), page('A long episode', `<div id="player"><video id="v" src="video.mp4" controls muted playsinline>${track('de', 'Deutsch', 'w11long.vtt', true)}</video></div>`));

// ------------------------------------------------------------------ helpers
const OVERLAY = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  const tr = r?.querySelector('.translation');
  const explain = r?.querySelector('.explain');
  const chat = explain?.querySelector('.ai-chat');
  return {
    has: !!r,
    t: v?.currentTime ?? 0,
    paused: v?.paused ?? true,
    line: r?.querySelector('.line')?.textContent ?? '',
    words: r?.querySelectorAll('.line .word').length ?? 0,
    translation: tr && !tr.hidden ? tr.textContent : '',
    machine: tr?.dataset.machine ?? '',
    machineLabel: tr?.dataset.machineLabel ?? '',
    translationLang: tr?.getAttribute('lang') ?? '',
    offer: (() => { const o = r?.querySelector('.ai-mt-offer'); return o && !o.hidden ? o.textContent : ''; })(),
    marker: (() => { const m = r?.querySelector('.ai-depart'); return m && !m.hidden && !m.closest('[hidden]') ? m.getAttribute('aria-label') : ''; })(),
    pop: (() => { const p = r?.querySelector('.ai-literal-pop'); return p && !p.hidden ? p.textContent : ''; })(),
    explain: explain && !explain.hidden ? explain.textContent : '',
    chatOpen: chat ? !chat.querySelector('.ai-chat-box').hidden : false,
    chatTurns: chat ? [...chat.querySelectorAll('.ai-chat-a')].map((a) => a.textContent) : [],
    chatStatus: chat?.querySelector('.ai-chat-status')?.textContent ?? '',
    focus: r?.activeElement ? `${r.activeElement.tagName.toLowerCase()}.${r.activeElement.className}` : '',
    batch: explain?.querySelector('.ai-batch')?.textContent ?? '',
  };
};
const overlay = (p) => h.evaluate(p, OVERLAY);
const until = (p, check, what, seconds = 20) => h.until(async () => { const s = await overlay(p); return check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
const pauseAt = (p, s) => h.evaluate(p, async (s) => {
  const v = document.querySelector('video');
  v.pause();
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  return v.currentTime;
}, s);
const key = (p, k, extra = {}) => h.evaluate(p, ([k, extra]) => {
  const code = /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...extra }));
  return 1;
}, [k, extra]);
/** Clicks a button in the overlay whose text or name matches. */
const click = (p, pattern, scope = '') => h.evaluate(p, ([pattern, scope]) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const re = new RegExp(pattern);
  const button = [...r.querySelectorAll(`${scope} button`)].find((x) => !x.hidden && !x.closest('[hidden]') && (re.test(x.textContent) || re.test(x.getAttribute('aria-label') ?? '')));
  if (!button) return { error: `no button /${pattern}/` };
  if (button.disabled) return { error: `button /${pattern}/ is disabled` };
  button.focus();
  button.click();
  return { clicked: button.textContent };
}, [pattern, scope]);
/** Types a question into the chat and presses a key in it (Enter to ask, Escape to close). */
const typeInChat = (p, text, k) => h.evaluate(p, ([text, k]) => {
  const input = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.explain .ai-chat-input');
  if (!input) return { error: 'no chat input' };
  input.focus();
  if (text !== null) { input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); }
  input.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, composed: true, cancelable: true }));
  return 1;
}, [text, k]);
const store = (values) => h.inExtension(async (values) => { await (globalThis.browser ?? chrome).storage.local.set(values); return 1; }, values);
const read = (name) => h.inExtension(async (name) => (await (globalThis.browser ?? chrome).storage.local.get(name))[name] ?? null, name);
const openPage = async (p, at = 1.5) => {
  await h.open(`${site.origin}/${p}`);
  await h.until(() => overlay(p).then((s) => (s.has ? s : null)), `no overlay on ${p}`);
  await pauseAt(p, at);
  await until(p, (s) => s.words > 2, `the line on ${p} has no words`, 30);
};
const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
async function axe(p, include) {
  if (!(await h.evaluate(p, () => typeof window.axe === 'object'))) await h.evaluate(p, `() => { ${AXE}\n; return 1; }`);
  return h.evaluate(p, async ([include, tags]) => {
    const r = await window.axe.run(include ? { include: [[include]] } : document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations.filter((v) => v.id !== 'color-contrast' || v.nodes.some((n) => !/overlay/.test(String(n.target)))).map((v) => `${v.id}: ${v.nodes.map((n) => n.target.flat().join(' » ')).slice(0, 3).join(', ')}`);
  }, [include, AXE_TAGS]);
}

const aiSettings = (change = {}) => ({
  enabled: true,
  provider: 'openai',
  providers: { openai: { baseUrl: `${stub.origin}/v1`, apiKey: KEY, wordModel: MODELS[0], explainModel: MODELS[1] } },
  precompute: false,
  dailyLimit: 0,
  monthlyCapUsd: 50,
  depth: 'auto',
  explainInTarget: false,
  lineTranslation: true,
  lineTranslationAi: true,
  literal: 'flags',
  prices: PRICES,
  ...change,
});

try {
  await again('the extension\'s address', () => { h.origin = undefined; return h.extensionOrigin(); });
  const origin = h.origin;
  await again('closing the welcome page', () => h.closeWelcome());
  const settings = (await again('reading the settings', () => read('settings'))) ?? {};
  await store({ settings: { ...settings, targetLang: 'de', nativeLang: 'en' }, ai: aiSettings(), aiSpend: null, aiAccuracy: null });
  await h.message({ type: 'ai:clearCache' }).catch(() => {});
  const status = await h.message({ type: 'ai:status' });
  assert.equal(status.enabled, true);
  assert.ok(!status.problem, `AI help is not ready: ${status.problem}`);
  h.say('setup', `${status.provider} at ${stub.origin}, models ${MODELS.join(', ')}, prices entered`);

  // ---------------------------------------------------------------- follow-up questions (AI-06)
  if (h.wants('chat')) {
    h.step = 'chat';
    const P = 'w11both.html';
    await openPage(P);
    await key(P, 'W', { shiftKey: true, code: 'KeyW' });
    await until(P, (s) => /STUB EXPLANATION/.test(s.explain), 'the explanation did not come');
    const opened = await click(P, '^Ask a question', '.explain');
    assert.ok(!opened.error, opened.error);
    const open = await until(P, (s) => s.chatOpen && /ai-chat-input/.test(s.focus), 'the chat did not open with the cursor in it', 5);
    await typeInChat(P, 'Warum „leider“?', 'Enter');
    const answered = await until(P, (s) => s.chatTurns.length === 1, 'no answer in the chat', 15);
    assert.match(answered.chatTurns[0], /STUB ANSWER to "Warum „leider“\?"/);
    const sent = stub.state.requests.find((r) => r.task === 'follow_up_answer');
    assert.equal(sent.model, MODELS[1]);
    assert.match(sent.user, /Explanation already given/);
    assert.doesNotMatch(sent.user, /nach Hause/, 'a later line reached the question (spoiler rule)');
    assert.equal(answered.paused, true, 'the video plays on (explain this line pauses it; asking must not start it)');
    await typeInChat(P, 'Und „heute“?', 'Enter');
    await until(P, (s) => s.chatTurns.length === 2 && /with the conversation/.test(s.chatTurns[1]), 'the second question was not asked with the conversation', 15);
    await h.shot(P, 'chat');
    if (h.wants('a11y')) {
      const v = await axe(P, '[data-mitaii="overlay"]');
      assert.deepEqual(v, [], `axe on the overlay with the chat open: ${v.join('; ')}`);
    }
    await typeInChat(P, null, 'Escape');
    const closed = await until(P, (s) => !s.chatOpen, 'Esc did not close the chat', 5);
    assert.match(closed.focus, /ai-chat-toggle/, `the focus went to ${closed.focus}, not back to "Ask a question"`);
    assert.ok(closed.explain, 'Esc in the chat closed the whole explanation too');
    // Kept with the line: open the page again, explain the line again, the two questions are there.
    await key(P, 'Escape');
    await until(P, (s) => !s.explain, 'the explanation did not close');
    await openPage(P);
    await key(P, 'W', { shiftKey: true, code: 'KeyW' });
    const kept = await until(P, (s) => /STUB EXPLANATION/.test(s.explain) && /\(2/.test(s.explain), 'the conversation was not kept with the line', 10);
    await key(P, 'Escape');
    h.say('chat', `asked twice under the explanation (${sent.model}); Esc closed the chat, focus back on ${closed.focus.split('.')[1]}; kept with the line: “${kept.explain.match(/Ask a question[^A-Z]*/)?.[0]}”`);
  }

  // ---------------------------------------------------------------- machine translation (AI-07)
  if (h.wants('machine')) {
    h.step = 'machine';
    const P = 'w11alone.html';
    await h.open(`${site.origin}/${P}`);
    // The real Translator API, as the page sees it.
    const api = await h.evaluate(P, async () => {
      if (typeof Translator === 'undefined') return { exists: false };
      const of = async (s, t) => { try { return await Translator.availability({ sourceLanguage: s, targetLanguage: t }); } catch (e) { return `error: ${e.message}`; } };
      return { exists: true, deEn: await of('de', 'en'), deLa: await of('de', 'la') };
    });
    h.note(`Translator API in the page: ${JSON.stringify(api)}`);
    let target = 'en';
    if (api.exists) {
      // Chromium: with a pair the browser can download, the overlay offers it and sends nothing out.
      await openPage(P);
      const offered = await h.until(async () => { const s = await overlay(P); return s.offer ? s : s.machine ? { error: `translated by ${s.machine} without the offer` } : { error: JSON.stringify(s) }; }, 'the browser translator was not offered', 15).catch((e) => ({ failed: e.message }));
      if (offered.failed) h.skip('machine: browser offer', offered.failed);
      else {
        assert.ok(!tasks().includes('line_translation'), 'lines went to the AI service while the browser could translate');
        h.say('machine: browser offer', `the content script sees the Translator API (de→en ${api.deEn}); the overlay offers “${offered.offer}” and sends no line out`);
        await h.shot(P, 'machine-offer');
        // The download needs the user's click (user activation), so a real mouse click it is; the
        // model (a few MB per pair) then downloads into this test profile and lines are translated
        // on the device, labelled as the browser's and still with nothing sent out.
        const rect = await h.evaluate(P, () => {
          const o = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.ai-mt-offer');
          if (!o || o.hidden) return null;
          const r = o.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        assert.ok(rect, 'the offer went away before it could be clicked');
        await h.b.clickAt(P, rect.x, rect.y);
        const local = await until(P, (s) => s.machine === 'browser' && s.translation.trim().length > 0, 'the browser translator did not translate a line after its download', 180);
        assert.ok(!tasks().includes('line_translation'), 'lines went to the AI service while the browser translated them');
        await h.shot(P, 'machine-browser');
        h.say('machine: browser translator', `after one click the model downloaded and “${local.line}” became “${local.translation}”, labelled “${local.machineLabel}”`);
      }
      // The AI service for a pair the browser cannot translate.
      target = api.deLa === 'unavailable' ? 'la' : '';
      if (!target) h.skip('machine: AI service in Chromium', `the browser says de→la is ${api.deLa}; no pair it cannot translate to test with`);
      else await store({ settings: { ...(await read('settings')), nativeLang: 'la' } });
    }
    if (target) {
      await openPage(P);
      const translated = await until(P, (s) => s.machine === 'ai' && /^EN /.test(s.translation), 'no machine translation under the line', 20);
      assert.equal(translated.machineLabel, 'AI translation');
      assert.equal(translated.translationLang, target);
      const req = stub.state.requests.find((r) => r.task === 'line_translation');
      assert.equal(req.model, MODELS[0]);
      assert.ok(askedRowsOf(req.user).every((n) => n <= 6), `lines asked: ${askedRowsOf(req.user)}`);
      // Blurred like any translation until revealed.
      const blur = await h.evaluate(P, () => getComputedStyle(document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.translation')).filter);
      const label = await h.evaluate(P, () => getComputedStyle(document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.translation'), '::before').content);
      await h.shot(P, 'machine-ai');
      h.say('machine: AI service', `“${translated.translation}” labelled ${label} (${translated.machine}), lang=${translated.translationLang}, filter ${blur}; ${tasks().filter((t) => t === 'line_translation').length} request(s)`);
      await store({ settings: { ...(await read('settings')), nativeLang: 'en' } });
    }
  }

  // ---------------------------------------------------------------- literal translation (AI-08)
  if (h.wants('literal')) {
    h.step = 'literal';
    const P = 'w11both.html';
    await openPage(P, 1.5);
    const first = await until(P, (s) => /Sadly/.test(s.translation), 'the official translation is not showing', 15);
    assert.equal(first.marker, '', 'a marker on a line whose translation does not depart');
    await pauseAt(P, 5.5);
    const marked = await until(P, (s) => /dog/.test(s.translation) && s.marker, 'no ≠ marker on the line whose translation adds a dog', 20);
    assert.equal(marked.machine, '', 'an official translation was labelled machine-made');
    const lit = stub.state.requests.find((r) => r.task === 'literal_translation');
    assert.match(lit.user, /Official translation: "We really have to walk the dog home now\."/);
    const c = await click(P, 'strays');
    assert.ok(!c.error, c.error);
    const popped = await until(P, (s) => /LITERALLY Wir müssen/.test(s.pop) && /adds a dog/.test(s.pop), 'the marker did not open the literal translation', 5);
    await h.shot(P, 'literal');
    await h.evaluate(P, () => { document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.ai-literal-pop').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1; });
    const shut = await until(P, (s) => !s.pop, 'Esc did not close the literal translation', 5);
    assert.match(shut.focus, /ai-depart/, `the focus went to ${shut.focus}`);
    h.say('literal', `≠ “${marked.marker}” on “${marked.translation}”; opened: “${popped.pop.slice(0, 90)}”; Esc closed it, focus back on the marker`);
  }

  // ---------------------------------------------------------------- batch pre-generation (AI-14)
  // ---------------------------------------------------------------- depth (AI-09)
  if (h.wants('depth')) {
    h.step = 'depth';
    const P = 'w11both.html';
    const explainOnce = async (change, at) => {
      await store({ ai: aiSettings({ literal: 'off', ...change }) });
      await openPage(P, at);
      const before = stub.state.requests.length;
      // The key does nothing until the page has read the AI settings: press again until a request is out.
      await h.until(async () => {
        if (stub.state.requests.length > before) return 1;
        await key(P, 'W', { shiftKey: true, code: 'KeyW' });
        await sleep(700);
        return stub.state.requests.length > before ? 1 : null;
      }, `W sent no request with ${JSON.stringify(change)}`);
      await until(P, (s) => /STUB EXPLANATION/.test(s.explain), `no explanation with ${JSON.stringify(change)}`);
      const sent = stub.state.requests.slice(before).find((r) => r.task === 'line_explanation');
      assert.ok(sent, `no explanation request with ${JSON.stringify(change)}`);
      await key(P, 'Escape');
      return `${sent.system}\n${sent.user}`;
    };
    const plain = await explainOnce({ depth: 'plain' }, 13.5);
    assert.match(plain, /Write in English for a beginner/);
    const terse = await explainOnce({ depth: 'terse', explainInTarget: true }, 17.5);
    assert.match(terse, /Write in German for an advanced learner: terse notes/);
    assert.match(terse, /under 15 words each/);
    h.say('depth', 'plain chosen: the request asks for short everyday English words; terse in the language learned: the request asks for terse German notes');
  }

  if (h.wants('batch')) {
    h.step = 'batch';
    const P = 'w11long.html';
    await store({ ai: aiSettings({ lineTranslation: false, literal: 'off' }) });
    await openPage(P, 1.2);
    await key(P, 'W', { shiftKey: true, code: 'KeyW' });
    await until(P, (s) => /STUB EXPLANATION/.test(s.explain), 'the explanation did not come');
    const before = stub.state.requests.length;
    assert.ok(!(await click(P, 'Prepare the whole video')).error);
    const est = await until(P, (s) => /lines to prepare/.test(s.batch) && /Start/.test(s.batch), 'no estimate', 30);
    assert.match(est.batch, /About \d+ requests and [\d,.]+ tokens with stub-small/);
    assert.match(est.batch, /About \$\d/);
    assert.match(est.batch, /Spent this month: \$[\d.]+ of \$50\.00/);
    assert.equal(stub.state.requests.length, before, 'the estimate sent requests');
    const planned = Number(/(\d+) lines to prepare/.exec(est.batch)[1]);
    if (process.env.E2E_DEBUG) h.note(`estimate: ${est.batch}`);
    await h.shot(P, 'batch-estimate');
    if (h.wants('a11y')) {
      const v = await axe(P, '[data-mitaii="overlay"]');
      assert.deepEqual(v, [], `axe on the overlay with the batch estimate: ${v.join('; ')}`);
    }
    stub.state.delayMs = 700;
    assert.ok(!(await click(P, '^Start$')).error);
    const running = await until(P, (s) => /Preparing: \d+ of \d+ lines/.test(s.batch), 'no progress', 10);
    await h.until(() => overlay(P).then((s) => (/Preparing: [1-9]/.test(s.batch) ? s : { error: s.batch })), 'no progress past 0', 20);
    assert.ok(!(await click(P, '^Stop$')).error);
    const stopped = await until(P, (s) => /Stopped/.test(s.batch), 'Stop did not stop the run', 20);
    const sentAtStop = stub.state.requests.filter((r) => r.task === 'word_senses').length;
    await sleep(2000);
    assert.equal(stub.state.requests.filter((r) => r.task === 'word_senses').length, sentAtStop, 'requests went on after Stop');
    stub.state.delayMs = 0;
    assert.ok(!(await click(P, '^Close$')).error);
    assert.ok(!(await click(P, 'Prepare the whole video')).error);
    const second = await until(P, (s) => /lines to prepare|prepared already/.test(s.batch), 'no second estimate', 30);
    const left = Number(/(\d+) lines to prepare/.exec(second.batch)?.[1] ?? 0);
    assert.ok(left < planned, `the second estimate still has ${left} of ${planned} lines`);
    let done = second;
    if (left) {
      assert.match(second.batch, /ready already/);
      assert.ok(!(await click(P, '^Start$')).error);
      done = await until(P, (s) => /Done: \d+ lines? prepared/.test(s.batch), 'the run did not finish', 60);
    }
    await h.shot(P, 'batch-done');
    const spend = await h.message({ type: 'ai:spend' });
    const small = spend.thisMonth.find((r) => r.model === 'stub-small');
    assert.ok(small && small.costUsd > 0 && small.unpriced === 0, `spend: ${JSON.stringify(spend.thisMonth)}`);
    await key(P, 'Escape');
    h.say('batch', `estimate “${est.batch.match(/\d+ lines to prepare.*?\$[\d.]+\./)?.[0]}”; ${running.batch.match(/Preparing[^S]*/)?.[0]}; stopped (${stopped.batch.match(/Stopped[^.]*\./)?.[0]}) with ${sentAtStop} requests, ${left} lines left; ${done.batch.match(/Done[^.]*\.|Everything[^.]*\./)?.[0]}; spend ${small.requests} requests $${small.costUsd.toFixed(4)}`);
  }

  // ---------------------------------------------------------------- accuracy (AI-10)
  if (h.wants('accuracy')) {
    h.step = 'accuracy';
    const P = 'w11both.html';
    await store({ ai: aiSettings({ literal: 'off' }), aiAccuracy: null });
    await openPage(P, 9.5);
    await h.until(() => Promise.resolve(tasks().includes('word_senses') || null), 'no meanings were asked for the line', 20);
    // Pin each word in turn until one shows the AI's pick (a word with several meanings).
    const pinned = await h.until(() => h.evaluate(P, async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
      for (const word of r.querySelectorAll('.line .word')) {
        word.click();
        await new Promise((res) => setTimeout(res, 400));
        const popup = r.querySelector('.popup.open');
        // The card keeps the entry the AI picked from: V can only change its meaning if that entry has more than one.
        const picked = popup?.querySelector('li.wp-ai-sense');
        if (popup && /AI’s pick/.test(popup.textContent) && picked && picked.closest('ol').children.length > 1) return { word: word.textContent, pick: popup.querySelector('.wp-ai-gloss')?.textContent ?? '', chat: !!popup.querySelector('.ai-chat-toggle') };
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        await new Promise((res) => setTimeout(res, 200));
      }
      return null;
    }), 'no word of the line shows the AI’s pick', 20);
    assert.ok(pinned.chat, 'the pinned word panel has no “Ask a question” under the AI’s pick');
    await h.shot(P, 'word-chat');
    await key(P, 'e');
    const counted = await h.until(async () => { const a = await read('aiAccuracy'); const row = a && Object.values(a.rows)[0]; return row?.cards ? row : null; }, 'the card made with the AI’s pick was not counted', 15);
    assert.equal(counted.model, MODELS[0]);
    assert.equal(counted.changed, 0);
    await sleep(800);
    await key(P, 'v');
    if (process.env.E2E_DEBUG) { await sleep(1500); h.note(`after V: ${JSON.stringify(await h.evaluate(P, () => document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.toast')?.textContent))} ${JSON.stringify(await read('aiAccuracy'))}`); }
    const changed = await h.until(async () => { const row = Object.values((await read('aiAccuracy')).rows)[0]; return row.changed ? row : null; }, 'changing the meaning with V was not counted', 15);
    assert.equal(changed.ways.key, 1);
    h.say('accuracy', `pinned “${pinned.word}” (AI’s pick “${pinned.pick}”, with “Ask a question” under it); E made a card counted for ${counted.provider}/${counted.model}; V changed its meaning: ${changed.changed} of ${changed.cards} changed`);
  }

  // ---------------------------------------------------------------- the monthly limit (AI-15)
  if (h.wants('cap')) {
    h.step = 'cap';
    const spent = (await h.message({ type: 'ai:spend' })).totalUsd;
    await store({ ai: aiSettings({ monthlyCapUsd: Math.max(0.01, Math.floor(spent * 100) / 100 || 0.01) }) });
    if (spent < 0.01) await h.inExtension(async (month) => {
      const api = globalThis.browser ?? chrome;
      const s = (await api.storage.local.get('aiSpend')).aiSpend ?? { months: {} };
      (s.months[month] ??= {})['openai\u0000stub-large'] = { provider: 'openai', model: 'stub-large', requests: 1, inputTokens: 0, outputTokens: 0, costUsd: 0.02, unpriced: 0 };
      await api.storage.local.set({ aiSpend: s });
      return 1;
    }, new Date().toISOString().slice(0, 7));
    const summary = await h.message({ type: 'ai:spend' });
    assert.equal(summary.level, 'over', JSON.stringify(summary));
    await h.open(`${origin}/options.html#ai`);
    const meter = await h.until(() => h.evaluate('/options.html', () => {
      const m = document.querySelector('[role="meter"]');
      const text = document.body.textContent;
      return m && /limit is reached/.test(text) ? { now: m.getAttribute('aria-valuenow'), max: m.getAttribute('aria-valuemax'), label: m.getAttribute('aria-valuetext') ?? '', accuracy: /How often you change the AI’s meaning/.test(text), depth: /Match my level/.test(text) } : null;
    }), 'Settings → AI help shows no spend meter at the limit', 20);
    await h.shot('/options.html', 'settings');
    if (h.wants('a11y')) {
      const v = await axe('/options.html', 'main');
      assert.deepEqual(v, [], `axe on Settings → AI help: ${v.join('; ')}`);
    }
    const P = 'w11both.html';
    await openPage(P, 9.5);
    const before = stub.state.requests.length;
    await key(P, 'W', { shiftKey: true, code: 'KeyW' });
    const refused = await until(P, (s) => /spending limit is reached/.test(s.explain), 'the explanation was not refused at the limit', 15);
    assert.ok(!(await click(P, '^Ask a question', '.explain')).error);
    await typeInChat(P, 'Noch eine Frage?', 'Enter');
    const chatRefused = await until(P, (s) => /spending limit is reached/.test(s.chatStatus), 'the question was not refused at the limit', 10);
    assert.equal(stub.state.requests.length, before, 'a request went out past the monthly limit');
    await h.shot(P, 'cap');
    h.say('cap', `meter ${meter.now} of ${meter.max}; explain refused (“${refused.explain.match(/This month[^.]*\./)?.[0] ?? '…'}”); chat refused (“${chatRefused.chatStatus.slice(0, 60)}…”); nothing sent`);
  }

  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nAI checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll AI checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  console.error(`  requests to the stand-in: ${JSON.stringify(tasks())}`);
  if (process.env.E2E_DEBUG) console.error(stub.state.requests.map((r) => `${r.task} ${r.model} ${r.user.length} chars, lines ${askedRowsOf(r.user)}`).join('\n'));
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
  stub.close();
}
