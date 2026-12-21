/**
 * How the manga page talks to the worker that reads pages (MANGA-02): the page never freezes, since
 * the models run in a Web Worker on the manga page; one page is read at a time; a read can be
 * cancelled; the worker is closed after a minute without reads, which gives its WebAssembly memory
 * back (about 0.3 GB with the models loaded).
 *
 * Both ends are plain classes over a message port, so the tests drive them with a fake session and
 * a fake port (protocol.test.ts). `worker.ts` is the worker's entry; `index.ts` the page's side.
 */
import type { MangaPageText } from '../../manga/types.ts';
import type { RgbaImage } from '../types.ts';
import type { MangaReadOptions } from './reader.ts';

export type MangaWorkerRequest =
  | { type: 'read'; id: number; modelId: string; image: ImageBitmap | Blob | RgbaImage; lang: string; sideText?: boolean; leftToRight?: boolean; mocrId?: string; document?: boolean }
  | { type: 'cancel'; id: number };

export type MangaWorkerReply =
  | { id: number; page: MangaPageText; ms: number }
  | { id: number; error: string; name?: string };

/** What the worker needs of a page reader (MangaPageReader; a fake in the tests). */
export interface PageReaderLike {
  read(page: RgbaImage, options: MangaReadOptions): Promise<MangaPageText>;
  release?(): Promise<void>;
}

export interface MangaWorkerDeps {
  /**
   * Loads the models of a set from the store and builds a reader (throws `NotInstalled` when they are
   * missing); W59: with manga-ocr (`mocrId`) reading Japanese blocks when given.
   */
  load(modelId: string, mocrId?: string): Promise<PageReaderLike>;
  /** A picture to pixels. */
  decode(image: ImageBitmap | Blob | RgbaImage): Promise<RgbaImage>;
}

/** The models are not downloaded: the page should offer the download. */
export class MangaNotInstalledError extends Error {
  override name = 'NotInstalled';
}

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError';

/** The worker's side: reads one page at a time, keeps the loaded reader, honours cancels. */
export class MangaWorkerHost {
  /** The loaded reader, by `modelId` and manga-ocr's id (`ppocr-v6-small|manga-ocr-int8`). */
  private reader: { modelId: string; reader: Promise<PageReaderLike> } | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly running = new Map<number, AbortController>();

  constructor(
    private readonly deps: MangaWorkerDeps,
    private readonly post: (reply: MangaWorkerReply) => void,
  ) {}

  handle(message: MangaWorkerRequest): void {
    if (message.type === 'cancel') {
      this.running.get(message.id)?.abort();
      return;
    }
    const controller = new AbortController();
    this.running.set(message.id, controller);
    const work = this.queue.then(async () => {
      const t0 = performance.now();
      try {
        if (controller.signal.aborted) throw new DOMException('cancelled', 'AbortError');
        const reader = await this.readerFor(message.modelId, message.mocrId);
        const image = await this.deps.decode(message.image);
        const page = await reader.read(image, { lang: message.lang, signal: controller.signal, sideText: message.sideText, leftToRight: message.leftToRight, document: message.document });
        this.post({ id: message.id, page, ms: Math.round(performance.now() - t0) });
      } catch (error) {
        this.post({ id: message.id, error: error instanceof Error ? error.message : String(error), name: isAbort(error) ? 'AbortError' : error instanceof Error ? error.name : undefined });
      } finally {
        this.running.delete(message.id);
      }
    });
    this.queue = work.catch(() => {});
  }

  private readerFor(modelId: string, mocrId?: string): Promise<PageReaderLike> {
    const key = mocrId ? `${modelId}|${mocrId}` : modelId;
    if (this.reader?.modelId !== key) {
      const old = this.reader;
      void old?.reader.then((r) => r.release?.()).catch(() => {});
      const reader = mocrId ? this.deps.load(modelId, mocrId) : this.deps.load(modelId);
      this.reader = { modelId: key, reader };
      // a failed load (not installed yet) is tried again on the next read
      reader.catch(() => {
        if (this.reader?.reader === reader) this.reader = undefined;
      });
    }
    return this.reader.reader;
  }
}

