/**
 * W74 (DATA-12): two people on one install never see each other's data. Everything is stored through the app's
 * own code for one person, then the extension "restarts" as another: same browser storage, same databases.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;
const disk = new Map<string, unknown>();
const heard = new Set<(changes: Changes, area: string) => void>();
const tabs: string[] = [];
let restarts = 0;
const pick = (keys: unknown) => {
  if (keys === null || keys === undefined) return [...disk.keys()];
  return typeof keys === 'string' ? [keys] : Array.isArray(keys) ? (keys as string[]) : Object.keys(keys as object);
};
/** The browser's own API, as `globalThis.chrome`. */
const real = {
  runtime: { id: 'x', getURL: (p: string) => `chrome-extension://x${p}`, reload: () => void restarts++ },
  tabs: { create: async ({ url }: { url: string }) => void tabs.push(url) },
  storage: {
    local: {
      get: async (keys?: unknown) => ({ ...(keys && typeof keys === 'object' && !Array.isArray(keys) ? keys : {}), ...Object.fromEntries(pick(keys).filter((k) => disk.has(k)).map((k) => [k, structuredClone(disk.get(k))])) }),
      set: async (items: Record<string, unknown>) => {
        const changes: Changes = {};
        for (const [k, v] of Object.entries(items)) {
          changes[k] = { oldValue: disk.get(k), newValue: v };
          disk.set(k, structuredClone(v));
        }
        for (const l of heard) l(changes, 'local');
      },
      remove: async (keys: string | string[]) => [keys].flat().forEach((k) => disk.delete(k)),
    },
    session: { get: async () => ({ mine: 1 }) },
    onChanged: { addListener: (l: never) => void heard.add(l), removeListener: (l: never) => void heard.delete(l) },
  },
};

/** A fresh start of the extension: every module again, as after `runtime.reload()`. */
async function start() {
  vi.resetModules();
  heard.clear();
  const { browser } = await import('../lib/profiles/browser.ts');
  vi.doMock('wxt/browser', () => ({ browser }));
  return {
    browser,
    profiles: await import('../lib/profiles/profiles.ts'),
    names: await import('../lib/profiles/names.ts'),
    db: await import('../lib/db.ts'),
  };
}
const send = async (app: Awaited<ReturnType<typeof start>>, message: { type: `profiles:${string}`; [k: string]: unknown }) => app.profiles.profilesHandler(message, {} as never);
const other = () => (disk.get('profiles') as { active: string }).active;

beforeEach(() => {
  vi.stubGlobal('chrome', real);
  globalThis.indexedDB = new IDBFactory();
  disk.clear();
  tabs.length = 0;
  restarts = 0;
});
afterEach(() => {
  vi.doUnmock('wxt/browser');
  vi.unstubAllGlobals();
});

/** Everything the app opens a database for, each written to and read through its own code. */
async function openAll() {
  const mods = await Promise.all([
    import('../lib/db.ts').then((m) => m.main()),
    import('../lib/portability/backups.ts').then((m) => m.listBackups()),
    import('../lib/review/trash.ts').then((m) => m),
    import('../lib/sync/state.ts').then((m) => m.loadMeta()),
    import('../lib/manga/store.ts').then((m) => m.mangaDb()),
  ]);
  return mods;
}

