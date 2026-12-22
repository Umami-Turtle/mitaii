/**
 * A complete copy of the learner's database as plain data: the format of backups, of the
 * `mitaii-backup.json` inside a full export, and of restores.
 *
 * Every store of the main database is copied as it is, so fields added by any feature come
 * along without this file knowing about them. Stores whose keys live outside the record
 * (the `events` and `reviews` logs) keep their keys, so a restore gives back the same order.
 *
 * Data kept outside the main database travels in `extras`, one part per entry of `SNAPSHOT_EXTRAS`
 * (saved lines, W51). A snapshot without a part leaves that data alone on restore, so older backups
 * restore as before. To carry another part: add an entry to `SNAPSHOT_EXTRAS` (a name, `dump`, and
 * `restore` returning how many items came back).
 */
import { allBookmarks, restoreBookmarks } from '../bookmarks.ts';
import { isBlob, storedClip, type SceneMedia } from '../capture/store.ts';
import { done, main, MAIN_VERSION, result } from '../db.ts';
import { framesWritten, portableMediaRows } from '../frames.ts';
import { dumpManga, restoreManga, type MangaBackup } from '../manga/store.ts'; // W48
import { dumpReader, READER_PART, restoreReader } from '../reader/backup.ts'; // W52 (READ-21)
import { dumpFixes, restoreFixes } from '../subtitle-memory/fixes.ts'; // W53 (SUB-70)
import { dumpLibrary, LIBRARY_PART, restoreLibrary } from '../library/backup.ts'; // W55 (DISC-13, DISC-14)
import { AI_PART, dumpAi, restoreAi } from '../ai/backup.ts'; // W58 (AI-06, AI-10, AI-15)
import { dumpKnowing, KNOWING_PART, restoreKnowing } from '../knowledge/backup.ts'; // W54
import { dumpToneStats, restoreToneStats, TONE_STATS_PART } from '../library/tone-stats.ts'; // W61 (LANG-58)
import { dumpFeeds, FEEDS_PART, restoreFeeds } from '../reader/feeds.ts'; // W65 (READ-15)
import { dumpLookups, LOOKUPS_PART, restoreLookups } from '../dictionaries/history-out.ts'; // W65 (DICT-33)
import { dumpWatched, restoreWatched, WATCHED_PART } from '../knowledge/history.ts'; // W74
import { dataReplaced } from '../sync/hooks.ts'; // W74 (DATA-04)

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
  /** Data kept outside the main database, by part (see `SNAPSHOT_EXTRAS`). */
  extras?: Record<string, unknown>;
}

/** A part of the learner's data that lives outside the main database. */
export interface SnapshotExtra {
  name: string;
  dump: () => Promise<unknown>;
  /** Replace the data with the snapshot's; returns how many items came back. */
  restore: (data: unknown) => Promise<number>;
}

