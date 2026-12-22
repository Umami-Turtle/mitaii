/**
 * W65 (MANGA-15): reading CBR volumes (RAR 4 and RAR 5, stored, compressed or solid), and CB7 and CBT,
 * with libarchive (BSD-2-Clause) compiled to WebAssembly by libarchive.js (MIT). This file is the
 * decoder's use; it runs in `unrar.worker.ts`, which is started only when such a file is opened, on the
 * manga page only (see `open-rar.ts`).
 *
 * Why not libarchive.js's own worker: it opens the archive again for every picture (in a solid archive
 * that unpacks everything before it each time) or hands back every picture at once, and keeps a second
 * copy of the file while loading. Here the file is copied into the decoder once, in parts, and the
 * pictures are read in the archive's own order, one at a time.
 */
import type { default as LibArchive, LibArchiveModule } from 'libarchive.js/src/webworker/wasm-gen/libarchive.js';

export type RarProblem = 'locked' | 'broken' | 'tooBig' | 'parts';

export class RarError extends Error {
  constructor(
    readonly reason: RarProblem,
    readonly detail?: string,
  ) {
    super(`rar: ${reason}${detail ? `: ${detail}` : ''}`);
  }
}

export interface RarEntry {
  /** Its place in the archive (the order it can be read in without starting over). */
  order: number;
  name: string;
  size: number;
}

/** The decoder can address 2 GB; the file and one picture have to fit in it. */
export const MAX_RAR_BYTES = 1_900_000_000;
/** The file is copied into the decoder this much at a time. */
const PART = 16 * 1024 * 1024;
const FILE_TYPE = 0o100000;

interface Calls {
  open(ptr: number, size: number, passphrase: null, locale: string): number;
  next(archive: number): number;
  data(archive: number, size: number): number;
  skip(archive: number): number;
  close(archive: number): void;
  size(entry: number): number;
  name(entry: number): string | null;
  type(entry: number): number;
  locked(entry: number): number;
  anyLocked(archive: number): number;
  error(archive: number): string | null;
  malloc(size: number): number;
  free(ptr: number): void;
}

/**
 * What the first headers of a RAR file say that libarchive does not: that its files are encrypted (its
 * RAR 5 reader takes the scrambled data for damage) or that it is one part of a split archive.
 */
export async function peekRar(file: Blob): Promise<RarProblem | undefined> {
  const b = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (archiveKind(b) !== 'rar') return undefined;
  // RAR 4: the main header right after the 7-byte mark; flag 1 is a volume, 0x80 encrypted headers.
  if (b[6] === 0) {
    const flags = b[10]! | (b[11]! << 8);
    return flags & 0x80 ? 'locked' : flags & 1 ? 'parts' : undefined;
  }
  let at = 8;
  for (let n = 0; n < 12 && at < file.size; n++) {
    const head = new Uint8Array(await file.slice(at, at + 4096).arrayBuffer());
    let p = 4;
    const vint = () => {
      let value = 0;
      for (let shift = 0; shift < 56 && p < head.length; shift += 7) {
        const byte = head[p++]!;
        value += (byte & 0x7f) * 2 ** shift;
        if (!(byte & 0x80)) break;
      }
      return value;
    };
    const size = vint();
    const end = p + size;
    const type = vint();
    const flags = vint();
    const extra = flags & 1 ? vint() : 0;
    const data = flags & 2 ? vint() : 0;
    if (type === 4) return 'locked';
    if (type === 5 || !size) return undefined;
    if (type === 1 && vint() & 1) return 'parts';
    if (type === 2 && extra && end <= head.length) {
      for (p = end - extra; p < end; ) {
        const length = vint();
        const next = p + length;
        // record 1: file encryption
        if (vint() === 1) return 'locked';
        if (!length) break;
        p = next;
      }
    }
    at += end + data;
  }
  return undefined;
}

/** What an archive really is, by its first bytes: a `.cbr` is often a renamed ZIP, and the other way round. */
export function archiveKind(b: Uint8Array): 'zip' | 'rar' | '7z' | undefined {
  if (b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5)) return 'zip';
  if (b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21 && b[4] === 0x1a && b[5] === 7) return 'rar';
  if (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf) return '7z';
  return undefined;
}

/** What libarchive says when it stops early, sorted into what the learner can do about it. */
export function rarProblem(message: string): RarError {
  if (/encrypt|passphrase|password/i.test(message)) return new RarError('locked');
  if (/multi-?volume|split/i.test(message)) return new RarError('parts');
  return new RarError('broken', message);
}

