/**
 * The Linux package (ENG-08): `target/desktop-package/mitaii-<version>-linux-<arch>.tar.zst`, a folder
 * `usr/` to put into place or to start from where it was unpacked (`usr/bin/mitaii`), and the PKGBUILD for it.
 *
 *   bun scripts/package.ts [--skip-build] [--packs] [--pages <folder>]
 *
 * `--skip-build` packs what `target/desktop-app` (or `--pages`) and the last release build hold; `--packs` puts the
 * language packs in, which are otherwise downloaded on first use.
 */
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

declare const Bun: { spawn(command: string[], options: object): { exited: Promise<number> } };

const desktop = fileURLToPath(new URL('..', import.meta.url));
const root = path.resolve(desktop, '../..');
const args = process.argv.slice(2);
const { version } = JSON.parse(readFileSync(path.join(desktop, 'package.json'), 'utf8')) as { version: string };
const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch as string] ?? process.arch;

async function run(command: string[], cwd: string): Promise<void> {
  const code = await Bun.spawn(command, { cwd, stdout: 'inherit', stderr: 'inherit' }).exited;
  if (code) throw new Error(`${command.join(' ')} failed`);
}

const cargoVersion = /^version = "(.*)"/m.exec(readFileSync(path.join(desktop, 'src-tauri/Cargo.toml'), 'utf8'))?.[1];
if (cargoVersion !== version) throw new Error(`package.json says ${version}, src-tauri/Cargo.toml ${cargoVersion}`);

if (!args.includes('--skip-build')) {
  await run(['bun', 'scripts/build-web.ts', ...(args.includes('--pages') ? ['--out', args[args.indexOf('--pages') + 1]!] : []), ...(args.includes('--packs') ? ['--packs'] : [])], desktop);
  // `custom-protocol` is what makes it a release for Tauri. Never the `driver` feature: that is the tests' way in.
  await run(['./cargo.sh', 'build', '--release', '--features', 'tauri/custom-protocol'], desktop);
}
const pages = path.resolve(args.includes('--pages') ? args[args.indexOf('--pages') + 1]! : path.join(root, 'target/desktop-app'));
const program = path.join(process.env.CARGO_TARGET_DIR ?? path.join(root, 'target/desktop'), 'release/mitaii');
for (const file of [program, path.join(pages, 'desktop/install.js')]) if (!existsSync(file)) throw new Error(`${file} is missing: run without --skip-build`);
// Pages built with the packs do not download them: leaving the packs out here would leave them out for good.
if (existsSync(path.join(pages, 'packs')) !== args.includes('--packs')) throw new Error(args.includes('--packs') ? 'these pages have no language packs: build them with --packs' : 'these pages were built with --packs: build them without, or give --packs here too');
if (readFileSync(program).includes('MITAII_DRIVER')) throw new Error('this program has the tests’ way in: build it without the `driver` feature');

const out = path.join(root, 'target/desktop-package');
const name = `mitaii-${version}-linux-${arch}`;
rmSync(path.join(out, name), { recursive: true, force: true });
const usr = path.join(out, name, 'usr');
const put = (from: string, to: string) => {
  mkdirSync(path.dirname(path.join(usr, to)), { recursive: true });
  cpSync(from, path.join(usr, to), { recursive: true });
};
put(program, 'bin/mitaii');
chmodSync(path.join(usr, 'bin/mitaii'), 0o755);
put(pages, 'lib/mitaii/app');
put(path.join(desktop, 'packaging/mitaii.desktop'), 'share/applications/io.github.umami-turtle.mitaii.desktop');
for (const size of [16, 32, 48, 96, 128]) put(path.join(root, `packages/extension/public/icon/${size}.png`), `share/icons/hicolor/${size}x${size}/apps/io.github.umami-turtle.mitaii.png`);
put(path.join(root, 'LICENSE'), 'share/licenses/mitaii/LICENSE');
if (existsSync(path.join(root, 'docs/data-licences.md'))) put(path.join(root, 'docs/data-licences.md'), 'share/licenses/mitaii/data-licences.md');

const archive = `${name}.tar.zst`;
await run(['tar', '--zstd', '--sort=name', '--owner=0', '--group=0', '--numeric-owner', '-cf', archive, name], out);
const sha256 = createHash('sha256').update(readFileSync(path.join(out, archive))).digest('hex');
writeFileSync(path.join(out, 'PKGBUILD'), readFileSync(path.join(desktop, 'packaging/PKGBUILD'), 'utf8').replace('@VERSION@', version).replace('@SHA256@', sha256));
rmSync(path.join(out, name), { recursive: true });
console.log(`target/desktop-package/${archive}: ${(statSync(path.join(out, archive)).size / 1e6).toFixed(1)} MB, sha256 ${sha256}`);
