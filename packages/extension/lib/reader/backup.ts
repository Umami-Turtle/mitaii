/**
 * The reader's books and texts in backups and exports (READ-21), wave 10 (W52). The reader keeps
 * them in a database of its own (`mitaii-reader`); this file adds them to the learner's data
 * wherever the main database goes, and puts them back exactly: the text or book itself (chapters and
 * pictures), its look, position, bookmarks, highlights, notes, reading time and words read.
 *
 * - In every snapshot (backups, the export's `mitaii-backup.json`): the part `reader` of the
 *   snapshot's extras (`SNAPSHOT_EXTRAS`, lib/portability/snapshot.ts) with the list of texts and
 *   their reading states, small; the books' content joins it as `books` where a file holds it.
 * - The books themselves rarely change once opened (`ReaderDoc.edited`), so local backups copy each one once into the
 *   backup database (next to captured media, as `reader-book:<id>`) and every backup refers to it:
 *   a daily backup costs nothing more for books already copied.
 * - A downloaded backup file holds the books inside it (pictures as data URLs) up to
 *   `PORTABLE_BOOKS_LIMIT` in all; books past that stay out of that file (the list in the file still
 *   names them, and restoring it keeps those books on this computer as they are).
 * - "Export everything" puts each book under `reader/<id>/` as files (chapters as HTML, pictures as
 *   they are) with `reader/index.json`, without a size limit of its own; restoring the zip reads them.
 * - The whole-book analysis (READ-08) is not kept: it is worked out again when a book is opened.
 *
 * A backup made before this version says nothing about the reader: restoring it leaves the reader's
 * books alone.
 */
import { dataUrl, fromDataUrl, mimeOf } from '../portability/anki-text.ts';
import type { Snapshot } from '../portability/snapshot.ts';
import { done, READER_STORES, readerDb, result, type StoredChapter, type StoredFile } from './store.ts';
import type { ReaderDoc, ReadingState } from './types.ts';

export const BOOK_PREFIX = 'reader-book:';
/** The snapshot extra's name. */
export const READER_PART = 'reader';
/** Book content inside one downloaded backup file (a browser cannot make a much longer text). */
export const PORTABLE_BOOKS_LIMIT = 300 * 1024 * 1024;

export interface BookFile {
  path: string;
  type: string;
  /** In the backup database. */
  blob?: Blob;
  /** In a file: a data URL. */
  data?: string;
}

/** One book's content, as kept in backups. */
export interface BookRow {
  id: string;
  readerBook: { doc: string; chapters: string[]; files: BookFile[]; /** W65: `ReaderDoc.edited` when it was copied. */ edited?: number };
}

/** The reader's part of a snapshot. */
export interface ReaderPart {
  docs: ReaderDoc[];
  reading: ReadingState[];
  /** The books' content, where a file holds it (a downloaded backup, an export zip once read). */
  books?: BookRow[];
}

const isBookRow = (row: unknown): row is BookRow => typeof (row as BookRow | null)?.id === 'string' && (row as BookRow).id.startsWith(BOOK_PREFIX) && !!(row as BookRow).readerBook;

async function allRows<T>(name: (typeof READER_STORES)[number]): Promise<T[]> {
  const db = await readerDb();
  return result(db.transaction(name).objectStore(name).getAll() as IDBRequest<T[]>);
}

/** The small part, for every snapshot. Nothing when the reader's database cannot be read. */
export async function dumpReader(): Promise<ReaderPart | undefined> {
  try {
    const [docs, reading] = await Promise.all([allRows<ReaderDoc>('docs'), allRows<ReadingState>('reading')]);
    return { docs, reading };
  } catch (error) {
    console.warn('[mitaii] the reader’s books could not be read for the backup', error);
    return undefined;
  }
}

/** One book's content from the reader's database. */
export async function readBook(doc: string): Promise<BookRow> {
  const db = await readerDb();
  const tx = db.transaction(['chapters', 'files']);
  const [chapters, files] = await Promise.all([
    result(tx.objectStore('chapters').getAll(IDBKeyRange.bound([doc, -Infinity], [doc, Infinity])) as IDBRequest<StoredChapter[]>),
    result(tx.objectStore('files').getAll(IDBKeyRange.bound([doc, ''], [doc, '￿'])) as IDBRequest<StoredFile[]>),
  ]);
  return {
    id: `${BOOK_PREFIX}${doc}`,
    readerBook: { doc, chapters: chapters.sort((a, b) => a.index - b.index).map((c) => c.html), files: files.map((f) => ({ path: f.path, type: f.blob.type, blob: f.blob })) },
  };
}

