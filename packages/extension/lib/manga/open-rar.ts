/**
 * W65 (MANGA-15): a CBR, CB7 or CBT file opened from the manga page. The decoder (1 MB) is loaded here
 * and only here, in a worker of its own, so the page stays smooth and the memory is freed at the end.
 */
import { RarError, type RarEntry, type RarProblem } from './unrar.ts';

export type RarRequest = { id: number } & ({ type: 'open'; file: Blob } | { type: 'read'; order: number });
export type RarReply = { id: number } & ({ entries: RarEntry[] } | { bytes: Uint8Array<ArrayBuffer> } | { problem: RarProblem; detail?: string });

/** What is used of a Worker (a stand-in in tests). */
export interface RarPort {
  postMessage(message: RarRequest): void;
  addEventListener(type: 'message' | 'error', listener: (event: { data?: RarReply; message?: string }) => void): void;
  terminate(): void;
}

export interface OpenedRar {
  entries: RarEntry[];
  /** An entry's contents; cheapest in rising `order` (see `RarFile.read`). */
  read(order: number): Promise<Uint8Array<ArrayBuffer>>;
  close(): void;
}

const spawn = (): RarPort => new Worker(new URL('./unrar.worker.ts', import.meta.url), { type: 'module' }) as unknown as RarPort;

export async function openRar(file: Blob, start: () => RarPort = spawn): Promise<OpenedRar> {
  const port = start();
  const waiting = new Map<number, { resolve: (reply: RarReply) => void; reject: (error: Error) => void }>();
  let last = 0;
  port.addEventListener('message', ({ data }) => {
    const waiter = data && waiting.get(data.id);
    if (!waiter) return;
    waiting.delete(data.id);
    if ('problem' in data) waiter.reject(new RarError(data.problem, data.detail));
    else waiter.resolve(data);
  });
  port.addEventListener('error', (event) => {
    for (const waiter of waiting.values()) waiter.reject(new RarError('broken', event.message));
    waiting.clear();
  });
  const ask = (request: { type: 'open'; file: Blob } | { type: 'read'; order: number }) =>
    new Promise<RarReply>((resolve, reject) => {
      const id = ++last;
      waiting.set(id, { resolve, reject });
      port.postMessage({ id, ...request });
    });
  try {
    const opened = await ask({ type: 'open', file });
    return {
      entries: 'entries' in opened ? opened.entries : [],
      async read(order) {
        const reply = await ask({ type: 'read', order });
        return 'bytes' in reply ? reply.bytes : new Uint8Array(0);
      },
      close: () => port.terminate(),
    };
  } catch (error) {
    port.terminate();
    throw error;
  }
}
