/**
 * `browser.storage` over IndexedDB, in a database of its own beside the extension's.
 *
 * `local` stays; `session` belongs to one run of the app, as a browser's session storage belongs to
 * one run of the browser: its keys carry the run's name, and the background removes older ones.
 * `onChanged` fires in every window, the one that wrote included, once the write is in the database.
 */
import { event, type HostEvent } from './event.ts';
import type { Wire } from './wire.ts';

export interface Change {
  oldValue?: unknown;
  newValue?: unknown;
}
export type Changes = Record<string, Change>;
export type AreaName = 'local' | 'session';

const DB = 'mitaii-browser';
const STORES = ['local', 'session', 'meta'] as const;
type Store = (typeof STORES)[number];

export interface Database {
  /** Runs `work` in one transaction and resolves with its result once that is written. */
  run<T>(store: Store, mode: IDBTransactionMode, work: (s: IDBObjectStore) => T | { value: T }): Promise<T>;
}

/** Collects a request's result into a box that is read when the transaction is done. */
function into<T>(request: IDBRequest<T>, box: { value?: T }): void {
  request.onsuccess = () => (box.value = request.result);
}

export function openDatabase(name = DB): Database {
  let open: Promise<IDBDatabase> | undefined;
  const database = () =>
    (open ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => STORES.forEach((s) => request.result.createObjectStore(s));
      request.onsuccess = () => {
        const db = request.result;
        // Closed from outside (the storage process restarted): opened again at the next use.
        db.onclose = () => (open = undefined);
        db.onversionchange = () => {
          db.close();
          open = undefined;
        };
        resolve(db);
      };
      request.onerror = () => {
        open = undefined;
        reject(request.error);
      };
    }));
  const attempt = async <T>(store: Store, mode: IDBTransactionMode, work: (s: IDBObjectStore) => T | { value: T }): Promise<T> => {
    const db = await database();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const out = work(tx.objectStore(store));
      tx.oncomplete = () => resolve(out && typeof out === 'object' && 'value' in out ? (out as { value: T }).value : (out as T));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('the write was stopped'));
    });
  };
  return {
    async run(store, mode, work) {
      try {
        return await attempt(store, mode, work);
      } catch (error) {
        if ((error as DOMException)?.name !== 'InvalidStateError') throw error;
        open = undefined;
        return attempt(store, mode, work);
      }
    },
  };
}

type Keys = string | string[] | Record<string, unknown> | null | undefined;

export interface Area {
  get(keys?: Keys): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
  getKeys(): Promise<string[]>;
  getBytesInUse(keys?: string | string[] | null): Promise<number>;
  setAccessLevel(): Promise<void>;
  onChanged: HostEvent<[Changes]>;
}

export interface Storage {
  local: Area;
  session: Area;
  /** There is no account to sync with: what an extension keeps in `sync` stays on this computer. */
  sync: Area;
  onChanged: HostEvent<[Changes, AreaName]>;
  /** The background's: forgets the session storage of earlier runs. */
  dropOldSessions(): Promise<void>;
}

interface Told {
  t: 'storage';
  area: AreaName;
  changes: Changes;
}
const isTold = (m: unknown): m is Told => (m as Told | undefined)?.t === 'storage';

