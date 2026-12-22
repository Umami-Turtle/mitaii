/**
 * Reading a zip (CBZ, EPUB) one entry at a time straight from the file, without loading it whole: the
 * central directory at the end lists every entry, then each picture is cut out of the file where it lies.
 * A stored picture (the usual case in a CBZ) is a slice of the file, never copied into memory; a
 * deflated one is inflated on its own with fflate. A 150 MB volume never sits in memory at once, its
 * page order is known before the first page is written, and the import can stop between any two pages.
 */
import { inflateSync } from 'fflate';

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflated; others are not read. */
  method: number;
  compressedSize: number;
  size: number;
  /** Offset of the entry's local header in the file. */
  offset: number;
  encrypted: boolean;
}

export class ZipError extends Error {
  constructor(readonly reason: 'notZip' | 'unsupported' | 'tooBig' | 'locked') {
    super(`zip: ${reason}`);
  }
}

const u16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u32 = (b: Uint8Array, i: number) => (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0;
const u64 = (b: Uint8Array, i: number) => u32(b, i) + u32(b, i + 4) * 2 ** 32;

async function bytes(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

const utf8 = new TextDecoder('utf-8');
const cp437 = (b: Uint8Array) => String.fromCharCode(...b);

/** The entries listed in a zip's central directory, in the order stored. */
export async function readZipDirectory(file: Blob): Promise<ZipEntry[]> {
  const tailSize = Math.min(file.size, 65_557);
  const tail = await bytes(file, file.size - tailSize, file.size);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('notZip');
  let count = u16(tail, eocd + 10);
  let dirSize = u32(tail, eocd + 12);
  let dirOffset = u32(tail, eocd + 16);
  // ZIP64: the real values are in the ZIP64 end record, found through its locator just before.
  if (dirOffset === 0xffffffff || count === 0xffff) {
    const loc = eocd - 20;
    if (loc >= 0 && u32(tail, loc) === 0x07064b50) {
      const recOffset = u64(tail, loc + 8);
      const rec = await bytes(file, recOffset, recOffset + 56);
      if (u32(rec, 0) === 0x06064b50) {
        count = u64(rec, 32);
        dirSize = u64(rec, 40);
        dirOffset = u64(rec, 48);
      }
    }
  }
  if (dirOffset + dirSize > file.size) throw new ZipError('notZip');
  const dir = await bytes(file, dirOffset, dirOffset + dirSize);
  const out: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= dir.length; n++) {
    if (u32(dir, p) !== 0x02014b50) throw new ZipError('notZip');
    const flags = u16(dir, p + 8);
    const method = u16(dir, p + 10);
    let compressedSize = u32(dir, p + 20);
    let size = u32(dir, p + 24);
    const nameLength = u16(dir, p + 28);
    const extraLength = u16(dir, p + 30);
    const commentLength = u16(dir, p + 32);
    let offset = u32(dir, p + 42);
    const rawName = dir.subarray(p + 46, p + 46 + nameLength);
    const name = flags & 0x800 ? utf8.decode(rawName) : /[\x80-\xff]/.test(cp437(rawName)) ? utf8.decode(rawName) : cp437(rawName);
    // ZIP64 sizes and offset in the extra field.
    let e = p + 46 + nameLength;
    const extraEnd = e + extraLength;
    while (e + 4 <= extraEnd) {
      const id = u16(dir, e);
      const len = u16(dir, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) (size = u64(dir, q)), (q += 8);
        if (compressedSize === 0xffffffff) (compressedSize = u64(dir, q)), (q += 8);
        if (offset === 0xffffffff) offset = u64(dir, q);
      }
      e += 4 + len;
    }
    out.push({ name: name.replace(/\\/g, '/'), method, compressedSize, size, offset, encrypted: Boolean(flags & 1) });
    p = extraEnd + commentLength;
  }
  return out;
}

/** An entry's contents. A stored entry comes back as a slice of the file (no copy). */
export async function readZipEntry(file: Blob, entry: ZipEntry, type = ''): Promise<Blob> {
  if (entry.encrypted) throw new ZipError('locked');
  if (entry.method !== 0 && entry.method !== 8) throw new ZipError('unsupported');
  const head = await bytes(file, entry.offset, entry.offset + 30);
  if (u32(head, 0) !== 0x04034b50) throw new ZipError('notZip');
  const start = entry.offset + 30 + u16(head, 26) + u16(head, 28);
  const end = start + entry.compressedSize;
  if (end > file.size) throw new ZipError('notZip');
  if (entry.method === 0) return file.slice(start, end, type);
  const out = inflateSync(await bytes(file, start, end), { out: new Uint8Array(entry.size) });
  return new Blob([out as Uint8Array<ArrayBuffer>], { type });
}

/** An entry's text (UTF-8). */
export async function readZipText(file: Blob, entry: ZipEntry): Promise<string> {
  return (await readZipEntry(file, entry)).text();
}
