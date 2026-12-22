/**
 * The reader's books and texts in backups and exports (READ-21, wave 10, W52): a local backup copies
 * each book once and puts it back exactly (chapters, pictures, look, position, bookmarks, highlights,
 * notes, reading time, words read); a downloaded backup file and the export zip carry the books too;
 * a backup from before the reader was backed up leaves the reader's books alone.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}` } } }));

const { closeMain } = await import('../lib/db.ts');
const { backupSnapshot, closeBackups, restoreBackup, restoreFromSnapshot, takeBackup, BACKUP_DB } = await import('../lib/portability/backups.ts');
const { exportEverything, readBackupFile } = await import('../lib/portability/export.ts');
const { asSnapshot, restoreMain } = await import('../lib/portability/snapshot.ts');
const store = await import('../lib/reader/store.ts');
const { BOOK_PREFIX, READER_PART, PORTABLE_BOOKS_LIMIT, takeReaderBooks } = await import('../lib/reader/backup.ts');
type ReaderDoc = import('../lib/reader/types.ts').ReaderDoc;
type ReadingState = import('../lib/reader/types.ts').ReadingState;

const T0 = Date.UTC(2026, 11, 20, 9);
const picture = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
const doc: ReaderDoc = {
  id: 'book-1',
  kind: 'epub',
  title: 'Die Verwandlung',
  author: 'Franz Kafka',
  lang: 'de',
  created: T0,
  opened: T0,
  chapters: [
    { title: 'I', chars: 30 },
    { title: 'II', chars: 20 },
  ],
  toc: [{ title: 'I', chapter: 0, depth: 0 }],
  chars: 50,
  bytes: 1234,
};
const chapters = ['<p>Als Gregor Samsa eines Morgens erwachte.</p><p><img src="img/k.png"></p>', '<p>Zweites Kapitel.</p>'];
const state: ReadingState = {
  id: 'book-1',
  position: { chapter: 1, block: 0, share: 0, offset: 7 },
  look: { fontSize: 22, lineHeight: 1.7, width: 34, theme: 'sepia', font: 'serif', vertical: false, remoteImages: false, paged: true },
  read: { 0: [0, 1] },
  readChars: 30,
  readWords: 6,
  marked: {},
  markedWords: 0,
  marks: [
    { id: 'm1', kind: 'highlight', chapter: 0, block: 0, start: 4, end: 17, colour: 'green', note: 'Name!', text: 'Gregor Samsa', created: T0 },
    { id: 'm2', kind: 'bookmark', chapter: 1, block: 0, start: 0, end: 0, text: 'Zweites Kapitel.', created: T0 },
  ],
  readingMs: 5 * 60_000,
};

async function seed() {
  await store.saveDoc(doc, chapters, [{ path: 'img/k.png', blob: new Blob([picture], { type: 'image/png' }) }]);
  await store.updateReading(doc.id, () => state);
}

async function expectBookBack() {
  const docs = await store.listDocs();
  expect(docs.map((d) => d.id)).toEqual(['book-1']);
  expect(docs[0]).toEqual(doc);
  expect(await store.getChapter('book-1', 0)).toBe(chapters[0]);
  expect(await store.getChapter('book-1', 1)).toBe(chapters[1]);
  const files = await store.getFiles('book-1');
  expect(new Uint8Array(await files.get('img/k.png')!.arrayBuffer())).toEqual(picture);
  expect(files.get('img/k.png')!.type).toBe('image/png');
  expect(await store.loadReading('book-1')).toEqual(state);
}

async function backupBooks(): Promise<number> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(BACKUP_DB);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const keys = (await new Promise<IDBValidKey[]>((resolve) => {
    const req = db.transaction('media').objectStore('media').getAllKeys();
    req.onsuccess = () => resolve(req.result);
  })) as string[];
  db.close();
  return keys.filter((k) => k.startsWith(BOOK_PREFIX)).length;
}

beforeEach(() => {
  closeMain();
  closeBackups();
  store.closeReaderDb();
  globalThis.indexedDB = new IDBFactory();
});

describe('reader books in local backups', () => {
  it('copies each book once, however many backups refer to it', async () => {
    await seed();
    const first = await takeBackup('manual', T0);
    await store.updateReading(doc.id, (s) => ({ ...s, readingMs: (s.readingMs ?? 0) + 1000 }));
    await takeBackup('manual', T0 + 1000);
    expect(await backupBooks()).toBe(1);
    expect(first.counts['reader:books']).toBe(1);
  });

  it('copies a book again once it has changed: a novel with a new chapter (W65)', async () => {
    await seed();
    await takeBackup('manual', T0);
    await store.addChapter('book-1', { html: '<p>Drittes Kapitel.</p>', title: 'III', chars: 16, url: 'https://n.example/3' });
    const second = await takeBackup('manual', T0 + 86_400_000);
    expect(await backupBooks()).toBe(1);
    await store.removeDoc('book-1');
    await restoreBackup(second.id, T0 + 86_500_000);
    expect((await store.getDoc('book-1'))!.chapters).toHaveLength(3);
    expect(await store.getChapter('book-1', 2)).toContain('Drittes');
  });

  it('puts a removed book back exactly, with its marks, place and look', async () => {
    await seed();
    const backup = await takeBackup('manual', T0);
    await store.removeDoc(doc.id);
    await store.saveDoc({ ...doc, id: 'later', title: 'Later' }, ['<p>x</p>']);
    expect((await store.listDocs()).map((d) => d.id)).toEqual(['later']);
    const { restored } = await restoreBackup(backup.id, T0 + 5000);
    expect(restored[READER_PART]).toBe(1);
    await expectBookBack();
  });

  it('carries the books inside a downloaded backup file', async () => {
    await seed();
    const backup = await takeBackup('manual', T0);
    const file = JSON.parse(JSON.stringify(await backupSnapshot(backup.id)));
    await store.removeDoc(doc.id);
    await restoreFromSnapshot(asSnapshot(file), T0 + 5000);
    await expectBookBack();
  });

  it('leaves the books alone when restoring a backup made before they were backed up', async () => {
    await seed();
    const backup = await takeBackup('manual', T0);
    const old = await backupSnapshot(backup.id);
    delete old.extras?.[READER_PART];
    await restoreMain(old);
    await expectBookBack();
  });

  it('keeps a book on this computer when the file holds only its place, not its content', async () => {
    await seed();
    const backup = await takeBackup('manual', T0);
    const snapshot = await backupSnapshot(backup.id);
    const part = snapshot.extras![READER_PART] as { books?: unknown[] };
    delete part.books;
    await store.updateReading(doc.id, (s) => ({ ...s, marks: [] }));
    await restoreMain(snapshot);
    await expectBookBack();
  });

  it('keeps downloaded files within the size limit, smallest books first', async () => {
    const big = { id: `${BOOK_PREFIX}big`, readerBook: { doc: 'big', chapters: ['x'.repeat(10)], files: [{ path: 'a.png', type: 'image/png', blob: { size: PORTABLE_BOOKS_LIMIT, arrayBuffer: async () => new ArrayBuffer(1) } as unknown as Blob }] } };
    const small = { id: `${BOOK_PREFIX}small`, readerBook: { doc: 'small', chapters: ['<p>a</p>'], files: [] } };
    const { media, books } = await takeReaderBooks([{ id: 'frame' }, big, small]);
    expect(media).toEqual([{ id: 'frame' }]);
    expect(books.map((b) => b.readerBook.doc)).toEqual(['small']);
  });
});

describe('reader books in "Export everything"', () => {
  it('writes each book as files and reads them back from the zip', async () => {
    await seed();
    const exported = await exportEverything(T0);
    const files = unzipSync(exported.bytes);
    const index = JSON.parse(new TextDecoder().decode(files['reader/index.json']!)) as { id: string; chapters: string[]; files: { file: string }[] }[];
    expect(index).toHaveLength(1);
    expect(new TextDecoder().decode(files[index[0]!.chapters[0]!]!)).toBe(chapters[0]);
    expect(files[index[0]!.files[0]!.file]).toEqual(picture);
    expect(new TextDecoder().decode(files['README.txt']!)).toContain('reader/');
    await store.removeDoc(doc.id);
    await restoreMain(readBackupFile(exported.bytes));
    await expectBookBack();
  });
});
