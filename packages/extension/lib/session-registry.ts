/**
 * Which tabs and frames have a video session, kept by the background for the subtitle
 * manager. Stored in session storage so it survives the background service restarting,
 * and so the manager window can watch it change.
 */
import { browser } from 'wxt/browser';
import type { SessionState } from './protocol.ts';

export interface FrameSession {
  frameId: number;
  state: SessionState;
}

export const sessionsKey = (tabId: number) => `sessions:${tabId}`;

let queue: Promise<unknown> = Promise.resolve();

export function updateSession(tabId: number, frameId: number, state: SessionState | null): Promise<void> {
  const run = queue.then(async () => {
    const key = sessionsKey(tabId);
    const stored = ((await browser.storage.session.get(key))[key] as FrameSession[] | undefined) ?? [];
    const next = stored.filter((s) => s.frameId !== frameId);
    if (state) next.push({ frameId, state });
    if (next.length) await browser.storage.session.set({ [key]: next });
    else await browser.storage.session.remove(key);
  });
  queue = run.catch(() => {});
  return run;
}

export function forgetTab(tabId: number): Promise<void> {
  const run = queue.then(() => browser.storage.session.remove(sessionsKey(tabId)));
  queue = run.catch(() => {});
  return run;
}

/**
 * W71: a tab that goes to another site takes its videos with it. The page says so when it is left, but a browser that keeps
 * the page for “back” does not always pass that on, and the next site would list the subtitles of the last one.
 */
export function watchLeavingTabs(): void {
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (change.status !== 'loading') return;
    void browser.storage.session.get(sessionsKey(tabId)).then((stored) => {
      const top = (stored[sessionsKey(tabId)] as FrameSession[] | undefined)?.find((s) => s.frameId === 0)?.state.pageUrl;
      if (top && leaves(top, tab.url)) return forgetTab(tabId);
    });
  });
}

/** Whether a tab's address (unknown for a site without access) is another site's than the page's. */
export function leaves(page: string, address: string | undefined): boolean {
  try {
    return !address || new URL(address).origin !== new URL(page).origin;
  } catch {
    return false;
  }
}

const managers = new Map<number, number>();

/** Open the subtitle manager for a tab, or bring its open one forward. */
export async function openManager(tabId: number): Promise<void> {
  const existing = managers.get(tabId);
  if (existing != null) {
    try {
      await browser.windows.update(existing, { focused: true });
      return;
    } catch {
      managers.delete(tabId);
    }
  }
  const url = browser.runtime.getURL(`/subtitles.html?tab=${tabId}`);
  // W70 (MOB-04): Firefox for Android has no windows; there it is a tab.
  if (!browser.windows?.create) return void (await browser.tabs.create({ url }));
  const win = await browser.windows.create({ url, type: 'popup', width: 460, height: 720 });
  if (win?.id != null) managers.set(tabId, win.id);
}

export function watchManagerWindows(): void {
  browser.windows?.onRemoved.addListener((windowId) => {
    for (const [tab, win] of managers) if (win === windowId) managers.delete(tab);
  });
}
