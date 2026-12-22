/**
 * PLAT-05, PLAT-07 (W84): the mitaii app on this computer as a place to sync through. The app keeps the files
 * (packages/desktop/src-tauri/src/bridge.rs, which also has the messages); the browser starts it for the talk
 * (native messaging) and lets nobody but this extension call it. The app itself runs this very code: there
 * `connectNative` leads straight to the same messages (packages/desktop/web/browser/native.ts).
 */
import { browser } from 'wxt/browser';
import { SyncError, type SyncErrorKind } from './format.ts';
import type { Remote, RemoteFile } from './remote.ts';

export const APP_HOST = 'io.github.umami_turtle.mitaii';
export const APP_PROTOCOL = 1;
/** A message to a browser may hold 1 MB; this much of a file is well below it. */
export const PIECE = 512 * 1024;
/** The program ends this long after the last question. */
const IDLE_MS = 5000;
/** The disk may be slow; an answer that takes longer never comes. */
const ANSWER_MS = 60_000;

/** The parts of a port used here. */
export interface AppPort {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: (port?: unknown) => void): void };
}

type Answer = { id: number; ok?: unknown; error?: string; message?: string };
const KINDS: readonly string[] = ['full', 'server'] satisfies SyncErrorKind[];

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function appRemote(connect: () => AppPort = () => browser.runtime.connectNative(APP_HOST) as unknown as AppPort, idle = IDLE_MS): Remote {
  let port: AppPort | undefined;
  let greeted: Promise<void> | undefined;
  let next = 1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting = new Map<number, { done: (answer: Answer) => void; fail: (error: Error) => void }>();

  const end = (error: SyncError) => {
    port = undefined;
    greeted = undefined;
    for (const w of waiting.values()) w.fail(error);
    waiting.clear();
  };

  function open(): AppPort {
    let made: AppPort;
    try {
      made = connect();
    } catch (error) {
      throw new SyncError('app', error instanceof Error ? error.message : String(error));
    }
    made.onMessage.addListener((message) => {
      const answer = message as Answer;
      waiting.get(answer?.id)?.done(answer);
      waiting.delete(answer?.id);
    });
    // No such program, not switched on in the app, or it ended.
    made.onDisconnect.addListener(() => {
      // (Chromium wants the reason read, and says it on the console otherwise.)
      void (globalThis as { chrome?: { runtime?: { lastError?: unknown } } }).chrome?.runtime?.lastError;
      if (port === made) end(new SyncError('app', 'the app did not answer'));
    });
    return made;
  }

  function send(ask: Record<string, unknown>): Promise<unknown> {
    clearTimeout(timer);
    return new Promise((done, fail) => {
      port ??= open();
      const id = next++;
      const late = setTimeout(() => {
        waiting.delete(id);
        fail(new SyncError('app', 'the app took too long'));
      }, ANSWER_MS);
      const finish = (work: () => void) => {
        clearTimeout(late);
        if (!waiting.size || (waiting.size === 1 && waiting.has(id)))
          timer = setTimeout(() => {
            const old = port;
            port = undefined;
            greeted = undefined;
            old?.disconnect();
          }, idle);
        work();
      };
      waiting.set(id, {
        done: (a) => finish(() => (a.error === undefined ? done(a.ok) : fail(new SyncError(KINDS.includes(a.error) ? (a.error as SyncErrorKind) : 'server', a.message ?? a.error)))),
        fail: (e) => (clearTimeout(late), fail(e)),
      });
      port.postMessage({ ...ask, id });
    });
  }

  const ask = async (message: Record<string, unknown>): Promise<unknown> => {
    await (greeted ??= send({ op: 'hello' }).then((about) => {
      if ((about as { protocol?: number } | undefined)?.protocol !== APP_PROTOCOL) throw new SyncError('newer', 'the app speaks another protocol');
    }));
    return send(message);
  };

  return {
    list: async (dir) => (await ask({ op: 'list', dir })) as RemoteFile[],
    async get(name) {
      const parts: Uint8Array[] = [];
      let from = 0;
      for (;;) {
        const piece = (await ask({ op: 'get', name, from })) as { size: number; bytes: string } | null;
        if (!piece) return undefined;
        const bytes = fromBase64(piece.bytes);
        parts.push(bytes);
        from += bytes.length;
        // (A file that became shorter meanwhile ends here too; its own hash then does not fit.)
        if (from >= piece.size || !bytes.length) break;
      }
      const whole = new Uint8Array(from);
      let at = 0;
      for (const p of parts) (whole.set(p, at), (at += p.length));
      return whole;
    },
    async put(name, bytes, { create } = {}) {
      const part = crypto.randomUUID();
      let written: unknown;
      for (let from = 0; from === 0 || from < bytes.length; from += PIECE)
        written = await ask({ op: 'put', name, part, from, size: bytes.length, bytes: toBase64(bytes.subarray(from, from + PIECE)), ...(create && { create }) });
      return written === true;
    },
    async remove(name) {
      await ask({ op: 'remove', name });
    },
  };
}

/** Whether this browser could reach the app at all: it asks for the permission when the learner chooses it. */
export function canReachApp(): boolean {
  const manifest = browser.runtime.getManifest?.() as { optional_permissions?: string[]; permissions?: string[] } | undefined;
  return [...(manifest?.optional_permissions ?? []), ...(manifest?.permissions ?? [])].includes('nativeMessaging') && !/Android/i.test(navigator.userAgent);
}

/** Asked for in the click itself; in the app this is what tells the browsers of it. */
export const APP_PERMISSION = { permissions: ['nativeMessaging'] };
