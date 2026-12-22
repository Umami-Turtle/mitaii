// Builds the engine: cargo, then the bindings into pkg/ (`bun run engine` at the repository's root).
// Panic messages name source files by their path. The builder's own folders are cut out of them, so that nothing
// about the computer it was built on ends up in a published build.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const root = fileURLToPath(new URL('../../..', import.meta.url)).replace(/[\\/]$/, '');
const run = (command, args, env = {}) => {
  const { status, error } = spawnSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  if (status !== 0) { console.error(error?.message ?? `${command} failed`); process.exit(status || 1); }
};
// The last one that fits a path counts, so the narrower folder comes last. Flags are split at \x1f: folders may hold spaces.
const flags = ['-C', 'target-feature=+simd128', `--remap-path-prefix=${homedir()}=~`, `--remap-path-prefix=${root}=mitaii`];
run('cargo', ['build', '-p', 'mitaii-wasm', '-p', 'mitaii-optimise', '--release', '--target', 'wasm32-unknown-unknown'], { CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') });
const bind = (name, out) => run('wasm-bindgen', ['--target', 'web', '--omit-default-module-path', '--out-dir', out, `../../target/wasm32-unknown-unknown/release/${name}.wasm`]);
bind('mitaii_wasm', 'pkg');
run('bun', ['scripts/patch-bindings.mjs']);
bind('mitaii_optimise', 'pkg/optimise');
