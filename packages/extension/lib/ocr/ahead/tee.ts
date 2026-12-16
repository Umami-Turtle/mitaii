/**
 * Reading ahead on Media Source Extensions sites (YouTube, Bilibili), page-world half (W39, SUB-44).
 *
 * Such sites feed their `<video>` themselves: they fetch pieces of the stream and hand them to a
 * `SourceBuffer` with `appendBuffer`, from the page's own world. A copy of those pieces is all it
 * takes to decode the video a second time, ahead of playback, in a hidden video (replica.ts): the
 * browser's own demuxer and decoder do the rest, for every container and codec the site uses.
 *
 * This hook wraps `MediaSource.prototype.addSourceBuffer`, `URL.createObjectURL` and the
 * `SourceBuffer` calls that change what the buffer's parser sees (`appendBuffer`, `abort`,
 * `changeType`, `timestampOffset`, the append window) and keeps, per video `SourceBuffer`, the
 * operations in order: its log. Audio buffers are left alone.
 *
 * Memory: the log keeps the newest pieces up to a byte limit (`keepBytes`), always starting at the
 * last initialisation segment and at the start of a media segment, so it can be replayed. Until the
 * extension says whether reading ahead is wanted, the limit is small; "no" (`setKeepBytes(0)`) keeps
 * only the initialisation segments. Protected video (an element with media keys set) is never copied:
 * its frames are black to the page anyway.
 *
 * Installed at document start from the page-world content scripts; it must run before the site
 * creates its `MediaSource`.
 */

export type SourceOp =
  | { op: 'append'; data: Uint8Array; init: boolean; segment: boolean }
  | { op: 'abort' }
  | { op: 'offset'; value: number }
  | { op: 'changeType'; mime: string }
  | { op: 'window'; start: number; end: number };

export interface TeedBuffer {
  /** The type the site asked for (`video/webm; codecs="vp9"`), changed by `changeType`. */
  mime: string;
  /** The type the buffer was created with: a replica starts with it. */
  firstMime: string;
  ops: SourceOp[];
  bytes: number;
  /** Bytes the site appended, kept or not. */
  seen: number;
  listeners: Set<(op: SourceOp) => void>;
  /** The stream is encrypted (protected video): nothing of it is kept. */
  encrypted: boolean;
}

export interface TeedSource {
  mediaSource: MediaSource;
  urls: Set<string>;
  video: TeedBuffer[];
  /** Duration the site set (NaN until it did). */
  duration: number;
}

export interface Tee {
  /** The media source behind a `<video>`'s `src` (a `blob:` address), when the site made it here. */
  sourceFor(url: string): TeedSource | undefined;
  /** Keeps up to this many bytes of each video buffer's newest pieces; 0 keeps only the starts. */
  setKeepBytes(bytes: number): void;
  readonly keepBytes: number;
  /** Called when the site adds a video buffer (a new video starts). */
  onVideoBuffer?: () => void;
  /** A media source of our own (a replica): its buffers are not kept. */
  ignore(mediaSource: MediaSource): void;
  /** Puts the page's own functions back (tests). */
  uninstall(): void;
}

/** Bytes kept per video buffer before the extension has said whether it reads ahead. */
export const EARLY_KEEP = 24 * 1024 * 1024;
/** Bytes kept per video buffer while reading ahead (about 3–6 minutes of 1080p). */
export const AHEAD_KEEP = 96 * 1024 * 1024;

const u32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);

/** True when the bytes start an initialisation segment: WebM's EBML header or MP4's `ftyp`/`moov`. */
export function startsInit(b: Uint8Array): boolean {
  if (b.length >= 4 && u32(b, 0) === 0x1a45dfa3) return true;
  if (b.length >= 8) {
    const box = fourcc(b, 4);
    return box === 'ftyp' || box === 'moov';
  }
  return false;
}

/**
 * True when the bytes start a media segment: a WebM `Cluster` (or the `Segment` that holds one), or
 * an MP4 `styp`, `sidx`, `moof`, `emsg` or `prft` box. A piece that starts mid-segment is false.
 */
export function startsSegment(b: Uint8Array): boolean {
  if (startsInit(b)) return true;
  if (b.length >= 4) {
    const id = u32(b, 0);
    if (id === 0x1f43b675 || id === 0x18538067) return true;
  }
  if (b.length >= 8) return ['styp', 'sidx', 'moof', 'emsg', 'prft'].includes(fourcc(b, 4));
  return false;
}

/** True when an initialisation segment says its video is encrypted (MP4 `encv`/`pssh`/`tenc`, WebM `ContentEncKeyID`). */
export function encryptedInit(b: Uint8Array): boolean {
  const n = Math.min(b.length, 1 << 20);
  for (let i = 0; i + 3 < n; i++) {
    const c = b[i]!;
    if (c === 0x47 && b[i + 1] === 0xe2 && b[i + 2] === 0x90) return true;
    if (c !== 0x65 && c !== 0x70 && c !== 0x74) continue;
    const s = String.fromCharCode(c, b[i + 1]!, b[i + 2]!, b[i + 3]!);
    if (s === 'encv' || s === 'pssh' || s === 'tenc') return true;
  }
  return false;
}