describe('profiles (DATA-12)', () => {
  it('leaves an install with one person as it was: the same keys and databases', async () => {
    const app = await start();
    await app.browser.storage.local.set({ settings: { a: 1 } });
    await openAll();
    expect([...disk.keys()]).toEqual(['settings']);
    expect((await indexedDB.databases()).map((d) => d.name).every((n) => !n!.includes('@'))).toBe(true);
    expect(await app.profiles.loadProfiles()).toMatchObject({ active: '', list: [{ id: '', name: '' }] });
  });

  it('two people with the same database version do not see each other’s words, settings or backups', async () => {
    let app = await start();
    const mark = (at: number) => ({ type: 'mark', at, state: 'known' }) as const;
    const engine = await import('@mitaii/engine');
    const { readFile } = await import('node:fs/promises');
    const wasm = await readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
    await engine.initEngine(wasm);
    await app.browser.storage.local.set({ settings: { targetLang: 'ja' }, 'readerInbox:1': 'x' });
    await app.db.recordEvents('de', ['hund|noun'], mark(1000));
    const backups = await import('../lib/portability/backups.ts');
    await backups.takeBackup('manual');
    const version = (await app.db.main()).version;

    void send(app, { type: 'profiles:add', name: ' Mia  B ', own: 'Ada' });
    await vi.waitFor(() => expect(restarts).toBe(1));
    const mia = other();
    expect(mia).toMatch(/^[a-z0-9]{8}$/);

    app = await start();
    await (await import('@mitaii/engine')).initEngine(wasm);
    await app.profiles.startProfiles(async () => undefined);
    expect(tabs).toEqual(['chrome-extension://x/onboarding.html']);
    expect((await app.db.main()).name).toBe(`mitaii@${mia}`);
    expect((await app.db.main()).version).toBe(version);
    expect((await app.db.knowledgeFor('de', ['hund|noun'])).size).toBe(0);
    expect(await (await import('../lib/portability/backups.ts')).listBackups()).toEqual([]);
    expect(Object.keys(await app.browser.storage.local.get(null))).toEqual(['profiles']);
    await app.browser.storage.local.set({ settings: { targetLang: 'de' } });
    await app.db.recordEvents('de', ['katze|noun'], mark(2000));
    expect(await app.browser.storage.local.get('settings')).toEqual({ settings: { targetLang: 'de' } });

    void send(app, { type: 'profiles:switch', id: '' });
    await vi.waitFor(() => expect(restarts).toBe(2));
    app = await start();
    await (await import('@mitaii/engine')).initEngine(wasm);
    expect(await app.browser.storage.local.get(['settings', 'readerInbox:1'])).toEqual({ settings: { targetLang: 'ja' }, 'readerInbox:1': 'x' });
    expect(Object.keys(await app.browser.storage.local.get(null)).sort()).toEqual(['profiles', 'readerInbox:1', 'settings']);
    expect([...(await app.db.knowledgeFor('de', ['hund|noun', 'katze|noun'])).keys()]).toEqual(['hund|noun']);
    expect(await app.profiles.loadProfiles()).toMatchObject({ active: '', list: [{ name: 'Ada' }, { id: mia, name: 'Mia B' }] });

    // Deleting the other one takes everything of theirs, and nothing else.
    await expect(send(app, { type: 'profiles:remove', id: '' })).rejects.toThrow();
    await send(app, { type: 'profiles:remove', id: mia });
    expect([...disk.keys()].some((k) => k.includes(mia))).toBe(false);
    expect((await indexedDB.databases()).some((d) => d.name!.includes(mia))).toBe(false);
    expect((await app.db.knowledgeFor('de', ['hund|noun'])).size).toBe(1);
    expect(disk.get('settings')).toEqual({ targetLang: 'ja' });
  }, 60_000);

  it('every database of the learner’s has the profile in its name', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const lib = new URL('../lib', import.meta.url).pathname;
    // Shared on purpose: dictionaries, voices and models that anyone here can use, and the sound of words.
    const shared = ['packs/store.ts', 'dictionaries/store.ts', 'dictionaries/audio-cache.ts', 'tts/store.ts', 'ocr/store.ts'];
    const files = (readdirSync(lib, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f));
    const opening = files.filter((f) => /indexedDB\.open\(/.test(readFileSync(join(lib, f), 'utf8')));
    const without = opening.filter((f) => !/profileDb\(/.test(readFileSync(join(lib, f), 'utf8')));
    expect(without.sort()).toEqual(shared.sort());
  });

  it('hears only of its own changes, and passes everything else on', async () => {
    disk.set('profiles', { active: 'miaaaa', list: [{ id: 'miaaaa', name: 'Mia', created: 1 }] });
    const app = await start();
    const mine: string[] = [];
    const listener = (changes: Changes, area: string) => mine.push(`${area}:${Object.keys(changes)}`);
    app.browser.storage.onChanged.addListener(listener as never);
    await real.storage.local.set({ settings: 1 });
    await real.storage.local.set({ 'p:miaaaa:settings': 1, 'p:other1:settings': 1 });
    await vi.waitFor(() => expect(mine).toEqual(['local:settings']));
    for (const l of heard) l({ x: {} }, 'session');
    expect(mine).toEqual(['local:settings', 'session:x']);
    app.browser.storage.onChanged.removeListener(listener as never);
    for (const l of heard) l({ x: {} }, 'session');
    expect(mine).toHaveLength(2);
    expect(await app.browser.storage.session.get('mine')).toEqual({ mine: 1 });
    expect(await app.browser.storage.local.get({ a: 5 })).toEqual({ a: 5 });
    await app.browser.storage.local.remove(['settings']);
    expect(disk.has('settings')).toBe(true);
    expect(disk.has('p:miaaaa:settings')).toBe(false);
    expect('storage' in app.browser).toBe(true);
  });

  it('takes a broken list of people for the first person, and a failed read for nobody', async () => {
    disk.set('profiles', { active: 'gone01', list: [] });
    expect(await (await start()).names.activeProfile()).toBe('');
    const app = await start();
    const get = vi.spyOn(real.storage.local, 'get').mockRejectedValueOnce(new Error('disk'));
    await expect(app.browser.storage.local.get('settings')).rejects.toThrow('disk');
    get.mockRestore();
    expect(await app.browser.storage.local.get('settings')).toEqual({});
  });
});
