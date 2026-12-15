/**
 * Downloaded voices, in a database of their own (`mitaii-voices`), readable from every extension
 * context: the background (status), the offscreen document (Chromium) and the background page
 * (Firefox), where the voices run. Covered by `unlimitedStorage` like the language packs.
 *
 * Version 2 (W28) keeps every downloaded voice until the learner removes it:
 * - `blobs`: each file once, keyed by its SHA-256, so voices that share files (Supertonic 3's
 *   Japanese and German entries) store them once. A blob is written only after its checksum matched.
 * - `downloaded`: one record per voice whose files are all stored, with the files it uses. Written
 *   last, so a half-finished download is never used; its blobs stay for the download to resume.
 * - `voices`: the voice in use per language (the store version 1 had, kept as it was).
 * Version 1 (one voice per language, files keyed by voice and role) is carried over on open.
 */
import { VOICES, voicesFor, type VoiceFileRole, type VoiceInfo } from './catalog.ts';

export const VOICES_DB = 'mitaii-voices';
const VERSION = 2;

/** The voice a language uses. */
export interface InstalledVoice {
  lang: string;
  /** `VoiceInfo.id` of the files stored. */
  id: string;
  bytes: number;
  installedAt: number;
}

export interface StoredFileRef {
  role: VoiceFileRole;
  sha256: string;
  size: number;
}

/** A voice whose files are all stored. */
export interface DownloadedVoice extends InstalledVoice {
  files: StoredFileRef[];
}

interface StoredBlob {
  sha256: string;
  data: ArrayBuffer;
}

/** A version 1 file: one per voice and role. */
interface LegacyFile {
  voice: string;
  role: VoiceFileRole;
  sha256: string;
  data: ArrayBuffer;
}

let opening: Promise<IDBDatabase> | undefined;

/** Catalog voices (other than those listed) whose files are all among `have`: usable without a download. */
export function completeVoices(have: Set<string>, except: Set<string>, catalog: readonly VoiceInfo[] = VOICES): VoiceInfo[] {
  return catalog.filter((v) => !except.has(v.id) && v.files.every((f) => have.has(f.sha256)));
}

const refsOf = (voice: VoiceInfo): StoredFileRef[] => voice.files.map((f) => ({ role: f.role, sha256: f.sha256, size: f.size }));

/** Version 1 → 2, inside the upgrade transaction: files become blobs, each language's voice a download. */
function migrateFromV1(tx: IDBTransaction, d: IDBDatabase): void {
  const blobs = tx.objectStore('blobs');
  const downloaded = tx.objectStore('downloaded');
  const byVoice = new Map<string, StoredFileRef[]>();
  const have = new Set<string>();
  const cursor = tx.objectStore('files').openCursor();
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (c) {
      const file = c.value as LegacyFile;
      blobs.put({ sha256: file.sha256, data: file.data } satisfies StoredBlob);
      have.add(file.sha256);
      byVoice.set(file.voice, [...(byVoice.get(file.voice) ?? []), { role: file.role, sha256: file.sha256, size: file.data.byteLength }]);
      c.continue();
      return;
    }
    const inUse = tx.objectStore('voices').getAll();
    inUse.onsuccess = () => {
      const ids = new Set<string>();
      for (const record of inUse.result as InstalledVoice[]) {
        ids.add(record.id);
        downloaded.put({ ...record, files: byVoice.get(record.id) ?? [] } satisfies DownloadedVoice);
      }
      for (const voice of completeVoices(have, ids)) downloaded.put({ lang: voice.lang, id: voice.id, bytes: voice.files.reduce((s, f) => s + f.size, 0), installedAt: Date.now(), files: refsOf(voice) } satisfies DownloadedVoice);
      d.deleteObjectStore('files');
    };
  };
}

