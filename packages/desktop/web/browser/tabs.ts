/**
 * `browser.tabs` and `browser.windows`: a tab is a window of the app, and both have the same number.
 *
 * `create` opens a window, as it opens a tab in a browser, and leaves the page that asked where it is.
 * An address outside mitaii goes to the learner's browser; YouTube to a window of the app's own where
 * there are such (src-tauri/src/sites.rs decides).
 */
import { event, type HostEvent } from './event.ts';
import type { HostInfo, Invoke, WindowRow } from './host.ts';
import { matchesUrl } from './match.ts';

export interface Tab {
  id: number;
  windowId: number;
  index: number;
  active: boolean;
  highlighted: boolean;
  pinned: boolean;
  incognito: boolean;
  url: string;
  title: string;
}

export function tabOf(row: Pick<WindowRow, 'id' | 'url' | 'title'>): Tab {
  return { id: row.id, windowId: row.id, index: 0, active: true, highlighted: true, pinned: false, incognito: false, url: row.url, title: row.title };
}

export interface TabQuery {
  url?: string | string[];
  active?: boolean;
  currentWindow?: boolean;
  lastFocusedWindow?: boolean;
  windowId?: number;
}

/** What the native side tells the background about windows. */
export interface WindowEvents {
  onRemoved: HostEvent<[number]>;
}

export function tabsAndWindows(host: HostInfo, invoke: Invoke, sendToTab: (tab: number, message: unknown) => Promise<unknown>, sendToSite?: (tab: number, message: unknown, frame?: number) => Promise<unknown>) {
  const removed = event<[tabId: number, info: { windowId: number; isWindowClosing: boolean }]>();
  const windowRemoved = event<[number]>();
  const rows = () => invoke<WindowRow[]>('windows');
  const rowOf = async (id: number) => {
    const row = (await rows()).find((r) => r.id === id);
    if (!row) throw new Error(`Invalid tab ID: ${id}`);
    return row;
  };
  const absolute = (url: string) => new URL(url, `${host.base}/`).href;
  const own = (url: string) => url === host.base || url.startsWith(`${host.base}/`);

  async function create(url: string, size?: { width?: number; height?: number }): Promise<Tab> {
    const address = absolute(url);
    if (!own(address)) {
      await invoke('open_external', { url: address });
      return tabOf({ id: -1, url: address, title: '' });
    }
    return tabOf({ id: await invoke<number>('open_window', { url: address, ...size }), url: address, title: '' });
  }

  const tabs = {
    create: ({ url }: { url?: string; active?: boolean; index?: number; windowId?: number; openerTabId?: number } = {}) => create(url ?? '/start.html'),
    async query(q: TabQuery = {}): Promise<Tab[]> {
      const patterns = q.url === undefined ? undefined : [q.url].flat();
      return (await rows())
        .filter((r) => !patterns || patterns.some((p) => matchesUrl(p, r.url)))
        .filter((r) => !q.lastFocusedWindow || r.focused)
        .filter((r) => !q.currentWindow || r.id === host.tab)
        .filter((r) => q.windowId === undefined || r.id === q.windowId)
        .filter(() => q.active !== false)
        .map(tabOf);
    },
    get: async (id: number) => tabOf(await rowOf(id)),
    getCurrent: async () => (host.tab ? tabOf({ id: host.tab, url: location.href, title: document.title }) : undefined),
    async update(id: number, change: { active?: boolean; url?: string }): Promise<Tab> {
      const row = await rowOf(id);
      if (change.url !== undefined) await invoke('navigate', { id, url: absolute(change.url) });
      if (change.active) await invoke('focus_window', { id });
      return tabOf({ ...row, ...(change.url !== undefined && { url: absolute(change.url) }) });
    },
    async remove(ids: number | number[]): Promise<void> {
      for (const id of [ids].flat()) await invoke('close_window', { id });
    },
    async sendMessage(id: number, message: unknown, options?: { frameId?: number }) {
      const site = sendToSite && (await rows()).some((r) => r.id === id && r.site);
      return site ? sendToSite(id, message, options?.frameId) : sendToTab(id, message);
    },
    onRemoved: removed as HostEvent<[number, { windowId: number; isWindowClosing: boolean }]>,
    onUpdated: event(),
    onActivated: event(),
    onCreated: event(),
  };

  const windows = {
    WINDOW_ID_CURRENT: -2,
    WINDOW_ID_NONE: -1,
    async create({ url, width, height }: { url?: string | string[]; type?: string; width?: number; height?: number; focused?: boolean } = {}) {
      const tab = await create([url ?? '/start.html'].flat()[0]!, { width, height });
      return { id: tab.id, focused: true, tabs: [tab], type: 'normal', incognito: false, alwaysOnTop: false };
    },
    async update(id: number, change: { focused?: boolean }) {
      const row = await rowOf(id);
      if (change.focused) await invoke('focus_window', { id });
      return { id, focused: change.focused ?? row.focused };
    },
    async get(id: number) {
      const row = await rowOf(id);
      return { id, focused: row.focused };
    },
    getAll: async () => (await rows()).map((r) => ({ id: r.id, focused: r.focused })),
    remove: (id: number) => invoke<void>('close_window', { id }),
    onRemoved: windowRemoved as HostEvent<[number]>,
    onFocusChanged: event(),
    onCreated: event(),
  };

  return {
    tabs,
    windows,
    /** A window was closed, however. */
    closed(id: number) {
      removed.fire(id, { windowId: id, isWindowClosing: true });
      windowRemoved.fire(id);
    },
  };
}
