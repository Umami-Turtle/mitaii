/**
 * The background's half of the windows with other sites: takes what mitaii's scripts there send, as if
 * it came from a tab of a browser, and brings them messages and storage changes.
 */
import type { Invoke } from './host.ts';
import { NO_RECEIVER, type Answer, type Messaging, type Sender } from './messages.ts';
import type { SiteArrival, SiteNews } from './site-protocol.ts';
import { tabOf } from './tabs.ts';

interface Waiting {
  tab: number;
  /** Frames that said no answer will come from them, of those the message went to. */
  said: number;
  reached: number;
  heard: boolean;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/** What this needs of an area of storage.ts. */
type Area = Record<'get' | 'set' | 'remove', (...args: never[]) => Promise<unknown>>;

export interface SitesOptions {
  invoke: Invoke;
  id: string;
  talk: Pick<Messaging, 'relay'>;
  storage: { local: Area; session: Area; onChanged: { addListener(l: (changes: Record<string, unknown>, area: string) => void): void } };
}

const AREAS = ['local', 'session'] as const;
const OPS = ['get', 'set', 'remove'] as const;

export function siteWindows({ invoke, id, talk, storage }: SitesOptions) {
  const known = new Set<number>();
  const waiting = new Map<string, Waiting>();
  const settle = (key: string, end: (w: Waiting) => void) => {
    const w = waiting.get(key);
    if (!w) return;
    waiting.delete(key);
    end(w);
  };
  /** Every frame has said that it will not answer. */
  const settleIfDone = (key: string) => {
    const w = waiting.get(key);
    if (w && w.said >= w.reached) settle(key, ({ heard, resolve, reject }) => (heard ? resolve(undefined) : reject(new Error(NO_RECEIVER))));
  };
  /** The page that was going to answer is gone. */
  const drop = (tab: number) => {
    for (const [key, w] of [...waiting]) if (w.tab === tab) settle(key, ({ reject }) => reject(new Error(NO_RECEIVER)));
  };

  storage.onChanged.addListener((changes, area) => {
    if (known.size) void invoke('site_tell', { tab: null, frame: null, text: JSON.stringify({ t: 'storage', changes, area } satisfies SiteNews) });
  });

  async function answerTo({ tab, frame, tabUrl, title, url, call }: SiteArrival): Promise<unknown> {
    switch (call.t) {
      case 'here':
        if (frame === 0) drop(tab);
        known.add(tab);
        return;
      case 'send':
        return talk.relay(call.message, { id, url, origin: new URL(url).origin, frameId: frame, tab: tabOf({ id: tab, url: tabUrl, title }) });
      case 'storage':
        if (!AREAS.includes(call.area) || !OPS.includes(call.op)) throw new Error('no such storage');
        return (storage[call.area][call.op] as (...args: unknown[]) => Promise<unknown>)(...call.args);
      case 'answer': {
        const w = waiting.get(call.id);
        if (!w || w.tab !== tab) return;
        const { answer } = call;
        if (answer) return settle(call.id, ({ resolve, reject }) => ('error' in answer ? reject(new Error(answer.error)) : resolve(answer.value)));
        // A frame that will answer later is still waited for.
        if (call.answers) return void (w.heard = true);
        w.heard ||= call.listeners;
        w.said++;
        settleIfDone(call.id);
      }
    }
  }

  return {
    /** The native side brings a call; every one is answered, so no script waits for ever. */
    async arrived(arrival: SiteArrival): Promise<void> {
      const answer: Answer = await answerTo(arrival).then(
        (value) => ({ value }),
        (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }),
      );
      await invoke('site_answer', { ticket: arrival.ticket, text: JSON.stringify(answer) });
    },
    /** `tabs.sendMessage` to a window with another site: to one frame, or to all; the first answer counts. */
    async send(tab: number, message: unknown, sender: Sender, frame?: number): Promise<unknown> {
      const key = crypto.randomUUID();
      const answer = new Promise((resolve, reject) => waiting.set(key, { tab, said: 0, reached: Infinity, heard: false, resolve, reject }));
      answer.catch(() => {});
      const reached = await invoke<number>('site_tell', { tab, frame: frame ?? null, text: JSON.stringify({ t: 'message', id: key, message, sender } satisfies SiteNews) });
      // Some may have answered before this count came back.
      const w = waiting.get(key);
      if (w) w.reached = reached;
      settleIfDone(key);
      return answer;
    },
    closed(tab: number): void {
      known.delete(tab);
      drop(tab);
    },
  };
}
