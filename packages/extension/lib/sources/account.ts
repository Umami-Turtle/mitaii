/**
 * W63 (ACQ-25): the learner's own OpenSubtitles account, which allows more downloads a day than none, and
 * what is left of today's downloads.
 *
 * Signing in sends the name and password to OpenSubtitles once; the password is never kept. The answer is a
 * token that lasts a day; it stays in `storage.local` of this browser (`openSubtitlesAccount`), goes only to
 * OpenSubtitles, and is not part of a backup (backups hold the database and named parts, not this).
 *
 * Messages: `sources:signIn` `{name, password}` → Account; `sources:signOut` → null.
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/index.ts';
import type { ModuleHandler } from '../modules/types.ts';
import { sourceKeys } from './search.ts';
import { USER_AGENT } from './types.ts';

export const ACCOUNT_KEY = 'openSubtitlesAccount';
export const LEFT_KEY = 'openSubtitlesLeft';
const HOST = 'api.opensubtitles.com';
const DAY_MS = 24 * 3_600_000;

export interface Account {
  name: string;
  /** Absent once OpenSubtitles ended the session: the name stays, to sign in again. */
  token?: string;
  /** Where requests go from now on: paying members have a server of their own. */
  host: string;
  /** Downloads a day. */
  allowed: number;
  vip: boolean;
  expires: number;
}

/** What OpenSubtitles said after the last download. */
export interface DownloadsLeft {
  left: number;
  resetAt?: number;
  /** Counted for the account, or for this internet address without one. */
  account: boolean;
}

/** When a token ends: it says so itself (a JWT's `exp`); a day from now if it cannot be read. */
export function tokenEnds(token: string, now = Date.now()): number {
  try {
    const body = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    if (typeof body.exp === 'number') return Math.min(body.exp * 1000, now + 30 * DAY_MS);
  } catch {
    // Not a token mitaii can read.
  }
  return now + DAY_MS;
}

export const signedIn = (a: Account | undefined, now = Date.now()): a is Account & { token: string } => Boolean(a?.token) && a!.expires > now;

export async function loadAccount(): Promise<Account | undefined> {
  return ((await browser.storage.local.get(ACCOUNT_KEY)) as Record<string, Account | undefined>)[ACCOUNT_KEY];
}

/** The session ended (the token was refused): only the name is kept. */
export async function endSession(): Promise<void> {
  const account = await loadAccount();
  if (!account) return;
  const { token: _token, ...rest } = account;
  await browser.storage.local.set({ [ACCOUNT_KEY]: { ...rest, expires: 0 } });
}

export async function noteLeft(left: DownloadsLeft): Promise<void> {
  await browser.storage.local.set({ [LEFT_KEY]: left });
}

/** What is left now; nothing once the count started over. */
export function leftNow(left: DownloadsLeft | undefined, account: Account | undefined, now = Date.now()): DownloadsLeft | undefined {
  if (!left || left.account !== signedIn(account, now)) return undefined;
  return left.resetAt !== undefined && left.resetAt <= now ? undefined : left;
}

interface LoginReply {
  user?: { allowed_downloads?: number; vip?: boolean };
  base_url?: string;
  token?: string;
}

export async function signIn(name: string, password: string, key: string | undefined, fetch: typeof globalThis.fetch): Promise<Account> {
  if (!key) throw new Error(t('watchMorePages.os.noKey'));
  const res = await fetch(`https://${HOST}/api/v1/login`, {
    method: 'POST',
    headers: { 'api-key': key, 'user-agent': USER_AGENT, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ username: name, password }),
  });
  if (res.status === 401 || res.status === 400) throw new Error(t('watchMorePages.os.wrong'));
  if (res.status === 429) throw new Error(t('errors.source.tooMany', { source: 'OpenSubtitles' }));
  if (!res.ok) throw new Error(t('errors.source.http', { source: 'OpenSubtitles', status: String(res.status) }));
  const reply = (await res.json()) as LoginReply;
  if (!reply.token) throw new Error(t('watchMorePages.os.wrong'));
  // The token goes to OpenSubtitles and nowhere else, whatever the answer says.
  const host = /^[a-z0-9-]+\.opensubtitles\.com$/.test(reply.base_url ?? '') ? reply.base_url! : HOST;
  const account: Account = { name, token: reply.token, host, allowed: reply.user?.allowed_downloads ?? 0, vip: Boolean(reply.user?.vip), expires: tokenEnds(reply.token) };
  await browser.storage.local.set({ [ACCOUNT_KEY]: account });
  await browser.storage.local.remove(LEFT_KEY);
  return account;
}

export async function signOut(key: string | undefined, fetch: typeof globalThis.fetch): Promise<void> {
  const account = await loadAccount();
  await browser.storage.local.remove([ACCOUNT_KEY, LEFT_KEY]);
  // The session is ended there too, where that still works.
  if (key && signedIn(account)) await fetch(`https://${account.host}/api/v1/logout`, { method: 'DELETE', headers: { 'api-key': key, 'user-agent': USER_AGENT, authorization: `Bearer ${account.token}` } }).catch(() => {});
}

export const accountHandler: ModuleHandler = (message) => {
  if (message.type !== 'sources:signIn' && message.type !== 'sources:signOut') return undefined;
  return (async () => {
    const key = (await sourceKeys()).opensubtitles;
    const fetch = globalThis.fetch.bind(globalThis);
    if (message.type === 'sources:signOut') return signOut(key, fetch).then(() => null);
    const { token: _token, ...account } = await signIn(String(message.name).trim(), String(message.password), key, fetch);
    return account;
  })();
};
