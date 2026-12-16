/**
 * A hidden copy of a Media Source Extensions video, fed from the site's own pieces (tee.ts), so it
 * can be decoded ahead of playback (W39). The copy is a `<video>` that is never put in the document:
 * muted, video only, with its own `MediaSource` and one `SourceBuffer` that gets the same operations
 * as the site's, in order (appends, aborts, timestamp offset, append window, type changes).
 *
 * Its memory is kept small: what was read is removed (`trimBefore`), and when the browser says the
 * buffer is full, the oldest part is removed and the piece tried again.
 */
import type { SourceOp, Tee, TeedBuffer, TeedSource } from './tee.ts';

export interface ReplicaStats {
  appended: number;
  bytes: number;
  /** Pieces skipped because they started in the middle of a segment (after a gap in the log). */
  skipped: number;
  errors: number;
  lastError: string;
}

export class Replica {
  readonly video: HTMLVideoElement;
  private readonly mediaSource: MediaSource;
  private sourceBuffer: SourceBuffer | undefined;
  private queue: SourceOp[] = [];
  private working = false;
  private closed = false;
  /** False after an abort or a gap, until a piece that starts a segment comes. */
  private inSync = false;
  private readonly url: string;
  private readonly listener: (op: SourceOp) => void;
  readonly stats: ReplicaStats = { appended: 0, bytes: 0, skipped: 0, errors: 0, lastError: '' };
  /** Seconds before which the buffer may be emptied (what was read). */
  private trimTo = 0;

  constructor(
    private readonly source: TeedSource,
    private readonly buffer: TeedBuffer,
    tee?: Pick<Tee, 'ignore'>,
    doc: Document = document,
  ) {
    const win = doc.defaultView ?? (globalThis as unknown as Window & typeof globalThis);
    this.video = doc.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.preload = 'auto';
    this.mediaSource = new win.MediaSource();
    // The copy's own pieces are not the site's: the hook must not keep them.
    tee?.ignore(this.mediaSource);
    this.url = win.URL.createObjectURL(this.mediaSource);
    this.listener = (op) => {
      this.queue.push(op);
      this.pump();
    };
    this.mediaSource.addEventListener('sourceopen', () => this.open(), { once: true });
    this.video.src = this.url;
  }

  private open(): void {
    if (this.closed) return;
    try {
      this.sourceBuffer = this.mediaSource.addSourceBuffer(this.buffer.firstMime);
      const d = this.source.duration;
      if (Number.isFinite(d) && d > 0) this.mediaSource.duration = d;
    } catch (error) {
      this.fail(error);
      return;
    }
    this.sourceBuffer.addEventListener('updateend', () => {
      this.working = false;
      this.pump();
    });
    this.sourceBuffer.addEventListener('error', () => this.fail(new Error('append error')));
    this.queue.push(...this.buffer.ops);
    this.buffer.listeners.add(this.listener);
    this.pump();
  }

  private fail(error: unknown): void {
    this.stats.errors++;
    this.stats.lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }

  /** Applies queued operations one at a time (a `SourceBuffer` takes one append at a time). */
  private pump(): void {
    const sb = this.sourceBuffer;
    if (!sb || this.working || this.closed) return;
    while (this.queue.length && !sb.updating) {
      const op = this.queue[0]!;
      try {
        if (op.op === 'append') {
          if (op.init) this.inSync = true;
          if (!this.inSync && op.segment) this.inSync = true;
          if (!this.inSync) {
            this.stats.skipped++;
            this.queue.shift();
            continue;
          }
          this.working = true;
          sb.appendBuffer(op.data as Uint8Array<ArrayBuffer>);
          this.queue.shift();
          this.stats.appended++;
          this.stats.bytes += op.data.byteLength;
          return;
        }
        this.queue.shift();
        if (op.op === 'abort') {
          sb.abort();
          this.inSync = false;
        } else if (op.op === 'offset') sb.timestampOffset = op.value;
        else if (op.op === 'window') {
          // The start must stay below the end at every step.
          if (op.start >= sb.appendWindowEnd) {
            sb.appendWindowEnd = op.end;
            sb.appendWindowStart = op.start;
          } else {
            sb.appendWindowStart = op.start;
            sb.appendWindowEnd = op.end;
          }
        } else if (op.op === 'changeType') sb.changeType?.(op.mime);
      } catch (error) {
        this.working = false;
        if (error instanceof DOMException && error.name === 'QuotaExceededError' && this.makeRoom()) return;
        this.queue.shift();
        this.fail(error);
        if (this.mediaSource.readyState !== 'open') {
          this.stop();
          return;
        }
      }
    }
  }

  /** The buffer is full: removes what lies before the playhead (and what was read). */
  private makeRoom(): boolean {
    const sb = this.sourceBuffer;
    if (!sb || sb.updating) return false;
    const before = Math.max(this.trimTo, this.video.currentTime - 1);
    if (!(before > 0) || !sb.buffered.length || sb.buffered.start(0) >= before) return false;
    this.working = true;
    sb.remove(0, before);
    return true;
  }

  /** What was read before `time` can go. */
  trimBefore(time: number): void {
    this.trimTo = Math.max(this.trimTo, time);
    const sb = this.sourceBuffer;
    if (!sb || sb.updating || this.working || this.queue.length || !sb.buffered.length) return;
    if (sb.buffered.start(0) < time - 5) {
      this.working = true;
      try {
        sb.remove(0, time - 2);
      } catch {
        this.working = false;
      }
    }
  }

  /** Buffered stretches of the copy, in seconds. */
  buffered(): { start: number; end: number }[] {
    const b = this.video.buffered;
    const out: { start: number; end: number }[] = [];
    for (let i = 0; i < b.length; i++) out.push({ start: b.start(i), end: b.end(i) });
    return out;
  }

  get alive(): boolean {
    return !this.closed;
  }

  stop(): void {
    if (this.closed) return;
    this.closed = true;
    this.buffer.listeners.delete(this.listener);
    this.queue = [];
    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch {
      // ignore
    }
    try {
      URL.revokeObjectURL(this.url);
    } catch {
      // ignore
    }
  }
}
