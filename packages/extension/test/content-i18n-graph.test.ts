/**
 * UX-01: content scripts are single files shipped into every page with a video, so they must not
 * reach `lib/i18n/index.ts` (every page's English and a bundled copy of every language). They use
 * `lib/i18n/core.ts` and get other languages from the background (`lib/overlay/i18n.ts`). This walks
 * the static imports from each content script and fails if one gets there.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FORBIDDEN = join(root, 'lib/i18n/index.ts');

/** Value imports only: `import type` and `export type` are erased. */
function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(import|export)\s+(?!type\s)[^;]*?from\s+'(\.[^']+)'/gms)) out.push(m[2]!);
  for (const m of text.matchAll(/^\s*import\s+'(\.[^']+)'/gm)) out.push(m[1]!);
  for (const m of text.matchAll(/import\(\s*'(\.[^']+)'\s*\)/g)) out.push(m[1]!);
  return out
    .filter((spec) => !/\.(css|json)(\?|$)/.test(spec))
    .map((spec) => resolve(dirname(file), spec.replace(/\?.*$/, '')))
    .map((path) => [path, `${path}.ts`, `${path}.tsx`, join(path, 'index.ts')].find((p) => existsSync(p) && p.match(/\.tsx?$/)))
    .filter((p): p is string => Boolean(p));
}

/** The chain of imports from `entry` to the forbidden module, if there is one. */
function pathTo(entry: string): string[] | undefined {
  const seen = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift()!;
    if (file === FORBIDDEN) {
      const chain: string[] = [];
      for (let at: string | null = file; at; at = seen.get(at) ?? null) chain.unshift(relative(root, at));
      return chain;
    }
    for (const next of importsOf(file)) {
      if (seen.has(next)) continue;
      seen.set(next, file);
      queue.push(next);
    }
  }
  return undefined;
}

describe('content scripts and the interface catalogues', () => {
  const entries = readdirSync(join(root, 'entrypoints')).filter((f) => f.endsWith('.content.ts'));

  it('finds the content scripts', () => {
    expect(entries).toEqual(expect.arrayContaining(['generic.content.ts', 'youtube.content.ts', 'lookup.content.ts']));
  });

  for (const entry of entries) {
    it(`${entry} does not bundle every page's texts and languages`, () => {
      expect(pathTo(join(root, 'entrypoints', entry))).toBeUndefined();
    });
  }
});