/**
 * Drops the oldest pieces until the log fits `limit` bytes, keeping it replayable: it starts with the
 * buffer settings then in force, the last initialisation segment, and pieces from a media segment's
 * start on. `limit` 0 keeps only the settings and the initialisation segment. Pure.
 */
export function trimLog(ops: readonly SourceOp[], limit: number): { ops: SourceOp[]; bytes: number } {
  const size = (o: SourceOp) => (o.op === 'append' ? o.data.byteLength : 0);
  let lastInit = -1;
  for (let i = ops.length - 1; i >= 0 && lastInit < 0; i--) {
    const o = ops[i]!;
    if (o.op === 'append' && o.init) lastInit = i;
  }
  if (lastInit < 0) return { ops: [...ops], bytes: ops.reduce((s, o) => s + size(o), 0) };
  const settings = new Map<SourceOp['op'], SourceOp>();
  const remember = (o: SourceOp) => {
    if (o.op === 'offset' || o.op === 'window' || o.op === 'changeType') settings.set(o.op, o);
  };
  ops.slice(0, lastInit).forEach(remember);
  const init = ops[lastInit]!;
  let rest = ops.slice(lastInit + 1);
  if (limit <= 0) {
    rest.forEach(remember);
    return { ops: [...settings.values(), init], bytes: size(init) };
  }
  let bytes = size(init) + rest.reduce((s, o) => s + size(o), 0);
  while (bytes > limit) {
    // Cut at the next media segment start after the first piece, so what is left still parses.
    const cut = rest.findIndex((o, i) => i > 0 && o.op === 'append' && o.segment);
    if (cut < 0) break;
    for (const o of rest.slice(0, cut)) {
      remember(o);
      bytes -= size(o);
    }
    rest = rest.slice(cut);
  }
  return { ops: [...settings.values(), init, ...rest], bytes };
}

interface Native {
  addSourceBuffer: MediaSource['addSourceBuffer'];
  createObjectURL: typeof URL.createObjectURL;
  revokeObjectURL: typeof URL.revokeObjectURL;
  appendBuffer: SourceBuffer['appendBuffer'];
  abort: SourceBuffer['abort'];
  changeType?: SourceBuffer['changeType'];
  offset?: PropertyDescriptor;
  windowStart?: PropertyDescriptor;
  windowEnd?: PropertyDescriptor;
  duration?: PropertyDescriptor;
}

type Win = Window & typeof globalThis;

const TEE = Symbol.for('mitaii.ahead.tee');

