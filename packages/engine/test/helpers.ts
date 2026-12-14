import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initEngine, MANIFEST_FILE, PACK_FILE, loadLanguage, type Language, type PackManifest } from '../src/index';

/** Loads the WebAssembly module from the build output. */
export async function startEngine(): Promise<void> {
  await initEngine(await readFile(new URL('../pkg/mitaii_wasm_bg.wasm', import.meta.url)));
}

// Language packs are built with `cargo run --release -p mitaii-pack` and are not in the repository.
const packDir = (lang: string) => fileURLToPath(new URL(`../../extension/public/packs/${lang}/`, import.meta.url));

/** True when the language's pack (and its tokeniser files, when it has any) has been built. */
export function hasPack(lang: string): boolean {
  return existsSync(packDir(lang) + PACK_FILE) && (lang === 'de' || existsSync(packDir(lang) + 'tokenizer/metadata.json'));
}

export async function openLanguage(lang: string, withTokenizer = true): Promise<Language> {
  const dir = packDir(lang);
  const manifest = JSON.parse(await readFile(dir + MANIFEST_FILE, 'utf8')) as PackManifest;
  const files: Record<string, Uint8Array> = {};
  if (withTokenizer && manifest.tokenizer) {
    for (const name of manifest.tokenizer.files) files[name] = await readFile(`${dir}${manifest.tokenizer.dir}/${name}`);
  }
  return loadLanguage(await readFile(dir + PACK_FILE), files);
}
