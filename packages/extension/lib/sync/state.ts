/**
 * What this browser knows about the sync (W74), in a database of its own (`mitaii-sync`): the learner's
 * database is not touched by it, a backup never holds it, and forgetting a place is deleting it.
 *
 * - `items`: the state of every synced item (when each part changed, where, and its hash; not the value);
 * - `out`: batches noticed here and not written to the place yet, by their number: a batch gets its number
 *   and its content once, in the same step as the states it speaks of, so sending it again after a lost
 *   connection writes the same file again;
 * - `files`: pictures, sounds and books by their content's hash: where they are here, and whether they are there;
 * - `wants`: items whose files are still to be fetched;
 * - `meta`: this device's id, how far each other device's files were read, and so on.
 */
import { profileDb } from '../profiles/names.ts';
import type { VaultKeys } from './format.ts';
import type { Batch, ItemState } from './merge.ts';

export const SYNC_DB = 'mitaii-sync';

/** Why sync waits for the learner: their data here was replaced, or much of it is gone. */
export type Hold = { why: 'restored' | 'missing'; at: number; /** What is gone, for `missing`. */ gone?: number; of?: number };

export interface Meta {
  /** This browser's id in the place's files. New each time it joins. */
  device: string;
  /** The place it joined (`VaultInfo.id`). */
  vault?: string;
  /** Joined: its data and the place's were brought together once. */
  joined: boolean;
  /** While joining: how far, so that an interrupted one goes on instead of counting twice. */
  joining?: { mode: 'merge' | 'replace'; /** The last moment a shared copy covers, or null when there is none. */ shared?: number | null; done: string[] };
  /** The last batch made here. */
  seq: number;
  /** Per other device: the last batch read. */
  read: Record<string, number>;
  /** The knowledge log was looked at up to this row. */
  eventsTo: number;
  /** Devices whose exposures were compared with this one's (see events.ts). */
  met: string[];
  /** Media rows looked at again a few at a time: where the next look starts. */
  mediaFrom?: string;
  /** When the parts that take long to read were last looked at. */
  slowAt?: number;
  /** Files in the place nothing refers to any more, and since when. */
  orphans?: Record<string, number>;
  /** Totals of counters as they were before new ones were written (engine.ts, `finishCounting`). */
  counting?: Record<string, number>;
  /** Words with a record at the end of the last round: when half of them are gone, something is wrong. */
  words?: number;
  /** Pictures were turned on after joining: everything known and not here is fetched. */
  fetchAll?: boolean;
  /** The first complete round after joining was written. */
  complete?: boolean;
  told?: { at: number; seq: number };
}

/** Where a file's bytes are in this browser. */
export type FileWhere = { kind: 'media'; id: string; field: 'frame' | 'audio' | 'around' | 'clip' } | { kind: 'text'; doc: string; edited: number };

export interface FileRow {
  sha: string;
  size: number;
  where: FileWhere;
  /** It is in the place. */
  there?: boolean;
}

export interface Want {
  c: 'media' | 'texts';
  i: string;
  /** The item's parts, to be written once its files are here. */
  parts: Record<string, unknown>;
}

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  opening ??= profileDb(SYNC_DB).then(
    (name) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(name, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          d.createObjectStore('items', { keyPath: ['c', 'i'] });
          d.createObjectStore('out');
          d.createObjectStore('files', { keyPath: 'sha' });
          d.createObjectStore('wants', { keyPath: ['c', 'i'] });
          d.createObjectStore('meta');
        };
        req.onsuccess = () => {
          req.result.onversionchange = () => {
            req.result.close();
            opening = undefined;
          };
          resolve(req.result);
        };
        req.onerror = () => reject(req.error);
      }),
  );
  opening.catch(() => (opening = undefined));
  return opening;
}

/** Forget the open connection (tests). */
export function closeSyncDb(): void {
  const closing = opening;
  opening = undefined;
  void closing?.then((d) => d.close()).catch(() => {});
}

export const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });

type Store = 'items' | 'out' | 'files' | 'wants' | 'meta';
const range = (c: string, prefix = '') => IDBKeyRange.bound([c, prefix], [c, `${prefix}\uffff`]);

export async function loadMeta(): Promise<Meta | undefined> {
  const d = await open();
  return result(d.transaction('meta').objectStore('meta').get('meta') as IDBRequest<Meta | undefined>);
}

// Written by others while a round runs, so each has a place of its own beside `meta`.

const metaValue = async <T>(key: string): Promise<T | undefined> => {
  const d = await open();
  return result(d.transaction('meta').objectStore('meta').get(key) as IDBRequest<T | undefined>);
};

export const loadHold = () => metaValue<Hold>('hold');
export const saveHold = (hold: Hold | undefined) => write(['meta'], (tx) => (hold ? tx.objectStore('meta').put(hold, 'hold') : tx.objectStore('meta').delete('hold')));

