/**
 * Local backups (DATA-06): copies of the learner's database kept in a database of their own,
 * `mitaii-backups`, taken once a day and before anything that replaces data (a restore, an import).
 *
 * Captured media is the bulk of the data and never changes once saved (a frame is written once,
 * under its scene's id), so each frame is copied into the backup database once and shared by every
 * backup that needs it. A daily backup then costs the size of the learning history, not of the images.
 *
 * Backups live in the same browser profile as the data: removing the extension removes them too.
 * The Data section says so and offers a file download for a copy kept elsewhere.
 */
import { done, main, result } from '../db.ts';
import { dumpMain, fingerprint, MEDIA_STORE, portableRows, restoreMain, snapshotCounts, SnapshotError, type Snapshot } from './snapshot.ts';
import { copyReaderBooks, takeReaderBooks, withReaderBooks } from '../reader/backup.ts'; // W52 (READ-21)
import { profileDb } from '../profiles/names.ts'; // W74 (DATA-12)

export type BackupReason = 'auto' | 'manual' | 'before-restore' | 'before-import' | 'before-sync';

export interface BackupInfo {
  id: number;
  created: number;
  reason: BackupReason;
  /** Records per store, media included. */
  counts: Record<string, number>;
  /** Approximate size of the backup without its media, in bytes. */
  bytes: number;
  /** Same data, same fingerprint: an unchanged day is not backed up twice. */
  fingerprint: string;
  /** For a daily backup: the last time the data was found unchanged since it. */
  checked?: number;
}

interface Contents {
  id: number;
  snapshot: Snapshot;
  mediaIds: string[];
}

export interface BackupSettings {
  /** Take a backup once a day. */
  auto: boolean;
  /** Daily backups kept; older ones are removed. */
  keep: number;
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = { auto: true, keep: 7 };
/** Backups taken before a restore or an import, kept so either can be taken back. */
export const SAFETY_KEEP = 3;
export const DAY_MS = 86_400_000;
export const BACKUP_DB = 'mitaii-backups';

let backupDb: Promise<IDBDatabase> | undefined;

function openBackups(): Promise<IDBDatabase> {
  backupDb ??= profileDb(BACKUP_DB).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('backups', { keyPath: 'id', autoIncrement: true });
      d.createObjectStore('contents', { keyPath: 'id' });
      d.createObjectStore('media', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close();
        backupDb = undefined;
      };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }));
  backupDb.catch(() => (backupDb = undefined));
  return backupDb;
}

/** Forget the backup database connection (tests). */
export function closeBackups(): void {
  const closing = backupDb;
  backupDb = undefined;
  void closing?.then((db) => db.close()).catch(() => {});
}

export async function listBackups(): Promise<BackupInfo[]> {
  const db = await openBackups();
  const all = await result(db.transaction('backups').objectStore('backups').getAll() as IDBRequest<BackupInfo[]>);
  return all.sort((a, b) => b.created - a.created || b.id - a.id);
}

/**
 * Take a backup now. Returns the new backup, or the latest one when nothing changed since it
 * (only for daily backups: one asked for by the learner is always taken).
 */
export async function takeBackup(reason: BackupReason, at = Date.now()): Promise<BackupInfo> {
  const snapshot = await dumpMain({ media: false }, at);
  const mediaIds = await copyMedia();
  // W52 (READ-21): the reader's books, each copied once like media and referred to by every backup.
  const bookIds = await copyReaderBooks(await openBackups()).catch(() => [] as string[]);
  // W51: the parts kept outside the database (saved lines) count as a change too.
  const text = JSON.stringify(snapshot.stores) + (snapshot.extras ? JSON.stringify(snapshot.extras) : '');
  const print = fingerprint(`${text}|${mediaIds.join('\n')}`);
  const db = await openBackups();
  if (reason === 'auto') {
    const latest = (await listBackups())[0];
    if (latest?.fingerprint === print) {
      if (latest.reason !== 'auto') return latest;
      const checked = { ...latest, checked: at };
      const tx = db.transaction('backups', 'readwrite');
      tx.objectStore('backups').put(checked);
      await done(tx);
      return checked;
    }
  }
  const info: Omit<BackupInfo, 'id'> = {
    created: at,
    reason,
    counts: { ...snapshotCounts(snapshot), [MEDIA_STORE]: mediaIds.length, ...(bookIds.length && { 'reader:books': bookIds.length }) },
    bytes: text.length,
    fingerprint: print,
  };
  const tx = db.transaction(['backups', 'contents'], 'readwrite');
  const id = (await result(tx.objectStore('backups').add(info))) as number;
  tx.objectStore('contents').put({ id, snapshot, mediaIds: [...mediaIds, ...bookIds] } satisfies Contents);
  await done(tx);
  await prune();
  return { id, ...info };
}

