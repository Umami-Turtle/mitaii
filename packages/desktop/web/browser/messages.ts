/**
 * `runtime.sendMessage`, `runtime.onMessage` and `tabs.sendMessage` between mitaii's windows, with
 * the meaning Firefox gives them, which is the build the desktop app runs:
 *
 * - A listener answers by returning a promise, or by returning `true` and calling `sendResponse` later,
 *   or by calling `sendResponse` before it returns. The first answer counts.
 * - A listener that throws, or whose promise rejects, rejects the sender's promise with the message.
 * - With no listener anywhere the promise rejects ("Receiving end does not exist"). With listeners of
 *   which none wants the message it resolves to `undefined`.
 * - When the page that was going to answer closes, the promise rejects.
 * - The sender never hears its own message.
 *
 * A message sent while the app is starting waits for the background's listeners, as it waits for an
 * event page to wake in a browser.
 */
import { event, type HostEvent } from './event.ts';
import type { Peer, Wire } from './wire.ts';

export interface Sender {
  id: string;
  url: string;
  origin: string;
  frameId: number;
  /** Absent for the background page, which is in no tab. */
  tab?: { id: number; windowId: number; index: number; active: boolean; highlighted: boolean; pinned: boolean; incognito: boolean; url: string; title: string };
}

export type SendResponse = (value?: unknown) => void;
type Listener = [message: unknown, sender: Sender, sendResponse: SendResponse];

type Post =
  | { t: 'message'; id: string; from: string; to: string[]; message: unknown; sender: Sender }
  /** Whether the page has listeners at all, and whether one of them will answer. */
  | { t: 'heard'; id: string; from: string; to: string; listeners: boolean; answers: boolean }
  | { t: 'answer'; id: string; from: string; to: string; value?: unknown; error?: string };

export const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';
const CLOSED = 'The page that was going to answer was closed.';

export type Answer = { value?: unknown } | { error: string };

/**
 * Gives a message to a page's listeners. `answer` is called at most once; the result says whether
 * there are listeners at all and whether one of them has answered or will.
 */
export function ask(listeners: readonly ((...args: Listener) => unknown)[], message: unknown, sender: Sender, reply: (answer: Answer) => void): { listeners: boolean; answers: boolean } {
  let answered = false;
  let later = false;
  const answer = (a: Answer) => {
    if (answered) return;
    answered = true;
    reply(a);
  };
  const results: unknown[] = [];
  // One by one, not through `fire`: what a listener throws belongs to the sender.
  for (const listener of listeners) {
    try {
      results.push(listener(message, sender, (value) => answer({ value })));
    } catch (error) {
      answer({ error: textOf(error) });
    }
  }
  for (const result of results) {
    if (result === true) later = true;
    else if (result && typeof (result as Promise<unknown>).then === 'function') {
      later = true;
      (result as Promise<unknown>).then(
        (value) => answer({ value }),
        (error) => answer({ error: textOf(error) }),
      );
    }
  }
  return { listeners: listeners.length > 0, answers: later || answered };
}

export interface MessagingOptions {
  wire: Wire;
  sender: () => Sender;
  /** How long a message waits for the background while the app starts. */
  startMs?: number;
  /** How often a waiting sender looks whether the others are still there. */
  watchMs?: number;
}

export interface Messaging {
  onMessage: HostEvent<Listener>;
  sendMessage(message: unknown): Promise<unknown>;
  sendToTab(tab: number, message: unknown): Promise<unknown>;
  /** Hands on what a script in another site's window sent: to every page of mitaii's, this one too. */
  relay(message: unknown, from: Sender): Promise<unknown>;
}

