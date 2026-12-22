/**
 * Books and texts kept for the reader, in a database of their own (`mitaii-reader`), so the learner's
 * main database and its upgrade path stay untouched. Nothing leaves the browser.
 *
 * - `docs`: what the start screen lists (`ReaderDoc`);
 * - `chapters`: each chapter's clean HTML, by `[doc, index]`;
 * - `files`: a book's pictures, as Blobs, by `[doc, path]`;
 * - `reading`: where the learner is, the look, what was read and marked, bookmarks, highlights and
 *   notes (`ReadingState`);
 * - `analysis` (version 2, W52): what the whole-book analysis found (READ-08, READ-09), by doc id.
 */
import type { ReaderDoc, ReadingState } from './types.ts';
import { emptyReadingState } from './types.ts';
import { profileDb } from '../profiles/names.ts'; // W74 (DATA-12)

export const READER_DB = 'mitaii-reader';
const VERSION = 2;
/** Every store, for transactions that touch a whole text. */
export const READER_STORES = ['docs', 'chapters', 'files', 'reading', 'analysis'] as const;

export interface StoredChapter {
  doc: string;
  index: number;
  html: string;
}

export interface StoredFile {
  doc: string;
  path: string;
  blob: Blob;
}

let opened: Promise<IDBDatabase> | undefined;

/** The reader's database (also read by backups, lib/reader/backup.ts). */
export function readerDb(): Promise<IDBDatabase> {
  return db();
}

function db(): Promise<IDBDatabase> {
  opened ??= profileDb(READER_DB).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('chapters')) d.createObjectStore('chapters', { keyPath: ['doc', 'index'] });
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: ['doc', 'path'] });
      if (!d.objectStoreNames.contains('reading')) d.createObjectStore('reading', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('analysis')) d.createObjectStore('analysis', { keyPath: 'id' });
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

/** Forget the open connection (tests). */
export function closeReaderDb(): void {
  const closing = opened;
  opened = undefined;
  void closing?.then((d) => d.close()).catch(() => {});
}

export const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });

export const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** A new id for a text: time and randomness, never reused. */
export function newDocId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Stores a new text or book with its chapters and pictures, in one transaction. */
export async function saveDoc(doc: ReaderDoc, chapters: string[], files: { path: string; blob: Blob }[] = []): Promise<void> {
  const d = await db();
  const tx = d.transaction(['docs', 'chapters', 'files', 'reading'], 'readwrite');
  tx.objectStore('docs').put(doc);
  chapters.forEach((html, index) => tx.objectStore('chapters').put({ doc: doc.id, index, html } satisfies StoredChapter));
  for (const f of files) tx.objectStore('files').put({ doc: doc.id, path: f.path, blob: f.blob } satisfies StoredFile);
  tx.objectStore('reading').put(emptyReadingState(doc.id));
  await done(tx);
}

/** Every text and book, most recently opened first. */
export async function listDocs(): Promise<ReaderDoc[]> {
  const d = await db();
  const docs = await result(d.transaction('docs').objectStore('docs').getAll() as IDBRequest<ReaderDoc[]>);
  return docs.sort((a, b) => b.opened - a.opened);
}

export async function getDoc(id: string): Promise<ReaderDoc | undefined> {
  const d = await db();
  return result(d.transaction('docs').objectStore('docs').get(id) as IDBRequest<ReaderDoc | undefined>);
}

/** Changes a text's own facts (opened, language, title). */
export async function updateDoc(id: string, change: (doc: ReaderDoc) => ReaderDoc): Promise<ReaderDoc | undefined> {
  const d = await db();
  const tx = d.transaction('docs', 'readwrite');
  const store = tx.objectStore('docs');
  const doc = await result(store.get(id) as IDBRequest<ReaderDoc | undefined>);
  const next = doc ? change(doc) : undefined;
  if (next) store.put(next);
  await done(tx);
  return next;
}

export async function getChapter(id: string, index: number): Promise<string | undefined> {
  const d = await db();
  const row = await result(d.transaction('chapters').objectStore('chapters').get([id, index]) as IDBRequest<StoredChapter | undefined>);
  return row?.html;
}

/**
 * W65 (READ-17): one more chapter of a web novel, after those kept. A chapter that is there already
 * (same address) is only brought up to date with the address of the next one.
 */