/** Words whose log changed in place (a dictionary told two apart): told anew in the next round. */
export interface Word {
  lang: string;
  key: string;
}
export const touchedWords = async () => (await metaValue<Word[]>('touched')) ?? [];
export const saveTouched = (change: (words: Word[]) => Word[]) =>
  write(['meta'], (tx) => {
    const store = tx.objectStore('meta');
    const req = store.get('touched') as IDBRequest<Word[] | undefined>;
    req.onsuccess = () => store.put(change(req.result ?? []), 'touched');
  });

/** Manga volumes deleted elsewhere whose pictures are here: kept, and no longer synced. */
export const keptVolumes = async () => (await metaValue<string[]>('kept')) ?? [];
export const saveKept = (ids: string[]) => write(['meta'], (tx) => tx.objectStore('meta').put(ids, 'kept'));

export async function loadKeys(): Promise<VaultKeys | undefined> {
  const d = await open();
  return result(d.transaction('meta').objectStore('meta').get('keys') as IDBRequest<VaultKeys | undefined>);
}

/** The keys as the browser keeps them: usable here, not readable (`extractable: false`). The passphrase itself is not kept. */
export const saveKeys = (keys: VaultKeys | undefined) => write(['meta'], (tx) => (keys ? tx.objectStore('meta').put(keys, 'keys') : tx.objectStore('meta').delete('keys')));

export async function loadFolder(): Promise<FileSystemDirectoryHandle | undefined> {
  const d = await open();
  return result(d.transaction('meta').objectStore('meta').get('folder') as IDBRequest<FileSystemDirectoryHandle | undefined>);
}
export const saveFolder = (handle: FileSystemDirectoryHandle) => write(['meta'], (tx) => tx.objectStore('meta').put(handle, 'folder'));

/** Changes several stores in one step: all of it or nothing. */
export async function write(stores: Store[], work: (tx: IDBTransaction) => unknown): Promise<void> {
  const d = await open();
  const tx = d.transaction(stores, 'readwrite');
  work(tx);
  await done(tx);
}

export const saveMeta = (meta: Meta) => write(['meta'], (tx) => tx.objectStore('meta').put(meta, 'meta'));

/** Everything known about a collection's items, by id. */
export async function statesOf(c: string, prefix = ''): Promise<Map<string, ItemState>> {
  const d = await open();
  const rows = (await result(d.transaction('items').objectStore('items').getAll(range(c, prefix)))) as ItemState[];
  return new Map(rows.map((r) => [r.i, r]));
}

export async function statesFor(c: string, ids: Iterable<string>): Promise<Map<string, ItemState>> {
  const d = await open();
  const store = d.transaction('items').objectStore('items');
  const out = new Map<string, ItemState>();
  await Promise.all(
    [...new Set(ids)].map(async (i) => {
      const row = (await result(store.get([c, i]))) as ItemState | undefined;
      if (row) out.set(i, row);
    }),
  );
  return out;
}

export async function rows<T>(store: 'files' | 'wants'): Promise<T[]> {
  const d = await open();
  return result(d.transaction(store).objectStore(store).getAll() as IDBRequest<T[]>);
}

export async function fileRow(sha: string): Promise<FileRow | undefined> {
  const d = await open();
  return result(d.transaction('files').objectStore('files').get(sha) as IDBRequest<FileRow | undefined>);
}

export async function firstOut(): Promise<{ seq: number; batch: Batch } | undefined> {
  const d = await open();
  const cursor = await result(d.transaction('out').objectStore('out').openCursor());
  return cursor ? { seq: Number(cursor.key), batch: cursor.value as Batch } : undefined;
}
export async function outCount(): Promise<number> {
  const d = await open();
  return result(d.transaction('out').objectStore('out').count());
}
export const dropOut = (seq: number) => write(['out'], (tx) => tx.objectStore('out').delete(seq));

/** A state without its values: those live in the learner's own data. `keep`: a collection that is only here. */
export function bare(item: ItemState, keep = false): ItemState {
  if (keep) return item;
  return { ...item, p: Object.fromEntries(Object.entries(item.p).map(([name, { v: _v, ...part }]) => [name, part])) };
}

/** Forgets the place: states, batches, keys and the folder. The learner's data stays as it is. */
export async function forgetState(keepAccess = false): Promise<void> {
  const d = await open();
  const tx = d.transaction(['items', 'out', 'files', 'wants', 'meta'], 'readwrite');
  for (const store of ['items', 'out', 'files', 'wants'] as const) tx.objectStore(store).clear();
  for (const key of ['meta', 'hold', 'touched']) tx.objectStore('meta').delete(key);
  if (!keepAccess) {
    tx.objectStore('meta').delete('kept');
    tx.objectStore('meta').delete('keys');
    tx.objectStore('meta').delete('folder');
  }
  await done(tx);
}