interface Waiting {
  /** Pages that have not said yet whether they listen. */
  unheard: Set<string>;
  /** Pages that said an answer will come. */
  answering: Set<string>;
  anyListener: boolean;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

const isPost = (m: unknown): m is Post => Boolean(m) && typeof m === 'object' && ['message', 'heard', 'answer'].includes((m as Post).t);
const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function messaging({ wire, sender, startMs = 60_000, watchMs = 1000 }: MessagingOptions): Messaging {
  const onMessage = event<Listener>();
  const waiting = new Map<string, Waiting>();

  const finish = (id: string, end: (w: Waiting) => void) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    end(w);
  };
  /** Nobody is left who could answer. */
  const settleIfDone = (id: string) => {
    const w = waiting.get(id);
    if (!w || w.unheard.size || w.answering.size) return;
    finish(id, ({ anyListener, resolve, reject }) => (anyListener ? resolve(undefined) : reject(new Error(NO_RECEIVER))));
  };

  /** To another page, or to this one: a channel does not bring a page its own posts. */
  function post(data: Post): void {
    if (data.t === 'message' ? data.to.some((to) => to !== wire.me.id) : data.to !== wire.me.id) wire.post(data);
    if (data.t === 'message' ? data.to.includes(wire.me.id) : data.to === wire.me.id) queueMicrotask(() => receive(data));
  }

  function hear(got: Extract<Post, { t: 'message' }>): void {
    const back = (part: Answer) => post({ t: 'answer', id: got.id, from: wire.me.id, to: got.from, ...part });
    const { listeners, answers } = ask(onMessage.list(), got.message, got.sender, (part) => {
      try {
        back(part);
      } catch (error) {
        // An answer that cannot be copied to another page.
        back({ error: textOf(error) });
      }
    });
    post({ t: 'heard', id: got.id, from: wire.me.id, to: got.from, listeners, answers });
  }

  function receive(data: Post): void {
    if (data.t === 'message') {
      if (data.to.includes(wire.me.id)) hear(data);
      return;
    }
    if (data.to !== wire.me.id) return;
    if (data.t === 'answer') return finish(data.id, (w) => (data.error === undefined ? w.resolve(data.value) : w.reject(new Error(data.error))));
    const w = waiting.get(data.id);
    if (!w) return;
    w.unheard.delete(data.from);
    if (data.listeners) w.anyListener = true;
    if (data.answers) w.answering.add(data.from);
    settleIfDone(data.id);
  }
  wire.onPost((data) => isPost(data) && receive(data));

  /** Pages that closed while they were waited for. */
  async function watch(id: string): Promise<void> {
    while (waiting.has(id)) {
      await sleep(watchMs);
      const w = waiting.get(id);
      if (!w) return;
      const alive = new Set([wire.me, ...(await wire.peers())].map((p) => p.id));
      const promised = [...w.answering].filter((p) => !alive.has(p));
      for (const p of [...w.unheard]) if (!alive.has(p)) w.unheard.delete(p);
      for (const p of promised) w.answering.delete(p);
      if (promised.length && !w.answering.size && !w.unheard.size) finish(id, ({ reject }) => reject(new Error(CLOSED)));
      else settleIfDone(id);
    }
  }

  async function send(to: Peer[], message: unknown, from = sender()): Promise<unknown> {
    if (!to.length) throw new Error(NO_RECEIVER);
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      waiting.set(id, { unheard: new Set(to.map((p) => p.id)), answering: new Set(), anyListener: false, resolve, reject });
      try {
        post({ t: 'message', id, from: wire.me.id, to: to.map((p) => p.id), message, sender: from });
      } catch (error) {
        waiting.delete(id);
        reject(error as Error);
        return;
      }
      void watch(id);
    });
  }

  async function backgroundUp(): Promise<void> {
    if (wire.me.tab === 0) return;
    const until = Date.now() + startMs;
    while (!(await wire.backgroundReady())) {
      if (Date.now() > until) throw new Error(NO_RECEIVER);
      await sleep(25);
    }
  }

  return {
    onMessage,
    async sendMessage(message) {
      await backgroundUp();
      return send(await wire.peers(), message);
    },
    async relay(message, from) {
      return send([wire.me, ...(await wire.peers())], message, from);
    },
    async sendToTab(tab, message) {
      return send((await wire.peers()).filter((p) => p.tab === tab), message);
    },
  };
}
