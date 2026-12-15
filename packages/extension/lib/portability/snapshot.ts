/**
 * A complete copy of the learner's database as plain data: the format of backups, of the
 * `mitaii-backup.json` inside a full export, and of restores.
 *
 * Every store of the main database is copied as it is, so fields added by any feature come
 * along without this file knowing about them. Stores whose keys live outside the record
 * (the `events` and `reviews` logs) keep their keys, so a restore gives back the same order.
 */
import { done, main, MAIN_VERSION, result } from '../db.ts';
import { framesWritten, portableMediaRows } from '../frames.ts';

export const SNAPSHOT_FORMAT = 'mitaii-backup';

export interface StoreRows {
  rows: unknown[];
  /** Present for stores whose records do not hold their own key. */
  keys?: IDBValidKey[];
}

export interface Snapshot {
  format: typeof SNAPSHOT_FORMAT;
  /** Version of this file format. */
  version: 1;
  /** Version of the database the data came from. */
  dbVersion: number;
  created: number;
  stores: Record<string, StoreRows>;
}

/** The store that holds video frames and other captured media. */
export const MEDIA_STORE = 'media';

export class SnapshotError extends Error {}

/** Copy the whole database. Without `media`, captured frames and audio are left out. */
export async function dumpMain(options: { media?: boolean } = {}, at = Date.now()): Promise<Snapshot> {
  const db = await main();
  const names = [...db.objectStoreNames].filter((n) => options.media !== false || n !== MEDIA_STORE);
  const tx = db.transaction(names);
  const stores: Record<string, StoreRows> = {};
  await Promise.all(
    names.map(async (name) => {
      const store = tx.objectStore(name);
      const rows = await result(store.getAll());
      stores[name] = store.keyPath === null ? { rows, keys: await result(store.getAllKeys()) } : { rows };
    }),
  );
  await done(tx);
  // Frames stored as files (MINE-25) go into the snapshot as data URLs, as before.
  if (stores[MEDIA_STORE]) stores[MEDIA_STORE] = { rows: await portableMediaRows(stores[MEDIA_STORE].rows) };
  return { format: SNAPSHOT_FORMAT, version: 1, dbVersion: db.version, created: at, stores };
}

/** Number of records in each store. */
export function snapshotCounts(snapshot: Pick<Snapshot, 'stores'>): Record<string, number> {
  return Object.fromEntries(Object.entries(snapshot.stores).map(([name, s]) => [name, s.rows.length]));
}

/** Checks that parsed JSON is a snapshot this version can restore, and says why not otherwise. */
export function asSnapshot(value: unknown): Snapshot {
  const s = value as Partial<Snapshot> | null;
  if (!s || typeof s !== 'object' || s.format !== SNAPSHOT_FORMAT || !s.stores || typeof s.stores !== 'object') {
    throw new SnapshotError('This file is not a mitaii backup.');
  }
  if (s.version !== 1) throw new SnapshotError('This backup was made by a newer version of mitaii. Update mitaii, then try again.');
  if (typeof s.dbVersion !== 'number' || s.dbVersion > MAIN_VERSION) {
    throw new SnapshotError('This backup was made by a newer version of mitaii. Update mitaii, then try again.');
  }
  for (const [name, store] of Object.entries(s.stores)) {
    if (!store || !Array.isArray(store.rows) || (store.keys !== undefined && (!Array.isArray(store.keys) || store.keys.length !== store.rows.length))) {
      throw new SnapshotError(`This backup is damaged (the part named "${name}" cannot be read).`);
    }
  }
  return s as Snapshot;
}

/**
 * Replace everything in the database with the snapshot, in one transaction: if any record
 * cannot be written, nothing changes. Stores the snapshot does not mention are emptied, except
 * media when `keepMediaIfMissing` is set (for a snapshot taken without media).
 */
export async function restoreMain(snapshot: Snapshot, options: { keepMediaIfMissing?: boolean } = {}): Promise<Record<string, number>> {
  asSnapshot(snapshot);
  const db = await main();
  const names = [...db.objectStoreNames];
  const tx = db.transaction(names, 'readwrite');
  const written: Record<string, number> = {};
  try {
    for (const name of names) {
      const data = snapshot.stores[name];
      if (!data && name === MEDIA_STORE && options.keepMediaIfMissing) continue;
      const store = tx.objectStore(name);
      store.clear();
      if (!data) continue;
      const outOfLine = store.keyPath === null;
      data.rows.forEach((row, i) => {
        if (outOfLine && data.keys) store.put(row, data.keys[i]);
        else store.put(row);
      });
      written[name] = data.rows.length;
    }
  } catch (error) {
    tx.abort();
    throw new SnapshotError(`This backup could not be restored: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    await done(tx);
  } catch (error) {
    throw new SnapshotError(`This backup could not be restored, so nothing was changed: ${error instanceof Error ? error.message : String(error)}`);
  }
  // Frames come back as data URLs; they are moved into files afterwards (MINE-25).
  if (written[MEDIA_STORE]) await framesWritten();
  return written;
}

/** FNV-1a over a string: tells whether two snapshots hold the same data. */
export function fingerprint(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}:${text.length.toString(36)}`;
}
