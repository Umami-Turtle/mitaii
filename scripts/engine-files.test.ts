// Run with: bun test scripts
import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchEngine, pack, sourcesHash } from './engine-files.ts';

const folder = () => mkdtempSync(join(tmpdir(), 'engine-'));

function built(): string {
  const pkg = folder();
  mkdirSync(join(pkg, 'optimise'));
  writeFileSync(join(pkg, 'engine.wasm'), new Uint8Array([0, 97, 115, 109]));
  writeFileSync(join(pkg, 'optimise/more.js'), 'export {};');
  return pkg;
}

describe('the engine as files', () => {
  it('comes back as it was packed', async () => {
    const [dist, target] = [folder(), folder()];
    const list = pack(dist, built(), 'abc');
    expect(list.files.map((f) => f.asset)).toEqual(['engine.wasm.gz', 'optimise--more.js.gz']);
    expect((await fetchEngine(dist, target)).sources).toBe('abc');
    expect([...readFileSync(join(target, 'engine.wasm'))]).toEqual([0, 97, 115, 109]);
    expect(readFileSync(join(target, 'optimise/more.js'), 'utf8')).toBe('export {};');
  });

  it('is refused when a file or a name is not right, and what was there stays', async () => {
    const [dist, target] = [folder(), built()];
    const list = pack(dist, built(), 'abc');
    const write = (change: object) => writeFileSync(join(dist, 'engine.json'), JSON.stringify({ ...list, files: [{ ...list.files[0], ...change }] }));
    write({ sha256: '0'.repeat(64) });
    expect(fetchEngine(dist, target)).rejects.toThrow('checksum');
    write({ path: '../../outside.js' });
    expect(fetchEngine(dist, target)).rejects.toThrow('unexpected file name');
    expect(readFileSync(join(target, 'optimise/more.js'), 'utf8')).toBe('export {};');
  });

  it('knows the sources it was built from', () => {
    expect(sourcesHash()).toMatch(/^[0-9a-f]{16}$/);
    expect(sourcesHash()).toBe(sourcesHash());
  });
});
