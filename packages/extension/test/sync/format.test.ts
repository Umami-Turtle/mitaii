/** DATA-08, DATA-04 (W74): names, checksums, encryption and the hashes parts are compared by (format.ts). */
import { describe, expect, it } from 'vitest';
import { asBatch, canonical, filesToRead, hashOf, mediaName, newDeviceId, newVault, openVault, opsName, parseOps, parseVault, seal, sealJson, unseal, unsealJson } from '../../lib/sync/format.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const ops = (from: number, to: number, device = 'abcdefgh') => parseOps(opsName(device, from, to))!;

describe('hashes', () => {
  it('do not depend on the order of keys or on what JSON drops', () => {
    expect(canonical({ b: 1, a: [undefined, { d: undefined, c: 'ü' }] })).toBe('{"a":[null,{"c":"ü"}],"b":1}');
    expect(hashOf({ a: 1, b: { c: 2, d: 3 } })).toBe(hashOf(JSON.parse('{"b":{"d":3,"c":2},"a":1}')));
    expect(hashOf({ a: 1 })).not.toBe(hashOf({ a: 2 }));
  });
  it('are different for 200,000 near-identical values', () => {
    const seen = new Set(Array.from({ length: 200_000 }, (_, n) => hashOf({ n })));
    expect(seen.size).toBe(200_000);
  });
});

describe('names', () => {
  it('are read back, and other files in the folder are not', () => {
    expect(ops(3, 8)).toMatchObject({ device: 'abcdefgh', from: 3, to: 8, name: 'ops/abcdefgh-00000003-00000008.mts' });
    for (const other of ['ops/abcdefgh-00000003-00000008 (conflicted copy).mts', 'ops/.syncthing.abcdefgh-00000003-00000008.mts.tmp', 'ops/abcdefgh-00000008-00000003.mts', 'ops/x.mts']) expect(parseOps(other)).toBeUndefined();
    expect(newDeviceId()).toMatch(/^[a-z0-9]{8}$/);
  });
  it('files are read in order, the merged one first, up to a gap', () => {
    const names = (read: number, ...files: ReturnType<typeof ops>[]) => filesToRead(files, read).map((f) => `${f.from}-${f.to}`);
    expect(names(0, ops(2, 2), ops(1, 1), ops(4, 4))).toEqual(['1-1', '2-2']);
    expect(names(0, ops(1, 1), ops(1, 8), ops(9, 9))).toEqual(['1-8', '9-9']);
    expect(names(5, ops(1, 8), ops(9, 9))).toEqual(['1-8', '9-9']);
    expect(names(9, ops(1, 8), ops(9, 9))).toEqual([]);
  });
});

describe('files', () => {
  it('come back as they were; any change or cut is noticed', async () => {
    const { keys } = await newVault('a passphrase', 1, 1000);
    for (const k of [undefined, keys]) for (const gzip of [true, false]) {
      const sealed = await seal('ops/a', enc('Grüße '.repeat(100)), k, gzip);
      expect(new TextDecoder().decode(await unseal('ops/a', sealed, k))).toBe('Grüße '.repeat(100));
      for (const at of [0, 4, 6, 20, sealed.length - 1]) {
        const changed = sealed.slice();
        changed[at]! ^= 1;
        await expect(unseal('ops/a', changed, k), `byte ${at}`).rejects.toMatchObject({ name: 'SyncError' });
      }
      await expect(unseal('ops/a', sealed.slice(0, sealed.length / 2), k)).rejects.toMatchObject({ kind: 'damaged' });
      await expect(unseal('ops/a', new Uint8Array(), k)).rejects.toMatchObject({ kind: 'damaged' });
    }
  });
  it('an encrypted file is bound to its name, and a plain one is not taken in its place', async () => {
    const { keys } = await newVault('a passphrase', 1, 1000);
    const sealed = await sealJson('ops/a', { x: 1 }, keys);
    expect(await unsealJson('ops/a', sealed, keys)).toEqual({ x: 1 });
    await expect(unsealJson('ops/b', sealed, keys)).rejects.toMatchObject({ kind: 'damaged' });
    await expect(unsealJson('ops/a', await sealJson('ops/a', { x: 1 }, undefined), keys)).rejects.toMatchObject({ kind: 'damaged' });
    await expect(unsealJson('ops/a', sealed, undefined)).rejects.toMatchObject({ kind: 'passphrase' });
  });
  it('a batch with rubbish in it is what is left of it', () => {
    expect(asBatch(null)).toEqual({ items: [], seen: {} });
    expect(asBatch({ items: [{ c: 'cards', i: 'x', p: {} }, { c: 1 }, null], seen: 3 })).toEqual({ items: [{ c: 'cards', i: 'x', p: {} }], seen: {} });
  });
});

describe('the place', () => {
  it('opens with its passphrase only, written differently or not', async () => {
    const { info, keys } = await newVault('Grüße 1234', 1, 1000);
    const read = parseVault(enc(JSON.stringify(info)));
    // The same letters typed on another system (decomposed).
    const again = await openVault(read, 'Grüße 1234'.normalize('NFD'));
    expect(await unsealJson('n', await sealJson('n', 5, keys), again)).toBe(5);
    expect(await mediaName('ab'.repeat(32), again)).toBe(await mediaName('ab'.repeat(32), keys));
    expect(await mediaName('ab'.repeat(32), keys)).not.toContain('abab');
    await expect(openVault(read, 'grüße 1234')).rejects.toMatchObject({ kind: 'passphrase' });
    await expect(openVault(read, undefined)).rejects.toMatchObject({ kind: 'passphrase' });
    expect(JSON.stringify(info)).not.toContain('1234');
    await expect(crypto.subtle.exportKey('raw', again!.data)).rejects.toThrow();
  });
  it('of a newer mitaii, or not mitaii’s at all, is left alone', () => {
    expect(() => parseVault(enc('{"format":"mitaii-sync","version":9,"id":"x"}'))).toThrow(expect.objectContaining({ kind: 'newer' }));
    expect(() => parseVault(enc('{"a":1}'))).toThrow(expect.objectContaining({ kind: 'damaged' }));
    expect(() => parseVault(enc('{"a":'))).toThrow(expect.objectContaining({ kind: 'damaged' }));
  });
});
