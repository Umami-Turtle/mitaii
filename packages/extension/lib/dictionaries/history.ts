/**
 * W45 (DICT-16): the lookup history. Every word the learner looks up (pins in the word panel over a
 * video, or on a web page) is kept with the sentence it came from, the title, the time and, for a video,
 * the moment, so the dictionary page can list it newest first and lead back to that moment.
 *
 * The knowledge events (`lookup`) only hold the time, not the sentence, so lookups are kept here from
 * W45 on, in a database of their own (`mitaii-lookups`) that nothing else has to upgrade for. Content
 * scripts cannot reach the extension's databases: they send `dict:historyAdd` to the background
 * (`recordLookup` in history-client.ts); the dictionary page reads and deletes here directly.
 */
import type { SceneSource } from '../cards.ts';
import { anySiteMoment } from '../adapters/moment.ts'; // W53 (PLAT-24)
import { profileDb } from '../profiles/names.ts'; // W74 (DATA-12)

export const LOOKUPS_DB = 'mitaii-lookups';
/** Lookups kept; older ones are dropped as new ones come. */
export const MAX_LOOKUPS = 5000;
/** The same word in the same sentence again within this time is one lookup, with the later time. */
const SAME_LOOKUP_MS = 10 * 60_000;

export interface LookupRecord {
  id?: number;
  lang: string;
  /** The word as the dictionary has it (its headword or lemma). */
  word: string;
  /** The word as written in the sentence, when it differs. */
  text?: string;
  reading?: string;
  /** The learner's knowledge item for the word, when the analyser gave one. */
  key?: string;
  /** The subtitle line or page sentence the word was in ('' when there was none). */
  sentence: string;
  at: number;
  /** The video or page's title. */
  title: string;
  /** The page's address (without the fragment). */
  url: string;
  /** For a video: which site and where in the video the line starts, to go back to that moment. */
  site?: SceneSource['site'];
  startMs?: number;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const SITES: readonly SceneSource['site'][] = ['youtube', 'web', 'local', 'netflix', 'bilibili'];

/** A lookup as sent by a content script, checked and trimmed; undefined when it is not one. */
export function cleanLookup(value: unknown, at = Date.now()): LookupRecord | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const lang = str(v.lang, 16);
  const word = str(v.word, 200).trim();
  if (!lang || !word) return undefined;
  const site = SITES.find((s) => s === v.site);
  const text = str(v.text, 200).trim();
  const out: LookupRecord = {
    lang,
    word,
    sentence: str(v.sentence, 1000).trim(),
    at,
    title: str(v.title, 300).trim(),
    url: str(v.url, 2000).split('#')[0]!,
  };
  if (text && text !== word) out.text = text;
  const reading = str(v.reading, 200);
  if (reading) out.reading = reading;
  const key = str(v.key, 300);
  if (key) out.key = key;
  if (site) out.site = site;
  const startMs = num(v.startMs);
  if (startMs !== undefined) out.startMs = Math.round(startMs);
  return out;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('the lookup history stopped a write'));
  });

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  opening ??= profileDb(LOOKUPS_DB).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore('lookups', { keyPath: 'id', autoIncrement: true });
      store.createIndex('at', 'at');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  }));
  opening.catch(() => (opening = undefined));
  return opening;
}

/** For tests: forget the open connection. */
export function closeLookups(): void {
  void opening?.then((db) => db.close()).catch(() => {});
  opening = undefined;
}

/** Keeps a lookup. A repeat of the newest one (same word and sentence, minutes apart) only moves its time. */
export async function addLookup(record: LookupRecord): Promise<LookupRecord> {
  const db = await open();
  const tx = db.transaction('lookups', 'readwrite');
  const store = tx.objectStore('lookups');
  const newest = await result(store.index('at').openCursor(null, 'prev'));
  const last = newest?.value as LookupRecord | undefined;
  let saved: LookupRecord;
  if (last && last.lang === record.lang && last.word === record.word && last.sentence === record.sentence && record.at - last.at < SAME_LOOKUP_MS) {
    saved = { ...last, ...record, id: last.id };
    store.put(saved);
  } else {
    const id = await result(store.add(record) as IDBRequest<IDBValidKey>);
    saved = { ...record, id: Number(id) };
    // Keep the newest MAX_LOOKUPS.
    const count = await result(store.count());
    if (count > MAX_LOOKUPS) {
      let extra = count - MAX_LOOKUPS;
      const cursor = store.index('at').openCursor();
      await new Promise<void>((resolve, reject) => {
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c || extra <= 0) return resolve();
          c.delete();
          extra--;
          c.continue();
        };
        cursor.onerror = () => reject(cursor.error);
      });
    }
  }
  await done(tx);
  return saved;
}

