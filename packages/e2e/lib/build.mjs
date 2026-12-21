// Builds the test extension. On its own (a check run by hand) it builds into the extension's
// `.output/` as it always did. Under `regress.mjs`, which sets `E2E_BUILD_RUN`, each build variant
// (browser + build environment) is built once per regression run, under the build lock, and kept
// as a hard-linked copy in `target/e2e-builds/<variant>/`, so checks running side by side share
// it and a later build into `.output/` cannot change the files a running browser has loaded.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXTENSION = fileURLToPath(new URL('../../extension/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const LOCK = path.join(ROOT, 'target/.build.lock');

/** The folder `wxt build` writes for a browser, under `.output/`. */
export const outputName = (browserName) => (browserName === 'firefox' ? 'firefox-mv3' : 'chrome-mv3');

/**
 * Builds (or, in a regression run, reuses) the test extension for `browserName` with the test
 * defaults plus `env`, and points the browser launchers at it (`E2E_EXTENSION_DIR`). Returns the
 * folder that holds `<chrome-mv3|firefox-mv3>/`. Throws with the build's last lines when it fails.
 */
export function buildExtension(browserName, env = {}) {
  const full = { WXT_DEFAULT_TARGET: 'de', WXT_E2E_HOSTS: '1', ...env };
  const wxt = ['wxt', 'build', ...(browserName === 'firefox' ? ['-b', 'firefox'] : [])];
  const run = process.env.E2E_BUILD_RUN;
  try {
    if (!run) {
      execFileSync('bunx', wxt, { cwd: EXTENSION, stdio: 'pipe', env: { ...process.env, ...full } });
      delete process.env.E2E_EXTENSION_DIR;
      return path.join(EXTENSION, '.output');
    }
    const key = createHash('sha256').update(JSON.stringify(Object.entries(full).sort())).digest('hex').slice(0, 10);
    const dir = path.join(ROOT, 'target/e2e-builds', `${browserName}-${key}`);
    const name = outputName(browserName);
    // Checked again inside the lock, so two checks wanting the same variant build it only once.
    // `cp -al` links instead of copying (the packs make a build ~300 MB); wxt empties `.output/`
    // before it writes, so the next build gets new files and these links keep the old ones.
    const script = `
      if [ "$(cat "$DIR/.run" 2>/dev/null)" = "$RUN" ] && [ -d "$DIR/$NAME" ]; then exit 0; fi
      bunx ${wxt.join(' ')} >"$DIR.log" 2>&1 || { tail -30 "$DIR.log" >&2; exit 1; }
      rm -rf "$DIR" && mkdir -p "$DIR" && cp -al ".output/$NAME" "$DIR/$NAME" && printf %s "$RUN" > "$DIR/.run"`;
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    execFileSync('flock', [LOCK, 'sh', '-c', script], { cwd: EXTENSION, stdio: 'pipe', env: { ...process.env, ...full, DIR: dir, NAME: name, RUN: run } });
    process.env.E2E_EXTENSION_DIR = dir;
    return dir;
  } catch (error) {
    const out = `${error.stdout ?? ''}${error.stderr ?? ''}`.split('\n').filter((l) => !/^\s*[├└]/.test(l));
    throw new Error(`The test build failed:\n${out.slice(-30).join('\n')}`);
  }
}
