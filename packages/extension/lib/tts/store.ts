/**
 * Downloaded voices, in a database of their own (`mitaii-voices`), readable from every extension
 * context: the background (status), the offscreen document (Chromium) and the background page
 * (Firefox), where the voices run. Covered by `unlimitedStorage` like the language packs.
 *
 * A voice's files are written first and its `voices` record last, so a half-finished download is
 * never used.
 */
import type { VoiceFileRole } from './catalog.ts';

export const VOICES_DB = 'mitaii-voices';
const VERSION = 1;

export interface InstalledVoice {
  lang: string;
  /** `VoiceInfo.id` of the files stored. */
  id: string;
  bytes: number;
  installedAt: number;
}

interface StoredVoiceFile {
  voice: string;
  role: VoiceFileRole;
  sha256: string;
  data: ArrayBuffer;
}

let opening: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(VOICES_DB, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('voices', { keyPath: 'lang' });
      d.createObjectStore('files', { keyPath: ['voice', 'role'] });
    };
    req.onsuccess = () => {
      const d = req.result;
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
export function closeVoiceStore(): void {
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

export async function installedVoice(lang: string): Promise<InstalledVoice | undefined> {
  const tx = (await db()).transaction('voices');
  return (await request(tx.objectStore('voices').get(lang))) as InstalledVoice | undefined;
}

export async function installedVoices(): Promise<InstalledVoice[]> {
  const tx = (await db()).transaction('voices');
  return (await request(tx.objectStore('voices').getAll())) as InstalledVoice[];
}

export async function writeVoiceFile(voice: string, role: VoiceFileRole, sha256: string, data: Uint8Array): Promise<void> {
  const own = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? (data.buffer as ArrayBuffer) : data.slice().buffer;
  const tx = (await db()).transaction('files', 'readwrite');
  tx.objectStore('files').put({ voice, role, sha256, data: own } satisfies StoredVoiceFile);
  await finished(tx);
}

/** A stored file whose checksum is the one expected (a resumed download skips it). */
export async function hasVoiceFile(voice: string, role: VoiceFileRole, sha256: string): Promise<boolean> {
  const tx = (await db()).transaction('files');
  const file = (await request(tx.objectStore('files').get([voice, role]))) as StoredVoiceFile | undefined;
  return file?.sha256 === sha256;
}

export async function readVoiceFile(voice: string, role: VoiceFileRole): Promise<Uint8Array | undefined> {
  const tx = (await db()).transaction('files');
  const file = (await request(tx.objectStore('files').get([voice, role]))) as StoredVoiceFile | undefined;
  return file && new Uint8Array(file.data);
}

/** Marks a voice usable once all its files are stored, and drops files of any other voice for the language. */
export async function commitVoice(record: InstalledVoice, keep: string[]): Promise<void> {
  const tx = (await db()).transaction(['voices', 'files'], 'readwrite');
  tx.objectStore('voices').put(record);
  const files = tx.objectStore('files');
  const keys = (await request(files.getAllKeys())) as [string, string][];
  for (const key of keys) {
    if (key[0].startsWith(`${record.lang}-`) && !keep.includes(key[0])) files.delete(key);
  }
  await finished(tx);
}

/** Forgets a language's voice and every file stored for it. */
export async function removeVoice(lang: string): Promise<void> {
  const tx = (await db()).transaction(['voices', 'files'], 'readwrite');
  tx.objectStore('voices').delete(lang);
  const files = tx.objectStore('files');
  const keys = (await request(files.getAllKeys())) as [string, string][];
  for (const key of keys) if (key[0].startsWith(`${lang}-`)) files.delete(key);
  await finished(tx);
}
