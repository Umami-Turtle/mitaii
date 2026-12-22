/**
 * Downloaded language packs, kept in a database of their own (`mitaii-packs`).
 *
 * IndexedDB rather than the Cache API: both work in Chromium's extension service worker and in
 * Firefox's background page, but IndexedDB is what the rest of the extension uses, keeps binary
 * data without a fake HTTP response around it, and is covered by the `unlimitedStorage`
 * permission in both browsers, so a 70 MB pack is not subject to the usual origin quota.
 *
 * A pack version's files are written first and the `packs` record pointing at that version last,
 * so a half-finished download is never used; files of versions no record points at are removed.
 */

export const PACKS_DB = 'mitaii-packs';
const VERSION = 1;

export interface StoredPack {
  lang: string;
  version: string;
  /** Paths of the pack's files (without gloss files), as in the release index. */
  files: string[];
  /** Gloss languages whose file is stored for this version. */
  glossLangs: string[];
  installedAt: number;
  /** When the release host was last asked for a newer version. */
  checkedAt: number;
  /** W75 (DICT-24): a newer version, downloaded and waiting for the browser's next start (see `applyHeld`). */
  held?: Omit<StoredPack, 'held'>;
}

interface StoredFile {
  lang: string;
  version: string;
  path: string;
  sha256: string;
  data: ArrayBuffer;
}

let opening: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(PACKS_DB, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('packs', { keyPath: 'lang' });
      d.createObjectStore('files', { keyPath: ['lang', 'version', 'path'] });
    };
    req.onsuccess = () => {
      const d = req.result;
      // Another context upgrading or deleting the database: let it, and reopen next time.
      d.onversionchange = () => {
        d.close();
        opening = undefined;
      };
      resolve(d);
    };
    req.onerror = () => reject(req.error);
  });
  opening.catch(() => (opening = undefined));
  return opening;
}

/** For tests: forget the open connection. */
export function closePackStore(): void {
  const o = opening;
  opening = undefined;
  void o?.then((d) => d.close()).catch(() => {});
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

export async function storedPack(lang: string): Promise<StoredPack | undefined> {
  const tx = (await db()).transaction('packs');
  return (await request(tx.objectStore('packs').get(lang))) as StoredPack | undefined;
}

export async function storedPacks(): Promise<StoredPack[]> {
  const tx = (await db()).transaction('packs');
  return (await request(tx.objectStore('packs').getAll())) as StoredPack[];
}

/** A stored file's bytes, or undefined. */
export async function readStoredFile(lang: string, version: string, path: string): Promise<Uint8Array | undefined> {
  const tx = (await db()).transaction('files');
  const file = (await request(tx.objectStore('files').get([lang, version, path]))) as StoredFile | undefined;
  return file ? new Uint8Array(file.data) : undefined;
}

export async function writeStoredFile(lang: string, version: string, path: string, sha256: string, data: Uint8Array): Promise<void> {
  const tx = (await db()).transaction('files', 'readwrite');
  // A copy that owns exactly these bytes: the view may be a window on a larger buffer.
  const own: ArrayBuffer = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength && data.buffer instanceof ArrayBuffer ? data.buffer : data.slice().buffer;
  tx.objectStore('files').put({ lang, version, path, sha256, data: own } satisfies StoredFile);
  await finished(tx);
}

export async function hasStoredFile(lang: string, version: string, path: string, sha256: string): Promise<boolean> {
  const tx = (await db()).transaction('files');
  const file = (await request(tx.objectStore('files').get([lang, version, path]))) as StoredFile | undefined;
  return file?.sha256 === sha256;
}

/** Points the language at a version whose files are all stored, and removes other versions' files. */
export async function commitPack(pack: StoredPack): Promise<void> {
  const tx = (await db()).transaction(['packs', 'files'], 'readwrite');
  tx.objectStore('packs').put(pack);
  removeOtherVersions(tx.objectStore('files'), pack.lang, pack.version);
  await finished(tx);
}

/**
 * W75 (DICT-24): keeps a downloaded update beside the version in use. The words on open pages carry the
 * numbers of the entries they were found with, and a new version numbers its entries anew: swapped under an
 * open video, a popup would explain another word. So an update waits until no page can be open any more.
 */
export async function holdPack(pack: Omit<StoredPack, 'held'>): Promise<void> {
  const tx = (await db()).transaction(['packs', 'files'], 'readwrite');
  const packs = tx.objectStore('packs');
  const current = (await request(packs.get(pack.lang))) as StoredPack | undefined;
  packs.put(current ? { ...current, checkedAt: pack.checkedAt, held: pack } : pack);
  removeOtherVersions(tx.objectStore('files'), pack.lang, pack.version, current?.version);
  await finished(tx);
}

/** Puts every update that was waiting in use. Called when the browser has just started. */
export async function applyHeld(): Promise<void> {
  for (const { held } of await storedPacks()) if (held) await commitPack(held);
}

export async function updateStoredPack(lang: string, change: (pack: StoredPack) => StoredPack): Promise<void> {
  const tx = (await db()).transaction('packs', 'readwrite');
  const store = tx.objectStore('packs');
  const current = (await request(store.get(lang))) as StoredPack | undefined;
  if (current) store.put(change(current));
  await finished(tx);
}

/** Removes a language's downloaded pack and every file of it. */
export async function removePack(lang: string): Promise<void> {
  const tx = (await db()).transaction(['packs', 'files'], 'readwrite');
  tx.objectStore('packs').delete(lang);
  removeOtherVersions(tx.objectStore('files'), lang, undefined);
  await finished(tx);
}

function removeOtherVersions(files: IDBObjectStore, lang: string, ...keep: (string | undefined)[]): void {
  // Keys are [lang, version, path]; every key of this language sorts between these two.
  const range = IDBKeyRange.bound([lang], [lang, []]);
  files.openKeyCursor(range).onsuccess = function () {
    const cursor = this.result;
    if (!cursor) return;
    const [, version] = cursor.primaryKey as [string, string, string];
    if (!keep.includes(version)) files.delete(cursor.primaryKey);
    cursor.continue();
  };
}
