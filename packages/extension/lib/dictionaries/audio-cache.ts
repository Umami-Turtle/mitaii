/**
 * Remembered answers of the recording sites, so a word is looked up online once in a while, not on
 * every play: in memory for the session, and in IndexedDB (`mitaii-audio`) for days. Words with no
 * recording are remembered too, for a shorter time, since someone may record them.
 */

const DB = 'mitaii-audio';
const STORE = 'answers';

/** How long an answer is trusted. */
export const FOUND_FOR = 30 * 24 * 3600_000;
export const NOT_FOUND_FOR = 3 * 24 * 3600_000;

interface Row<T> {
  key: string;
  at: number;
  value: T;
}

let opening: Promise<IDBDatabase | null> | undefined;

function open(): Promise<IDBDatabase | null> {
  if (!opening) {
    opening = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
  }
  return opening;
}

const memory = new Map<string, Row<unknown>>();

/** True when an answer is empty (nothing found), so it is kept for the shorter time. */
const isEmpty = (value: unknown) => value == null || (Array.isArray(value) && value.length === 0);

const fresh = (row: Row<unknown> | undefined, now: number) => row && now - row.at < (isEmpty(row.value) ? NOT_FOUND_FOR : FOUND_FOR);

export async function cached<T>(key: string, now = Date.now()): Promise<T | undefined> {
  const inMemory = memory.get(key);
  if (fresh(inMemory, now)) return inMemory!.value as T;
  const db = await open();
  if (!db) return undefined;
  const row = await new Promise<Row<T> | undefined>((resolve) => {
    try {
      const request = db.transaction(STORE).objectStore(STORE).get(key);
      request.onsuccess = () => resolve(request.result as Row<T> | undefined);
      request.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
  if (!fresh(row, now)) return undefined;
  memory.set(key, row!);
  return row!.value;
}

export async function remember<T>(key: string, value: T, now = Date.now()): Promise<void> {
  const row: Row<T> = { key, at: now, value };
  memory.set(key, row);
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Questions on their way, so the same one asked twice at once goes out once. */
const asking = new Map<string, Promise<unknown>>();

/** Looks `key` up, or asks `fetch` and remembers its answer. Failures are not remembered. */
export function cachedOr<T>(key: string, fetch: () => Promise<T>): Promise<T> {
  const running = asking.get(key) as Promise<T> | undefined;
  if (running) return running;
  const answer = (async () => {
    const hit = await cached<T>(key);
    if (hit !== undefined) return hit;
    const value = await fetch();
    await remember(key, value);
    return value;
  })().finally(() => asking.delete(key));
  asking.set(key, answer);
  return answer;
}

/** For tests: forget the session's answers and close the database (so a test can delete it). */
export async function clearAudioMemory(): Promise<void> {
  memory.clear();
  const db = await opening;
  opening = undefined;
  db?.close();
}
