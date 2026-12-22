/**
 * The desktop app's stand-in for the browser's extension interface: everything `packages/extension`
 * uses of `browser.*`, for mitaii's own pages only.
 *
 * What the extension uses, and what it gets here (counted 2026-12-22):
 * - `storage.local`, `.session`, `.onChanged`: IndexedDB (storage.ts)
 * - `runtime.sendMessage`, `.onMessage`, `tabs.sendMessage`: between windows (messages.ts)
 * - `runtime.connectNative`: the place shared with the browser (native.ts)
 * - `runtime.getURL`, `.getManifest`, `.id`, `.lastError`, `.openOptionsPage`, `.onInstalled`, `.onStartup`
 * - `alarms`: kept by the background page (alarms.ts)
 * - `tabs`, `windows`: a tab is a window (tabs.ts)
 * - `permissions`: only the learner's own machines are asked about (permissions.ts)
 * - `i18n.getUILanguage`: the system's language; `getMessage` from the extension's `_locales`
 * - `commands`: the shortcuts work while one of mitaii's windows is in front
 * - `scripting`: registering does nothing; the native side puts the site scripts in its windows with
 *   other sites itself (sites.ts, src-tauri/src/sites.rs)
 * - `action`, `contextMenus`, `declarativeNetRequest`, `tabCapture`, `offscreen`: absent, as in a
 *   browser without them. The extension checks for each before using it.
 */
import { alarms, type Alarms } from './alarms.ts';
import { event } from './event.ts';
import { isRemote, nativeNet, remoteFetch, type Net } from './fetch.ts';
import type { HostInfo, Invoke } from './host.ts';
import { messaging, type Sender } from './messages.ts';
import { connectNative } from './native.ts';
import { permissionsApi } from './permissions.ts';
import { openDatabase, storage, swapVersion, type Database } from './storage.ts';
import { siteWindows } from './sites.ts';
import { tabOf, tabsAndWindows } from './tabs.ts';
import { openWire, type Wire } from './wire.ts';

export interface Manifest {
  version: string;
  name: string;
  options_ui?: { page: string };
  commands?: Record<string, { suggested_key?: { default?: string }; description?: string }>;
  browser_specific_settings?: { gecko?: { id?: string } };
  [field: string]: unknown;
}

export interface Parts {
  host: HostInfo;
  manifest: Manifest;
  /** `_locales/<lang>/messages.json` by language. */
  messages: Record<string, Record<string, { message: string }>>;
  invoke: Invoke;
  wire?: Wire;
  db?: Database;
  net?: Net;
}

/** Whether a key press is a manifest shortcut such as `Alt+Shift+R`. */
export function isShortcut(shortcut: string, e: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'ctrlKey' | 'shiftKey' | 'metaKey'>, mac = false): boolean {
  const parts = shortcut.split('+').map((p) => p.trim());
  const key = parts.pop()!;
  const has = (name: string) => parts.includes(name);
  const ctrl = has('MacCtrl') || (has('Ctrl') && !mac);
  const meta = has('Command') || (has('Ctrl') && mac);
  return e.altKey === has('Alt') && e.shiftKey === has('Shift') && e.ctrlKey === ctrl && e.metaKey === meta && (e.code === `Key${key}` || e.code === `Digit${key}` || e.key === key);
}

