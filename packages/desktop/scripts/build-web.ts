/**
 * Puts the desktop app's pages together in `target/desktop-app/`: the extension's Firefox build, less
 * what only a browser needs, and the app's own start page, background page and stand-in for `browser.*`.
 *
 *   bun scripts/build-web.ts [--packs] [--from <a built firefox-mv3 folder>] [--out <folder>]
 *
 * `--packs` keeps the language packs inside (for tests); without it they are downloaded on first use,
 * as in the store's builds. `--from` takes a build that is there already instead of making one, and
 * `--own-pages` with it only makes the app's own pages and scripts again.
 */
import { constants, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

declare const Bun: { spawn(command: string[], options: object): { exited: Promise<number> }; build(options: object): Promise<{ success: boolean; logs: unknown[]; outputs: Blob[] }> };

const desktop = fileURLToPath(new URL('..', import.meta.url));
const root = path.resolve(desktop, '../..');

/** Of the extension's build, what only a browser needs. */
const BROWSER_ONLY = ['manifest.json', '_locales', 'popup.html', 'offscreen.html'];

const args = process.argv.slice(2);
const value = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const out = path.resolve(value('--out') ?? path.join(root, 'target/desktop-app'));
const packs = args.includes('--packs');

async function run(command: string[], cwd: string, env: Record<string, string> = {}): Promise<void> {
  const code = await Bun.spawn(command, { cwd, env: { ...process.env, ...env }, stdout: 'ignore', stderr: 'inherit' }).exited;
  if (code) throw new Error(`${command.join(' ')} failed`);
}

async function extensionBuild(): Promise<string> {
  const from = value('--from');
  if (from) return path.resolve(from);
  const folder = path.join(root, 'target/desktop-extension');
  await run(['bunx', 'wxt', 'build', '-b', 'firefox'], path.join(root, 'packages/extension'), { MITAII_OUT_DIR: folder, ...(!packs && { MITAII_STORE_BUILD: '1' }) });
  return path.join(folder, 'firefox-mv3');
}

const extension = await extensionBuild();
const manifest = JSON.parse(readFileSync(path.join(extension, 'manifest.json'), 'utf8'));
const locales = path.join(extension, '_locales');
const messages = Object.fromEntries(readdirSync(locales).map((lang) => [lang, JSON.parse(readFileSync(path.join(locales, lang, 'messages.json'), 'utf8'))]));

// While working on the app's own pages, the extension's stay as they are.
const own = args.includes('--own-pages');
if (!own) rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, 'desktop'), { recursive: true });
for (const name of own ? [] : readdirSync(extension)) {
  if (BROWSER_ONLY.includes(name) || (name === 'packs' && !packs)) continue;
  cpSync(path.join(extension, name), path.join(out, name), { recursive: true, mode: constants.COPYFILE_FICLONE });
}

// The app's own pages.
const pages = path.join(root, 'target/desktop-pages');
await build({ configFile: path.join(desktop, 'vite.config.ts'), build: { outDir: pages } });
cpSync(pages, out, { recursive: true });

// The stand-in, for our own pages, and the small one for windows with other sites: plain scripts, run
// before anything else there.
for (const [from, to] of [
  ['install', 'install'],
  ['site-install', 'site'],
]) {
  const made = await Bun.build({
    entrypoints: [path.join(desktop, `web/browser/${from}.ts`)],
    format: 'iife',
    target: 'browser',
    minify: { syntax: true, whitespace: true },
    define: { __MITAII_MANIFEST__: JSON.stringify(manifest), __MITAII_MESSAGES__: JSON.stringify(messages) },
  });
  if (!made.success) throw new AggregateError(made.logs, `${from} does not build`);
  writeFileSync(path.join(out, `desktop/${to}.js`), await made.outputs[0]!.text());
}

for (const name of ['start.html', 'background.js', 'reader.html', 'desktop/background.html', 'desktop/install.js', 'desktop/site.js', 'content-scripts/youtube.js', 'engine.wasm']) if (!existsSync(path.join(out, name))) throw new Error(`${name} is missing from the build`);
console.log(`${path.relative(root, out)}: mitaii ${manifest.version}${packs ? ', with language packs' : ''}`);
