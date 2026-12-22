/**
 * ACQ-21 / SUB-68: the subtitle files the learner chose, per title and episode, kept in the
 * background's own IndexedDB (`mitaii-subtitles`), so they load again without a download.
 *
 * - `files`: a file per episode and line (subtitles or translation), with its lines; files
 *   fetched ahead for the next episode are marked `prefetched`. At most `MAX_FILES` are kept;
 *   the ones used longest ago go first.
 * - `titles`: per title, the source and search the learner used, so the next episode's file can
 *   be fetched in advance from that source only.
 * - `quota`: downloads mitaii made per source today, to stay within the sources' daily limits.
 */
import type { Cue } from '@mitaii/engine/view';
import type { SourceOrigin, SubtitleRole } from '../protocol.ts';
import type { SubtitleQuery, SubtitleResult } from '../sources/types.ts';
import { profileDb } from '../profiles/names.ts'; // W74 (DATA-12)

export const SUBTITLE_DB = 'mitaii-subtitles';
const VERSION = 1;
export const MAX_FILES = 300;

export interface RememberedFile {
  /** `${episodeId}|${role}` */
  id: string;
  episodeId: string;
  titleId: string;
  role: SubtitleRole;
  label: string;
  origin: SourceOrigin;
  lang?: string;
  /** The online result it came from, when it was downloaded. */
  result?: SubtitleResult;
  provider?: string;
  cues: Cue[];
  format?: string;
  season?: number;
  episode?: number;
  savedAt: number;
  usedAt: number;
  /** Fetched in advance for this episode; not yet watched with. */
  prefetched?: boolean;
}

/** The online source a title's line came from, and the search that found it. */
export interface TitleSource {
  provider: string;
  lang: string;
  /** The release name of the last file used, to pick the same release for the next episode. */
  release?: string;
  query: Pick<SubtitleQuery, 'title' | 'year' | 'season'>;
}

export type PrefetchOutcome = { episode: number; outcome: 'saved' | 'had' | 'none' | 'limit' | 'failed' | 'notAllowed' | 'off'; at: number; name?: string; detail?: string };

export interface RememberedTitle {
  titleId: string;
  site: string;
  /** The series as the page named it. */
  title?: string;
  /** Per line, the online source the learner used for this title. */
  sources: Partial<Record<SubtitleRole, TitleSource>>;
  lastEpisode?: number;
  updated: number;
  /** What happened to the last advance fetch per line, for the subtitle manager. */
  prefetch?: Partial<Record<SubtitleRole, PrefetchOutcome>>;
}

export interface QuotaDay {
  provider: string;
  /** `YYYY-MM-DD` (UTC), the day the counts are for. */
  day: string;
  used: number;
  /** What the source itself said was left, when it says. */
  remaining?: number;
}

let opening: Promise<IDBDatabase> | undefined;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('aborted'));
  });
}

export function openSubtitleDb(): Promise<IDBDatabase> {
  opening ??= profileDb(SUBTITLE_DB).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(name, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      const files = d.createObjectStore('files', { keyPath: 'id' });
      files.createIndex('title', 'titleId');
      files.createIndex('used', 'usedAt');
      d.createObjectStore('titles', { keyPath: 'titleId' });
      d.createObjectStore('quota', { keyPath: 'provider' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => {
      opening = undefined;
      reject(r.error);
    };
  }));
  return opening;
}

/** For tests: forget the open connection. */
export function resetSubtitleDb(): void {
  void opening?.then((d) => d.close());
  opening = undefined;
}

export async function filesFor(episodeId: string): Promise<RememberedFile[]> {
  const d = await openSubtitleDb();
  const store = d.transaction('files').objectStore('files');
  const found = await Promise.all((['subtitles', 'translation'] as const).map((role) => req(store.get(`${episodeId}|${role}`) as IDBRequest<RememberedFile | undefined>)));
  return found.filter((f): f is RememberedFile => Boolean(f));
}

export async function getTitle(titleId: string): Promise<RememberedTitle | undefined> {
  const d = await openSubtitleDb();
  return req(d.transaction('titles').objectStore('titles').get(titleId));
}

export async function putTitle(title: RememberedTitle): Promise<void> {
  const d = await openSubtitleDb();
  const tx = d.transaction('titles', 'readwrite');
  tx.objectStore('titles').put(title);
  await done(tx);
}

export async function getFile(id: string): Promise<RememberedFile | undefined> {
  const d = await openSubtitleDb();
  return req(d.transaction('files').objectStore('files').get(id));
}

/** Saves a file, and drops the ones used longest ago beyond `MAX_FILES`. */
export async function putFile(file: RememberedFile, max = MAX_FILES): Promise<void> {
  const d = await openSubtitleDb();
  const tx = d.transaction('files', 'readwrite');
  const store = tx.objectStore('files');
  store.put(file);
  const count = await req(store.count());
  if (count > max) {
    let extra = count - max;
    const cursor = store.index('used').openCursor();
    await new Promise<void>((resolve, reject) => {
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c || extra <= 0) return resolve();
        if ((c.value as RememberedFile).id !== file.id) {
          c.delete();
          extra--;
        }
        c.continue();
      };
      cursor.onerror = () => reject(cursor.error);
    });
  }
  await done(tx);
}

export async function deleteFile(id: string): Promise<void> {
  const d = await openSubtitleDb();
  const tx = d.transaction('files', 'readwrite');
  tx.objectStore('files').delete(id);
  await done(tx);
}

/** Forgets a title: its source and every file of every episode. */
export async function forgetTitle(titleId: string): Promise<number> {
  const d = await openSubtitleDb();
  const tx = d.transaction(['files', 'titles'], 'readwrite');
  const keys = await req(tx.objectStore('files').index('title').getAllKeys(IDBKeyRange.only(titleId)));
  for (const key of keys) tx.objectStore('files').delete(key);
  tx.objectStore('titles').delete(titleId);
  await done(tx);
  return keys.length;
}

/** Every title and file, without the lines (for the subtitle manager and "Your data"). */
export async function listMemory(): Promise<{ titles: RememberedTitle[]; files: Omit<RememberedFile, 'cues'>[] }> {
  const d = await openSubtitleDb();
  const tx = d.transaction(['files', 'titles']);
  const [titles, files] = await Promise.all([req(tx.objectStore('titles').getAll() as IDBRequest<RememberedTitle[]>), req(tx.objectStore('files').getAll() as IDBRequest<RememberedFile[]>)]);
  return { titles, files: files.map(({ cues, ...rest }) => ({ ...rest, lines: cues.length })) };
}

export const today = (at = Date.now()) => new Date(at).toISOString().slice(0, 10);

export async function quotaFor(provider: string, at = Date.now()): Promise<QuotaDay> {
  const d = await openSubtitleDb();
  const q = (await req(d.transaction('quota').objectStore('quota').get(provider))) as QuotaDay | undefined;
  return q && q.day === today(at) ? q : { provider, day: today(at), used: 0 };
}

/** Counts one download made today, and what the source said is left. */
export async function countDownload(provider: string, remaining?: number, at = Date.now()): Promise<QuotaDay> {
  const q = await quotaFor(provider, at);
  const next: QuotaDay = { ...q, used: q.used + 1, ...(remaining != null && { remaining }) };
  const d = await openSubtitleDb();
  const tx = d.transaction('quota', 'readwrite');
  tx.objectStore('quota').put(next);
  await done(tx);
  return next;
}
