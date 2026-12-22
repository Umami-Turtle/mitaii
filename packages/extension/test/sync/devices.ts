/**
 * Several browsers in one test process: each device is its own copy of the modules, with a profile's
 * databases (lib/profiles/names.ts) and a storage of its own, so the code under test is the real one.
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { vi } from 'vitest';
import type { Remote } from '../../lib/sync/remote.ts';
import type { SyncOptions, SyncReport } from '../../lib/sync/engine.ts';

const wasm = readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));

export const T0 = Date.UTC(2026, 11, 1, 9);
export const clock = { now: T0 };

/** A place in memory. `fail(n, how)`: the nth request from now goes wrong. */
export class MemoryPlace {
  files = new Map<string, Uint8Array>();
  requests = 0;
  private failAt = Infinity;
  private how: 'before' | 'after' | 'cut' = 'before';

  fail(n: number, how: 'before' | 'after' | 'cut' = 'before'): void {
    this.failAt = this.requests + n;
    this.how = how;
  }
  heal(): void {
    this.failAt = Infinity;
  }

  remote(): Remote {
    const step = <T>(work: () => T, cut?: () => void): Promise<T> => {
      this.requests++;
      const broken = this.requests >= this.failAt;
      if (!broken) return Promise.resolve(work());
      if (this.how === 'after' && this.requests === this.failAt) work();
      if (this.how === 'cut' && this.requests === this.failAt) cut?.();
      return Promise.reject(new Error('connection lost'));
    };
    return {
      list: (dir) => step(() => [...this.files].filter(([n]) => n.startsWith(`${dir}/`)).map(([name, b]) => ({ name, size: b.length }))),
      get: (name) => step(() => this.files.get(name)?.slice()),
      put: (name, bytes, options) =>
        step(
          () => {
            if (options?.create && this.files.has(name)) return false;
            this.files.set(name, bytes.slice());
            return true;
          },
          () => {
            if (!(options?.create && this.files.has(name))) this.files.set(name, bytes.slice(0, Math.floor(bytes.length / 2)));
          },
        ),
      remove: (name) => step(() => void this.files.delete(name)),
    };
  }
}

/** Makes the nth write to the sync's own database fail, as if the browser was closed there. */
export const crash = {
  at: Infinity,
  writes: 0,
  arm(n: number) {
    this.at = this.writes + n;
  },
  disarm() {
    this.at = Infinity;
  },
};
{
  const proto = (globalThis as unknown as { IDBDatabase: { prototype: IDBDatabase } }).IDBDatabase.prototype;
  const original = proto.transaction;
  proto.transaction = function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
    if (this.name.startsWith('mitaii-sync') && args[1] === 'readwrite' && ++crash.writes >= crash.at) throw new Error('the browser was closed');
    return original.apply(this, args);
  };
}

{
  // A handler that throws only shows as an aborted transaction: say what it was.
  const proto = (globalThis as unknown as { IDBRequest: { prototype: IDBRequest } }).IDBRequest.prototype;
  const original = proto.dispatchEvent;
  proto.dispatchEvent = function (this: IDBRequest, event: Event) {
    try {
      return original.call(this, event);
    } catch (error) {
      console.error('in an IndexedDB handler:', error);
      throw error;
    }
  };
}

let made = 0;