/**
 * For local backups: copies the books not yet in the backup database (its `media` store) and
 * returns the ids of all of them, which the backup then refers to.
 */
export async function copyReaderBooks(backups: IDBDatabase): Promise<string[]> {
  let docs: ReaderDoc[];
  try {
    docs = await allRows<ReaderDoc>('docs');
  } catch {
    return [];
  }
  const ids = docs.map((d) => `${BOOK_PREFIX}${d.id}`);
  const have = new Set((await result(backups.transaction('media').objectStore('media').getAllKeys())) as string[]);
  // One book at a time, so a large library is never all in memory at once.
  for (const doc of docs) {
    if (have.has(`${BOOK_PREFIX}${doc.id}`)) {
      // W65: a web novel that got a chapter, a text that got a translation: copied again.
      if (!doc.edited) continue;
      const copied = (await result(backups.transaction('media').objectStore('media').get(`${BOOK_PREFIX}${doc.id}`))) as BookRow | undefined;
      if ((copied?.readerBook.edited ?? 0) >= doc.edited) continue;
    }
    const row = await readBook(doc.id);
    if (doc.edited) row.readerBook.edited = doc.edited;
    const tx = backups.transaction('media', 'readwrite');
    tx.objectStore('media').put(row);
    await done(tx);
  }
  return ids;
}

/** Book content as data URLs, for a file. */
export async function portableBook(row: BookRow): Promise<BookRow> {
  const files = await Promise.all(row.readerBook.files.map(async (f) => (f.blob ? { path: f.path, type: f.type, data: dataUrl(new Uint8Array(await f.blob.arrayBuffer()), f.type || mimeOf(f.path)) } : f)));
  return { id: row.id, readerBook: { ...row.readerBook, files } };
}

const sizeOf = (row: BookRow) => row.readerBook.chapters.reduce((n, c) => n + c.length, 0) + row.readerBook.files.reduce((n, f) => n + (f.data?.length ?? (f.blob ? Math.ceil(f.blob.size * 1.37) : 0)), 0);

/**
 * Takes the books out of rows read from a backup's media: the media without them, and the books
 * as data URLs, up to `PORTABLE_BOOKS_LIMIT` (smallest first).
 */
export async function takeReaderBooks<T>(rows: T[]): Promise<{ media: T[]; books: BookRow[] }> {
  const books = rows.filter(isBookRow) as BookRow[];
  const media = rows.filter((row) => !isBookRow(row));
  if (!books.length) return { media, books: [] };
  let total = 0;
  const kept: BookRow[] = [];
  for (const book of [...books].sort((a, b) => sizeOf(a) - sizeOf(b))) {
    total += sizeOf(book);
    if (total > PORTABLE_BOOKS_LIMIT) break;
    kept.push(await portableBook(book));
  }
  return { media, books: kept };
}

/** The snapshot with the books joined to its reader part (when it has one). */
export function withReaderBooks<S extends Pick<Snapshot, 'extras'>>(snapshot: S, books: readonly BookRow[] | undefined): S {
  const part = snapshot.extras?.[READER_PART] as ReaderPart | undefined;
  if (!part || !books?.length) return snapshot;
  return { ...snapshot, extras: { ...snapshot.extras, [READER_PART]: { ...part, books: [...(part.books ?? []), ...books] } } };
}

/** The files of "Export everything": `reader/index.json` and each book's chapters and pictures. */
export async function readerExportFiles(): Promise<Record<string, Uint8Array>> {
  const files: Record<string, Uint8Array> = {};
  let docs: ReaderDoc[];
  try {
    docs = await allRows<ReaderDoc>('docs');
  } catch {
    return files;
  }
  const encode = (s: string) => new TextEncoder().encode(s);
  const index: { id: string; title: string; folder: string; chapters: string[]; files: { path: string; type: string; file: string }[] }[] = [];
  for (const doc of docs) {
    const book = await readBook(doc.id);
    const folder = `reader/${doc.id.replace(/[^a-z0-9-]/gi, '_')}`;
    const entry = { id: doc.id, title: doc.title, folder, chapters: [] as string[], files: [] as { path: string; type: string; file: string }[] };
    book.readerBook.chapters.forEach((html, i) => {
      const name = `${folder}/chapter-${String(i + 1).padStart(3, '0')}.html`;
      files[name] = encode(html);
      entry.chapters.push(name);
    });
    for (const [i, f] of book.readerBook.files.entries()) {
      if (!f.blob) continue;
      const ext = f.path.split('.').pop()?.replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'bin';
      const name = `${folder}/files/${String(i + 1).padStart(4, '0')}.${ext}`;
      files[name] = new Uint8Array(await f.blob.arrayBuffer());
      entry.files.push({ path: f.path, type: f.type, file: name });
    }
    index.push(entry);
  }
  if (index.length) files['reader/index.json'] = encode(JSON.stringify(index, null, 1));
  return files;
}

