import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, storage, swapVersion, type Database } from './storage.ts';
import type { Wire } from './wire.ts';

let n = 0;
let db: Database;
let hear: ((m: unknown) => void)[];
const wire = (): Wire => {
  let own: (m: unknown) => void;
  return { me: { id: String(n++), tab: 1 }, peers: async () => [], announceReady: async () => {}, backgroundReady: async () => true, post: (m) => hear.filter((h) => h !== own).forEach((h) => h(structuredClone(m))), onPost: (l) => void hear.push((own = l)) };
};
beforeEach(() => {
  db = openDatabase(`test-${n++}`);
  hear = [];
});

describe('storage', () => {
  it('reads as the browser does: by name, by list, with defaults, all', async () => {
    const { local } = storage(wire(), 'run', db);
    await local.set({ a: 1, b: { c: [2] }, gone: undefined });
    expect(await local.get('a')).toEqual({ a: 1 });
    expect(await local.get(['a', 'x'])).toEqual({ a: 1 });
    expect(await local.get({ a: 9, x: 'default' })).toEqual({ a: 1, x: 'default' });
    expect(await local.get()).toEqual({ a: 1, b: { c: [2] } });
    expect(await local.get(null)).toEqual({ a: 1, b: { c: [2] } });
    expect(await local.getKeys()).toEqual(['a', 'b']);
    await local.remove(['a', 'x']);
    expect(await local.get()).toEqual({ b: { c: [2] } });
    await local.clear();
    expect(await local.get()).toEqual({});
  });

  it('keeps false, 0, null and empty text', async () => {
    const { local } = storage(wire(), 'run', db);
    await local.set({ f: false, z: 0, n: null, e: '' });
    expect(await local.get(['f', 'z', 'n', 'e'])).toEqual({ f: false, z: 0, n: null, e: '' });
  });

  it('tells every window what changed, once it is written', async () => {
    const [one, two] = [storage(wire(), 'run', db), storage(wire(), 'run', db)];
    const [here, there, area] = [vi.fn(), vi.fn(), vi.fn()];
    one.onChanged.addListener(here);
    two.onChanged.addListener(there);
    two.local.onChanged.addListener(area);
    await one.local.set({ a: 1 });
    await one.local.set({ a: 2 });
    await one.local.remove('a');
    await one.local.remove('a');
    const said = [[{ a: { newValue: 1 } }, 'local'], [{ a: { oldValue: 1, newValue: 2 } }, 'local'], [{ a: { oldValue: 2 } }, 'local']];
    expect(here.mock.calls).toEqual(said);
    expect(there.mock.calls).toEqual(said);
    expect(area.mock.calls).toEqual(said.map(([c]) => [c]));
  });

  it('stores what was given, not what it became afterwards', async () => {
    const { local } = storage(wire(), 'run', db);
    const value = { list: [1] };
    const done = local.set({ value });
    value.list.push(2);
    await done;
    expect(await local.get('value')).toEqual({ value: { list: [1] } });
    await expect(local.set({ f: () => 1 })).rejects.toThrow();
  });

  it('two windows adding to different keys at once lose nothing', async () => {
    const [one, two] = [storage(wire(), 'run', db), storage(wire(), 'run', db)];
    await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? one : two).local.set({ [`k${i}`]: i })));
    expect(Object.keys(await one.local.get())).toHaveLength(20);
  });

  it('session storage belongs to one run of the app', async () => {
    const first = storage(wire(), '18aa-1', db);
    await first.session.set({ a: 1 });
    await first.local.set({ kept: true });
    const second = storage(wire(), '18ab-1', db);
    expect(await second.session.get()).toEqual({});
    await second.session.set({ b: 2 });
    await second.dropOldSessions();
    expect(await second.session.get()).toEqual({ b: 2 });
    expect(await first.session.get()).toEqual({});
    expect(await second.local.get()).toEqual({ kept: true });
    await second.session.clear();
    expect(await second.session.getKeys()).toEqual([]);
  });

  it('remembers the version that ran before', async () => {
    expect(await swapVersion('1', db)).toBeUndefined();
    expect(await swapVersion('2', db)).toBe('1');
    expect(await swapVersion('2', db)).toBe('2');
  });
});