function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(VOICES_DB, VERSION);
    req.onupgradeneeded = (event) => {
      const d = req.result;
      const tx = req.transaction!;
      if (!d.objectStoreNames.contains('voices')) d.createObjectStore('voices', { keyPath: 'lang' });
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs', { keyPath: 'sha256' });
      if (!d.objectStoreNames.contains('downloaded')) d.createObjectStore('downloaded', { keyPath: 'id' });
      if (event.oldVersion === 1 && d.objectStoreNames.contains('files')) migrateFromV1(tx, d);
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

/** The voice a language uses, if any. */
export async function installedVoice(lang: string): Promise<InstalledVoice | undefined> {
  const tx = (await db()).transaction('voices');
  return (await request(tx.objectStore('voices').get(lang))) as InstalledVoice | undefined;
}

/** The voice each language uses. */
export async function installedVoices(): Promise<InstalledVoice[]> {
  const tx = (await db()).transaction('voices');
  return (await request(tx.objectStore('voices').getAll())) as InstalledVoice[];
}

/** Every voice whose files are all stored. */
export async function downloadedVoices(): Promise<DownloadedVoice[]> {
  const tx = (await db()).transaction('downloaded');
  return (await request(tx.objectStore('downloaded').getAll())) as DownloadedVoice[];
}

/** Bytes the downloaded voices take, each shared file counted once. */
export function storageOf(voices: readonly DownloadedVoice[]): number {
  const sizes = new Map<string, number>();
  for (const v of voices) for (const f of v.files) sizes.set(f.sha256, f.size);
  return [...sizes.values()].reduce((a, b) => a + b, 0);
}

export async function writeVoiceBlob(sha256: string, data: Uint8Array): Promise<void> {
  const own = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? (data.buffer as ArrayBuffer) : data.slice().buffer;
  const tx = (await db()).transaction('blobs', 'readwrite');
  tx.objectStore('blobs').put({ sha256, data: own } satisfies StoredBlob);
  await finished(tx);
}

/** Whether a file with this checksum is stored (a resumed download, or a file another voice shares, skips it). */
export async function hasVoiceBlob(sha256: string): Promise<boolean> {
  const tx = (await db()).transaction('blobs');
  return (await request(tx.objectStore('blobs').count(sha256))) > 0;
}

/** A downloaded voice's file. */
export async function readVoiceFile(voiceId: string, role: VoiceFileRole): Promise<Uint8Array | undefined> {
  const tx = (await db()).transaction(['downloaded', 'blobs']);
  const voice = (await request(tx.objectStore('downloaded').get(voiceId))) as DownloadedVoice | undefined;
  const ref = voice?.files.find((f) => f.role === role);
  if (!ref) return undefined;
  const blob = (await request(tx.objectStore('blobs').get(ref.sha256))) as StoredBlob | undefined;
  return blob && new Uint8Array(blob.data);
}

/**
 * Marks a voice downloaded once all its files are stored and, unless `use` is false, makes it its
 * language's voice. Other catalog voices whose files are now all stored count as downloaded too.
 * Files default to the catalog's for the voice.
 */
export async function commitVoice(record: InstalledVoice & { files?: StoredFileRef[] }, options: { use?: boolean } = {}): Promise<void> {
  const files = record.files ?? refsOf(VOICES.find((v) => v.id === record.id) ?? ({ files: [] } as unknown as VoiceInfo));
  const tx = (await db()).transaction(['voices', 'downloaded', 'blobs'], 'readwrite');
  const { files: _files, ...inUse } = { ...record, files };
  tx.objectStore('downloaded').put({ ...inUse, files } satisfies DownloadedVoice);
  if (options.use !== false) tx.objectStore('voices').put(inUse satisfies InstalledVoice);
  const have = new Set(((await request(tx.objectStore('blobs').getAllKeys())) as string[]).concat(files.map((f) => f.sha256)));
  const known = new Set(((await request(tx.objectStore('downloaded').getAllKeys())) as string[]).concat(record.id));
  for (const voice of completeVoices(have, known)) {
    tx.objectStore('downloaded').put({ lang: voice.lang, id: voice.id, bytes: voice.files.reduce((s, f) => s + f.size, 0), installedAt: record.installedAt, files: refsOf(voice) } satisfies DownloadedVoice);
  }
  await finished(tx);
}

/** Switches a language to one of its downloaded voices. False when that voice is not downloaded. */
export async function useVoice(voiceId: string): Promise<boolean> {
  const tx = (await db()).transaction(['voices', 'downloaded'], 'readwrite');
  const voice = (await request(tx.objectStore('downloaded').get(voiceId))) as DownloadedVoice | undefined;
  if (voice) {
    const { files: _files, ...record } = voice;
    tx.objectStore('voices').put(record satisfies InstalledVoice);
  }
  await finished(tx);
  return Boolean(voice);
}

/**
 * Forgets a downloaded voice. Deletes the files no other downloaded voice uses (nor the
 * `keep` checksums: a download running now). When it was its language's voice, the language
 * switches to another downloaded voice of its own, the recommended one first. Returns the
 * language's voice afterwards.
 */
export async function removeVoice(voiceId: string, keep: readonly string[] = []): Promise<InstalledVoice | undefined> {
  const tx = (await db()).transaction(['voices', 'downloaded', 'blobs'], 'readwrite');
  const downloaded = tx.objectStore('downloaded');
  const voices = tx.objectStore('voices');
  const gone = (await request(downloaded.get(voiceId))) as DownloadedVoice | undefined;
  downloaded.delete(voiceId);
  const rest = ((await request(downloaded.getAll())) as DownloadedVoice[]).filter((v) => v.id !== voiceId);
  const lang = gone?.lang ?? VOICES.find((v) => v.id === voiceId)?.lang;
  let current = lang ? ((await request(voices.get(lang))) as InstalledVoice | undefined) : undefined;
  if (lang && (!current || current.id === voiceId)) {
    const order = voicesFor(lang).map((v) => v.id);
    const next = rest.filter((v) => v.lang === lang).sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99))[0];
    if (next) {
      const { files: _files, ...record } = next;
      voices.put(record);
      current = record;
    } else {
      voices.delete(lang);
      current = undefined;
    }
  }
  const used = new Set([...keep, ...rest.flatMap((v) => v.files.map((f) => f.sha256))]);
  const blobs = tx.objectStore('blobs');
  for (const sha of (await request(blobs.getAllKeys())) as string[]) if (!used.has(sha)) blobs.delete(sha);
  await finished(tx);
  return current;
}
