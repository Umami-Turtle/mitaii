/**
 * W59 (MANGA-18): a large model file fetched in parts, so a download stopped half-way (the learner
 * cancelled, the browser closed, the network went) goes on from the last part stored instead of
 * from the start of an 87 MB file. Each part is asked for with an HTTP `Range` and stored as soon as
 * it arrives; once every part is there, they are joined, the whole file is checked against its
 * SHA-256 and handed back; the caller stores it and then deletes the parts (`partKeys`). A server that ignores `Range` (answers 200)
 * sends the whole file at once, which is then checked the same way.
 *
 * The storage is injected (the subtitle reader's database in the extension, a Map in the tests).
 */
import { sha256Hex, type FetchTexts } from '../../tts/download.ts';

/** Bytes per part. */
export const PART_BYTES = 8 * 1024 * 1024;

export interface PartStore {
  has(key: string): Promise<boolean>;
  read(key: string): Promise<Uint8Array | undefined>;
  write(key: string, data: Uint8Array): Promise<void>;
  remove(keys: readonly string[]): Promise<void>;
}

export interface PartFile {
  url: string;
  sha256: string;
  size: number;
}

/** The key a part is stored under. */
export const partKey = (sha256: string, index: number) => `part:${sha256}:${index}`;

/** How many parts a file of `size` bytes has. */
export const partCount = (size: number, part = PART_BYTES) => Math.max(1, Math.ceil(size / part));

/** The keys of a file's parts (to delete them once the whole file is stored). */
export const partKeys = (file: PartFile, part = PART_BYTES) => Array.from({ length: partCount(file.size, part) }, (_, i) => partKey(file.sha256, i));

function fileName(url: string): string {
  return decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
}

async function readAll(res: Response, onBytes: (n: number) => void): Promise<Uint8Array> {
  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    onBytes(bytes.length);
    return bytes;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
    onBytes(value.length);
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/**
 * The file's bytes, checked: parts already stored are counted (through `onBytes`) and not fetched
 * again. A damaged result (wrong size or checksum) deletes the parts, so the next try starts clean.
 */
export async function fetchInParts(file: PartFile, fetchImpl: typeof fetch, store: PartStore, onBytes: (n: number) => void, text: FetchTexts, part = PART_BYTES): Promise<Uint8Array> {
  const n = partCount(file.size, part);
  const keys = partKeys(file, part);
  const checksumError = () => new Error(text.checksum(fileName(file.url)));
  for (let i = 0; i < n; i++) {
    const from = i * part;
    const to = Math.min(file.size, from + part) - 1;
    if (await store.has(keys[i]!)) {
      onBytes(to - from + 1);
      continue;
    }
    let res: Response;
    try {
      res = await fetchImpl(file.url, { credentials: 'omit', headers: { Range: `bytes=${from}-${to}` } });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new Error(text.offline);
    }
    if (res.status === 200) {
      // the server sends the whole file: no parts
      let seen = 0;
      let bytes: Uint8Array;
      try {
        // bytes before `from` were counted already, from the parts stored
        bytes = await readAll(res, (k) => {
          const start = seen;
          seen += k;
          const fresh = seen - Math.max(start, from);
          if (fresh > 0) onBytes(fresh);
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw new Error(text.offline);
      }
      if (bytes.length !== file.size || (await sha256Hex(bytes)) !== file.sha256) {
        await store.remove(keys);
        throw checksumError();
      }
      return bytes;
    }
    if (res.status !== 206) throw new Error(text.http(res.status));
    let bytes: Uint8Array;
    try {
      bytes = await readAll(res, onBytes);
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new Error(text.offline);
    }
    if (bytes.length !== to - from + 1) {
      await store.remove(keys);
      throw checksumError();
    }
    await store.write(keys[i]!, bytes);
  }
  const whole = new Uint8Array(file.size);
  let at = 0;
  for (const key of keys) {
    const p = await store.read(key);
    if (!p || at + p.length > file.size) {
      await store.remove(keys);
      throw checksumError();
    }
    whole.set(p, at);
    at += p.length;
  }
  if (at !== file.size || (await sha256Hex(whole)) !== file.sha256) {
    await store.remove(keys);
    throw checksumError();
  }
  return whole;
}