/** Installs the hook once per page; a second call returns the first. */
export function installTee(win: Win = window, keepBytes = EARLY_KEEP): Tee | undefined {
  const holder = win as unknown as Record<symbol, Tee | undefined>;
  if (holder[TEE]) return holder[TEE];
  const MS = win.MediaSource;
  const SB = win.SourceBuffer;
  if (!MS || !SB) return undefined;
  const sources = new WeakMap<MediaSource, TeedSource>();
  const byUrl = new Map<string, TeedSource>();
  const buffers = new WeakMap<SourceBuffer, TeedBuffer>();
  const all = new Set<WeakRef<TeedBuffer>>();
  const ignored = new WeakSet<MediaSource>();
  let keep = keepBytes;
  const native: Native = {
    addSourceBuffer: MS.prototype.addSourceBuffer,
    createObjectURL: win.URL.createObjectURL,
    revokeObjectURL: win.URL.revokeObjectURL,
    appendBuffer: SB.prototype.appendBuffer,
    abort: SB.prototype.abort,
    changeType: SB.prototype.changeType,
    offset: Object.getOwnPropertyDescriptor(SB.prototype, 'timestampOffset'),
    windowStart: Object.getOwnPropertyDescriptor(SB.prototype, 'appendWindowStart'),
    windowEnd: Object.getOwnPropertyDescriptor(SB.prototype, 'appendWindowEnd'),
    duration: Object.getOwnPropertyDescriptor(MS.prototype, 'duration'),
  };

  function sourceOf(ms: MediaSource): TeedSource {
    let s = sources.get(ms);
    if (!s) {
      s = { mediaSource: ms, urls: new Set(), video: [], duration: NaN };
      sources.set(ms, s);
    }
    return s;
  }

  function record(t: TeedBuffer, op: SourceOp): void {
    t.ops.push(op);
    if (op.op === 'append') {
      t.bytes += op.data.byteLength;
      t.seen += op.data.byteLength;
    }
    if ((keep > 0 && t.bytes > keep) || (keep <= 0 && t.ops.length > 64)) {
      const trimmed = trimLog(t.ops, keep);
      t.ops = trimmed.ops;
      t.bytes = trimmed.bytes;
    }
    for (const listen of t.listeners) {
      try {
        listen(op);
      } catch {
        // A listener's trouble is not the site's.
      }
    }
  }

  function teed(sb: SourceBuffer): TeedBuffer | undefined {
    return buffers.get(sb);
  }

  MS.prototype.addSourceBuffer = function (this: MediaSource, type: string) {
    const sb = native.addSourceBuffer.call(this, type);
    try {
      if (!ignored.has(this) && /^video\//i.test(type.trim())) {
        const t: TeedBuffer = { mime: type, firstMime: type, ops: [], bytes: 0, seen: 0, listeners: new Set(), encrypted: false };
        buffers.set(sb, t);
        sourceOf(this).video.push(t);
        all.add(new WeakRef(t));
        tee.onVideoBuffer?.();
      }
    } catch {
      // Never stand in the site's way.
    }
    return sb;
  };

  if (native.duration?.set) {
    const d = native.duration;
    Object.defineProperty(MS.prototype, 'duration', {
      configurable: true,
      enumerable: d.enumerable ?? true,
      get: d.get,
      set(this: MediaSource, value: number) {
        d.set!.call(this, value);
        try {
          sourceOf(this).duration = value;
        } catch {
          // ignore
        }
      },
    });
  }

  win.URL.createObjectURL = function (obj: Blob | MediaSource) {
    const url = native.createObjectURL.call(win.URL, obj);
    try {
      if (obj instanceof MS) {
        const s = sourceOf(obj);
        s.urls.add(url);
        byUrl.set(url, s);
      }
    } catch {
      // ignore
    }
    return url;
  } as typeof URL.createObjectURL;

  win.URL.revokeObjectURL = function (url: string) {
    // The element keeps its source after the address is revoked: keep the mapping while it plays.
    return native.revokeObjectURL.call(win.URL, url);
  };

  SB.prototype.appendBuffer = function (this: SourceBuffer, data: BufferSource) {
    const t = teed(this);
    if (t) {
      try {
        const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        const init = startsInit(view);
        if (init && encryptedInit(view)) {
          t.encrypted = true;
          t.ops = [];
          t.bytes = 0;
        }
        // Keep the copy only when it can be kept: starts are always kept. Protected video never.
        if (!t.encrypted && (keep > 0 || init)) record(t, { op: 'append', data: view.slice(), init, segment: init || startsSegment(view) });
        else t.seen += view.byteLength;
      } catch {
        // ignore
      }
    }
    return native.appendBuffer.call(this, data);
  };

  SB.prototype.abort = function (this: SourceBuffer) {
    const t = teed(this);
    if (t) record(t, { op: 'abort' });
    return native.abort.call(this);
  };

  if (native.changeType) {
    const change = native.changeType;
    SB.prototype.changeType = function (this: SourceBuffer, type: string) {
      const t = teed(this);
      if (t) {
        t.mime = type;
        record(t, { op: 'changeType', mime: type });
      }
      return change.call(this, type);
    };
  }

  const wrapSetter = (name: 'timestampOffset' | 'appendWindowStart' | 'appendWindowEnd', d: PropertyDescriptor | undefined, op: (sb: SourceBuffer) => SourceOp) => {
    if (!d?.set) return;
    Object.defineProperty(SB.prototype, name, {
      configurable: true,
      enumerable: d.enumerable ?? true,
      get: d.get,
      set(this: SourceBuffer, value: number) {
        d.set!.call(this, value);
        const t = teed(this);
        if (t) record(t, op(this));
      },
    });
  };
  wrapSetter('timestampOffset', native.offset, (sb) => ({ op: 'offset', value: sb.timestampOffset }));
  wrapSetter('appendWindowStart', native.windowStart, (sb) => ({ op: 'window', start: sb.appendWindowStart, end: sb.appendWindowEnd }));
  wrapSetter('appendWindowEnd', native.windowEnd, (sb) => ({ op: 'window', start: sb.appendWindowStart, end: sb.appendWindowEnd }));

  const tee: Tee = {
    sourceFor: (url) => byUrl.get(url),
    ignore: (ms) => void ignored.add(ms),
    setKeepBytes(bytes) {
      keep = bytes;
      for (const ref of all) {
        const t = ref.deref();
        if (!t) {
          all.delete(ref);
          continue;
        }
        const trimmed = trimLog(t.ops, keep);
        t.ops = trimmed.ops;
        t.bytes = trimmed.bytes;
      }
    },
    get keepBytes() {
      return keep;
    },
    uninstall() {
      MS.prototype.addSourceBuffer = native.addSourceBuffer;
      win.URL.createObjectURL = native.createObjectURL;
      win.URL.revokeObjectURL = native.revokeObjectURL;
      SB.prototype.appendBuffer = native.appendBuffer;
      SB.prototype.abort = native.abort;
      if (native.changeType) SB.prototype.changeType = native.changeType;
      if (native.offset) Object.defineProperty(SB.prototype, 'timestampOffset', native.offset);
      if (native.windowStart) Object.defineProperty(SB.prototype, 'appendWindowStart', native.windowStart);
      if (native.windowEnd) Object.defineProperty(SB.prototype, 'appendWindowEnd', native.windowEnd);
      if (native.duration) Object.defineProperty(MS.prototype, 'duration', native.duration);
      holder[TEE] = undefined;
    },
  };
  holder[TEE] = tee;
  return tee;
}