/** Copies media not yet in the backup database; returns the ids of all current media. */
async function copyMedia(): Promise<string[]> {
  const source = await main();
  const ids = (await result(source.transaction(MEDIA_STORE).objectStore(MEDIA_STORE).getAllKeys())) as string[];
  const db = await openBackups();
  const have = new Set((await result(db.transaction('media').objectStore('media').getAllKeys())) as string[]);
  const missing = ids.filter((id) => !have.has(id));
  // A batch at a time, so a large collection is never all in memory at once.
  for (let at = 0; at < missing.length; at += 50) {
    const batch = missing.slice(at, at + 50);
    const read = source.transaction(MEDIA_STORE).objectStore(MEDIA_STORE);
    const rows = await Promise.all(batch.map((id) => result(read.get(id))));
    const tx = db.transaction('media', 'readwrite');
    for (const row of rows) if (row) tx.objectStore('media').put(row);
    await done(tx);
  }
  return ids;
}

/** The backup as a complete snapshot, media included: for a restore or a download. */
export async function backupSnapshot(id: number): Promise<Snapshot> {
  const db = await openBackups();
  const contents = await result(db.transaction('contents').objectStore('contents').get(id) as IDBRequest<Contents | undefined>);
  if (!contents) throw new SnapshotError('That backup no longer exists.');
  const store = db.transaction('media').objectStore('media');
  // Frames copied as files (MINE-25) come out as data URLs, so a downloaded backup keeps them.
  // W52 (READ-21): the reader's books come out of the same store and join the reader's part.
  const { media: rows, books } = await takeReaderBooks((await Promise.all(contents.mediaIds.map((m) => result(store.get(m))))).filter(Boolean));
  const media = await portableRows(rows);
  return withReaderBooks({ ...contents.snapshot, stores: { ...contents.snapshot.stores, [MEDIA_STORE]: { rows: media } } }, books);
}

/**
 * Put the data back as it was in a backup. The current data is backed up first, so a restore
 * can itself be undone from the list.
 */
export async function restoreBackup(id: number, at = Date.now()): Promise<{ restored: Record<string, number>; safety: BackupInfo }> {
  const snapshot = await backupSnapshot(id);
  const safety = await takeBackup('before-restore', at);
  return { restored: await restoreMain(snapshot), safety };
}

/** Replace the data with a snapshot read from a file, after backing up the current data. */
export async function restoreFromSnapshot(snapshot: Snapshot, at = Date.now()): Promise<{ restored: Record<string, number>; safety: BackupInfo }> {
  const safety = await takeBackup('before-restore', at);
  return { restored: await restoreMain(snapshot, { keepMediaIfMissing: true }), safety };
}

export async function deleteBackup(id: number): Promise<void> {
  const db = await openBackups();
  const tx = db.transaction(['backups', 'contents'], 'readwrite');
  tx.objectStore('backups').delete(id);
  tx.objectStore('contents').delete(id);
  await done(tx);
  await collectMedia();
}

/**
 * Keep the newest safety copies and, given the settings, the newest daily backups. Backups the
 * learner took stay until they delete them.
 */
export async function prune(settings?: Pick<BackupSettings, 'keep'>): Promise<number[]> {
  const all = await listBackups();
  const auto = settings ? all.filter((b) => b.reason === 'auto').slice(Math.max(1, settings.keep)) : [];
  const safety = all.filter((b) => b.reason === 'before-restore' || b.reason === 'before-import').slice(SAFETY_KEEP);
  // W74 (DATA-04): the copies from before this browser joined a sync, apart from the others.
  const sync = all.filter((b) => b.reason === 'before-sync').slice(SAFETY_KEEP);
  const drop = [...auto, ...safety, ...sync].map((b) => b.id);
  if (drop.length) {
    const db = await openBackups();
    const tx = db.transaction(['backups', 'contents'], 'readwrite');
    for (const id of drop) {
      tx.objectStore('backups').delete(id);
      tx.objectStore('contents').delete(id);
    }
    await done(tx);
  }
  await collectMedia();
  return drop;
}

/** Removes copied media that no remaining backup refers to. */
async function collectMedia(): Promise<void> {
  const db = await openBackups();
  const used = new Set<string>();
  const tx = db.transaction(['contents', 'media'], 'readwrite');
  const cursorDone = new Promise<void>((resolve, reject) => {
    const req = tx.objectStore('contents').openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve();
      for (const id of (cursor.value as Contents).mediaIds) used.add(id);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
  await cursorDone;
  const media = tx.objectStore('media');
  const ids = (await result(media.getAllKeys())) as string[];
  for (const id of ids) if (!used.has(id)) media.delete(id);
  await done(tx);
}

/** Take the daily backup if it is on and the last one is a day old. */
export async function backupIfDue(settings: BackupSettings, now = Date.now()): Promise<BackupInfo | undefined> {
  if (!settings.auto) return undefined;
  const lastAuto = (await listBackups()).find((b) => b.reason === 'auto');
  // A little under a day, so a check every hour never drifts a whole day late.
  if (lastAuto && now - Math.max(lastAuto.created, lastAuto.checked ?? 0) < DAY_MS - 30 * 60_000) return undefined;
  const taken = await takeBackup('auto', now);
  await prune(settings);
  return taken;
}
