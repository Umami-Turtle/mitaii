// Live check of the subtitle sources that need a key: search, download, read. Keys come from the
// repository's .env.local (see .env.example); sources without one are skipped. Gestdown, which needs
// no key, is covered by sites.mjs and wave7-subs.mjs. Also checks the ranking of the results (W34, ACQ-20).
//
//   node sources.mjs <chromium|firefox> [--visible]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchChromium, launchFirefox } from './lib/browsers.mjs';
import { startSite } from './lib/site.mjs';

const args = process.argv.slice(2);
const browserName = args[0];
if (!['chromium', 'firefox'].includes(browserName)) { console.error('usage: node sources.mjs <chromium|firefox> [--visible]'); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const EXTENSION = `${ROOT}packages/extension/`;

/** KEY=value lines of .env.local, then the environment. */
function localEnv() {
  const file = `${ROOT}.env.local`;
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : [];
  const fromFile = Object.fromEntries(lines.map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2')]));
  return { ...fromFile, ...process.env };
}
const env = localEnv();
const CASES = [
  // OpenSubtitles' key is built in (wxt.config.ts reads the same file); the others are the learner's.
  { provider: 'opensubtitles', key: env.OPENSUBTITLES_API_KEY, builtIn: true, query: { title: 'Dark', season: 1, episode: 1, lang: 'de' } },
  { provider: 'subdl', key: env.SUBDL_API_KEY, query: { title: 'Dark', season: 1, episode: 1, lang: 'de' } },
  { provider: 'jimaku', key: env.JIMAKU_API_KEY, query: { title: 'Sousou no Frieren', episode: 1, lang: 'ja' } },
];
const runnable = CASES.filter((c) => c.key);
for (const c of CASES.filter((c) => !c.key)) console.log(`- ${c.provider}: no key in .env.local, skipped`);
if (!runnable.length) { console.log('Nothing to test: put keys in .env.local (see .env.example).'); process.exit(0); }

execFileSync('bunx', ['wxt', 'build', ...(browserName === 'firefox' ? ['-b', 'firefox'] : [])], { cwd: EXTENSION, stdio: 'ignore', env: { ...process.env, WXT_DEFAULT_TARGET: 'de', WXT_E2E_HOSTS: '1' } });
const site = await startSite();
const b = await (browserName === 'firefox' ? launchFirefox : launchChromium)({ hidden: !args.includes('--visible') });
console.log(b.version);
let failed = false;
try {
  // The manager window is an extension page: from there the test can talk to the background.
  await sleep(2000);
  await b.goto(`${site.origin}/plain.html`);
  for (let i = 0; i < 60 && !(await b.evaluate('plain.html', () => !!document.querySelector('[data-mitaii="overlay"]')).catch(() => false)); i++) await sleep(500);
  await b.evaluate('plain.html', () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'S', shiftKey: true, bubbles: true })); return 1; });
  for (let i = 0; i < 20 && !(await b.tabs()).some((u) => u.includes('/subtitles.html')); i++) await sleep(500);
  const own = Object.fromEntries(runnable.filter((c) => !c.builtIn).map((c) => [c.provider, c.key]));
  await b.evaluate('/subtitles.html', (keys) => (globalThis.browser ?? chrome).storage.local.set({ sourceKeys: keys }).then(() => 1), own);

  for (const c of runnable) {
    try {
      const outcome = await b.evaluate('/subtitles.html', (query) => (globalThis.browser ?? chrome).runtime.sendMessage({ type: 'searchSubtitles', query }), c.query);
      assert.ok(outcome.ok, `search failed: ${outcome.error}`);
      const mine = outcome.value.results.filter((r) => r.provider === c.provider);
      const problem = [...outcome.value.errors, ...outcome.value.skipped].find((e) => e.provider === c.provider);
      assert.ok(mine.length, `no results (${JSON.stringify(problem ?? 'no error reported')})`);
      // W34 (ACQ-20): results come ranked, best first, each with its score and reasons; machine translations last.
      const all = outcome.value.results;
      assert.ok(all.every((r) => typeof r.score === 'number'), 'results carry no ranking score');
      assert.ok(all.every((r, i) => i === 0 || all[i - 1].score >= r.score), 'results are not in ranking order');
      const firstMachine = all.findIndex((r) => r.machineTranslated);
      assert.ok(firstMachine < 0 || all.slice(firstMachine).every((r) => r.machineTranslated || r.score <= all[firstMachine].score), 'a machine translation ranks above a better file');
      for (const r of mine.slice(0, 3)) console.log(`    ${r.score.toFixed(1).padStart(5)}  ${r.name.slice(0, 60)}  ${r.reasons.map((x) => x.key + (x.good === false ? '-' : '')).join(' ')}`);
      const download = await b.evaluate('/subtitles.html', (args) => (globalThis.browser ?? chrome).runtime.sendMessage({ type: 'downloadSubtitle', ...args }), { result: mine[0], season: c.query.season, episode: c.query.episode });
      assert.ok(download.ok, `download failed: ${download.error}`);
      const { cues, name, encoding, lang } = download.value;
      assert.ok(cues.length > 50, `only ${cues.length} lines in ${name}`);
      console.log(`✓ ${c.provider}: ${mine.length} results; “${mine[0].name.slice(0, 60)}” → ${name} (${encoding ?? '?'}, ${lang ?? '?'}), ${cues.length} lines, e.g. “${cues[Math.min(20, cues.length - 1)].text.replace(/\n/g, ' ')}”`);
    } catch (error) {
      failed = true;
      console.log(`✗ ${c.provider}: ${error.message}`);
    }
  }
} finally {
  await b.close();
  site.close();
}
process.exitCode = failed ? 1 : 0;
