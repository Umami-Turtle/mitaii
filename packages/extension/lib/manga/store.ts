/**
 * The manga library's own database (`mitaii-manga`), apart from the learner's main database. Nothing
 * leaves the browser.
 *
 * - `series`, `volumes`: what the library lists;
 * - `pages`: each page's picture as a Blob, by `[volume, index]`;
 * - `texts`: each page's text (`MangaPageText`), by `[volume, index]`;
 * - `reading`: position and progress per volume; `jobs`: reading a volume's pictures in the background;
 * - `words`: each volume's word list, kept until its text changes;
 * - `meta`: the learner's last view choices.
 *
 * Pages are written one at a time while importing, so a 300-page volume never sits in one transaction;
 * the volume record is written last, and pages left by an import that never finished are removed when
 * the library opens (`dropOrphans`).
 */
import { DEFAULT_MANGA_PREFS, emptyMangaReading, type MangaPage, type MangaPrefs, type MangaReading, type MangaSeries, type MangaVolume, type ReadJob, type StoredPageText } from './library.ts';
import type { MangaPageText } from './types.ts';
import type { MangaWordList } from './wordlist.ts';
import { profileDb } from '../profiles/names.ts'; // W74 (DATA-12)

export const MANGA_DB = 'mitaii-manga';
const VERSION = 1;

let opened: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
  opened ??= profileDb(MANGA_DB).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('series')) d.createObjectStore('series', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('volumes')) d.createObjectStore('volumes', { keyPath: 'id' }).createIndex('series', 'series');
      if (!d.objectStoreNames.contains('pages')) d.createObjectStore('pages', { keyPath: ['volume', 'index'] });
      if (!d.objectStoreNames.contains('texts')) d.createObjectStore('texts', { keyPath: ['volume', 'index'] });
      if (!d.objectStoreNames.contains('reading')) d.createObjectStore('reading', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('jobs')) d.createObjectStore('jobs', { keyPath: 'volume' });
      if (!d.objectStoreNames.contains('words')) d.createObjectStore('words', { keyPath: 'volume' });
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close();
        opened = undefined;
      };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }));
  return opened;
}

/** W74: the open database, for sync (lib/sync/manga-rows.ts). */
export const mangaDb = (): Promise<IDBDatabase> => db();

