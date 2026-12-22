// The whole browser regression, in lanes side by side:
//
//   node packages/e2e/regress.mjs [--lanes 3] [--browsers firefox,chromium] [--out dir] [--no-retry] [script ...]
//
// Each lane has its own browser debugging port and local site port, so checks run side by side.
// Every build variant (browser + build settings) is built once per run, not once per check
// (lib/build.mjs). Checks that hold a fixed port (EXCLUSIVE) run one at a time after the rest.
// The longest checks start first (durations of earlier runs are kept in target/e2e-regress/).
// A failed check runs once more on its own at the end: passing then is reported as flaky, not
// as passed. Exit code 0 only when every check passed (flaky ones included).
//
// Without script names it runs DEFAULT_SCRIPTS. Logs, screenshots and status.json go to --out
// (default target/e2e-regress/<time>/).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const E2E = fileURLToPath(new URL('./', import.meta.url));

export const DEFAULT_SCRIPTS = [
  'wave12-cjk', 'wave12-german', 'wave12-langs', 'wave12-popup', 'wave12-read', 'wave12-review', 'wave12-watch',
  'wave13-ai', 'wave13-comfort', 'wave13-langs', 'wave13-next', 'wave13-sites', 'wave13-sync',
  'wave11-ai', 'wave11-depth', 'wave11-know', 'wave11-langs', 'wave11-library', 'wave11-manga',
  'wave10-manga', 'wave10-manga-ocr', 'wave10-mining', 'wave10-reader', 'wave10-review', 'wave10-subs',
  'wave9-dict', 'wave9-read', 'wave9-setup', 'wave9-watch',
  'wave7-know', 'wave7-lang', 'wave7-review', 'wave7-subs',
  'a11y', 'learner', 'sites', 'packs', 'ocr-pause',
  'p1', 'data', 'media', 'audio', 'local-video', 'run', 'netflix-fake', 'ui-shots',
];
/** Checks bound to a fixed port: wave10-mining's fake AnkiConnect needs 8765 (and its site 8764). */
const EXCLUSIVE = new Set(['wave10-mining']);
/** Checks that read the picture and so load every core; never two of them at once. */
const HEAVY = new Set(['wave10-manga-ocr', 'wave11-manga', 'ocr-pause']);
const TIMEOUT_MS = 30 * 60_000;

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const valued = new Set(['--lanes', '--browsers', '--out']);
const scripts = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1])).map((s) => s.replace(/\.mjs$/, ''));
const lanes = Math.max(1, Number(flag('lanes', 3)));
const browsers = flag('browsers', 'firefox,chromium').split(',');
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const out = path.resolve(flag('out', path.join(ROOT, 'target/e2e-regress', stamp)));
const retry = !args.includes('--no-retry');
const durationsFile = path.join(ROOT, 'target/e2e-regress/durations.json');
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(path.dirname(durationsFile), { recursive: true });

const known = (() => { try { return JSON.parse(fs.readFileSync(durationsFile, 'utf8')); } catch { return {}; } })();
const tasks = (scripts.length ? scripts : DEFAULT_SCRIPTS).flatMap((s) => browsers.map((b) => ({ script: s, browser: b, key: `${s} ${b}` })));
for (const t of tasks) if (!fs.existsSync(path.join(E2E, `${t.script}.mjs`))) { console.error(`no such check: ${t.script}`); process.exit(2); }
const byLength = (a, b) => (known[b.key] ?? 120_000) - (known[a.key] ?? 120_000);
const shared = tasks.filter((t) => !EXCLUSIVE.has(t.script)).sort(byLength);
const exclusive = tasks.filter((t) => EXCLUSIVE.has(t.script));

const env = { ...process.env, E2E_BUILD_RUN: stamp, TMPDIR: process.env.TMPDIR ?? path.join(ROOT, 'target/tmp'), E2E_NO_GPU: process.env.E2E_NO_GPU ?? '1' };
fs.mkdirSync(env.TMPDIR, { recursive: true });
const results = new Map();
const started = Date.now();
const secs = (ms) => `${Math.round(ms / 1000)} s`;