export async function makeDevice(name: string, from?: Map<string, unknown>) {
  const profile = `dev${String(++made).padStart(4, '0')}`;
  const storage = new Map<string, unknown>(from ? structuredClone([...from]) : []);
  const get = async (keys?: string | string[] | null) => {
    const wanted = keys == null ? [...storage.keys()] : [keys].flat();
    return Object.fromEntries(wanted.filter((k) => storage.has(k)).map((k) => [k, structuredClone(storage.get(k))]));
  };
  const area = {
    get,
    set: async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) storage.set(k, structuredClone(v));
    },
    remove: async (keys: string | string[]) => {
      for (const k of [keys].flat()) storage.delete(k);
    },
  };
  vi.resetModules();
  vi.doMock('../../lib/languages.ts', () => ({ engineReady: async () => {} }));
  vi.doMock('wxt/browser', () => ({ browser: { storage: { local: area, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}`, sendMessage: async () => ({ ok: true }) } } }));
  (globalThis as unknown as { chrome: unknown }).chrome = { storage: { local: { get: async () => ({ profiles: { active: profile, list: [{ id: profile, name, created: 0 }] } }) } } };
  // Loaded now: a later import would get the next device's copy.
  await (await import('@mitaii/engine')).initEngine(await wasm);
  const names = await import('../../lib/profiles/names.ts');
  await names.activeProfile();
  const engine = await import('../../lib/sync/engine.ts');
  const state = await import('../../lib/sync/state.ts');
  const db = await import('../../lib/db.ts');
  const cards = await import('../../lib/cards-db.ts');
  const reader = await import('../../lib/reader/store.ts');
  const bookmarks = await import('../../lib/bookmarks.ts');
  const compact = await import('../../lib/knowledge/compact.ts');
  const snapshot = await import('../../lib/portability/snapshot.ts');
  const notes = await import('../../lib/portability/notes-db.ts');
  let backups = 0;

  const all = async <T>(store: string) => (await db.result((await db.main()).transaction(store).objectStore(store).getAll())) as T[];
  return {
    name,
    profile,
    storage,
    area,
    engine,
    state,
    db,
    cards,
    reader,
    bookmarks,
    compact,
    snapshot,
    notes,
    all,
    backups: () => backups,
    sync: (place: MemoryPlace, options: Partial<SyncOptions> = {}): Promise<SyncReport> =>
      new engine.SyncRound({ remote: place.remote(), name, mediaLimit: Infinity, thorough: true, now: () => clock.now, backup: async () => void backups++, ...options }).run(),
    see: (key: string, at: number, lang = 'de') => db.recordEvents(lang, [key], { type: 'exposure', at }),
    /** How often a word was seen, however it is kept. */
    async seen(key: string, lang = 'de') {
      const rows = (await db.result((await db.main()).transaction('events').objectStore('events').index('item').getAll([lang, key]))) as { type: string; count?: number }[];
      return rows.reduce((n, r) => n + (r.type === 'exposure' ? 1 : r.type === 'exposures' ? (r.count ?? 0) : 0), 0);
    },
    record: async (key: string, lang = 'de') => (await db.knowledgeFor(lang, [key])).get(key),
    /** Everything the learner has, in an order of its own, to compare devices by. */
    async everything() {
      const byText = (rows: unknown[]) => rows.map((r) => JSON.stringify(r, Object.keys(flat(r)).sort())).sort();
      const media = [];
      for (const row of await all<Record<string, unknown>>('media')) media.push({ ...row, frame: row.frame instanceof Blob ? [...new Uint8Array(await row.frame.arrayBuffer())].join() : undefined });
      const docs = [];
      for (const d of await reader.listDocs()) docs.push({ ...d, text: await reader.getChapter(d.id, 0), files: (await reader.getFiles(d.id)).size });
      return {
        cards: byText(await all('cards')),
        reviews: byText(await all('reviews')),
        notes: byText(await all('notes')),
        knowledge: byText(await all('knowledge')),
        media: byText(media),
        docs: byText(docs),
        lines: byText(Object.values(await bookmarks.allBookmarks()).flat()),
        time: storage.get('immersionLog') ?? null,
      };
    },
  };
}

function flat(value: unknown, out: Record<string, true> = {}): Record<string, true> {
  if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) {
    out[k] = true;
    flat(v, out);
  }
  return out;
}

export type Device = Awaited<ReturnType<typeof makeDevice>>;

const pixel = 'data:image/jpeg;base64,';
export const frame = (text: string) => pixel + btoa(text);

export async function mine(d: Device, word: string, at: number, picture?: string) {
  return d.cards.addMined(
    { lang: 'de', kind: 'word', itemKey: word, headword: word, gloss: `${word} (meaning)`, scene: { sentence: `Das ist ${word} ${at}.`, marks: [[8, 8 + word.length]], source: { site: 'test', url: 'https://example.test/', title: 'Film' } }, ...(picture && { frame: frame(picture) }) } as never,
    undefined as never,
    at,
  );
}

const memory = (at: number) => ({ stability: 3, difficulty: 5, stabilityFast: 1, lastReview: at, due: at + 3 * 86_400_000, reps: 1, lapses: 0 });
export async function answer(d: Device, word: string, at: number) {
  const card = (await d.cards.cardsOf('de')).find((c) => c.headword === word);
  if (!card) throw new Error(`${d.name} has no card for ${word}`);
  return d.cards.saveAnswer(card, 3 as never, memory(at) as never, at);
}
