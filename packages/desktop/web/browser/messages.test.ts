import { afterEach, describe, expect, it, vi } from 'vitest';
import { messaging, NO_RECEIVER, type Messaging, type Sender } from './messages.ts';
import { openWire, pageLock, peerOf, type Peer, type Wire } from './wire.ts';

/** Several "pages" in one process: the same channel and list of living pages as the real wire. */
function world() {
  const pages = new Map<string, (m: unknown) => void>();
  const peers = new Map<string, Peer>();
  let ready = false;
  const open = (tab: number, id = `${tab}-${peers.size}`): { m: Messaging; close: () => void; wire: Wire } => {
    const me = { id, tab };
    peers.set(id, me);
    const wire: Wire = {
      me,
      peers: async () => [...peers.values()].filter((p) => p.id !== id),
      announceReady: async () => void (ready = true),
      backgroundReady: async () => ready,
      // As a BroadcastChannel: copied, later, to everybody else.
      post: (message) => {
        const copy = structuredClone(message);
        for (const [to, hear] of pages) if (to !== id) queueMicrotask(() => pages.has(to) && hear(copy));
      },
      onPost: (listener) => void pages.set(id, listener),
    };
    const sender = (): Sender => ({ id: 'mitaii', url: `mitaii://localhost/${tab}`, origin: 'mitaii://localhost', frameId: 0 });
    return { m: messaging({ wire, sender, watchMs: 10, startMs: 100 }), wire, close: () => (peers.delete(id), pages.delete(id)) };
  };
  return { open, start: () => (ready = true) };
}

describe('messages between windows', () => {
  it('answers by sendResponse later, by a promise, and at once', async () => {
    const w = world();
    const [background, page] = [w.open(0), w.open(1)];
    w.start();
    background.m.onMessage.addListener((message, sender, sendResponse) => {
      if (message === 'later') {
        setTimeout(() => sendResponse({ ok: sender.url }), 5);
        return true;
      }
      if (message === 'promise') return Promise.resolve([1, 2]);
      if (message === 'now') sendResponse('now');
      return undefined;
    });
    expect(await page.m.sendMessage('later')).toEqual({ ok: 'mitaii://localhost/1' });
    expect(await page.m.sendMessage('promise')).toEqual([1, 2]);
    expect(await page.m.sendMessage('now')).toBe('now');
  });

  it('rejects with no listener, and resolves to undefined when none wants the message', async () => {
    const w = world();
    const [background, page] = [w.open(0), w.open(1)];
    w.start();
    await expect(page.m.sendMessage('x')).rejects.toThrow(NO_RECEIVER);
    background.m.onMessage.addListener(() => undefined);
    expect(await page.m.sendMessage('x')).toBeUndefined();
  });

  it('passes on what a listener throws or rejects with', async () => {
    const w = world();
    const [background, page] = [w.open(0), w.open(1)];
    w.start();
    background.m.onMessage.addListener((m) => {
      if (m === 'throw') throw new Error('broken');
      return Promise.reject(new Error('refused'));
    });
    await expect(page.m.sendMessage('throw')).rejects.toThrow('broken');
    await expect(page.m.sendMessage('reject')).rejects.toThrow('refused');
  });

  it('counts the first answer only, whoever gives it', async () => {
    const w = world();
    const [background, page, other] = [w.open(0), w.open(1), w.open(2)];
    w.start();
    background.m.onMessage.addListener(() => new Promise((done) => setTimeout(done, 20, 'slow')));
    other.m.onMessage.addListener((_m, _s, sendResponse) => sendResponse('fast'));
    expect(await page.m.sendMessage('x')).toBe('fast');
  });

  it('rejects when the page that was going to answer closes', async () => {
    const w = world();
    const [background, page] = [w.open(0), w.open(1)];
    w.start();
    background.m.onMessage.addListener(() => true);
    const answer = page.m.sendMessage('x');
    setTimeout(background.close, 15);
    await expect(answer).rejects.toThrow('closed');
  });

  it('rejects an answer or a message that cannot be copied', async () => {
    const w = world();
    const [background, page] = [w.open(0), w.open(1)];
    w.start();
    background.m.onMessage.addListener(() => Promise.resolve(() => 1));
    await expect(page.m.sendMessage('x')).rejects.toThrow();
    await expect(page.m.sendMessage(() => 1)).rejects.toThrow();
  });

  it('waits for the background while the app starts', async () => {
    const w = world();
    const page = w.open(1);
    const answer = page.m.sendMessage('early');
    const background = w.open(0);
    background.m.onMessage.addListener((m) => Promise.resolve(`got ${String(m)}`));
    setTimeout(w.start, 30);
    expect(await answer).toBe('got early');
  });

  it('does not wait for ever', async () => {
    await expect(world().open(1).m.sendMessage('x')).rejects.toThrow(NO_RECEIVER);
  });

  it('tabs.sendMessage reaches that window only', async () => {
    const w = world();
    const [background, one, two] = [w.open(0), w.open(1), w.open(2)];
    const heard = vi.fn();
    one.m.onMessage.addListener(heard);
    two.m.onMessage.addListener((m) => Promise.resolve(`two: ${String(m)}`));
    expect(await background.m.sendToTab(2, 'hi')).toBe('two: hi');
    expect(heard).not.toHaveBeenCalled();
    await expect(background.m.sendToTab(3, 'hi')).rejects.toThrow(NO_RECEIVER);
  });
});

describe('the wire itself', () => {
  afterEach(() => vi.restoreAllMocks());
  it('reads back who holds a lock', () => {
    expect(peerOf(pageLock({ id: 'a:b', tab: 4 }))).toEqual({ id: 'a:b', tab: 4 });
    expect(peerOf('something else')).toBeUndefined();
  });
  it('knows the living pages and carries messages (with the real channel and locks)', async () => {
    const [a, b] = [openWire(0), openWire(7)];
    await a.peers();
    expect((await b.peers()).map((p) => p.tab)).toEqual([0]);
    expect((await a.peers()).map((p) => p.tab)).toEqual([7]);
    expect(await b.backgroundReady()).toBe(false);
    await a.announceReady();
    expect(await b.backgroundReady()).toBe(true);
    const heard = new Promise((done) => b.onPost(done));
    a.post({ hello: 1 });
    expect(await heard).toEqual({ hello: 1 });
  });
});
