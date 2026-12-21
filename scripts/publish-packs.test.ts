// Run with: bun test scripts
import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { type Index, downloadBase, indexNotes, indexUrl, parseArgs, releaseFiles, releaseTag, sizeTable, verifyDist } from './publish-packs.ts';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('arguments', () => {
  const now = new Date('2026-12-14T23:30:00Z');

  it('needs a repository, except in a dry run', () => {
    expect(() => parseArgs([], now)).toThrow('--repo');
    expect(() => parseArgs(['--repo', 'nope'], now)).toThrow('owner/name');
    expect(parseArgs(['--dry-run'], now).repo).toBe('OWNER/REPO');
    const o = parseArgs(['--repo', 'me/mitaii-packs', '--skip-build', 'ja', 'zh'], now);
    expect(o).toMatchObject({ repo: 'me/mitaii-packs', dryRun: false, skipBuild: true, date: '2026-12-14', langs: ['ja', 'zh'] });
  });

  it('rejects unknown languages, flags and dates', () => {
    expect(() => parseArgs(['--repo', 'a/b', 'Finnish'], now)).toThrow('unknown argument: Finnish');
    expect(parseArgs(['--repo', 'a/b', 'es', 'th'], now).langs).toEqual(['es', 'th']);
    expect(() => parseArgs(['--repo', 'a/b', '--date', '14.12.2026'], now)).toThrow('YYYY-MM-DD');
    expect(() => parseArgs(['--repo'], now)).toThrow('needs a value');
  });
});

describe('release names', () => {
  it('dates the release and avoids a tag already used that day', () => {
    expect(releaseTag('2026-12-14', [])).toBe('packs-2026-12-14');
    expect(releaseTag('2026-12-14', ['packs-2026-12-14', 'packs-index'])).toBe('packs-2026-12-14.2');
    expect(releaseTag('2026-12-14', ['packs-2026-12-14', 'packs-2026-12-14.2'])).toBe('packs-2026-12-14.3');
  });

  it('puts the index in the fixed packs-index release and the files in the dated one', () => {
    expect(indexUrl('me/p')).toBe('https://github.com/me/p/releases/download/packs-index/packs.json');
    expect(downloadBase('me/p', 'packs-2026-12-14')).toBe('https://github.com/me/p/releases/download/packs-2026-12-14/');
  });
});

describe('checking the release files', () => {
  function fixture() {
    const dir = mkdtempSync(join(tmpdir(), 'packs-publish-'));
    const pack = new TextEncoder().encode('entry '.repeat(1000));
    const trie = new TextEncoder().encode('trie');
    const packed = gzipSync(pack);
    writeFileSync(join(dir, 'de--dictionary.pack.gz'), packed);
    writeFileSync(join(dir, 'de--tokenizer--dict.trie'), trie);
    writeFileSync(join(dir, 'LICENSES.md'), '# Licences');
    const index: Index = {
      format: 2,
      created: '2026-12-14',
      base: 'https://example.org/',
      languages: [
        {
          lang: 'de',
          version: '1',
          size: packed.length + 4,
          files: [
            { path: 'dictionary.pack', asset: 'de--dictionary.pack.gz', size: pack.length, sha256: sha(pack), encoding: 'gzip', downloadSize: packed.length, downloadSha256: sha(packed) },
            { path: 'tokenizer/dict.trie', asset: 'de--tokenizer--dict.trie', size: 4, sha256: sha(trie) },
          ],
        },
      ],
    };
    return { dir, index, pack };
  }

  it('accepts files that decompress to what the index says', () => {
    const { dir, index } = fixture();
    expect(verifyDist(dir, index)).toEqual([]);
    expect(releaseFiles(index)).toEqual(['de--dictionary.pack.gz', 'de--tokenizer--dict.trie', 'LICENSES.md', 'packs.json']);
    expect(sizeTable(index)).toContain('de  1');
    expect(indexNotes(index, 'me/p', 'packs-2026-12-14')).toContain('https://github.com/me/p/releases/tag/packs-2026-12-14');
    rmSync(dir, { recursive: true });
  });

  it('finds damaged, missing and mislabelled files', () => {
    const { dir, index, pack } = fixture();
    writeFileSync(join(dir, 'de--dictionary.pack.gz'), gzipSync(pack.map((b, i) => (i === 7 ? 0 : b))));
    rmSync(join(dir, 'de--tokenizer--dict.trie'));
    rmSync(join(dir, 'LICENSES.md'));
    const problems = verifyDist(dir, index);
    expect(problems).toContain('LICENSES.md is missing');
    expect(problems).toContain('de--tokenizer--dict.trie: missing');
    expect(problems.some((p) => p.startsWith('de--dictionary.pack.gz: content does not match'))).toBe(true);
    writeFileSync(join(dir, 'de--dictionary.pack.gz'), 'not gzip');
    expect(verifyDist(dir, index).some((p) => p.includes('does not decompress'))).toBe(true);
    rmSync(dir, { recursive: true });
  });
});
