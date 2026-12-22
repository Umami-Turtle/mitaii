#!/usr/bin/env bun
/**
 * Checks the site profiles (PLAT-11) and prepares the file that is published:
 *
 *   bun run sites:check            checks packages/extension/lib/adapters/profiles/sites.json
 *   bun run sites:check -- --out   also writes dist/sites/sites.json, ready to publish
 *
 * It reads the file with the same code the extension checks updates with, and compares its version with the one
 * published now: a change needs a higher version, or nobody gets it. Publishing is described in
 * docs/architecture.md, "Site profiles".
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MAX_BYTES, readProfiles } from '../packages/extension/lib/adapters/profiles/validate.ts';

const ROOT = resolve(import.meta.dir, '..');
export const FILE = join(ROOT, 'packages/extension/lib/adapters/profiles/sites.json');
const PUBLISHED = 'https://umami-turtle.github.io/mitaii-packs/sites.json';

/** What stands in the way of publishing `text` over `published`; empty when nothing does. */
export function problems(text: string, published?: string): string[] {
  try {
    if (text.length > MAX_BYTES) return [`larger than ${MAX_BYTES} bytes: no build would read it`];
    const raw = JSON.parse(text) as unknown;
    const file = readProfiles(raw);
    // A misspelt name would be left out without a word in the browser: here it is a mistake.
    if (JSON.stringify(sorted(raw)) !== JSON.stringify(sorted(file))) return ['it holds a field no build knows (a misspelt name?)'];
    if (published === undefined) return [];
    const old = readProfiles(JSON.parse(published));
    if (JSON.stringify(sorted(old)) === JSON.stringify(sorted(file))) return ['nothing changed since the published file'];
    return file.version > old.version ? [] : [`version ${file.version} is not above the published ${old.version}`];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]));
  return value;
}

if (import.meta.main) {
  const text = readFileSync(FILE, 'utf8');
  const res = await fetch(PUBLISHED, { cache: 'no-store' }).catch(() => undefined);
  const published = res?.ok ? await res.text() : undefined;
  const found = problems(text, published);
  if (found.length) {
    console.error(found.join('\n'));
    process.exit(1);
  }
  const { version, sites, players } = readProfiles(JSON.parse(text));
  console.log(`Site profiles ${version}: ${players.length} players, ${sites.length} sites; ${published ? 'newer than the published file' : res ? 'nothing published yet' : 'the published file could not be read'}.`);
  if (process.argv.includes('--out')) {
    const dir = join(ROOT, 'dist/sites');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'sites.json'), text);
    console.log(`Wrote ${join(dir, 'sites.json')}`);
  }
}
