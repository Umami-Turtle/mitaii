/**
 * Where this browser syncs (W74), in `storage.local` under `dataSync`. It holds the name and password or the
 * token the learner typed, so it is in no backup, no export, no report and no log; it leaves this browser only as
 * the `Authorization` of requests to the address beside it. The passphrase is not kept at all: only the keys
 * made from it, which the browser does not give out again (state.ts).
 */
import { browser } from 'wxt/browser';
import type { SyncErrorKind } from './format.ts';
import type { DeviceInfo, SyncReport } from './engine.ts';
import type { Hold } from './state.ts';

export const DATA_SYNC_KEY = 'dataSync';
export const DATA_SYNC_STATUS_KEY = 'dataSyncStatus';

export type PlaceKind = 'folder' | 'webdav' | 'server' | 'app'; // W84 (PLAT-05): the mitaii app on this computer

export interface SyncSettings {
  kind: PlaceKind;
  /** The address (WebDAV, server), or the folder's name for the page. */
  url: string;
  user?: string;
  password?: string;
  token?: string;
  /** This browser's name in the other ones' lists. */
  name: string;
  /** Bytes of pictures, sounds and books the place may hold; 0: none; null: no limit. */
  mediaLimit: number | null;
}

/** What the settings page shows, kept after each round. */
export interface SyncStatus {
  /** When the last round ended, and the last one that went well. */
  at?: number;
  okAt?: number;
  error?: { kind: SyncErrorKind; message: string };
  hold?: Hold;
  waiting?: string;
  encrypted?: boolean;
  devices?: DeviceInfo[];
  /** This browser's id among them. */
  device?: string;
  files?: SyncReport['files'];
  unreadable?: number;
}

export const GB = 1_000_000_000;
export const DEFAULT_MEDIA_LIMIT = GB;

export async function loadSync(): Promise<SyncSettings | undefined> {
  const s = (await browser.storage.local.get(DATA_SYNC_KEY))[DATA_SYNC_KEY] as Partial<SyncSettings> | undefined;
  if (!s || (s.kind !== 'folder' && s.kind !== 'webdav' && s.kind !== 'server' && s.kind !== 'app') || typeof s.url !== 'string') return undefined;
  return { ...s, kind: s.kind, url: s.url, name: typeof s.name === 'string' ? s.name : '', mediaLimit: s.mediaLimit === null || (typeof s.mediaLimit === 'number' && s.mediaLimit >= 0) ? s.mediaLimit : DEFAULT_MEDIA_LIMIT };
}
export const saveSync = (settings: SyncSettings) => browser.storage.local.set({ [DATA_SYNC_KEY]: settings });

export async function loadStatus(): Promise<SyncStatus> {
  return ((await browser.storage.local.get(DATA_SYNC_STATUS_KEY))[DATA_SYNC_STATUS_KEY] as SyncStatus | undefined) ?? {};
}
export const saveStatus = (status: SyncStatus) => browser.storage.local.set({ [DATA_SYNC_STATUS_KEY]: status });

/** Without what is secret: for the page. */
export type SyncPlace = Omit<SyncSettings, 'password' | 'token'>;
export const placeOf = ({ password: _p, token: _t, ...place }: SyncSettings): SyncPlace => place;

/** An address as typed, made whole: `https://` where nothing is said; undefined when it is none. */
export function cleanUrl(typed: string): string | undefined {
  const text = typed.trim();
  if (!text) return undefined;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(text);
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `${local ? 'http' : 'https'}://${text}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    // A name and password in the address would end up in what the page shows.
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.href.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

/** What the browser is asked for: that host, on any port (match patterns have none). */
export const originOf = (url: string): string => {
  const { protocol, hostname } = new URL(url);
  return `${protocol}//${hostname}/*`;
};

/** Whether what is sent to this address can be read on the way. */
export const isOpenHttp = (url: string): boolean => {
  const { protocol, hostname } = new URL(url);
  return protocol === 'http:' && !/^(localhost|127(\.\d+){3}|\[::1\])$/.test(hostname);
};
