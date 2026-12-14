/**
 * AI answers kept on this device (AI-04), in an IndexedDB database of their own (`mitaii-ai`),
 * so identical requests never cost twice and clearing it never touches the learner's words.
 *
 * - `choices`: the sense chosen for a word in a sentence, per (word, sentence).
 * - `glosses`: a dictionary gloss translated into the learner's language, per (word, sense).
 * - `explanations`: "explain this line", per line text.
 *
 * Each store holds at most `LIMITS[store]` records; past that the least recently used tenth goes.
 */
import type { Explanation } from './types.ts';

const DB_NAME = 'mitaii-ai';
const DB_VERSION = 1;

export type CacheStore = 'choices' | 'glosses' | 'explanations';
const STORES: CacheStore[] = ['choices', 'glosses', 'explanations'];

/** Most records per store; roughly 20 MB, 5 MB and 5 MB at typical sizes. */
export const LIMITS: Record<CacheStore, number> = { choices: 100_000, glosses: 50_000, explanations: 5_000 };

export interface CachedChoice {
  entryId: number;
  sense: number;
  gloss: string;
}

export interface CacheValues {
  choices: CachedChoice;
  glosses: { gloss: string };
  explanations: Explanation;
}

interface CacheRecord<T> {
  key: string;
  value: T;
  usedAt: number;
}

let opening: Promise<IDBDatabase> | undefined;

function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'key' }).createIndex('usedAt', 'usedAt');
      }
    };
    req.onsuccess = () => {
      // Another context deleting or upgrading the database: let go so it can.
      req.result.onversionchange = () => {
        req.result.close();
        opening = undefined;
      };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  opening.catch(() => (opening = undefined));
  return opening;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** Records for these keys; reading one marks it as recently used. */
export async function cacheGet<S extends CacheStore>(store: S, keys: string[]): Promise<Map<string, CacheValues[S]>> {
  const found = new Map<string, CacheValues[S]>();
  if (!keys.length) return found;
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const now = Date.now();
  await Promise.all(
    [...new Set(keys)].map(async (key) => {
      const record = (await result(os.get(key))) as CacheRecord<CacheValues[S]> | undefined;
      if (!record) return;
      found.set(key, record.value);
      os.put({ ...record, usedAt: now });
    }),
  );
  await done(tx);
  return found;
}

export async function cachePut<S extends CacheStore>(store: S, entries: [string, CacheValues[S]][]): Promise<void> {
  if (!entries.length) return;
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const now = Date.now();
  for (const [key, value] of entries) os.put({ key, value, usedAt: now } satisfies CacheRecord<CacheValues[S]>);
  await done(tx);
  await prune(store);
}

/** Drop the least recently used records once a store is over its limit. */
export async function prune(store: CacheStore, limit = LIMITS[store]): Promise<number> {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const count = await result(os.count());
  if (count <= limit) {
    await done(tx);
    return 0;
  }
  let excess = count - Math.floor(limit * 0.9);
  const removed = excess;
  await new Promise<void>((resolve, reject) => {
    const cursor = os.index('usedAt').openCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c || excess <= 0) return resolve();
      c.delete();
      excess--;
      c.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  await done(tx);
  return removed;
}

export async function cacheCounts(): Promise<Record<CacheStore, number>> {
  const db = await openDb();
  const tx = db.transaction(STORES, 'readonly');
  const counts = await Promise.all(STORES.map((s) => result(tx.objectStore(s).count())));
  await done(tx);
  return { choices: counts[0]!, glosses: counts[1]!, explanations: counts[2]! };
}

export async function cacheClear(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORES, 'readwrite');
  for (const s of STORES) tx.objectStore(s).clear();
  await done(tx);
}

// ----- keys -----

const key = (...parts: (string | number)[]) => JSON.stringify(parts);

/** Per (word, sentence): the same word in the same line text, whatever video it is in. */
export const choiceKey = (lang: string, learnerLang: string, sentence: string, token: number, word: string) => key(lang, learnerLang, sentence.trim(), token, word);

/** Per (word, sense): the original gloss is part of the key, so a changed dictionary asks again. */
export const glossKey = (lang: string, learnerLang: string, entryId: number, sense: number, gloss: string) => key(lang, learnerLang, entryId, sense, gloss.trim());

/** Per line text. */
export const explanationKey = (lang: string, learnerLang: string, line: string) => key(lang, learnerLang, line.trim());
