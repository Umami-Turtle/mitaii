/**
 * Imported dictionaries, in their own IndexedDB database (`mitaii-dictionaries`), apart from the
 * learner's data. The settings page writes it while importing; the background service reads it for
 * lookups. Both are the extension's own origin, so they see the same database in Chromium and Firefox.
 *
 * Every row is keyed `[dict, i]`, so removing a dictionary is one key-range delete per store, however
 * big it is. Lookups go through the `term`/`reading`/`char` indexes and keep only the dictionaries
 * asked for.
 */
import { t } from '../i18n/core.ts';
import { WordIndexBuilder, INDEX_VERSION, type WordIndexRecord } from './word-index.ts';
import type { DictionaryInfo, KanjiMetaRow, KanjiRow, Rows, StoreName, TermMetaRow, TermRow } from './types.ts';

export const DB_NAME = 'mitaii-dictionaries';
const STORES: StoreName[] = ['terms', 'termMeta', 'kanji', 'kanjiMeta'];

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('the dictionary database stopped a write'));
  });

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

let opening: Promise<IDBDatabase> | undefined;

export function openStore(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      // 2 (W65): the words of each dictionary's meanings and the text of its headwords (word-index.ts)
      if (event.oldVersion < 2) db.createObjectStore('wordIndex', { keyPath: 'dict' });
      if (event.oldVersion >= 1) return;
      db.createObjectStore('dictionaries', { keyPath: 'id' });
      const terms = db.createObjectStore('terms', { keyPath: ['dict', 'i'] });
      terms.createIndex('term', 'term');
      terms.createIndex('reading', 'reading');
      db.createObjectStore('termMeta', { keyPath: ['dict', 'i'] }).createIndex('term', 'term');
      db.createObjectStore('kanji', { keyPath: ['dict', 'i'] }).createIndex('char', 'char');
      db.createObjectStore('kanjiMeta', { keyPath: ['dict', 'i'] }).createIndex('char', 'char');
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another page upgrading the database later: let it, and open afresh next time.
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error(t('dict.store.busy')));
  });
  opening.catch(() => (opening = undefined));
  return opening;
}

/** For tests: forget the open connection. */
export function closeStore(): void {
  void opening?.then((db) => db.close()).catch(() => {});
  opening = undefined;
}

export async function listDictionaries(): Promise<DictionaryInfo[]> {
  const db = await openStore();
  const all = await result(db.transaction('dictionaries').objectStore('dictionaries').getAll() as IDBRequest<DictionaryInfo[]>);
  return all.sort((a, b) => a.importedAt - b.importedAt);
}

export async function putDictionary(info: DictionaryInfo): Promise<void> {
  const db = await openStore();
  const tx = db.transaction('dictionaries', 'readwrite');
  tx.objectStore('dictionaries').put(info);
  await done(tx);
}

export async function updateDictionary(id: string, patch: Partial<Omit<DictionaryInfo, 'id'>>): Promise<DictionaryInfo | undefined> {
  const db = await openStore();
  const tx = db.transaction('dictionaries', 'readwrite');
  const store = tx.objectStore('dictionaries');
  const current = await result(store.get(id) as IDBRequest<DictionaryInfo | undefined>);
  const next = current && { ...current, ...patch };
  if (next) store.put(next);
  await done(tx);
  return next;
}

/** Writes one batch of rows in one transaction. */
export async function addRows(batch: Rows): Promise<void> {
  if (!batch.rows.length) return;
  const db = await openStore();
  const tx = db.transaction(batch.store, 'readwrite');
  const store = tx.objectStore(batch.store);
  for (const row of batch.rows) store.put(row);
  await done(tx);
}

/** Removes a dictionary and every row of it. */
export async function deleteDictionary(id: string): Promise<void> {
  const db = await openStore();
  const tx = db.transaction(['dictionaries', 'wordIndex', ...STORES], 'readwrite');
  tx.objectStore('dictionaries').delete(id);
  tx.objectStore('wordIndex').delete(id);
  const range = IDBKeyRange.bound([id, -Infinity], [id, Infinity]);
  for (const name of STORES) tx.objectStore(name).delete(range);
  await done(tx);
}

export async function putWordIndex(record: WordIndexRecord): Promise<void> {
  const db = await openStore();
  const tx = db.transaction('wordIndex', 'readwrite');
  tx.objectStore('wordIndex').put(record);
  await done(tx);
}

/** The stored search index of a dictionary; made now, from its rows, when it was imported before there was one. */
export async function wordIndexRecord(info: DictionaryInfo): Promise<WordIndexRecord> {
  const db = await openStore();
  const stored = await result(db.transaction('wordIndex').objectStore('wordIndex').get(info.id) as IDBRequest<WordIndexRecord | undefined>);
  if (stored?.version === INDEX_VERSION) return stored;
  const builder = new WordIndexBuilder();
  const READ = 2000;
  for (let from = 0; ; from += READ) {
    const range = IDBKeyRange.bound([info.id, from], [info.id, from + READ], false, true);
    const rows = await result(db.transaction('terms').objectStore('terms').getAll(range) as IDBRequest<TermRow[]>);
    builder.add(rows);
    if (from + READ >= info.counts.terms) break;
  }
  const record = await builder.finish(info.id);
  // (removed meanwhile: nothing is kept of it)
  if ((await listDictionaries()).some((d) => d.id === info.id)) await putWordIndex(record);
  return record;
}

/** Rows of one dictionary by their numbers, in the order asked. */
export async function termRows(dict: string, numbers: readonly number[]): Promise<TermRow[]> {
  if (!numbers.length) return [];
  const db = await openStore();
  const store = db.transaction('terms').objectStore('terms');
  const rows = await Promise.all(numbers.map((i) => result(store.get([dict, i]) as IDBRequest<TermRow | undefined>)));
  return rows.filter((r): r is TermRow => r !== undefined);
}

/** Rows whose index value is one of `keys`, from the dictionaries in `dicts`. */
async function byIndex<T extends { dict: string }>(store: StoreName, index: string, keys: string[], dicts: Set<string>): Promise<T[]> {
  if (!keys.length || !dicts.size) return [];
  const db = await openStore();
  const tx = db.transaction(store);
  const idx = tx.objectStore(store).index(index);
  const lists = await Promise.all([...new Set(keys)].filter(Boolean).map((k) => result(idx.getAll(k) as IDBRequest<T[]>)));
  return lists.flat().filter((row) => dicts.has(row.dict));
}

/** Term rows whose headword or reading is one of `keys`, each row once. */
export async function findTerms(dicts: string[], keys: string[]): Promise<TermRow[]> {
  const set = new Set(dicts);
  const [byTerm, byReading] = await Promise.all([byIndex<TermRow>('terms', 'term', keys, set), byIndex<TermRow>('terms', 'reading', keys, set)]);
  const seen = new Set<string>();
  return [...byTerm, ...byReading].filter((row) => {
    const id = `${row.dict}\u0000${row.i}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export const findTermMeta = (dicts: string[], keys: string[]) => byIndex<TermMetaRow>('termMeta', 'term', keys, new Set(dicts));
export const findKanji = (dicts: string[], chars: string[]) => byIndex<KanjiRow>('kanji', 'char', chars, new Set(dicts));
export const findKanjiMeta = (dicts: string[], chars: string[]) => byIndex<KanjiMetaRow>('kanjiMeta', 'char', chars, new Set(dicts));
