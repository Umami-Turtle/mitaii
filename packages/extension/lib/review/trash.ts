/**
 * Deleted cards, kept for a while so a delete can be undone (SRS-25). A database of its own, so
 * the learner's database and its upgrades are not touched: a copy of everything stored for the
 * cards (with their frames and sound) goes here first, and only then are they deleted.
 */
import { done, result } from '../db.ts';
import type { CardRecords } from '../cards-db.ts';
import { profileDb } from '../profiles/names.ts'; // W74 (DATA-12)

const NAME = 'mitaii-trash';
/** Deleted cards can be brought back this long. */
export const TRASH_DAYS = 7;
const DAY_MS = 86_400_000;

interface Entry extends CardRecords {
  token?: number;
  at: number;
}

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  opening ??= profileDb(NAME).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('deleted', { keyPath: 'token', autoIncrement: true });
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    req.onerror = () => {
      opening = undefined;
      reject(req.error);
    };
  }));
  return opening;
}

/** Forget the open connection (tests replace the IndexedDB factory). */
export function closeTrash(): void {
  const closing = opening;
  opening = undefined;
  void closing?.then((db) => db.close()).catch(() => {});
}

/** Keep a copy; returns the token that brings it back. Older entries go. */
export async function keep(records: CardRecords, at: number): Promise<number> {
  const db = await open();
  const tx = db.transaction('deleted', 'readwrite');
  const store = tx.objectStore('deleted');
  const token = (await result(store.add({ ...records, at } satisfies Entry))) as number;
  const all = (await result(store.getAll())) as Entry[];
  for (const entry of all) if (entry.at < at - TRASH_DAYS * DAY_MS) store.delete(entry.token!);
  await done(tx);
  return token;
}

/** The copy kept under this token; undefined when it is gone. */
export async function kept(token: number): Promise<CardRecords | undefined> {
  const db = await open();
  const entry = (await result(db.transaction('deleted').objectStore('deleted').get(token))) as Entry | undefined;
  return entry && { cards: entry.cards, media: entry.media, reviews: entry.reviews };
}

/** Drop a copy once it has been put back. */
export async function drop(token: number): Promise<void> {
  const db = await open();
  const tx = db.transaction('deleted', 'readwrite');
  tx.objectStore('deleted').delete(token);
  await done(tx);
}