/** The books of an export zip. */
export function readerBooksFromZip(files: Record<string, Uint8Array>): BookRow[] | undefined {
  const indexFile = files['reader/index.json'];
  if (!indexFile) return undefined;
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const index = JSON.parse(decode(indexFile)) as { id: string; chapters: string[]; files: { path: string; type: string; file: string }[] }[];
  const rows: BookRow[] = [];
  for (const entry of index) {
    if (typeof entry?.id !== 'string' || !Array.isArray(entry.chapters)) continue;
    const chapters = entry.chapters.map((name) => files[name]);
    if (chapters.some((c) => !c)) continue;
    const bookFiles = (entry.files ?? []).flatMap((f) => {
      const bytes = files[f.file];
      return bytes ? [{ path: f.path, type: f.type, data: dataUrl(bytes, f.type || mimeOf(f.path)) }] : [];
    });
    rows.push({ id: `${BOOK_PREFIX}${entry.id}`, readerBook: { doc: entry.id, chapters: chapters.map((c) => decode(c!)), files: bookFiles } });
  }
  return rows;
}

const blobOf = (f: BookFile): Blob | undefined => {
  if (f.blob) return f.blob;
  const parsed = f.data ? fromDataUrl(f.data) : undefined;
  return parsed ? new Blob([parsed.bytes as Uint8Array<ArrayBuffer>], { type: f.type || parsed.mime }) : undefined;
};

/**
 * Puts the reader back as the snapshot's part has it, in one transaction: its texts and books, with what
 * was read and marked. Books the snapshot has no content for are kept from this computer when they
 * are here, and left out otherwise. A snapshot without reader parts changes nothing.
 */
export async function restoreReader(data: unknown): Promise<number> {
  const part = data as Partial<ReaderPart> | null;
  if (!part || typeof part !== 'object' || !Array.isArray(part.docs)) return 0;
  const docs = part.docs.filter((d): d is ReaderDoc => typeof d?.id === 'string' && Array.isArray(d.chapters));
  const reading = new Map((Array.isArray(part.reading) ? part.reading : []).filter((r) => typeof r?.id === 'string').map((r) => [r.id, r]));
  const books = new Map((Array.isArray(part.books) ? part.books : []).filter(isBookRow).map((b) => [b.readerBook.doc, b]));
  const db = await readerDb();
  const existing = new Set((await result(db.transaction('docs').objectStore('docs').getAllKeys())) as string[]);
  const wanted = new Set(docs.map((d) => d.id));
  const tx = db.transaction([...READER_STORES], 'readwrite');
  const store = (name: (typeof READER_STORES)[number]) => tx.objectStore(name);
  const clearBook = (id: string) => {
    store('chapters').delete(IDBKeyRange.bound([id, -Infinity], [id, Infinity]));
    store('files').delete(IDBKeyRange.bound([id, ''], [id, '￿']));
  };
  let restored = 0;
  for (const id of existing) {
    if (wanted.has(id)) continue;
    store('docs').delete(id);
    clearBook(id);
    store('reading').delete(id);
    store('analysis').delete(id);
  }
  for (const doc of docs) {
    const book = books.get(doc.id);
    // A book whose content is neither in the snapshot nor on this computer cannot be read: left out.
    if (!book && !existing.has(doc.id)) continue;
    store('docs').put(doc);
    if (book) {
      clearBook(doc.id);
      book.readerBook.chapters.forEach((html, index) => store('chapters').put({ doc: doc.id, index, html } satisfies StoredChapter));
      for (const f of book.readerBook.files) {
        const blob = blobOf(f);
        if (blob) store('files').put({ doc: doc.id, path: f.path, blob } satisfies StoredFile);
      }
    }
    const state = reading.get(doc.id);
    if (state) store('reading').put(state);
    else store('reading').delete(doc.id);
    restored++;
  }
  await done(tx);
  return restored;
}
