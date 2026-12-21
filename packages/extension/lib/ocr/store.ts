/**
 * What the subtitle reader keeps, in a database of its own (`mitaii-ocr`), readable from every
 * extension context: the background (status, downloads, cues) and the page the recogniser runs in
 * (Chromium's offscreen document, Firefox's background frame).
 *
 * - `blobs`: each model file once, keyed by its SHA-256, written only after its checksum matched
 *   (the voices' scheme, lib/tts/store.ts).
 * - `models`: one record per model set whose files are all stored. Written last, so a half-finished
 *   download is never used; its blobs stay for the download to resume.
 * - `videos`: per video (the session's title key) and language, the cues read so far, the stretches
 *   of the video already read and the band found, so seeking back or watching again reads nothing new.
 */
import type { OcrFileRole, OcrModelSet } from './catalog.ts';
import type { OcrCue, Rect } from './types.ts';

export const OCR_DB = 'mitaii-ocr';
const VERSION = 1;

export interface StoredModelFile {
  role: OcrFileRole;
  sha256: string;
  size: number;
}

export interface StoredModel {
  id: string;
  bytes: number;
  installedAt: number;
  files: StoredModelFile[];
}

/** A stretch of the video that was read, in seconds. */
export interface Span {
  start: number;
  end: number;
}

/** What was read from one video. */
export interface VideoReading {
  /** `<title key>|<language>`. */
  key: string;
  cues: OcrCue[];
  covered: Span[];
  /** The band found, as shares of the frame (x, y, width, height in 0–1), for the next time. */
  band?: Rect;
  savedAt: number;
}

/** How many videos' readings are kept; the oldest are dropped first. */
export const MAX_VIDEOS = 300;

let opening: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(OCR_DB, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs', { keyPath: 'sha256' });
      if (!d.objectStoreNames.contains('models')) d.createObjectStore('models', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('videos')) d.createObjectStore('videos', { keyPath: 'key' }).createIndex('savedAt', 'savedAt');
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
export function closeOcrStore(): void {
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

// ---------------------------------------------------------------- model files

export async function hasOcrBlob(sha256: string): Promise<boolean> {
  const tx = (await db()).transaction('blobs');
  return (await request(tx.objectStore('blobs').count(sha256))) > 0;
}

export async function writeOcrBlob(sha256: string, data: Uint8Array): Promise<void> {
  const own = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? (data.buffer as ArrayBuffer) : data.slice().buffer;
  const tx = (await db()).transaction('blobs', 'readwrite');
  tx.objectStore('blobs').put({ sha256, data: own });
  await finished(tx);
}

/** W59: a stored blob by its key (a model file's SHA-256, or a part of one being downloaded). */
export async function readOcrBlob(key: string): Promise<Uint8Array | undefined> {
  const tx = (await db()).transaction('blobs');
  const blob = (await request(tx.objectStore('blobs').get(key))) as { data: ArrayBuffer } | undefined;
  return blob && new Uint8Array(blob.data);
}

/** W59: forgets stored blobs (the parts of a file once it is whole). */
export async function deleteOcrBlobs(keys: readonly string[]): Promise<void> {
  if (!keys.length) return;
  const tx = (await db()).transaction('blobs', 'readwrite');
  for (const key of keys) tx.objectStore('blobs').delete(key);
  await finished(tx);
}

/** Marks a model set usable once all its files are stored. */
export async function commitOcrModel(set: OcrModelSet, installedAt = Date.now()): Promise<void> {
  const files = set.files.map((f) => ({ role: f.role, sha256: f.sha256, size: f.size }));
  const tx = (await db()).transaction('models', 'readwrite');
  tx.objectStore('models').put({ id: set.id, bytes: files.reduce((s, f) => s + f.size, 0), installedAt, files } satisfies StoredModel);
  await finished(tx);
}

export async function storedOcrModels(): Promise<StoredModel[]> {
  const tx = (await db()).transaction('models');
  return (await request(tx.objectStore('models').getAll())) as StoredModel[];
}

/** A stored model's file, or undefined when the model is not downloaded. */
export async function readOcrFile(modelId: string, role: OcrFileRole): Promise<Uint8Array | undefined> {
  const tx = (await db()).transaction(['models', 'blobs']);
  const model = (await request(tx.objectStore('models').get(modelId))) as StoredModel | undefined;
  const ref = model?.files.find((f) => f.role === role);
  if (!ref) return undefined;
  const blob = (await request(tx.objectStore('blobs').get(ref.sha256))) as { data: ArrayBuffer } | undefined;
  return blob && new Uint8Array(blob.data);
}

/** Forgets a model set and every file no other stored set (nor `keep`: a download running now) uses. */
export async function removeOcrModel(modelId: string, keep: readonly string[] = []): Promise<void> {
  const tx = (await db()).transaction(['models', 'blobs'], 'readwrite');
  const models = tx.objectStore('models');
  models.delete(modelId);
  const rest = ((await request(models.getAll())) as StoredModel[]).filter((m) => m.id !== modelId);
  const used = new Set([...keep, ...rest.flatMap((m) => m.files.map((f) => f.sha256))]);
  const blobs = tx.objectStore('blobs');
  for (const sha of (await request(blobs.getAllKeys())) as string[]) if (!used.has(sha)) blobs.delete(sha);
  await finished(tx);
}

// ---------------------------------------------------------------- what was read

export async function loadReading(key: string): Promise<VideoReading | undefined> {
  const tx = (await db()).transaction('videos');
  return (await request(tx.objectStore('videos').get(key))) as VideoReading | undefined;
}

/** Saves a video's reading and drops the oldest ones beyond `max`. */
export async function saveReading(reading: Omit<VideoReading, 'savedAt'>, max = MAX_VIDEOS, now = Date.now()): Promise<void> {
  const tx = (await db()).transaction('videos', 'readwrite');
  const videos = tx.objectStore('videos');
  videos.put({ ...reading, savedAt: now } satisfies VideoReading);
  const count = await request(videos.count());
  if (count > max) {
    let extra = count - max;
    const cursor = videos.index('savedAt').openCursor();
    await new Promise<void>((resolve, reject) => {
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c || extra <= 0) return resolve();
        if ((c.value as VideoReading).key !== reading.key) {
          c.delete();
          extra--;
        }
        c.continue();
      };
      cursor.onerror = () => reject(cursor.error);
    });
  }
  await finished(tx);
}

/** Forgets every video's reading (Settings → Remove keeps them otherwise: they are only text). */
export async function clearReadings(): Promise<void> {
  const tx = (await db()).transaction('videos', 'readwrite');
  tx.objectStore('videos').clear();
  await finished(tx);
}
