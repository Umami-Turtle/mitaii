/**
 * Adds one function to the JavaScript glue wasm-bindgen generates, so the
 * wrapper (src/index.ts) can start a fresh WebAssembly instance after a crash
 * (PLAT-21). The glue keeps its instance in private variables and never lets
 * go of it; this exposes a reset that forgets it and hands back the compiled
 * module, which `initSync` or the default init then instantiate again.
 *
 * Runs after every `wasm-bindgen` in `bun run build`. It checks the glue still
 * has the variables it relies on (wasm-bindgen is pinned in
 * crates/mitaii-wasm/Cargo.toml), and does nothing when already applied.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const MARK = '// mitaii: reset after a crash';
const js = new URL('../pkg/mitaii_wasm.js', import.meta.url);
const dts = new URL('../pkg/mitaii_wasm.d.ts', import.meta.url);

const glue = readFileSync(js, 'utf8');
if (!glue.includes(MARK)) {
  for (const needed of ['let wasmModule, wasmInstance, wasm;', 'let __wbg_init_promise;', 'if (wasm !== undefined) return wasm;']) {
    if (!glue.includes(needed)) {
      throw new Error(`patch-bindings: the wasm-bindgen glue no longer contains "${needed}"; update scripts/patch-bindings.mjs`);
    }
  }
  writeFileSync(
    js,
    `${glue}
${MARK} (scripts/patch-bindings.mjs)
export function __mitaiiReset() {
    const module = wasmModule;
    wasm = undefined;
    wasmInstance = undefined;
    wasmModule = undefined;
    __wbg_init_promise = undefined;
    return module;
}
`,
  );
  const types = readFileSync(dts, 'utf8');
  writeFileSync(
    dts,
    `${types}
${MARK}
/** Forgets the current instance (its objects must not be used again) and returns the compiled module. */
export function __mitaiiReset(): WebAssembly.Module | undefined;
`,
  );
}
