// AI help against a real service, kept cheap.
//
// Anthropic (default): Haiku for everything, a daily cap of 12 requests, four short lines. The key
// is read from a file named by MITAII_AI_KEY_FILE.
//
// OpenRouter (`--provider openrouter`, AI-05, W32): the free models router `openrouter/free` (the
// extension's own Test connection lists the free models too), the same checks, and
// usage counted with a cost of 0. The key is read from a file named by MITAII_OPENROUTER_KEY_FILE.
// Free models allow about 20 requests a minute: a step that hits the limit waits a minute and tries
// once more, then fails saying so.
//
// Either way the key is written only into the test browser's storage and never printed: errors
// from that step are replaced by a fixed message, and everything this script prints has the key
// masked.
//
//   MITAII_AI_KEY_FILE=/path/to/key node ai.mjs <chromium|firefox>
//   MITAII_OPENROUTER_KEY_FILE=/path/to/key node ai.mjs <chromium|firefox> --provider openrouter
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setUp, sleep } from './lib/harness.mjs';

const args = process.argv.slice(2);
const provider = args.includes('--provider') ? args[args.indexOf('--provider') + 1] : 'anthropic';
if (!['anthropic', 'openrouter'].includes(provider)) { console.error(`unknown provider “${provider}” (anthropic or openrouter)`); process.exit(2); }
const openrouter = provider === 'openrouter';
const keyFile = openrouter ? process.env.MITAII_OPENROUTER_KEY_FILE : process.env.MITAII_AI_KEY_FILE;
if (!keyFile || !fs.existsSync(keyFile)) { console.log(`No key file (${openrouter ? 'MITAII_OPENROUTER_KEY_FILE' : 'MITAII_AI_KEY_FILE'}): nothing to check.`); process.exit(0); }
let apiKey;
try {
  apiKey = fs.readFileSync(keyFile, 'utf8').trim();
} catch {
  console.error('could not read the key file');
  process.exit(1);
}
// Nothing printed may carry the key, whatever produced the text.
for (const name of ['log', 'error', 'warn']) {
  const original = console[name].bind(console);
  console[name] = (...parts) => original(...parts.map((p) => (typeof p === 'string' && apiKey ? p.split(apiKey).join('***') : p)));
}

// OpenRouter's host is not among the test build's granted hosts: grant every host, as "All sites" would.
const h = await setUp('ai.mjs', openrouter ? { env: { WXT_E2E_ALL_SITES: '1' } } : {});
const { b, site } = h;
let MODEL = openrouter ? 'openrouter/free' : 'claude-haiku-5-5';
const RATE = /limit for free models|busy or your plan/i;

/** Sends an AI message; on a free model's rate limit, waits a minute and tries once more. */
async function ai(message) {
  const answer = await h.message(message);
  if (answer?.state === 'error' && RATE.test(answer.error) && openrouter) {
    console.log(`  (rate limited: ${answer.error} Waiting a minute.)`);
    await sleep(61_000);
    const again = await h.message(message);
    if (again?.state === 'error' && RATE.test(again.error)) throw new Error(`still rate limited after a minute: ${again.error}`);
    return again;
  }
  return answer;
}

async function store(model) {
  try {
    await h.inExtension(async ({ apiKey, model, provider }) => {
      const api = globalThis.browser ?? chrome;
      const settings =
        provider === 'openrouter'
          ? { baseUrl: 'https://openrouter.ai/api/v1', apiKey, wordModel: model, explainModel: model }
          : { baseUrl: 'https://api.anthropic.com', apiKey, wordModel: model, explainModel: model };
      await api.storage.local.set({ ai: { enabled: true, provider, providers: { [provider]: settings }, precompute: true, dailyLimit: 12 } });
      return 1;
    }, { apiKey, model, provider });
  } catch {
    throw new Error('could not store the AI settings in the test browser (details withheld: they would contain the key)');
  }
}

