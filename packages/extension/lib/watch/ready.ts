/**
 * W63 (DISC-03): "Get ready" from the player: the two minutes of priming the library has, for the video on
 * the page, before it starts.
 *
 * - `watch:ready` `{payload}` → null: keeps the video's lines for the priming page and opens it next to the tab.
 * - `watch:readyLines` → `ReadyPayload | null`: what the page asks for when it opens.
 * - `watch:readyBack` `{tabId}` → boolean: back to the video's tab, closing the priming page (false: the tab is gone).
 *
 * The lines wait in `storage.session`: they are gone when the browser closes, and never in a backup.
 */
import { browser } from 'wxt/browser';
import { callModule, type ModuleHandler } from '../modules/types.ts';
import type { SceneSource } from '../cards.ts';

export interface ReadyPayload {
  lang: string;
  title: string;
  /** The spoken lines, on the video's clock. */
  lines: { text: string; startMs: number; endMs: number }[];
  source?: Omit<SceneSource, 'startMs' | 'endMs'>;
  /** The video's tab, filled in by the background. */
  tabId?: number;
}

const KEY = 'watchReady';
const MAX_LINES = 4000;

export const ready = {
  open: (payload: ReadyPayload) => callModule<null>({ type: 'watch:ready', payload }),
  lines: () => callModule<ReadyPayload | null>({ type: 'watch:readyLines' }),
  back: (tabId: number) => callModule<boolean>({ type: 'watch:readyBack', tabId }),
};

export const readyHandler: ModuleHandler = (message, sender) => {
  switch (message.type) {
    case 'watch:ready': {
      const payload = message.payload as ReadyPayload;
      if (!payload?.lang || !Array.isArray(payload.lines)) return Promise.reject(new Error('watch:ready: no lines'));
      const { tab } = sender;
      return (async () => {
        await browser.storage.session.set({ [KEY]: { ...payload, lines: payload.lines.slice(0, MAX_LINES), tabId: tab?.id } });
        const url = (browser.runtime.getURL as (path: string) => string)('/library.html#ready');
        await browser.tabs.create({ url, ...(tab?.index != null && { index: tab.index + 1 }), ...(tab?.windowId != null && { windowId: tab.windowId }), ...(tab?.id != null && { openerTabId: tab.id }) });
        return null;
      })();
    }
    case 'watch:readyLines':
      return browser.storage.session.get(KEY).then((s) => (s[KEY] as ReadyPayload | undefined) ?? null);
    case 'watch:readyBack':
      return (async () => {
        const tab = await browser.tabs.update(Number(message.tabId), { active: true }).catch(() => undefined);
        if (!tab) return false;
        if (sender.tab?.id != null) await browser.tabs.remove(sender.tab.id).catch(() => {});
        return true;
      })();
    default:
      return undefined;
  }
};