/** What the page's side needs of a worker. */
export interface WorkerPort {
  postMessage(message: MangaWorkerRequest, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<MangaWorkerReply>) => void): void;
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  terminate(): void;
}

export interface MangaClientOptions {
  /** Close the worker after this long without reads (ms). */
  idleMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

interface Pending {
  resolve: (page: MangaPageText) => void;
  reject: (error: Error) => void;
}

/** The page's side: starts the worker on the first read, sends reads, and closes it when idle. */
export class MangaWorkerClient {
  private port: WorkerPort | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private timer: unknown;
  private readonly idleMs: number;

  constructor(
    private readonly spawn: () => WorkerPort,
    private readonly options: MangaClientOptions = {},
  ) {
    this.idleMs = options.idleMs ?? 60_000;
  }

  /** Whether the worker is running now. */
  get open(): boolean {
    return this.port !== undefined;
  }

  read(image: ImageBitmap | Blob | RgbaImage, request: { modelId: string; lang: string; signal?: AbortSignal; sideText?: boolean; leftToRight?: boolean; mocrId?: string; document?: boolean }): Promise<MangaPageText> {
    const { signal } = request;
    if (signal?.aborted) return Promise.reject(abortError(signal));
    this.stopTimer();
    const port = this.ensure();
    const id = this.nextId++;
    return new Promise<MangaPageText>((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.delete(id)) return;
        port.postMessage({ type: 'cancel', id });
        reject(abortError(signal!));
        this.idleLater();
      };
      this.pending.set(id, {
        resolve: (page) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(page);
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      // an ImageBitmap is handed over, not copied
      const transfer = typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap ? [image] : [];
      port.postMessage(
        {
          type: 'read',
          id,
          modelId: request.modelId,
          image,
          lang: request.lang,
          sideText: request.sideText,
          leftToRight: request.leftToRight,
          ...(request.mocrId && { mocrId: request.mocrId }),
          ...(request.document && { document: true }),
        },
        transfer,
      );
    });
  }

  /** Stops the worker now (pending reads fail). */
  close(): void {
    this.stopTimer();
    const port = this.port;
    this.port = undefined;
    port?.terminate();
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      p.reject(stopped('The page reader was closed'));
    }
  }

  private ensure(): WorkerPort {
    if (this.port) return this.port;
    const port = this.spawn();
    port.addEventListener('message', (event) => this.receive(event.data));
    port.addEventListener('error', (event) => {
      const message = event.message || 'The page reader stopped';
      this.port = undefined;
      for (const [id, p] of this.pending) {
        this.pending.delete(id);
        p.reject(stopped(message));
      }
    });
    this.port = port;
    return port;
  }

  private receive(reply: MangaWorkerReply): void {
    const p = this.pending.get(reply.id);
    if (p) {
      this.pending.delete(reply.id);
      if ('page' in reply) p.resolve(reply.page);
      else {
        const error = reply.name === 'AbortError' ? new DOMException(reply.error, 'AbortError') : reply.name === 'NotInstalled' ? new MangaNotInstalledError(reply.error) : new Error(reply.error);
        p.reject(error);
      }
    }
    this.idleLater();
  }

  private idleLater(): void {
    if (this.pending.size) return;
    this.stopTimer();
    this.timer = (this.options.setTimer ?? ((run, ms) => setTimeout(run, ms)))(() => {
      this.timer = undefined;
      if (!this.pending.size) this.close();
    }, this.idleMs);
  }

  private stopTimer(): void {
    if (this.timer === undefined) return;
    (this.options.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = undefined;
  }
}

/** The worker stopped (it crashed, ran out of memory, or was closed) before answering. */
function stopped(message: string): Error {
  const error = new Error(message);
  error.name = 'WorkerStopped';
  return error;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('The page was not read: cancelled', 'AbortError');
}
