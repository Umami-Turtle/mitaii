/**
 * W55: the library's own database (`mitaii-library`), apart from the learner's main database. It
 * holds an index of the words in everything watched and read, made again from the sources when it is gone,
 * so it is not in backups.
 *
 * - `index`: per source (an episode, a subtitle file, a book, a manga volume), every word's count, the
 *   places it occurs and the words that are names or numbers (`SourceIndex`, corpus.ts).
 * - `texts` (W73): the lines or word counts of titles on the learner's list (plans.ts).
 * - `benchmark` (W73): the lines of the monthly listening check with their sound (benchmark.ts).
 */
import type { SourceIndex, Unit } from './corpus.ts';
import { profileDb } from '../profiles/names.ts'; // W74 (DATA-12)

export const LIBRARY_DB = 'mitaii-library';
const VERSION = 2;

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  opening ??= profileDb(LIBRARY_DB).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('index')) db.createObjectStore('index', { keyPath: 'id' }).createIndex('lang', 'lang');
      if (!db.objectStoreNames.contains('texts')) db.createObjectStore('texts', { keyPath: 'id' }); // W73
      if (!db.objectStoreNames.contains('benchmark')) db.createObjectStore('benchmark', { keyPath: 'id' }); // W73
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        opening = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }));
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

// ------------------------------------------------------------------ W73: texts of saved titles, the listening check

export interface PlanText {
  /** The saved title's id. */
  id: string;
  units?: Unit[];
  /** Word counts without the text (Jiten): how often each word comes up, and the running words not listed. */
  words?: { text: string; count: number }[];
  rest?: number;
}

type Extra = 'texts' | 'benchmark';

export async function putRow(store: Extra, row: { id: string }): Promise<void> {
  const tx = (await open()).transaction(store, 'readwrite');
  tx.objectStore(store).put(row);
  await finished(tx);
}

export async function getRow<T>(store: Extra, id: string): Promise<T | undefined> {
  return req((await open()).transaction(store).objectStore(store).get(id) as IDBRequest<T | undefined>);
}

export async function deleteRow(store: Extra, id: string): Promise<void> {
  const tx = (await open()).transaction(store, 'readwrite');
  tx.objectStore(store).delete(id);
  await finished(tx);
}
