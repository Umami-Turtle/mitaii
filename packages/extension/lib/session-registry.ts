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
  const win = await browser.windows.create({ url: browser.runtime.getURL(`/subtitles.html?tab=${tabId}`), type: 'popup', width: 460, height: 720 });
  if (win?.id != null) managers.set(tabId, win.id);
}

export function watchManagerWindows(): void {
  browser.windows?.onRemoved.addListener((windowId) => {
    for (const [tab, win] of managers) if (win === windowId) managers.delete(tab);
  });
}