export function storage(wire: Wire, run: string, db: Database = openDatabase()): Storage {
  const onChanged = event<[Changes, AreaName]>();
  const own = { local: event<[Changes]>(), session: event<[Changes]>() };
  const fire = (changes: Changes, area: AreaName) => {
    onChanged.fire(changes, area);
    own[area].fire(changes);
  };
  wire.onPost((m) => isTold(m) && fire(m.changes, m.area));

  const area = (name: AreaName): Area => {
    const prefix = name === 'session' ? `${run}/` : '';
    const range = prefix ? IDBKeyRange.bound(prefix, `${prefix}\uffff`) : undefined;
    const strip = (key: IDBValidKey) => String(key).slice(prefix.length);
    const tell = (changes: Changes) => {
      if (!Object.keys(changes).length) return;
      wire.post({ t: 'storage', area: name, changes } satisfies Told);
      fire(changes, name);
    };

    const readAll = () => {
      const keys: { value?: IDBValidKey[] } = {};
      const values: { value?: unknown[] } = {};
      return db
        .run(name, 'readonly', (s) => {
          into(s.getAllKeys(range), keys);
          into(s.getAll(range), values);
        })
        .then(() => Object.fromEntries((keys.value ?? []).map((k, i) => [strip(k), values.value![i]])));
    };
    const readSome = async (keys: string[]) => {
      const found = new Map<string, { value?: unknown }>();
      await db.run(name, 'readonly', (s) => {
        for (const key of keys) {
          const box = {};
          found.set(key, box);
          into(s.get(prefix + key), box);
        }
      });
      // A key that is not there reads as undefined, which can never be stored.
      return Object.fromEntries([...found].filter(([, box]) => box.value !== undefined).map(([key, box]) => [key, box.value]));
    };

    return {
      onChanged: own[name],
      async get(keys) {
        if (keys === null || keys === undefined) return readAll();
        if (typeof keys === 'string') return readSome([keys]);
        if (Array.isArray(keys)) return readSome(keys);
        return { ...keys, ...(await readSome(Object.keys(keys))) };
      },
      async set(items) {
        // Copied first: what the caller changes afterwards is not stored, and what cannot be stored fails here.
        const entries = Object.entries(structuredClone(items)).filter(([, value]) => value !== undefined);
        const changes: Changes = {};
        await db.run(name, 'readwrite', (s) => {
          for (const [key, value] of entries) {
            const before = s.get(prefix + key);
            before.onsuccess = () => {
              changes[key] = { ...(before.result !== undefined && { oldValue: before.result }), newValue: value };
              s.put(value, prefix + key);
            };
          }
        });
        tell(changes);
      },
      async remove(keys) {
        const changes: Changes = {};
        await db.run(name, 'readwrite', (s) => {
          for (const key of [keys].flat()) {
            const before = s.get(prefix + key);
            before.onsuccess = () => {
              if (before.result === undefined) return;
              changes[key] = { oldValue: before.result };
              s.delete(prefix + key);
            };
          }
        });
        tell(changes);
      },
      async clear() {
        const before = await readAll();
        await db.run(name, 'readwrite', (s) => {
          if (range) s.delete(range);
          else s.clear();
        });
        tell(Object.fromEntries(Object.entries(before).map(([key, oldValue]) => [key, { oldValue }])));
      },
      async getKeys() {
        const keys: { value?: IDBValidKey[] } = {};
        await db.run(name, 'readonly', (s) => into(s.getAllKeys(range), keys));
        return (keys.value ?? []).map(strip);
      },
      async getBytesInUse(keys) {
        const items = keys === null || keys === undefined ? await readAll() : await readSome([keys].flat());
        return Object.entries(items).reduce((n, [key, value]) => n + key.length + (JSON.stringify(value)?.length ?? 0), 0);
      },
      setAccessLevel: async () => {},
    };
  };

  const local = area('local');
  return {
    local,
    sync: local,
    session: area('session'),
    onChanged,
    async dropOldSessions() {
      await db.run('session', 'readwrite', (s) => {
        s.delete(IDBKeyRange.upperBound(`${run}/`, true));
        s.delete(IDBKeyRange.lowerBound(`${run}/\uffff`, true));
      });
    },
  };
}

/** The version that ran last, to tell a first start from an update and from an ordinary one. */
export async function swapVersion(version: string, db: Database = openDatabase()): Promise<string | undefined> {
  const last: { value?: unknown } = {};
  await db.run('meta', 'readwrite', (s) => {
    into(s.get('version'), last);
    s.put(version, 'version');
  });
  return typeof last.value === 'string' ? last.value : undefined;
}