export function makeBrowser({ host, manifest, messages, invoke, wire = openWire(host.tab), db = openDatabase(), net = nativeNet }: Parts) {
  const background = host.tab === 0;
  const id = manifest.browser_specific_settings?.gecko?.id ?? 'mitaii';
  const sender = (): Sender => ({ id, url: location.href, origin: host.base, frameId: 0, ...(!background && { tab: tabOf({ id: host.tab, url: location.href, title: document.title }) }) });
  const talk = messaging({ wire, sender });
  const store = storage(wire, host.run, db);
  const sites = background && host.sites ? siteWindows({ invoke, id, talk, storage: store }) : undefined;
  const sendToSite = sites
    ? (tab: number, message: unknown, frame?: number) => sites.send(tab, message, sender(), frame)
    : (tab: number, message: unknown, frame?: number) => talk.sendMessage({ type: 'mitaii-desktop:site', tab, frame, message, from: sender() });
  if (sites)
    talk.onMessage.addListener((message) => {
      const m = message as { type?: string; tab: number; frame?: number; message: unknown; from: Sender } | undefined;
      return m?.type === 'mitaii-desktop:site' ? sites.send(m.tab, m.message, m.from, m.frame) : undefined;
    });
  const { tabs, windows, closed } = tabsAndWindows(host, invoke, talk.sendToTab, host.sites ? sendToSite : undefined);
  const getURL = (path: string) => `${host.base}/${path.replace(/^\//, '')}`;

  // Alarms live in the background page; another page reaches them through a message of its own kind.
  const clock = alarms();
  const askClock = (method: keyof Omit<Alarms, 'onAlarm'>, args: unknown[]) => talk.sendMessage({ type: 'mitaii-desktop:alarms', method, args }) as Promise<never>;
  if (background)
    talk.onMessage.addListener((message) => {
      const m = message as { type?: string; method: keyof Omit<Alarms, 'onAlarm'>; args: never[] } | undefined;
      return m?.type === 'mitaii-desktop:alarms' ? (clock[m.method] as (...args: never[]) => Promise<unknown>)(...m.args) : undefined;
    });
  const clockHere: Alarms = background
    ? clock
    : { onAlarm: event(), create: (...a) => askClock('create', a), get: (...a) => askClock('get', a), getAll: () => askClock('getAll', []), clear: (...a) => askClock('clear', a), clearAll: () => askClock('clearAll', []) };

  const onInstalled = event<[{ reason: 'install' | 'update'; previousVersion?: string; temporary: boolean }]>();
  const onStartup = event<[]>();
  const onCommand = event<[command: string, tab?: ReturnType<typeof tabOf>]>();
  if (background)
    wire.onPost((m) => {
      const post = m as { t?: string; command: string; tab: ReturnType<typeof tabOf> } | undefined;
      if (post?.t === 'command') onCommand.fire(post.command, post.tab);
    });

  const language = () => navigator.language || 'en';
  const getMessage = (name: string): string => {
    if (name === '@@extension_id') return id;
    const lang = language().toLowerCase();
    const found = messages[lang.replace('-', '_')] ?? messages[lang.split('-')[0]!] ?? messages.en;
    return found?.[name]?.message ?? messages.en?.[name]?.message ?? '';
  };

  const browser = {
    runtime: {
      id,
      lastError: undefined,
      getURL,
      getManifest: () => ({ ...manifest, name: getMessage('extName') || manifest.name }),
      getPlatformInfo: async () => ({ os: host.os, arch: host.arch }),
      sendMessage: talk.sendMessage,
      onMessage: talk.onMessage,
      onInstalled,
      onStartup,
      onConnect: event(),
      connectNative: () => connectNative(invoke),
      openOptionsPage: async () => {
        const page = getURL(manifest.options_ui?.page ?? 'options.html');
        const [open] = await tabs.query({ url: `${page}*` });
        await (open ? tabs.update(open.id, { active: true }) : tabs.create({ url: page }));
      },
    },
    storage: { local: store.local, session: store.session, sync: store.sync, onChanged: store.onChanged },
    alarms: clockHere,
    tabs,
    windows,
    permissions: permissionsApi(invoke),
    i18n: { getUILanguage: language, getMessage },
    commands: {
      onCommand,
      getAll: async () => Object.entries(manifest.commands ?? {}).map(([name, c]) => ({ name, shortcut: c.suggested_key?.default ?? '', description: c.description })),
    },
    scripting: {
      getRegisteredContentScripts: async () => [],
      registerContentScripts: async () => {},
      unregisterContentScripts: async () => {},
      executeScript: async () => {
        throw new Error('Missing host permission for the tab');
      },
    },
  };

  return {
    browser,
    fetch: remoteFetch(net, globalThis.fetch.bind(globalThis), host.base),
    closed(tab: number): void {
      sites?.closed(tab);
      closed(tab);
    },
    /** A script in a window with another site calls (the background page only). */
    site: sites?.arrived,
    isRemote: (url: string) => isRemote(url, host.base),
    /** One of the extension's shortcuts, pressed in a window of the app. */
    onKey(e: KeyboardEvent): void {
      for (const [command, c] of Object.entries(manifest.commands ?? {})) {
        const shortcut = c.suggested_key?.default;
        if (!shortcut || e.repeat || !isShortcut(shortcut, e, host.os === 'mac')) continue;
        e.preventDefault();
        wire.post({ t: 'command', command, tab: tabOf({ id: host.tab, url: location.href, title: document.title }) });
      }
    },
    /**
     * The background's scripts have run: their listeners are in place. Tells them how the app was
     * started, as a browser tells an extension, and lets the messages in.
     */
    async started(): Promise<void> {
      await store.dropOldSessions();
      const before = await swapVersion(manifest.version, db);
      if (before === undefined) onInstalled.fire({ reason: 'install', temporary: false });
      else {
        if (before !== manifest.version) onInstalled.fire({ reason: 'update', previousVersion: before, temporary: false });
        onStartup.fire();
      }
      await wire.announceReady();
    },
  };
}