export async function addChapter(id: string, chapter: { title: string; chars: number; html: string; url: string; next?: string; remoteImages?: number }): Promise<{ chapter: number; added: boolean }> {
  const d = await db();
  const tx = d.transaction(['docs', 'chapters', 'analysis'], 'readwrite');
  const doc = await result(tx.objectStore('docs').get(id) as IDBRequest<ReaderDoc | undefined>);
  if (!doc) throw new Error('no such text');
  const urls = doc.novel?.urls ?? [];
  const at = urls.indexOf(chapter.url);
  const index = at >= 0 ? at : doc.chapters.length;
  const novel = { work: doc.novel?.work ?? '', urls: at >= 0 ? urls : [...urls, chapter.url], ...(index < doc.chapters.length - 1 ? doc.novel?.next && { next: doc.novel.next } : chapter.next && { next: chapter.next }) };
  if (at >= 0) tx.objectStore('docs').put({ ...doc, novel });
  else {
    tx.objectStore('docs').put({ ...doc, novel, edited: Date.now(), chapters: [...doc.chapters, { title: chapter.title, chars: chapter.chars }], chars: doc.chars + chapter.chars, bytes: (doc.bytes ?? 0) + chapter.html.length * 2, remoteImages: (doc.remoteImages ?? 0) + (chapter.remoteImages ?? 0) });
    tx.objectStore('chapters').put({ doc: id, index, html: chapter.html } satisfies StoredChapter);
    // The words counted so far stay; only the new chapter is looked through.
    const analysis = await result(tx.objectStore('analysis').get(id) as IDBRequest<{ chapters?: unknown[] } | undefined>);
    if (analysis?.chapters?.length === index) tx.objectStore('analysis').put({ ...analysis, chapters: [...analysis.chapters, null], done: false });
  }
  await done(tx);
  return { chapter: index, added: at < 0 };
}

/** A book's pictures, by path. */
export async function getFiles(id: string): Promise<Map<string, Blob>> {
  const d = await db();
  const rows = await result(d.transaction('files').objectStore('files').getAll(IDBKeyRange.bound([id, ''], [id, '￿'])) as IDBRequest<StoredFile[]>);
  return new Map(rows.map((r) => [r.path, r.blob]));
}

/** Removes a text or book and everything kept for it. */
export async function removeDoc(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction([...READER_STORES], 'readwrite');
  tx.objectStore('docs').delete(id);
  tx.objectStore('chapters').delete(IDBKeyRange.bound([id, -Infinity], [id, Infinity]));
  tx.objectStore('files').delete(IDBKeyRange.bound([id, ''], [id, '￿']));
  tx.objectStore('reading').delete(id);
  tx.objectStore('analysis').delete(id);
  await done(tx);
}

/** Every reading state (for the totals on the start screen). */
export async function listReading(): Promise<ReadingState[]> {
  const d = await db();
  return result(d.transaction('reading').objectStore('reading').getAll() as IDBRequest<ReadingState[]>);
}

/** READ-08: the stored analysis of a text, if any. */
export async function getAnalysis<T extends { id: string }>(id: string): Promise<T | undefined> {
  const d = await db();
  return result(d.transaction('analysis').objectStore('analysis').get(id) as IDBRequest<T | undefined>);
}

export async function putAnalysis<T extends { id: string }>(value: T): Promise<void> {
  const d = await db();
  const tx = d.transaction('analysis', 'readwrite');
  tx.objectStore('analysis').put(value);
  await done(tx);
}

export async function loadReading(id: string): Promise<ReadingState> {
  const d = await db();
  const row = await result(d.transaction('reading').objectStore('reading').get(id) as IDBRequest<ReadingState | undefined>);
  return { ...emptyReadingState(id), ...row };
}

let queue: Promise<unknown> = Promise.resolve();

/** Changes what is remembered for a text; writes are queued so quick changes never undo each other. */
export function updateReading(id: string, change: (state: ReadingState) => ReadingState): Promise<ReadingState> {
  const next = queue.then(async () => {
    const d = await db();
    const tx = d.transaction('reading', 'readwrite');
    const store = tx.objectStore('reading');
    const row = await result(store.get(id) as IDBRequest<ReadingState | undefined>);
    const value = change({ ...emptyReadingState(id), ...row });
    store.put(value);
    await done(tx);
    return value;
  });
  queue = next.catch(() => {});
  return next;
}
