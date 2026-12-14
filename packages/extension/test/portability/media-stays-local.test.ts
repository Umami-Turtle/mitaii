// DATA-09: pictures and sounds the learner captured are for their own use. Imports, exports and
// backups never send anything off the computer: this guards the code that handles them.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const NETWORK = /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|navigator\.share|\.sendMessage\s*\(/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('media stays personal', () => {
  it('has no network calls in the import, export and backup code', () => {
    const files = [...sources(join(root, 'lib/portability')), join(root, 'entrypoints/options/sections/Data.tsx')];
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) expect(readFileSync(file, 'utf8'), file).not.toMatch(NETWORK);
  });

  it('sends only words, never media, to the background', () => {
    const text = sources(join(root, 'lib/portability')).map((f) => readFileSync(f, 'utf8')).join('\n');
    const sends = [...text.matchAll(/\bsend\(\{\s*type:\s*'([^']+)'/g)].map((m) => m[1]);
    expect(sends).toEqual(['analyze']);
  });
});