export const SNAPSHOT_EXTRAS: SnapshotExtra[] = [
  // W51 (SUB-78): saved lines, per language, as `storage.local` keeps them. Their pictures and sounds are
  // media rows (`moment:<id>`), so they come along with the media.
  { name: 'savedLines', dump: () => allBookmarks(), restore: (data) => restoreBookmarks(data && typeof data === 'object' ? (data as Record<string, unknown>) : {}) },
  // W48 (MANGA-01): the manga library's text, reading places, corrections and word lists. Not the pictures:
  // they are the learner's own files (a volume restored without them asks for its files again).
  { name: 'manga', dump: () => dumpManga(), restore: async (data) => ((r) => r.volumes + r.texts)(await restoreManga(data as MangaBackup)) },
  // W52 (READ-21): the reader's texts and books with what was read and marked; the books' content is
  // copied once into local backups and joins this part in files (lib/reader/backup.ts).
  { name: READER_PART, dump: () => dumpReader(), restore: (data) => restoreReader(data) },
  // W53 (SUB-70): the learner's fixes to subtitle lines, per title, as `storage.local` keeps them.
  { name: 'subtitleFixes', dump: () => dumpFixes(), restore: (data) => restoreFixes(data) },
  // W55 (DISC-13, DISC-14, DISC-09): the time log with manual entries, goals, and entries removed from the library.
  { name: LIBRARY_PART, dump: () => dumpLibrary(), restore: (data) => restoreLibrary(data) },
  // W58 (AI-15, AI-10, AI-06): the spend meter, the counts of changed AI meanings, and follow-up conversations.
  { name: AI_PART, dump: () => dumpAi(), restore: (data) => restoreAi(data) },
  // W54 (KNOW-08, SRS-15/16): Settings → Knowing words and the list of guesses from lines.
  { name: KNOWING_PART, dump: () => dumpKnowing(), restore: (data) => restoreKnowing(data) },
  // W65 (DICT-33): the words looked up, with their sentences.
  { name: LOOKUPS_PART, dump: () => dumpLookups(), restore: (data) => restoreLookups(data) },
  // W65 (READ-15): the feeds added in the reader, without their articles.
  { name: FEEDS_PART, dump: () => dumpFeeds(), restore: (data) => restoreFeeds(data) },
  // W61 (LANG-58): which tones and pitch patterns the learner hears rightly.
  { name: TONE_STATS_PART, dump: () => dumpToneStats(), restore: (data) => restoreToneStats(data) },
  // W74: watched minutes by day and the summaries of what was watched (they were in no backup before).
  { name: WATCHED_PART, dump: () => dumpWatched(), restore: (data) => restoreWatched(data) },
];

async function dumpExtras(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const extra of SNAPSHOT_EXTRAS) {
    const data = await extra.dump().catch(() => undefined);
    if (data !== undefined) out[extra.name] = data;
  }
  return out;
}

/**
 * Media rows as plain data: frames stored as files (MINE-25) become data URLs, and so do clips (MINE-09,
 * kept as files in the database) as `clipData`.
 */
export async function portableRows<T>(rows: T[]): Promise<T[]> {
  const out: T[] = [];
  for (const row of await portableMediaRows(rows)) {
    const r = row as SceneMedia | undefined;
    if (!r || !isBlob(r.clip)) {
      out.push(row);
      continue;
    }
    const clip = await storedClip(r).catch(() => undefined);
    const { clip: _clip, ...rest } = r;
    out.push({ ...rest, ...(clip && { clipData: clip.data }) } as T);
  }
  return out;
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
  // Frames stored as files (MINE-25) go into the snapshot as data URLs, as before; clips too.
  if (stores[MEDIA_STORE]) stores[MEDIA_STORE] = { rows: await portableRows(stores[MEDIA_STORE].rows) };
  return { format: SNAPSHOT_FORMAT, version: 1, dbVersion: db.version, created: at, stores, extras: await dumpExtras() };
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
  if (s.extras !== undefined && (!s.extras || typeof s.extras !== 'object' || Array.isArray(s.extras))) throw new SnapshotError('This backup is damaged (the part named "extras" cannot be read).');
  return s as Snapshot;
}

/**
 * Replace everything in the database with the snapshot, in one transaction: if any record
 * cannot be written, nothing changes. Stores the snapshot does not mention are emptied, except
 * media when `keepMediaIfMissing` is set (for a snapshot taken without media).
 */
export async function restoreMain(snapshot: Snapshot, options: { keepMediaIfMissing?: boolean } = {}): Promise<Record<string, number>> {
  asSnapshot(snapshot);
  // W74 (DATA-04): sync waits until the learner says which data counts, instead of telling other browsers
  // that what this backup lacks was deleted.
  await dataReplaced();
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
  for (const extra of SNAPSHOT_EXTRAS) {
    if (snapshot.extras && extra.name in snapshot.extras) written[extra.name] = await extra.restore(snapshot.extras[extra.name]);
  }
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