export class RarFile {
  private archive = 0;
  /** The entry the decoder reads next. */
  private at = 0;

  private constructor(
    private readonly module: LibArchiveModule,
    private readonly calls: Calls,
    private readonly ptr: number,
    private readonly length: number,
    readonly entries: RarEntry[],
  ) {}

  /** Copies the file into the decoder and lists what is in it. */
  static async open(file: Blob, create: typeof LibArchive, wasm?: string): Promise<RarFile> {
    if (file.size > MAX_RAR_BYTES) throw new RarError('tooBig');
    const known = await peekRar(file);
    if (known) throw new RarError(known);
    const module = await create({ ...(wasm && { locateFile: () => wasm }), print: () => {}, printErr: () => {} });
    const calls: Calls = {
      open: module.cwrap('archive_open', 'number', ['number', 'number', 'string', 'string']) as Calls['open'],
      next: module.cwrap('get_next_entry', 'number', ['number']) as Calls['next'],
      data: module.cwrap('get_filedata', 'number', ['number', 'number']) as Calls['data'],
      skip: module.cwrap('archive_read_data_skip', 'number', ['number']) as Calls['skip'],
      close: module.cwrap('archive_close', null, ['number']) as Calls['close'],
      size: module.cwrap('archive_entry_size', 'number', ['number']) as Calls['size'],
      name: module.cwrap('archive_entry_pathname', 'string', ['number']) as Calls['name'],
      type: module.cwrap('archive_entry_filetype', 'number', ['number']) as Calls['type'],
      locked: module.cwrap('archive_entry_is_encrypted', 'number', ['number']) as Calls['locked'],
      anyLocked: module.cwrap('archive_read_has_encrypted_entries', 'number', ['number']) as Calls['anyLocked'],
      error: module.cwrap('archive_error_string', 'string', ['number']) as Calls['error'],
      malloc: module.cwrap('malloc', 'number', ['number']) as Calls['malloc'],
      free: module.cwrap('free', null, ['number']) as Calls['free'],
    };
    const ptr = calls.malloc(file.size) >>> 0;
    if (!ptr) throw new RarError('tooBig');
    for (let i = 0; i < file.size; i += PART) module.HEAPU8.set(new Uint8Array(await file.slice(i, i + PART).arrayBuffer()), ptr + i);
    const entries: RarEntry[] = [];
    const rar = new RarFile(module, calls, ptr, file.size, entries);
    rar.restart();
    for (let order = 0; ; order++) {
      const entry = rar.next();
      if (!entry) break;
      if (calls.locked(entry)) throw new RarError('locked');
      const name = (calls.name(entry) ?? '').replace(/\\/g, '/').replace(/^\.?\/+/, '');
      if ((calls.type(entry) & 0o170000) === FILE_TYPE && name) entries.push({ order, name, size: calls.size(entry) });
    }
    rar.restart();
    return rar;
  }

  /**
   * One entry's contents. Entries asked for in the archive's order are read in one pass; one before
   * the last read starts over from the beginning.
   */
  read(order: number): Uint8Array<ArrayBuffer> {
    if (order < this.at) this.restart();
    for (;;) {
      const here = this.at;
      const entry = this.next();
      if (!entry) throw new RarError('broken', 'the file ends early');
      // (the data of entries passed over is skipped by the next header read)
      if (here < order) continue;
      const size = this.calls.size(entry);
      if (!size) return new Uint8Array(0);
      const data = this.calls.data(this.archive, size);
      // get_filedata answers a negative number (libarchive's own error) when it could not read
      if (data <= 0 && data > -4096) throw rarProblem(this.calls.error(this.archive) ?? 'the picture could not be unpacked');
      const start = data >>> 0;
      const out = this.module.HEAPU8.slice(start, start + size) as Uint8Array<ArrayBuffer>;
      this.calls.free(data);
      return out;
    }
  }

  close(): void {
    if (this.archive) this.calls.close(this.archive);
    this.archive = 0;
    this.calls.free(this.ptr);
  }

  private restart(): void {
    if (this.archive) this.calls.close(this.archive);
    this.archive = this.calls.open(this.ptr, this.length, null, 'en_US.UTF-8');
    this.at = 0;
    if (!this.archive) throw new RarError('broken');
  }

  /** The next entry's header, 0 at the end. */
  private next(): number {
    const entry = this.calls.next(this.archive);
    if (entry) this.at++;
    else {
      const error = this.calls.error(this.archive);
      if (this.calls.anyLocked(this.archive) > 0) throw new RarError('locked');
      if (error) throw rarProblem(error);
    }
    return entry;
  }
}
