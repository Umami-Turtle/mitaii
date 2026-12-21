import { describe, expect, it, vi } from 'vitest';
import type { MangaPageText } from '../../manga/types.ts';
import type { RgbaImage } from '../types.ts';
import { MangaNotInstalledError, MangaWorkerClient, MangaWorkerHost, type MangaWorkerReply, type MangaWorkerRequest, type PageReaderLike, type WorkerPort } from './protocol.ts';
import type { MangaReadOptions } from './reader.ts';

const pixels: RgbaImage = { width: 2, height: 2, data: new Uint8ClampedArray(16) };
const pageText = (lang: string): MangaPageText => ({ width: 2, height: 2, blocks: [{ box: [0, 0, 1, 1], vertical: true, fontSize: 1, lines: [lang], linesCoords: [] }], source: 'ocr', engine: 'fake' });

/** A reader that answers when told to, so the tests decide when each read ends. */
function slowReader() {
  const waiting: { options: MangaReadOptions; done: () => void }[] = [];
  const reader: PageReaderLike = {
    read: (_page, options) =>
      new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')));
        waiting.push({ options, done: () => resolve(pageText(options.lang)) });
      }),
    release: vi.fn(async () => {}),
  };
  return { reader, waiting };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** The page and the worker joined by a fake port (messages pass on the next turn, as a real port's do). */
function connect(host: (post: (reply: MangaWorkerReply) => void) => MangaWorkerHost, options: { idleMs?: number } = {}) {
  const timers: { run: () => void; ms: number; cleared: boolean }[] = [];
  const spawned: { port: WorkerPort; terminated: boolean; sent: MangaWorkerRequest[]; crash: (message: string) => void }[] = [];
  const spawn = () => {
    const listeners: { message: ((e: MessageEvent<MangaWorkerReply>) => void)[]; error: ((e: ErrorEvent) => void)[] } = { message: [], error: [] };
    const worker = host((reply) => void tick().then(() => listeners.message.forEach((l) => l({ data: reply } as MessageEvent<MangaWorkerReply>))));
    const entry = {
      terminated: false,
      sent: [] as MangaWorkerRequest[],
      crash: (message: string) => listeners.error.forEach((l) => l({ message } as ErrorEvent)),
      port: {
        postMessage(message: MangaWorkerRequest) {
          entry.sent.push(message);
          void tick().then(() => worker.handle(message));
        },
        addEventListener(type: 'message' | 'error', listener: never) {
          (listeners[type] as unknown[]).push(listener);
        },
        terminate() {
          entry.terminated = true;
        },
      } as WorkerPort,
    };
    spawned.push(entry);
    return entry.port;
  };
  const client = new MangaWorkerClient(spawn, {
    idleMs: options.idleMs ?? 60_000,
    setTimer: (run, ms) => {
      const t = { run, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => ((t as { cleared: boolean }).cleared = true),
  });
  return { client, spawned, timers };
}

describe('the manga reader’s worker', () => {
  it('loads the models once and reads pages one after another', async () => {
    const { reader, waiting } = slowReader();
    const load = vi.fn(async () => reader);
    const decode = vi.fn(async () => pixels);
    const { client, spawned } = connect((post) => new MangaWorkerHost({ load, decode }, post));
    expect(client.open).toBe(false);
    const first = client.read(new Blob(['a']), { modelId: 'm', lang: 'ja' });
    const second = client.read(new Blob(['b']), { modelId: 'm', lang: 'zh-Hant', sideText: true, leftToRight: true });
    expect(spawned).toHaveLength(1);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    // the second waits for the first
    await tick();
    expect(waiting).toHaveLength(1);
    waiting[0]!.done();
    expect((await first).blocks[0]!.lines).toEqual(['ja']);
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    expect(waiting[1]!.options).toMatchObject({ lang: 'zh-Hant', sideText: true, leftToRight: true });
    waiting[1]!.done();
    expect((await second).blocks[0]!.lines).toEqual(['zh-Hant']);
    expect(load).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledTimes(2);
  });

  it('cancels a read when its signal aborts, and goes on with the next', async () => {
    const { reader, waiting } = slowReader();
    const { client, spawned } = connect((post) => new MangaWorkerHost({ load: async () => reader, decode: async () => pixels }, post));
    const controller = new AbortController();
    const first = client.read(pixels, { modelId: 'm', lang: 'ja', signal: controller.signal });
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await tick();
    expect(spawned[0]!.sent.map((m) => m.type)).toEqual(['read', 'cancel']);
    expect(waiting[0]!.options.signal?.aborted).toBe(true);
    const next = client.read(pixels, { modelId: 'm', lang: 'de' });
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!.done();
    expect((await next).blocks[0]!.lines).toEqual(['de']);
  });

  it('does not start a read whose signal already aborted', async () => {
    const { client, spawned } = connect((post) => new MangaWorkerHost({ load: async () => slowReader().reader, decode: async () => pixels }, post));
    const controller = new AbortController();
    controller.abort();
    await expect(client.read(pixels, { modelId: 'm', lang: 'ja', signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(spawned).toHaveLength(0);
  });

  it('says when the models are not downloaded, and loads them on a later read', async () => {
    const { reader, waiting } = slowReader();
    let installed = false;
    const load = vi.fn(async () => {
      if (!installed) throw new MangaNotInstalledError('m is not downloaded');
      return reader;
    });
    const { client } = connect((post) => new MangaWorkerHost({ load, decode: async () => pixels }, post));
    await expect(client.read(pixels, { modelId: 'm', lang: 'ja' })).rejects.toBeInstanceOf(MangaNotInstalledError);
    installed = true;
    const next = client.read(pixels, { modelId: 'm', lang: 'ja' });
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    waiting[0]!.done();
    await expect(next).resolves.toMatchObject({ source: 'ocr' });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('passes the reader’s errors on', async () => {
    const reader: PageReaderLike = { read: async () => Promise.reject(new Error('out of memory')) };
    const { client } = connect((post) => new MangaWorkerHost({ load: async () => reader, decode: async () => pixels }, post));
    await expect(client.read(pixels, { modelId: 'm', lang: 'ja' })).rejects.toThrow('out of memory');
  });

  it('closes the worker after a minute without reads, and starts a new one for the next', async () => {
    const { reader, waiting } = slowReader();
    const { client, spawned, timers } = connect((post) => new MangaWorkerHost({ load: async () => reader, decode: async () => pixels }, post));
    const read = client.read(pixels, { modelId: 'm', lang: 'ja' });
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    expect(timers).toHaveLength(0);
    waiting[0]!.done();
    await read;
    expect(timers.at(-1)!.ms).toBe(60_000);
    timers.at(-1)!.run();
    expect(spawned[0]!.terminated).toBe(true);
    expect(client.open).toBe(false);
    const again = client.read(pixels, { modelId: 'm', lang: 'ja' });
    expect(spawned).toHaveLength(2);
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!.done();
    await again;
  });

  it('keeps the worker while a read starts before the minute is up', async () => {
    const { reader, waiting } = slowReader();
    const { client, spawned, timers } = connect((post) => new MangaWorkerHost({ load: async () => reader, decode: async () => pixels }, post));
    const first = client.read(pixels, { modelId: 'm', lang: 'ja' });
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    waiting[0]!.done();
    await first;
    const timer = timers.at(-1)!;
    void client.read(pixels, { modelId: 'm', lang: 'ja' });
    expect(timer.cleared).toBe(true);
    expect(spawned).toHaveLength(1);
  });

  it('fails the reads waiting when the worker crashes, and starts a new one next time', async () => {
    const { reader } = slowReader();
    const { client, spawned } = connect((post) => new MangaWorkerHost({ load: async () => reader, decode: async () => pixels }, post));
    const read = client.read(pixels, { modelId: 'm', lang: 'ja' });
    spawned[0]!.crash('Out of memory');
    await expect(read).rejects.toMatchObject({ name: 'WorkerStopped', message: 'Out of memory' });
    void client.read(pixels, { modelId: 'm', lang: 'ja' }).catch(() => {});
    expect(spawned).toHaveLength(2);
  });

  it('builds a new reader when the model set changes, releasing the old one', async () => {
    const a = slowReader();
    const b = slowReader();
    const load = vi.fn(async (id: string) => (id === 'a' ? a.reader : b.reader));
    const { client } = connect((post) => new MangaWorkerHost({ load, decode: async () => pixels }, post));
    const first = client.read(pixels, { modelId: 'a', lang: 'ja' });
    await vi.waitFor(() => expect(a.waiting).toHaveLength(1));
    a.waiting[0]!.done();
    await first;
    const second = client.read(pixels, { modelId: 'b', lang: 'ja' });
    await vi.waitFor(() => expect(b.waiting).toHaveLength(1));
    b.waiting[0]!.done();
    await second;
    expect(load.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
    expect(a.reader.release).toHaveBeenCalled();
  });

  it('W59: loads manga-ocr with the page reader when asked, and passes scanned-book pages on', async () => {
    const a = slowReader();
    const load = vi.fn(async () => a.reader);
    const { client, spawned } = connect((post) => new MangaWorkerHost({ load, decode: async () => pixels }, post));
    const first = client.read(pixels, { modelId: 'm', lang: 'ja', mocrId: 'manga-ocr-int8', document: true });
    await vi.waitFor(() => expect(a.waiting).toHaveLength(1));
    expect(a.waiting[0]!.options).toMatchObject({ lang: 'ja', document: true });
    a.waiting[0]!.done();
    await first;
    expect(spawned[0]!.sent[0]).toMatchObject({ type: 'read', mocrId: 'manga-ocr-int8', document: true });
    // the same set with manga-ocr is kept; without it, a reader without it is built
    const second = client.read(pixels, { modelId: 'm', lang: 'ja', mocrId: 'manga-ocr-int8' });
    await vi.waitFor(() => expect(a.waiting).toHaveLength(2));
    a.waiting[1]!.done();
    await second;
    const third = client.read(pixels, { modelId: 'm', lang: 'ja' });
    await vi.waitFor(() => expect(a.waiting).toHaveLength(3));
    a.waiting[2]!.done();
    await third;
    expect(load.mock.calls).toEqual([['m', 'manga-ocr-int8'], ['m']]);
  });
});

