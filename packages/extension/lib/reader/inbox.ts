/**
 * Handing a selection or a page from the right-click menu (READ-20) to the reader page: the background
 * keeps what it read from the tab under `readerInbox:<id>` in `storage.local` (a page can be larger
 * than the session storage's quota), opens `reader.html?inbox=<id>`, and the reader page takes it out,
 * cleans it into a text and keeps it in its library. Anything not taken within a day is removed.
 */
import { browser } from 'wxt/browser';

export const INBOX_PREFIX = 'readerInbox:';
const DAY_MS = 86_400_000;

export interface InboxItem {
  /** `link` (W65, READ-26): only an address; the reader page fetches it. */
  kind: 'selection' | 'page' | 'link';
  /** The selected text (selection). */
  text?: string;
  /** The page's HTML without scripts and styles (page). */
  html?: string;
  url?: string;
  title?: string;
  /** The page's own `lang`. */
  lang?: string;
  /** Why the page could not be read, said on the reader page. */
  problem?: 'blocked' | 'empty';
  at: number;
}

export function inboxId(now = Date.now()): string {
  return `${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export async function putInbox(item: InboxItem, id = inboxId()): Promise<string> {
  await browser.storage.local.set({ [`${INBOX_PREFIX}${id}`]: item });
  return id;
}

/** Takes an item out (it is removed); undefined when it is not there (taken already, or too old). */
export async function takeInbox(id: string): Promise<InboxItem | undefined> {
  const key = `${INBOX_PREFIX}${id}`;
  const item = (await browser.storage.local.get(key))[key] as InboxItem | undefined;
  await browser.storage.local.remove(key);
  return item;
}

/** Removes items older than a day (a reader tab closed before it opened them). */
export async function sweepInbox(now = Date.now()): Promise<number> {
  const all = await browser.storage.local.get(null);
  const old = Object.entries(all)
    .filter(([key, value]) => key.startsWith(INBOX_PREFIX) && !(now - ((value as InboxItem | undefined)?.at ?? 0) < DAY_MS))
    .map(([key]) => key);
  if (old.length) await browser.storage.local.remove(old);
  return old.length;
}
