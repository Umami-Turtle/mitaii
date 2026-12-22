/**
 * PLAT-23: the built WebAssembly engine as files, so that people without a Rust toolchain can build the extension.
 *
 *   bun run engine:fetch [--from <url or folder>]   downloads a published engine into packages/engine/pkg
 *   bun run engine:pack  [--dist <folder>]          writes the engine built here to dist/engine, ready to publish
 *
 * `engine.json` lists the files with their SHA-256, which every download is checked against, and a fingerprint of
 * the Rust sources they were built from. When the sources here differ, fetching says so: the engine still works
 * for changes to pages and site adapters, but not when the TypeScript side already expects something newer.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const ROOT = resolve(import.meta.dir, '..');
const PKG = join(ROOT, 'packages/engine/pkg');
export const DEFAULT_FROM = 'https://github.com/Umami-Turtle/mitaii/releases/download/engine/';
const LIST = 'engine.json';
/** What the engine is built from. */
const SOURCES = ['Cargo.toml', 'Cargo.lock', 'crates/mitaii-core/Cargo.toml', 'crates/mitaii-core/src', 'crates/mitaii-wasm', 'crates/mitaii-optimise', 'packages/engine/package.json', 'packages/engine/scripts'];

export interface EngineList {
  format: 1;
  /** Fingerprint of the sources (`sourcesHash`). */
  sources: string;
  files: { path: string; asset: string; size: number; sha256: string }[];
}

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

function filesUnder(path: string): string[] {
  if (!existsSync(path)) return [];
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name));
}

/** One hash over the names and contents of the Rust sources; line ends do not count (Windows checkouts). */
export function sourcesHash(root = ROOT): string {
  const hash = createHash('sha256');
  const files = SOURCES.flatMap((s) => (/\.\w+$/.test(s) ? [join(root, s)] : filesUnder(join(root, s))));
  for (const file of files.map((f) => relative(root, f).split(sep).join('/')).sort()) {
    hash.update(`${file}\0${readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')}\0`);
  }
  return hash.digest('hex').slice(0, 16);
}

export function pack(dist: string, pkg = PKG, sources = sourcesHash()): EngineList {
  const files = filesUnder(pkg).sort();
  if (!files.length) throw new Error('no engine here: build it first with `bun run engine`');
  mkdirSync(dist, { recursive: true });
  const list: EngineList = { format: 1, sources, files: [] };
  for (const file of files) {
    const path = relative(pkg, file).split(sep).join('/');
    const bytes = readFileSync(file);
    const asset = `${path.replaceAll('/', '--')}.gz`;
    writeFileSync(join(dist, asset), gzipSync(bytes, { level: 9 }));
    list.files.push({ path, asset, size: bytes.length, sha256: sha256(bytes) });
  }
  writeFileSync(join(dist, LIST), `${JSON.stringify(list, null, 1)}\n`);
  return list;
}

async function read(from: string, name: string): Promise<Uint8Array> {
  if (!/^https?:/.test(from)) return readFileSync(join(resolve(from), name));
  const url = `${from.replace(/\/*$/, '/')}${name}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Fetches and checks every file before writing any of them. */
export async function fetchEngine(from: string, pkg = PKG): Promise<EngineList> {
  const list = JSON.parse(new TextDecoder().decode(await read(from, LIST))) as EngineList;
  if (list.format !== 1 || !Array.isArray(list.files) || !list.files.length) throw new Error(`${LIST}: not a list this version can read`);
  for (const f of list.files) {
    // Names come from outside: only plain paths below the folder.
    if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(f.path) || !/^[\w-][\w.-]*$/.test(f.asset)) throw new Error(`${LIST}: unexpected file name ${JSON.stringify(f.path)}`);
  }
  const contents = await Promise.all(
    list.files.map(async (f) => {
      const bytes = new Uint8Array(gunzipSync(await read(from, f.asset)));
      if (bytes.length !== f.size || sha256(bytes) !== f.sha256) throw new Error(`${f.asset}: the content does not match its checksum`);
      return bytes;
    }),
  );
  rmSync(pkg, { recursive: true, force: true });
  list.files.forEach((f, i) => {
    mkdirSync(dirname(join(pkg, f.path)), { recursive: true });
    writeFileSync(join(pkg, f.path), contents[i]!);
  });
  return list;
}

if (import.meta.main) {
  const [command, flag, value] = process.argv.slice(2);
  try {
    if (command === 'pack' && (!flag || (flag === '--dist' && value))) {
      const dist = value ? resolve(value) : join(ROOT, 'dist/engine');
      const list = pack(dist);
      console.log(`${list.files.length} files written to ${dist} (sources ${list.sources})`);
    } else if (command === 'fetch' && (!flag || (flag === '--from' && value))) {
      const list = await fetchEngine(value ?? DEFAULT_FROM);
      console.log(`engine written to packages/engine/pkg (${list.files.length} files, checksums right)`);
      if (list.sources !== sourcesHash()) console.warn('Note: it was built from other Rust sources than the ones here. If a page or test misses a function, build the engine yourself (`bun run engine`).');
    } else {
      throw new Error('usage: engine-files.ts pack [--dist <folder>] | fetch [--from <url or folder>]');
    }
  } catch (error) {
    console.error(`engine: ${(error as Error).message}`);
    process.exit(1);
  }
}
