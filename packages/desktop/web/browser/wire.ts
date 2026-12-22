/**
 * How mitaii's windows talk to each other: a `BroadcastChannel` for the messages and Web Locks to
 * know who is there.
 *
 * Every page holds a lock whose name says who it is. The browser frees a lock the moment its page is
 * gone, whatever way it went, so the list of held locks is the list of living pages: a sender knows
 * whom to wait for, and learns at once when the page that was going to answer has closed.
 */
export interface Peer {
  /** Different for every page load. */
  id: string;
  /** The window's number; 0 for the background. */
  tab: number;
}

export interface Wire {
  me: Peer;
  /** Every living page but this one. */
  peers(): Promise<Peer[]>;
  /** Tells the others that this page (the background) has its listeners in place. */
  announceReady(): Promise<void>;
  /** Whether the background has its listeners in place. */
  backgroundReady(): Promise<boolean>;
  post(message: unknown): void;
  onPost(listener: (message: unknown) => void): void;
}

const PAGE = 'mitaii:page:';
const READY = 'mitaii:background-ready';

export const pageLock = (p: Peer) => `${PAGE}${p.tab}:${p.id}`;

export function peerOf(name: string): Peer | undefined {
  const m = /^mitaii:page:(\d+):(.+)$/.exec(name);
  return m ? { tab: Number(m[1]), id: m[2]! } : undefined;
}

/** Holds a lock until the page is gone. Resolves once it is held. */
function hold(name: string): Promise<void> {
  return new Promise((held, failed) => {
    navigator.locks
      .request(name, () => {
        held();
        return new Promise<never>(() => {});
      })
      .catch(failed);
  });
}

export function openWire(tab: number): Wire {
  const me: Peer = { id: crypto.randomUUID(), tab };
  const channel = new BroadcastChannel('mitaii');
  const present = hold(pageLock(me));
  const held = async () => ((await navigator.locks.query()).held ?? []).map((l) => l.name ?? '');
  return {
    me,
    async peers() {
      await present;
      return (await held()).flatMap((name) => peerOf(name) ?? []).filter((p) => p.id !== me.id);
    },
    announceReady: () => hold(READY),
    backgroundReady: async () => (await held()).includes(READY),
    post: (message) => channel.postMessage(message),
    onPost: (listener) => channel.addEventListener('message', (e) => listener(e.data)),
  };
}