/** Forget the open connection (tests). */
export function closeMangaDb(): void {
  const closing = opened;
  opened = undefined;
  void closing?.then((d) => d.close()).catch(() => {});
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const volumeRange = (id: string) => IDBKeyRange.bound([id, -Infinity], [id, Infinity]);

export function newMangaId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ------------------------------------------------------------------ series and volumes

export async function listSeries(): Promise<MangaSeries[]> {
  const d = await db();
  return result(d.transaction('series').objectStore('series').getAll() as IDBRequest<MangaSeries[]>);
}

export async function listVolumes(): Promise<MangaVolume[]> {
  const d = await db();
  return result(d.transaction('volumes').objectStore('volumes').getAll() as IDBRequest<MangaVolume[]>);
}

export async function getVolume(id: string): Promise<MangaVolume | undefined> {
  const d = await db();
  return result(d.transaction('volumes').objectStore('volumes').get(id) as IDBRequest<MangaVolume | undefined>);
}

export async function getSeries(id: string): Promise<MangaSeries | undefined> {
  const d = await db();
  return result(d.transaction('series').objectStore('series').get(id) as IDBRequest<MangaSeries | undefined>);
}

export async function volumesOf(series: string): Promise<MangaVolume[]> {
  const d = await db();
  return result(d.transaction('volumes').objectStore('volumes').index('series').getAll(series) as IDBRequest<MangaVolume[]>);
}

/** The series with this title (case and spacing ignored), or a new one. */
export async function seriesFor(title: string): Promise<MangaSeries> {
  const key = title.trim().replace(/\s+/g, ' ').toLowerCase();
  const found = (await listSeries()).find((s) => s.title.trim().replace(/\s+/g, ' ').toLowerCase() === key);
  if (found) return found;
  const series: MangaSeries = { id: newMangaId(), title: title.trim(), created: Date.now() };
  await putSeries(series);
  return series;
}

export async function putSeries(series: MangaSeries): Promise<void> {
  const d = await db();
  const tx = d.transaction('series', 'readwrite');
  tx.objectStore('series').put(series);
  await done(tx);
}

export async function putVolume(volume: MangaVolume): Promise<void> {
  const d = await db();
  const tx = d.transaction('volumes', 'readwrite');
  tx.objectStore('volumes').put(volume);
  await done(tx);
}

export async function updateVolume(id: string, change: (v: MangaVolume) => MangaVolume): Promise<MangaVolume | undefined> {
  const d = await db();
  const tx = d.transaction('volumes', 'readwrite');
  const store = tx.objectStore('volumes');
  const v = await result(store.get(id) as IDBRequest<MangaVolume | undefined>);
  const next = v ? change(v) : undefined;
  if (next) store.put(next);
  await done(tx);
  return next;
}

/** Moves a volume to the series with this title (made if needed); a series left empty goes. */
export async function renameSeriesOf(volumeId: string, title: string): Promise<MangaVolume | undefined> {
  const volume = await getVolume(volumeId);
  if (!volume || !title.trim()) return volume;
  const series = await seriesFor(title);
  const next = await updateVolume(volumeId, (v) => ({ ...v, series: series.id }));
  if (volume.series !== series.id && !(await volumesOf(volume.series)).length) {
    const d = await db();
    const tx = d.transaction('series', 'readwrite');
    tx.objectStore('series').delete(volume.series);
    await done(tx);
  }
  return next;
}

/** Removes a volume with its pictures, text, place and word list; its series goes when it was the last. */
export async function removeVolume(id: string): Promise<void> {
  const volume = await getVolume(id);
  const d = await db();
  const tx = d.transaction(['volumes', 'pages', 'texts', 'reading', 'jobs', 'words', 'series'], 'readwrite');
  tx.objectStore('volumes').delete(id);
  tx.objectStore('pages').delete(volumeRange(id));
  tx.objectStore('texts').delete(volumeRange(id));
  tx.objectStore('reading').delete(id);
  tx.objectStore('jobs').delete(id);
  tx.objectStore('words').delete(id);
  await done(tx);
  if (volume && !(await volumesOf(volume.series)).length) {
    const t2 = d.transaction('series', 'readwrite');
    t2.objectStore('series').delete(volume.series);
    await done(t2);
  }
}

/** Removes pages and texts whose volume record does not exist (an import that never finished). */
export async function dropOrphans(): Promise<number> {
  const d = await db();
  const ids = new Set((await listVolumes()).map((v) => v.id));
  const keys = await result(d.transaction('pages').objectStore('pages').getAllKeys() as unknown as IDBRequest<[string, number][]>);
  const orphans = [...new Set(keys.map((k) => k[0]).filter((v) => !ids.has(v)))];
  if (!orphans.length) return 0;
  const tx = d.transaction(['pages', 'texts'], 'readwrite');
  for (const v of orphans) {
    tx.objectStore('pages').delete(volumeRange(v));
    tx.objectStore('texts').delete(volumeRange(v));
  }
  await done(tx);
  return orphans.length;
}

// ------------------------------------------------------------------ pages and texts

export async function putPage(page: MangaPage, text?: MangaPageText): Promise<void> {
  const d = await db();
  const tx = d.transaction(['pages', 'texts'], 'readwrite');
  tx.objectStore('pages').put(page);
  if (text) tx.objectStore('texts').put({ volume: page.volume, index: page.index, text } satisfies StoredPageText);
  await done(tx);
}

export async function getPage(volume: string, index: number): Promise<MangaPage | undefined> {
  const d = await db();
  return result(d.transaction('pages').objectStore('pages').get([volume, index]) as IDBRequest<MangaPage | undefined>);
}

/** W65 (OCR-08): takes one page out of a volume (its text too); the pages after it move up. */
export async function takeOutPage(volume: string, index: number): Promise<MangaVolume | undefined> {
  const d = await db();
  const tx = d.transaction(['volumes', 'pages', 'texts'], 'readwrite');
  const [volumes, pages, texts] = ['volumes', 'pages', 'texts'].map((n) => tx.objectStore(n)) as [IDBObjectStore, IDBObjectStore, IDBObjectStore];
  const v = await result(volumes.get(volume) as IDBRequest<MangaVolume | undefined>);
  const page = await result(pages.get([volume, index]) as IDBRequest<MangaPage | undefined>);
  let next: MangaVolume | undefined;
  if (v && page) {
    for (let i = index; i < v.pages; i++) {
      const [after, text] = await Promise.all([result(pages.get([volume, i + 1]) as IDBRequest<MangaPage | undefined>), result(texts.get([volume, i + 1]) as IDBRequest<StoredPageText | undefined>)]);
      if (after) pages.put({ ...after, index: i });
      else pages.delete([volume, i]);
      if (text) texts.put({ ...text, index: i });
      else texts.delete([volume, i]);
    }
    next = { ...v, pages: v.pages - 1, bytes: Math.max(0, v.bytes - (page.blob.size || 0)), textPages: await result(texts.count(volumeRange(volume))) };
    volumes.put(next);
  }
  await done(tx);
  return next;
}

/** The pages' sizes and names without their pictures (for laying out a volume). */
export const pageSizes = async (volume: string): Promise<{ index: number; width: number; height: number; name: string }[]> => (await pageFacts(volume)).map(({ index, width, height, name }) => ({ index, width, height, name }));

/** The same with each picture's kind and size in bytes (W65, for saving a volume). */
export async function pageFacts(volume: string): Promise<{ index: number; width: number; height: number; name: string; type: string; size: number }[]> {
  const d = await db();
  const out: { index: number; width: number; height: number; name: string; type: string; size: number }[] = [];
  await new Promise<void>((resolve, reject) => {
    const req = d.transaction('pages').objectStore('pages').openCursor(volumeRange(volume));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve();
      const p = cursor.value as MangaPage;
      out.push({ index: p.index, width: p.width, height: p.height, name: p.name, type: p.blob.type, size: p.blob.size });
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
  return out;
}

export async function getText(volume: string, index: number): Promise<MangaPageText | undefined> {
  const d = await db();
  const row = await result(d.transaction('texts').objectStore('texts').get([volume, index]) as IDBRequest<StoredPageText | undefined>);
  return row?.text;
}

/** Every page's text of a volume, by page index. */
export async function textsOf(volume: string): Promise<Map<number, MangaPageText>> {
  const d = await db();
  const rows = await result(d.transaction('texts').objectStore('texts').getAll(volumeRange(volume)) as IDBRequest<StoredPageText[]>);
  return new Map(rows.map((r) => [r.index, r.text]));
}

/** Stores a page's text and keeps the volume's count of pages with text right. */
export async function putText(volume: string, index: number, text: MangaPageText): Promise<void> {
  const d = await db();
  const tx = d.transaction(['texts', 'volumes'], 'readwrite');
  const texts = tx.objectStore('texts');
  const had = await result(texts.getKey([volume, index]));
  texts.put({ volume, index, text } satisfies StoredPageText);
  if (had === undefined) {
    const store = tx.objectStore('volumes');
    const v = await result(store.get(volume) as IDBRequest<MangaVolume | undefined>);
    if (v) store.put({ ...v, textPages: v.textPages + 1 });
  }
  await done(tx);
}

/** W72 (AI-16): takes a page's text away again (Undo of a page that had none). */
export async function removeText(volume: string, index: number): Promise<void> {
  const d = await db();
  const tx = d.transaction(['texts', 'volumes'], 'readwrite');
  const texts = tx.objectStore('texts');
  if ((await result(texts.getKey([volume, index]))) !== undefined) {
    texts.delete([volume, index]);
    const store = tx.objectStore('volumes');
    const v = await result(store.get(volume) as IDBRequest<MangaVolume | undefined>);
    if (v) store.put({ ...v, textPages: Math.max(0, v.textPages - 1) });
  }
  await done(tx);
}

/** Changes one page's text (a correction), in one transaction. */
export async function updateText(volume: string, index: number, change: (text: MangaPageText) => MangaPageText): Promise<MangaPageText | undefined> {
  const d = await db();
  const tx = d.transaction('texts', 'readwrite');
  const store = tx.objectStore('texts');
  const row = await result(store.get([volume, index]) as IDBRequest<StoredPageText | undefined>);
  const next = row ? change(row.text) : undefined;
  if (next) store.put({ volume, index, text: next } satisfies StoredPageText);
  await done(tx);
  return next;
}

// ------------------------------------------------------------------ reading, jobs, word lists, prefs

export async function loadMangaReading(id: string): Promise<MangaReading> {
  const d = await db();
  const row = await result(d.transaction('reading').objectStore('reading').get(id) as IDBRequest<MangaReading | undefined>);
  return { ...emptyMangaReading(id), ...row };
}

let queue: Promise<unknown> = Promise.resolve();

/** Changes what is remembered for a volume; writes are queued so quick changes never undo each other. */
export function updateMangaReading(id: string, change: (state: MangaReading) => MangaReading): Promise<MangaReading> {
  const next = queue.then(async () => {
    const d = await db();
    const tx = d.transaction('reading', 'readwrite');
    const store = tx.objectStore('reading');
    const row = await result(store.get(id) as IDBRequest<MangaReading | undefined>);
    const value = change({ ...emptyMangaReading(id), ...row });
    store.put(value);
    await done(tx);
    return value;
  });
  queue = next.catch(() => {});
  return next;
}

export async function allReading(): Promise<MangaReading[]> {
  const d = await db();
  return result(d.transaction('reading').objectStore('reading').getAll() as IDBRequest<MangaReading[]>);
}

export async function getJob(volume: string): Promise<ReadJob | undefined> {
  const d = await db();
  return result(d.transaction('jobs').objectStore('jobs').get(volume) as IDBRequest<ReadJob | undefined>);
}

export async function listJobs(): Promise<ReadJob[]> {
  const d = await db();
  return result(d.transaction('jobs').objectStore('jobs').getAll() as IDBRequest<ReadJob[]>);
}

export async function putJob(job: ReadJob): Promise<void> {
  const d = await db();
  const tx = d.transaction('jobs', 'readwrite');
  tx.objectStore('jobs').put(job);
  await done(tx);
}

export async function getWordList(volume: string): Promise<MangaWordList | undefined> {
  const d = await db();
  return result(d.transaction('words').objectStore('words').get(volume) as IDBRequest<MangaWordList | undefined>);
}

export async function putWordList(list: MangaWordList): Promise<void> {
  const d = await db();
  const tx = d.transaction('words', 'readwrite');
  tx.objectStore('words').put(list);
  await done(tx);
}

export async function loadPrefs(): Promise<MangaPrefs> {
  const d = await db();
  const row = await result(d.transaction('meta').objectStore('meta').get('prefs') as IDBRequest<{ key: string; value: Partial<MangaPrefs> } | undefined>);
  return { ...DEFAULT_MANGA_PREFS, ...row?.value };
}

export async function savePrefs(patch: Partial<MangaPrefs>): Promise<MangaPrefs> {
  const next = { ...(await loadPrefs()), ...patch };
  const d = await db();
  const tx = d.transaction('meta', 'readwrite');
  tx.objectStore('meta').put({ key: 'prefs', value: next });
  await done(tx);
  return next;
}

// ------------------------------------------------------------------ backups (text, not pictures)

/** Everything but the pictures, for backups: the pictures are the learner's own files. */
export interface MangaBackup {
  format: 'mitaii-manga';
  version: 1;
  series: MangaSeries[];
  /** Volumes as listed (their pictures are not in the backup). */
  volumes: MangaVolume[];
  texts: StoredPageText[];
  reading: MangaReading[];
  words: MangaWordList[];
}

export async function dumpManga(): Promise<MangaBackup> {
  const d = await db();
  const tx = d.transaction(['series', 'volumes', 'texts', 'reading', 'words'], 'readonly');
  const all = <T>(name: string) => result(tx.objectStore(name).getAll() as IDBRequest<T[]>);
  const [series, volumes, texts, reading, words] = await Promise.all([all<MangaSeries>('series'), all<MangaVolume>('volumes'), all<StoredPageText>('texts'), all<MangaReading>('reading'), all<MangaWordList>('words')]);
  return { format: 'mitaii-manga', version: 1, series, volumes, texts, reading, words };
}

/**
 * Puts back what a backup holds. Text, places and word lists go back for every volume; a volume whose
 * pictures are not in this browser is listed as needing its files again (`pages` kept, pictures missing).
 */
export async function restoreManga(backup: MangaBackup): Promise<{ volumes: number; texts: number }> {
  if (backup?.format !== 'mitaii-manga') return { volumes: 0, texts: 0 };
  const d = await db();
  // Volumes whose pictures are here stay readable; the others wait for their files.
  const here = new Set<string>();
  for (const v of backup.volumes ?? []) if (await result(d.transaction('pages').objectStore('pages').count([v.id, 0]))) here.add(v.id);
  const tx = d.transaction(['series', 'volumes', 'texts', 'reading', 'words'], 'readwrite');
  for (const s of backup.series ?? []) tx.objectStore('series').put(s);
  for (const v of backup.volumes ?? []) {
    const { missing: _missing, ...rest } = v;
    tx.objectStore('volumes').put(here.has(v.id) ? rest : { ...rest, missing: true });
  }
  for (const t of backup.texts ?? []) tx.objectStore('texts').put(t);
  for (const r of backup.reading ?? []) tx.objectStore('reading').put(r);
  for (const w of backup.words ?? []) tx.objectStore('words').put(w);
  await done(tx);
  return { volumes: backup.volumes?.length ?? 0, texts: backup.texts?.length ?? 0 };
}