/** Every lookup kept, newest first. */
export async function listLookups(): Promise<LookupRecord[]> {
  const db = await open();
  const all = await result(db.transaction('lookups').objectStore('lookups').index('at').getAll() as IDBRequest<LookupRecord[]>);
  return all.reverse();
}

export async function deleteLookup(id: number): Promise<void> {
  const db = await open();
  const tx = db.transaction('lookups', 'readwrite');
  tx.objectStore('lookups').delete(id);
  await done(tx);
}

/** Deletes every lookup, or those of one language. Returns how many were deleted. */
export async function clearLookups(lang?: string): Promise<number> {
  const db = await open();
  const tx = db.transaction('lookups', 'readwrite');
  const store = tx.objectStore('lookups');
  let removed = 0;
  if (!lang) {
    removed = await result(store.count());
    store.clear();
  } else {
    const all = await result(store.getAll() as IDBRequest<LookupRecord[]>);
    for (const r of all) {
      if (r.lang === lang && r.id !== undefined) {
        store.delete(r.id);
        removed++;
      }
    }
  }
  await done(tx);
  return removed;
}

/** Puts these lookups in the place of every one kept (a restored backup, DICT-33); the newest `MAX_LOOKUPS`. */
export async function replaceLookups(records: readonly LookupRecord[]): Promise<number> {
  const keep = [...records].sort((a, b) => b.at - a.at).slice(0, MAX_LOOKUPS).reverse();
  const db = await open();
  const tx = db.transaction('lookups', 'readwrite');
  const store = tx.objectStore('lookups');
  store.clear();
  for (const { id: _id, ...record } of keep) store.add(record);
  await done(tx);
  return keep.length;
}

/** W74 (DATA-04): adds and removes single lookups (by their number here), in one step. */
export async function editLookups(add: readonly LookupRecord[], remove: readonly number[]): Promise<void> {
  if (!add.length && !remove.length) return;
  const db = await open();
  const tx = db.transaction('lookups', 'readwrite');
  const store = tx.objectStore('lookups');
  for (const id of remove) store.delete(id);
  for (const { id: _id, ...record } of add) store.add(record);
  await done(tx);
}

// ------------------------------------------------------------------ for the page

/** Text compared without case or accents, for the history's search box. */
const fold = (s: string) => s.normalize('NFKD').replace(/\p{Mn}/gu, '').toLowerCase();

/** The lookups in a language ('' for all) whose word, reading, sentence or title holds `query`. */
export function filterLookups(records: readonly LookupRecord[], query: string, lang: string): LookupRecord[] {
  const q = fold(query.trim());
  return records.filter((r) => (!lang || r.lang === lang) && (!q || [r.word, r.text, r.reading, r.sentence, r.title].some((x) => x && fold(x).includes(q))));
}

/** Where a lookup's sentence holds the word, as UTF-16 ranges: the form written, else the word itself. */
export function wordRanges(record: Pick<LookupRecord, 'sentence' | 'word' | 'text'>): [number, number][] {
  for (const needle of [record.text, record.word]) {
    if (!needle) continue;
    const at = record.sentence.indexOf(needle);
    if (at >= 0) return [[at, at + needle.length]];
  }
  return [];
}

/**
 * The address that leads back to the moment of a lookup: a video a second before the line, on the sites
 * that take a start time; otherwise the page itself. Undefined when there is nothing to go back to.
 */
export function momentUrl(record: LookupRecord, getURL: (path: string) => string, bilibili: (url: string, seconds: number) => string, local: (source: { title: string; startMs: number }, getURL: (path: string) => string) => string): string | undefined {
  const seconds = Math.max(0, Math.floor((record.startMs ?? 0) / 1000) - 1);
  if (record.site === 'local') return local({ title: record.title, startMs: record.startMs ?? 0 }, getURL);
  if (!record.url) return undefined;
  if (record.startMs === undefined) return record.url;
  if (record.site === 'youtube') return `${record.url}${record.url.includes('?') ? '&' : '?'}t=${seconds}s`;
  if (record.site === 'netflix') return `${record.url.split('?')[0]}?t=${seconds}`;
  if (record.site === 'bilibili') return bilibili(record.url, seconds);
  return anySiteMoment(record.url, seconds, getURL); // W53 (PLAT-24)
}
