#!/usr/bin/env bun
/**
 * Publishes mitaii's language packs as GitHub releases (PLAT-17).
 *
 *   bun run packs:publish -- --repo <owner/name> [--dry-run] [--skip-build] [--date YYYY-MM-DD] [lang]...
 *
 * 1. Builds the packs (`cargo run --release -p mitaii-pack`), unless `--skip-build`.
 * 2. Prepares the release files (`mitaii-pack release`): compressed pack files, `packs.json`,
 *    `LICENSES.md` and `RELEASE_NOTES.md` in `dist/packs/`.
 * 3. Checks every file the way the extension will: decompressed size and SHA-256.
 * 4. Creates the dated release `packs-<date>` with the files, as a draft; checks that every file
 *    arrived; then publishes it. It is never marked "latest", so packs can share a repository with
 *    the app's own releases.
 * 5. Replaces `packs.json` in the fixed release `packs-index` (creating it the first time), which
 *    is where the extension looks, and checks the published index.
 *
 * The index changes last, so a failed run leaves the packs learners get untouched. `--dry-run`
 * does everything except the `gh` calls, and prints them instead. Needs the GitHub CLI (`gh`),
 * signed in with write access to the repository (or `GH_TOKEN` set), plus cargo for the build.
 * See `crates/mitaii-pack/README.md`.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

export const INDEX_TAG = 'packs-index';
/** The full packs, then the basic tier built from Wiktionary (W56, LANG-03); any other code is taken as a basic one. */
const LANGUAGES = ['de', 'ja', 'zh'];
const isLanguage = (arg: string) => LANGUAGES.includes(arg) || /^[a-z]{2,3}$/.test(arg);
const ROOT = resolve(import.meta.dir, '..');

export interface Options {
  repo: string;
  dryRun: boolean;
  skipBuild: boolean;
  date: string;
  dist: string;
  langs: string[];
}

interface IndexFile {
  path: string;
  asset: string;
  size: number;
  sha256: string;
  glossLang?: string;
  encoding?: string;
  downloadSize?: number;
  downloadSha256?: string;
}

export interface Index {
  format: number;
  created: string;
  base: string;
  languages: { lang: string; version: string; size: number; unpackedSize?: number; files: IndexFile[]; /** W64 (SRS-32): files fetched only when asked for. */ extras?: IndexFile[] }[];
}

const USAGE = 'usage: bun run packs:publish -- --repo <owner/name> [--dry-run] [--skip-build] [--date YYYY-MM-DD] [--dist <dir>] [de|ja|zh|es|fr|ru|ko|ar|th|…]...';