/**
 * Ports of lane `n`: never 8765/8764 (wave10-mining), 9333 or 6080 (checks run by hand). Checks that
 * start servers of their own put them 100 to 999 above the site's port, so the lanes lie 1,000 apart.
 */
const ports = (n) => ({ E2E_CDP_PORT: String(9400 + n), E2E_RDP_PORT: String(6100 + n), E2E_SITE_PORT: String(21000 + n * 1000) });

/** Stops a browser a check left running on this lane's port (a crash, a timeout). */
function sweep(lane) {
  const p = ports(lane);
  for (const pattern of [`remote-debugging-port=${p.E2E_CDP_PORT} `, `start-debugger-server ${p.E2E_RDP_PORT} `]) {
    try { execFileSync('pkill', ['-f', pattern], { stdio: 'ignore' }); } catch { /* none left */ }
  }
}

function runOne(task, lane, attempt) {
  return new Promise((resolve) => {
    const name = `${task.script}-${task.browser}${attempt > 1 ? '-retry' : ''}`;
    const log = fs.openSync(path.join(out, `${name}.log`), 'w');
    const t0 = Date.now();
    const child = spawn('node', [path.join(E2E, `${task.script}.mjs`), task.browser, '--shots', path.join(out, `shots-${name}`)], {
      cwd: ROOT, env: { ...env, ...ports(lane) }, stdio: ['ignore', log, log], detached: true,
    });
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, TIMEOUT_MS);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      fs.closeSync(log);
      sweep(lane);
      const ms = Date.now() - t0;
      const ok = code === 0;
      console.log(`${ok ? '✓' : '✗'} ${task.key}${attempt > 1 ? ' (again)' : ''}  ${secs(ms)}  lane ${lane}${ok ? '' : `  exit ${code ?? signal} → ${name}.log`}`);
      resolve({ ok, ms });
    });
  });
}

async function runLanes(queue, count) {
  let heavyRunning = 0;
  const lane = async (n) => {
    for (;;) {
      // Take the first task that may start now (a heavy one waits while another heavy one runs).
      const i = queue.findIndex((t) => !HEAVY.has(t.script) || heavyRunning === 0);
      if (i < 0) { if (!queue.length) return; await new Promise((r) => setTimeout(r, 1000)); continue; }
      const [task] = queue.splice(i, 1);
      const heavy = HEAVY.has(task.script);
      if (heavy) heavyRunning++;
      const first = await runOne(task, n, 1);
      if (heavy) heavyRunning--;
      results.set(task.key, { ...task, ...first, status: first.ok ? 'passed' : 'failed' });
      if (first.ok) known[task.key] = first.ms;
    }
  };
  await Promise.all(Array.from({ length: count }, (_, n) => lane(n)));
}

console.log(`${tasks.length} checks, ${lanes} lanes, logs in ${out}`);
await runLanes(shared, lanes);
await runLanes(exclusive, 1);
const failed = [...results.values()].filter((r) => !r.ok);
if (retry && failed.length) {
  console.log(`\nrunning ${failed.length} failed check(s) again, one at a time`);
  for (const r of failed) {
    const again = await runOne(r, 0, 2);
    if (again.ok) results.set(r.key, { ...r, status: 'flaky', retryMs: again.ms });
  }
}
fs.writeFileSync(durationsFile, JSON.stringify(known, null, 1));
const all = [...results.values()];
const count = (s) => all.filter((r) => r.status === s).length;
fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify({ run: stamp, lanes, wallMs: Date.now() - started, results: all.map(({ key, status, ms }) => ({ key, status, ms })) }, null, 1));
console.log(`\n${count('passed')} passed, ${count('flaky')} flaky, ${count('failed')} failed in ${secs(Date.now() - started)} (${lanes} lanes)`);
for (const r of all.filter((x) => x.status !== 'passed')) console.log(`  ${r.status}: ${r.key} → ${out}/${r.script}-${r.browser}.log`);
process.exit(count('failed') ? 1 : 0);
