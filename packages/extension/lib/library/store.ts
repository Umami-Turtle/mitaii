/**
 * W55: the library's own database (`mitaii-library`), apart from the learner's main database. It
 * holds only what can be made again from the sources (an index of the words in everything watched and
 * read), so it is not in backups, and removing it loses nothing.
 *
 * - `index`: per source (an episode, a subtitle file, a book, a manga volume), every word's count, the
 *   places it occurs and the words that are names or numbers (`SourceIndex`, corpus.ts).
 */
import type { SourceIndex } from './corpus.ts';

export const LIBRARY_DB = 'mitaii-library';
const VERSION = 1;

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(LIBRARY_DB, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('index')) db.createObjectStore('index', { keyPath: 'id' }).createIndex('lang', 'lang');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        opening = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  opening.catch(() => (opening = undefined));
  return opening;
}

/** Forget the connection (tests). */
export function closeLibraryDb(): void {
  const closing = opening;
  opening = undefined;
  void closing?.then((db) => db.close()).catch(() => {});
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });

export async function putIndex(index: SourceIndex): Promise<void> {
  const db = await open();
  const tx = db.transaction('index', 'readwrite');
  tx.objectStore('index').put(index);
  await finished(tx);
}

export async function getIndex(id: string): Promise<SourceIndex | undefined> {
  const db = await open();
  return req(db.transaction('index').objectStore('index').get(id) as IDBRequest<SourceIndex | undefined>);
}

/** Every source's index in one language (or all). */
export async function allIndexes(lang?: string): Promise<SourceIndex[]> {
  const db = await open();
  const store = db.transaction('index').objectStore('index');
  return req((lang ? store.index('lang').getAll(IDBKeyRange.only(lang)) : store.getAll()) as IDBRequest<SourceIndex[]>);
}

/** The id and fingerprint of every index, to see what changed without reading them whole. */
export async function indexFingerprints(): Promise<Map<string, string>> {
  const db = await open();
  const out = new Map<string, string>();
  const tx = db.transaction('index');
  const cursor = tx.objectStore('index').openCursor();
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (!c) return;
    const v = c.value as SourceIndex;
    out.set(v.id, `${v.version}:${v.fingerprint}`);
    c.continue();
  };
  await finished(tx);
  return out;
}

export async function deleteIndexes(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const db = await open();
  const tx = db.transaction('index', 'readwrite');
  for (const id of ids) tx.objectStore('index').delete(id);
  await finished(tx);
}
