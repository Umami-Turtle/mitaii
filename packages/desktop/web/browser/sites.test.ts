import { describe, expect, it, vi } from 'vitest';
import type { Sender } from './messages.ts';
import type { SiteArrival, SiteNews } from './site-protocol.ts';
import { siteBrowser } from './site.ts';
import { siteWindows } from './sites.ts';

/** The native side's part (src-tauri/src/sites.rs) in small: carries text between frames and background. */
function rig() {
  const tickets = new Map<number, (text: string) => void>();
  const frames = new Map<string, { queue: string[]; wake?: (text: string) => void }>();
  let ticket = 0;
  const stored = new Map<string, unknown>();
  const changed: ((c: Record<string, unknown>, area: string) => void)[] = [];
  const relayed: { message: unknown; from: Sender }[] = [];
  let relay = async (_message: unknown): Promise<unknown> => 'fine';
  const flush = (f: { queue: string[]; wake?: (text: string) => void }) => {
    if (!f.wake || !f.queue.length) return;
    const wake = f.wake;
    f.wake = undefined;
    wake(`[${f.queue.splice(0).join()}]`);
  };
  const local = {
    get: async (key: string | null) => (key ? { [key]: stored.get(key) } : Object.fromEntries(stored)),
    set: async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) {
        const oldValue = stored.get(k);
        stored.set(k, v);
        changed.forEach((l) => l({ [k]: { oldValue, newValue: v } }, 'local'));
      }
    },
    remove: async (key: string) => void stored.delete(key),
  };
  const background = siteWindows({
    id: 'mitaii@test',
    invoke: (async (command: string, args: { ticket: number; text: string; tab: number | null; frame: number | null }) => {
      if (command === 'site_answer') return tickets.get(args.ticket)!(args.text);
      let reached = 0;
      for (const [key, f] of frames) {
        const [tab, frame] = key.split(':').map(Number);
        if ((args.tab !== null && args.tab !== tab) || (args.frame !== null && args.frame !== frame)) continue;
        reached++;
        f.queue.push(args.text);
        flush(f);
      }
      return reached;
    }) as never,
    talk: { relay: (message, from) => (relayed.push({ message, from }), relay(message)) },
    storage: { local, session: local, onChanged: { addListener: (l) => void changed.push(l) } },
  });
  const open = async (tab: number, frame = 0, url = 'https://video.example/watch?v=1') => {
    const made = siteBrowser({
      frame,
      url: () => url,
      post: (text) =>
        new Promise((answer) => {
          const said = JSON.parse(text) as { op: string; call: SiteArrival['call']; url: string };
          if (said.op === 'next') {
            const f = frames.get(`${tab}:${frame}`) ?? { queue: [] };
            frames.set(`${tab}:${frame}`, f);
            f.wake = answer;
            return flush(f);
          }
          tickets.set(++ticket, answer);
          void background.arrived({ ticket, tab, frame, tabUrl: 'https://video.example/watch?v=1', title: 'A video', url: said.url, call: said.call });
        }),
    });
    void made.listen();
    await made.here();
    return made.browser;
  };
  return { background, open, frames, relayed, stored, local, onRelay: (f: typeof relay) => (relay = f) };
}
const page = { id: 'mitaii@test', url: 'mitaii://localhost/subtitles.html', origin: 'mitaii://localhost', frameId: 0 };

describe('windows with other sites', () => {
  it('brings a site script’s message to the pages, as from a tab', async () => {
    const r = rig();
    const site = await r.open(4, 7, 'https://player.example/embed');
    expect(await site.runtime.sendMessage({ type: 'x' })).toBe('fine');
    expect(r.relayed[0]).toMatchObject({ message: { type: 'x' }, from: { id: 'mitaii@test', url: 'https://player.example/embed', origin: 'https://player.example', frameId: 7, tab: { id: 4, windowId: 4, url: 'https://video.example/watch?v=1', title: 'A video' } } });
    r.onRelay(async () => undefined);
    expect(await site.runtime.sendMessage(1)).toBeUndefined();
    r.onRelay(async () => Promise.reject(new Error('no pack')));
    await expect(site.runtime.sendMessage(1)).rejects.toThrow('no pack');
  });

  it('reads and writes storage, and tells every window of a change', async () => {
    const r = rig();
    const [a, b] = [await r.open(1), await r.open(2, 9)];
    const heard = vi.fn();
    b.storage.onChanged.addListener(heard);
    await a.storage.local.set({ settings: { enabled: true } });
    expect(await b.storage.local.get('settings')).toEqual({ settings: { enabled: true } });
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith({ settings: { newValue: { enabled: true } } }, 'local'));
  });

  it('refuses anything but the storage calls there are', async () => {
    const r = rig();
    await r.open(1);
    const answers: string[] = [];
    const w = siteWindows({ id: 'x', invoke: (async (_: string, a: { text: string }) => answers.push(a.text)) as never, talk: { relay: async () => 1 }, storage: { local: r.local, session: r.local, onChanged: { addListener() {} } } });
    for (const call of [{ t: 'storage', area: 'constructor', op: 'get', args: [] }, { t: 'storage', area: 'local', op: 'constructor', args: [] }]) await w.arrived({ ticket: 1, tab: 1, frame: 0, tabUrl: '', title: '', url: 'https://a.example/', call: call as never });
    expect(answers).toEqual(Array(2).fill('{"error":"no such storage"}'));
  });

  it('asks a window’s scripts: by return, by promise, one frame or all', async () => {
    const r = rig();
    const [top, frame] = [await r.open(3), await r.open(3, 5)];
    top.runtime.onMessage.addListener(() => undefined);
    frame.runtime.onMessage.addListener((m: unknown) => (m === 'state' ? Promise.resolve({ playing: true }) : m === 'bad' ? Promise.reject(new Error('broken')) : undefined));
    expect(await r.background.send(3, 'state', page)).toEqual({ playing: true });
    expect(await r.background.send(3, 'other', page)).toBeUndefined();
    expect(await r.background.send(3, 'state', page, 0)).toBeUndefined();
    await expect(r.background.send(3, 'bad', page, 5)).rejects.toThrow('broken');
    top.runtime.onMessage.addListener((_m: unknown, _s: Sender, send: (v: unknown) => void) => (setTimeout(() => send('late'), 5), true));
    expect(await r.background.send(3, 'any', page, 0)).toBe('late');
  });

  it('says so when nobody is there, or the page went away before it answered', async () => {
    const r = rig();
    await expect(r.background.send(8, 'x', page)).rejects.toThrow('Receiving end does not exist');
    const site = await r.open(3);
    await expect(r.background.send(3, 'x', page)).rejects.toThrow('Receiving end does not exist');
    site.runtime.onMessage.addListener(() => new Promise(() => {}));
    const asked = r.background.send(3, 'x', page);
    await vi.waitFor(() => expect(r.frames.get('3:0')?.queue).toHaveLength(0));
    r.background.closed(3);
    await expect(asked).rejects.toThrow('Receiving end does not exist');
  });

  it('gives an odd piece of news to no listener twice', async () => {
    const news: SiteNews = { t: 'storage', changes: { a: 1 }, area: 'local' };
    let gave = false;
    const made = siteBrowser({ frame: 0, url: () => 'https://a.example/', post: async (text) => (JSON.parse(text).op === 'next' && !gave ? ((gave = true), JSON.stringify([news])) : new Promise<never>(() => {})) });
    const heard = vi.fn();
    made.browser.storage.onChanged.addListener(heard);
    void made.listen();
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
  });
});