export function today(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function parseArgs(argv: string[], now = new Date()): Options {
  const options: Options = { repo: '', dryRun: false, skipBuild: false, date: today(now), dist: join(ROOT, 'dist/packs'), langs: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`${arg} needs a value\n${USAGE}`);
      return v;
    };
    if (arg === '--repo') options.repo = value();
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--skip-build') options.skipBuild = true;
    else if (arg === '--date') options.date = value();
    else if (arg === '--dist') options.dist = resolve(value());
    else if (arg === '-h' || arg === '--help') throw new Error(USAGE);
    else if (isLanguage(arg)) options.langs.push(arg);
    else throw new Error(`unknown argument: ${arg}\n${USAGE}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(options.date)) throw new Error(`--date must be YYYY-MM-DD, not ${options.date}`);
  if (!options.repo && options.dryRun) options.repo = 'OWNER/REPO';
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(options.repo)) throw new Error(`--repo must be owner/name\n${USAGE}`);
  return options;
}

/** `packs-<date>`, or `packs-<date>.2`, `.3`… when that tag is taken (a second publish the same day). */
export function releaseTag(date: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let tag = `packs-${date}`;
  for (let n = 2; used.has(tag); n++) tag = `packs-${date}.${n}`;
  return tag;
}

export function downloadBase(repo: string, tag: string): string {
  return `https://github.com/${repo}/releases/download/${tag}/`;
}

export function indexUrl(repo: string): string {
  return `https://github.com/${repo}/releases/download/${INDEX_TAG}/packs.json`;
}

/** The files uploaded to the dated release: every pack file, the licences and the index itself. */
export function releaseFiles(index: Index): string[] {
  return [...index.languages.flatMap((p) => [...p.files, ...(p.extras ?? [])].map((f) => f.asset)), 'LICENSES.md', 'packs.json'];
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

/**
 * Checks the prepared files as the extension will: every file is there with its download size,
 * and decompresses to the size and SHA-256 in the index. Returns the problems found.
 */
export function verifyDist(dist: string, index: Index): string[] {
  const problems: string[] = [];
  if (!existsSync(join(dist, 'LICENSES.md'))) problems.push('LICENSES.md is missing');
  for (const pack of index.languages) {
    for (const f of [...pack.files, ...(pack.extras ?? [])]) {
      const at = join(dist, f.asset);
      if (!existsSync(at)) {
        problems.push(`${f.asset}: missing`);
        continue;
      }
      const raw = new Uint8Array(readFileSync(at));
      const expected = f.encoding ? f.downloadSize : f.size;
      if (raw.length !== expected) problems.push(`${f.asset}: ${raw.length} bytes, the index says ${expected}`);
      if (f.encoding && f.encoding !== 'gzip') {
        problems.push(`${f.asset}: unknown encoding ${f.encoding}`);
        continue;
      }
      if (f.downloadSha256 && sha256(raw) !== f.downloadSha256) problems.push(`${f.asset}: checksum of the download does not match`);
      let bytes: Uint8Array;
      try {
        bytes = f.encoding ? new Uint8Array(gunzipSync(raw)) : raw;
      } catch (error) {
        problems.push(`${f.asset}: does not decompress (${(error as Error).message})`);
        continue;
      }
      if (bytes.length !== f.size || sha256(bytes) !== f.sha256) problems.push(`${f.asset}: content does not match ${f.path} in the index`);
    }
  }
  return problems;
}

/** Sizes per language: what a learner downloads, and what it takes installed. */
export function sizeTable(index: Index): string {
  const rows = index.languages.map((p) => {
    const core = p.files.filter((f) => !f.glossLang);
    const glosses = p.files.filter((f) => f.glossLang);
    const down = (fs: IndexFile[]) => fs.reduce((n, f) => n + (f.encoding ? (f.downloadSize ?? f.size) : f.size), 0);
    const raw = (fs: IndexFile[]) => fs.reduce((n, f) => n + f.size, 0);
    return `  ${p.lang}  ${p.version.padEnd(22)} ${mb(raw(core)).padStart(9)} → ${mb(down(core)).padStart(8)}   glosses ${mb(raw(glosses))} → ${mb(down(glosses))} (${glosses.length} files)`;
  });
  return ['  lang version                  installed → download', ...rows].join('\n');
}

/** The description of the `packs-index` release. */
export function indexNotes(index: Index, repo: string, tag: string): string {
  const packs = index.languages.map((p) => `- ${p.lang}: \`${p.version}\``).join('\n');
  return `This release holds only \`packs.json\`, the index the mitaii extension reads to find its language packs (${indexUrl(repo)}). It is replaced on every publish.

Current packs (${index.created}), with their files and licences in [${tag}](https://github.com/${repo}/releases/tag/${tag}):

${packs}
`;
}

// ------------------------------------------------------------------- running

function log(message: string) {
  console.log(`\n▸ ${message}`);
}

function run(command: string, args: string[], cwd = ROOT): void {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw new Error(`could not run ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(' ')}… failed (exit ${result.status})`);
}

function quote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
}

function makeGh(dryRun: boolean) {
  /** Runs gh and returns its output; in a dry run prints the command and returns undefined. */
  return function gh(args: string[], options: { capture?: boolean; mayFail?: boolean } = {}): string | undefined {
    if (dryRun) {
      // Long lists of files at the end are shortened to their first two.
      let files = 0;
      while (files < args.length && args[args.length - 1 - files]!.startsWith('/')) files++;
      const shown = files > 3 ? [...args.slice(0, args.length - files + 2), `… (${files - 2} more files)`] : args;
      console.log(`  [dry run] gh ${shown.map(quote).join(' ')}`);
      return undefined;
    }
    const result = spawnSync('gh', args, { cwd: ROOT, stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8' });
    if (result.error) throw new Error(`could not run gh (is the GitHub CLI installed?): ${result.error.message}`);
    if (result.status !== 0) {
      if (options.mayFail) return undefined;
      throw new Error(`gh ${args.slice(0, 2).join(' ')} failed (exit ${result.status})${result.stderr ? `: ${result.stderr.trim()}` : ''}`);
    }
    return result.stdout ?? '';
  };
}

export async function publish(options: Options): Promise<void> {
  const { repo, dryRun, dist } = options;
  const gh = makeGh(dryRun);
  if (dryRun) console.log(`Dry run: everything except the gh calls, which are printed. Repository: ${repo}`);

  log('Checking the repository');
  if (!dryRun) {
    gh(['auth', 'status'], { capture: true });
    const info = JSON.parse(gh(['repo', 'view', repo, '--json', 'visibility,isArchived,defaultBranchRef'], { capture: true })!);
    if (info.visibility !== 'PUBLIC') throw new Error(`${repo} is ${String(info.visibility).toLowerCase()}: the extension can only download from a public repository`);
    if (info.isArchived) throw new Error(`${repo} is archived`);
    if (!info.defaultBranchRef?.name) throw new Error(`${repo} has no commits yet: create it with a README (gh repo create ${repo} --public --add-readme)`);
  } else {
    gh(['repo', 'view', repo, '--json', 'visibility,isArchived,defaultBranchRef']);
  }
  const tags = dryRun ? [] : JSON.parse(gh(['release', 'list', '--repo', repo, '--limit', '1000', '--json', 'tagName'], { capture: true })!).map((r: { tagName: string }) => r.tagName);
  const tag = releaseTag(options.date, tags);
  const base = downloadBase(repo, tag);
  console.log(`  release ${tag}, files at ${base}`);

  if (options.skipBuild) log('Using the packs already built (--skip-build)');
  else {
    log('Building the packs');
    run('cargo', ['run', '--release', '-p', 'mitaii-pack', '--', ...options.langs]);
  }

  log('Preparing the release files');
  run('cargo', ['run', '--release', '-p', 'mitaii-pack', '--', 'release', '--dist', dist, '--base', base, ...options.langs]);
  const index = JSON.parse(readFileSync(join(dist, 'packs.json'), 'utf8')) as Index;

  log('Checking every file as the extension will (decompressed size and SHA-256)');
  const problems = verifyDist(dist, index);
  if (problems.length) throw new Error(`the release files are not right:\n  ${problems.join('\n  ')}`);
  const files = releaseFiles(index);
  const total = files.reduce((n, f) => n + statSync(join(dist, f)).size, 0);
  console.log(`  ${files.length} files, ${mb(total)}, all match the index\n${sizeTable(index)}`);

  log(`Creating the release ${tag} (a draft until every file is uploaded)`);
  gh([
    'release', 'create', tag, '--repo', repo, '--draft', '--latest=false',
    '--title', `Language packs ${options.date}`, '--notes-file', join(dist, 'RELEASE_NOTES.md'),
    ...files.map((f) => join(dist, f)),
  ]);
  if (!dryRun) {
    const uploaded = JSON.parse(gh(['release', 'view', tag, '--repo', repo, '--json', 'assets'], { capture: true })!) as { assets: { name: string; size: number }[] };
    const sizes = new Map(uploaded.assets.map((a) => [a.name, a.size]));
    const missing = files.filter((f) => sizes.get(f) !== statSync(join(dist, f)).size);
    if (missing.length) throw new Error(`these files did not upload completely: ${missing.join(', ')}. The draft ${tag} is left for you to inspect or delete (gh release delete ${tag} --repo ${repo}); nothing was published.`);
  }
  gh(['release', 'edit', tag, '--repo', repo, '--draft=false', '--latest=false']);

  log(`Pointing the index (${INDEX_TAG}) at ${tag}`);
  const notesFile = join(dist, 'INDEX_NOTES.md');
  writeFileSync(notesFile, indexNotes(index, repo, tag));
  const indexExists = dryRun || gh(['release', 'view', INDEX_TAG, '--repo', repo, '--json', 'tagName'], { capture: true, mayFail: true }) !== undefined;
  if (dryRun) console.log(`  (if ${INDEX_TAG} does not exist yet, it is created with: gh release create ${INDEX_TAG} --repo ${repo} --latest=false …)`);
  if (indexExists) {
    gh(['release', 'upload', INDEX_TAG, '--repo', repo, '--clobber', join(dist, 'packs.json')]);
    gh(['release', 'edit', INDEX_TAG, '--repo', repo, '--latest=false', '--notes-file', notesFile]);
  } else {
    gh(['release', 'create', INDEX_TAG, '--repo', repo, '--latest=false', '--title', 'Language pack index', '--notes-file', notesFile, join(dist, 'packs.json')]);
  }

  // The release event starts the packs repository's Pages mirror, but the github-pages environment
  // only deploys from the default branch, so that run is refused (December 2026); a run started by
  // hand on main mirrors what packs-index names, which is now this release.
  log('Mirroring it to GitHub Pages');
  gh(['workflow', 'run', 'pages.yml', '--repo', repo, '--ref', 'main'], { mayFail: true });

  if (!dryRun) {
    log('Checking the published index');
    let ok = false;
    for (let attempt = 0; attempt < 5 && !ok; attempt++) {
      if (attempt) await Bun.sleep(5000);
      try {
        const res = await fetch(indexUrl(repo), { cache: 'no-store' });
        ok = res.ok && (await res.json()).base === base;
      } catch {
        ok = false;
      }
    }
    if (!ok) console.warn(`  ! ${indexUrl(repo)} does not show ${tag} yet; check it in a minute.`);
  }

  console.log(`
Done${dryRun ? ' (dry run: nothing was published)' : ''}.
  Index:  ${indexUrl(repo)}
  Files:  https://github.com/${repo}/releases/tag/${tag}
Build the extension with WXT_PACK_REPO=${repo} so it reads this index.`);
}

if (import.meta.main) {
  try {
    await publish(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(`\npacks:publish: ${(error as Error).message}`);
    process.exit(1);
  }
}
