/**
 * W51 (MINE-13): the latest episodes' lines and lookups, for the after-watching page. Background and
 * extension pages only.
 *
 * Their own database (`mitaii-episodes`), not the learner database: they are a convenience that can be
 * rebuilt by watching again, they are large (every line of a film), and they need no upgrade of the
 * database every module shares. The newest `MAX_EPISODES` are kept. Not in backups.
 */
import { guessFromText } from '../title-guess.ts';
import type { EpisodeRecord } from './episode.ts';
import { profileDb } from '../profiles/names.ts'; // W74 (DATA-12)

export const EPISODES_DB = 'mitaii-episodes';
export const MAX_EPISODES = 60;

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  opening ??= profileDb(EPISODES_DB).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('episodes', { keyPath: 'id' });
      store.createIndex('savedAt', 'savedAt');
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
export function closeEpisodes(): void {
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

/** The series an episode belongs to: its title without episode numbers and site names. */
export function seriesOf(record: Pick<EpisodeRecord, 'source'>): string {
  return guessFromText(record.source.title || '').title.toLowerCase();
}

/** Keep (or update) an episode; what was mined automatically for it is never lost by an update. */
export async function putEpisode(record: EpisodeRecord): Promise<void> {
  const db = await open();
  const tx = db.transaction('episodes', 'readwrite');
  const store = tx.objectStore('episodes');
  const before = await req(store.get(record.id) as IDBRequest<EpisodeRecord | undefined>);
  store.put({ ...record, ...(before?.autoMined && !record.autoMined && { autoMined: before.autoMined }), ...(before?.ended && { ended: true }) });
  // The oldest go past the limit.
  const keys = (await req(store.index('savedAt').getAllKeys())) as IDBValidKey[];
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_EPISODES))) store.delete(key);
  await finished(tx);
}

export async function getEpisode(id: string): Promise<EpisodeRecord | undefined> {
  const db = await open();
  return req(db.transaction('episodes').objectStore('episodes').get(id) as IDBRequest<EpisodeRecord | undefined>);
}

export async function updateEpisode(id: string, change: (record: EpisodeRecord) => EpisodeRecord): Promise<EpisodeRecord | undefined> {
  const db = await open();
  const tx = db.transaction('episodes', 'readwrite');
  const store = tx.objectStore('episodes');
  const record = await req(store.get(id) as IDBRequest<EpisodeRecord | undefined>);
  const next = record && change(record);
  if (next) store.put(next);
  await finished(tx);
  return next;
}

/** Every episode kept (newest first), optionally of one language. */
export async function allEpisodes(lang?: string): Promise<EpisodeRecord[]> {
  const db = await open();
  const rows = (await req(db.transaction('episodes').objectStore('episodes').getAll())) as EpisodeRecord[];
  return rows.filter((r) => !lang || r.lang === lang).sort((a, b) => b.savedAt - a.savedAt);
}

/** The ids of the sessions whose episode is kept (the progress page links only those). */
export async function episodeIds(): Promise<string[]> {
  const db = await open();
  return ((await req(db.transaction('episodes').objectStore('episodes').getAllKeys())) as IDBValidKey[]).map(String);
}