try {
  h.step = 'settings';
  await h.extensionOrigin();
  await store(MODEL);
  if (openrouter) {
    // Test connection checks the key (free) and lists the free models, best suited first.
    const test = await h.message({ type: 'ai:test' });
    assert.ok(test?.ok, `Test connection failed: ${test?.message}`);
    assert.ok(test.freeModels?.length, 'OpenRouter lists no free model');
    // The free models router stays: single free models are often rate-limited upstream, and
    // "Use a free model" in Settings takes the router too.
    assert.ok(!test.freeModels.some((m) => /lyria|toolcall/.test(m)), `a music or tool-call-only model is listed as free: ${test.freeModels.join(', ')}`);
    h.say('test connection', `${test.message} ${test.freeModels.length} free, e.g. ${test.freeModels.slice(0, 4).join(', ')}`);
  }
  const status = await h.message({ type: 'ai:status' });
  assert.ok(status.enabled && !status.problem, `AI is not ready: ${status.problem}`);
  h.say('settings', `${openrouter ? 'OpenRouter' : 'Anthropic'}, ${MODEL} for words and explanations, at most 12 requests`);

  // ---- the meaning chosen for the line, precomputed while the line plays, shown in the popup
  h.step = 'senses';
  await h.open(`${site.origin}/words.html`);
  await b.evaluate('words.html', async () => { const v = document.querySelector('video'); v.currentTime = 0.5; await v.play().catch(() => {}); return 1; });
  // A free model takes 5–15 s (Tested 2026-12-15), longer than the line is shown (3.5 s): stop on it
  // so the answer has a line to land on.
  if (openrouter) { await sleep(1500); await b.evaluate('words.html', () => { const v = document.querySelector('video'); v.pause(); v.currentTime = 2; return 1; }); }
  await sleep(2500);
  const pick = await h.until(() => b.evaluate('words.html', async () => {
    const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
    const word = r && [...r.querySelectorAll('.word')].find((w) => w.textContent === 'Hause');
    if (!word) return null;
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
    word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 900));
    const text = r.querySelector('.popup')?.innerText.replace(/\n+/g, ' | ') ?? '';
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
    return /AI/.test(text) ? text : null;
  }), 'no AI pick in the popup for “Hause”', openrouter ? 120 : 40);
  h.say('senses', pick.match(/[^|]*AI[^|]*(\|[^|]*)?/)?.[0].trim().slice(0, 120));

  // ---- explain this line
  h.step = 'explain';
  const explained = await ai({ type: 'ai:explain', lang: 'de', lines: [{ index: 0, text: 'Auf jeden Fall bleibe ich zu Hause.' }], line: 0, learnerLang: 'en' });
  const meaning = explained?.explanation?.meaning ?? explained?.meaning ?? JSON.stringify(explained).slice(0, 200);
  assert.ok(meaning && meaning.length > 10, `no explanation: ${JSON.stringify(explained).slice(0, 300)}`);
  h.say('explain', String(meaning).slice(0, 140));

  // ---- an English meaning translated into the learner's language, labelled as AI
  h.step = 'translate';
  const translated = await ai({ type: 'ai:translateGloss', lang: 'de', headword: 'Stiefel', entryId: 1, sense: 0, gloss: 'boot (footwear covering the foot and lower leg)', glossLang: 'en', learnerLang: 'fr' });
  const text = translated?.gloss ?? translated?.translation ?? JSON.stringify(translated);
  assert.ok(text && !/boot \(footwear/.test(text), `no translation: ${JSON.stringify(translated).slice(0, 300)}`);
  h.say('translate', `“boot …” in French: ${String(text).slice(0, 80)}`);

  // ---- what it cost
  const usage = await h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('aiUsage')).aiUsage ?? null);
  h.say('usage', JSON.stringify(usage));
  assert.ok(usage?.requests > 0, 'no request was counted');
  if (openrouter) assert.equal(usage.costUsd ?? 0, 0, `a free model cost something: ${JSON.stringify(usage)}`);
  console.log(`\nAI checks passed in ${b.version}.`);
} catch (e) {
  console.error(`\n✗ ${h.step}: ${e.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
