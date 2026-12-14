// AI help against the real Anthropic API, kept cheap: Haiku for everything, a daily cap of 12
// requests, four short lines. The key is read from a file named by MITAII_AI_KEY_FILE, written
// only into the test browser's storage, and never printed (errors from that step are replaced by
// a fixed message).
//
//   MITAII_AI_KEY_FILE=/path/to/key node ai.mjs <chromium|firefox>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setUp, sleep } from './lib/harness.mjs';

const keyFile = process.env.MITAII_AI_KEY_FILE;
if (!keyFile || !fs.existsSync(keyFile)) { console.log('No key file (MITAII_AI_KEY_FILE): nothing to check.'); process.exit(0); }

const h = await setUp('ai.mjs');
const { b, site } = h;
const MODEL = 'claude-haiku-5-5';
try {
  h.step = 'settings';
  await h.extensionOrigin();
  try {
    const apiKey = fs.readFileSync(keyFile, 'utf8').trim();
    await h.inExtension(async ({ apiKey, model }) => {
      const api = globalThis.browser ?? chrome;
      const anthropic = { baseUrl: 'https://api.anthropic.com', apiKey, wordModel: model, explainModel: model };
      await api.storage.local.set({ ai: { enabled: true, provider: 'anthropic', providers: { anthropic }, precompute: true, dailyLimit: 12 } });
      return 1;
    }, { apiKey, model: MODEL });
  } catch {
    throw new Error('could not store the AI settings in the test browser (details withheld: they would contain the key)');
  }
  const status = await h.message({ type: 'ai:status' });
  assert.ok(status.enabled && !status.problem, `AI is not ready: ${status.problem}`);
  h.say('settings', `Anthropic, ${MODEL} for words and explanations, at most 12 requests`);

  // ---- the meaning chosen for the line, precomputed while the line plays, shown in the popup
  h.step = 'senses';
  await h.open(`${site.origin}/words.html`);
  await b.evaluate('words.html', async () => { const v = document.querySelector('video'); v.currentTime = 0.5; await v.play().catch(() => {}); return 1; });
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
  }), 'no AI pick in the popup for “Hause”', 40);
  h.say('senses', pick.match(/[^|]*AI[^|]*(\|[^|]*)?/)?.[0].trim().slice(0, 120));

  // ---- explain this line
  h.step = 'explain';
  const explained = await h.message({ type: 'ai:explain', lang: 'de', lines: [{ index: 0, text: 'Auf jeden Fall bleibe ich zu Hause.' }], line: 0, learnerLang: 'en' });
  const meaning = explained?.explanation?.meaning ?? explained?.meaning ?? JSON.stringify(explained).slice(0, 200);
  assert.ok(meaning && meaning.length > 10, `no explanation: ${JSON.stringify(explained).slice(0, 300)}`);
  h.say('explain', String(meaning).slice(0, 140));

  // ---- an English meaning translated into the learner's language, labelled as AI
  h.step = 'translate';
  const translated = await h.message({ type: 'ai:translateGloss', lang: 'de', headword: 'Stiefel', entryId: 1, sense: 0, gloss: 'boot (footwear covering the foot and lower leg)', glossLang: 'en', learnerLang: 'fr' });
  const text = translated?.gloss ?? translated?.translation ?? JSON.stringify(translated);
  assert.ok(text && !/boot \(footwear/.test(text), `no translation: ${JSON.stringify(translated).slice(0, 300)}`);
  h.say('translate', `“boot …” in French: ${String(text).slice(0, 80)}`);

  // ---- what it cost
  const usage = await h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('aiUsage')).aiUsage ?? null);
  h.say('usage', JSON.stringify(usage));
  console.log(`\nAI checks passed in ${b.version}.`);
} catch (e) {
  console.error(`\n✗ ${h.step}: ${e.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
