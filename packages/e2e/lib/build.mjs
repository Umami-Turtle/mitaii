// Builds the test extension. On its own (a check run by hand) it builds into the extension's
// `.output/` as it always did. Under `regress.mjs`, which sets `E2E_BUILD_RUN`, each build variant
// (browser + build environment) is built once per regression run, under a lock of its own, and kept
// as a hard-linked copy in `target/e2e-builds/<variant>/`, so checks running side by side share
// it and a later build cannot change the files a running browser has loaded. These builds go to a
// folder of their own, so they need not wait for cargo (`target/.build.lock`); when `bun run engine`
// writes the engine meanwhile, the build is made again with the finished files.
// `slot.sh` (single checks side by side) does the same with a copy per slot (`E2E_BUILD_SLOT`).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXTENSION = fileURLToPath(new URL('../../extension/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const LOCK = path.join(ROOT, 'target/.wxt.lock');
const OUT = path.join(ROOT, 'target/e2e-builds/.out');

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
    const dir = path.join(ROOT, 'target/e2e-builds', `${process.env.E2E_BUILD_SLOT ?? ''}${browserName}-${key}`);
    const name = outputName(browserName);
    // Checked again inside the lock, so two checks wanting the same variant build it only once.
    // `cp -al` links instead of copying (the packs make a build ~300 MB); wxt empties its folder
    // before it writes, so the next build gets new files and these links keep the old ones.
    const script = `
      if [ "$(cat "$DIR/.run" 2>/dev/null)" = "$RUN" ] && [ -d "$DIR/$NAME" ]; then exit 0; fi
      engine() { find ../engine/pkg -type f -printf '%p %T@ %s\\n' | sort | sha256sum; }
      for try in 1 2 3 4; do
        before=$(engine)
        bunx ${wxt.join(' ')} >"$DIR.log" 2>&1; code=$?
        [ "$before" = "$(engine)" ] && break
        code=1; echo "the engine was rebuilt during this build" >>"$DIR.log"; sleep 5
      done
      [ "$code" = 0 ] || { tail -30 "$DIR.log" >&2; exit 1; }
      rm -rf "$DIR" && mkdir -p "$DIR" && cp -al "$MITAII_OUT_DIR/$NAME" "$DIR/$NAME" && printf %s "$RUN" > "$DIR/.run"`;
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    execFileSync('flock', [LOCK, 'sh', '-c', script], { cwd: EXTENSION, stdio: 'pipe', env: { ...process.env, ...full, DIR: dir, NAME: name, RUN: run, MITAII_OUT_DIR: OUT } });
    process.env.E2E_EXTENSION_DIR = dir;
    return dir;
  } catch (error) {
    const out = `${error.stdout ?? ''}${error.stderr ?? ''}`.split('\n').filter((l) => !/^\s*[├└]/.test(l));
    throw new Error(`The test build failed:\n${out.slice(-30).join('\n')}`);
  }
}
