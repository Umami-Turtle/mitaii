/** What the app's hidden background page does beside running the extension's background script. */
import { invoke } from '@tauri-apps/api/core';
import { ensureI18n, onLocaleChange, t } from '../../../extension/lib/i18n/index.ts';
import { browser } from 'wxt/browser';
import { loadSync } from '../../../extension/lib/sync/settings.ts';
import { newsFrom } from './news.ts';
import { PLACES } from '../../../extension/lib/places.ts';

/** The menu bar's words, in the interface language (src-tauri/src/menu.rs). */
async function sendMenu(): Promise<void> {
  await invoke('menu_texts', {
    texts: {
      start: t('desktop.menu.start'),
      back: t('desktop.menu.back'),
      review: t('desktop.menu.review'),
      settings: t('desktop.menu.settings'),
      close: t('desktop.menu.close'),
      anywhere: t('desktop.menu.anywhere'),
      quit: t('desktop.menu.quit'),
      pages: t('desktop.menu.pages'),
      edit: t('desktop.menu.edit'),
      site: { back: t('desktop.menu.back'), reload: t('desktop.site.reload'), address: t('desktop.site.address'), subtitles: t('desktop.site.subtitles'), browser: t('desktop.site.browser') },
      places: PLACES.map((p) => ({ path: p.path.replace(/^\//, ''), name: t(p.name) })),
    },
  });
}

/** The sync's own alarm (lib/sync/handler.ts), now instead of later: a page's message never reaches itself. */
async function syncSoon(): Promise<void> {
  const planned = await browser.alarms.get('mitaii-data-sync');
  if (planned) await browser.alarms.create(planned.name, { when: Date.now(), periodInMinutes: planned.periodInMinutes });
}

void ensureI18n().finally(() => {
  void sendMenu();
  // Asks the desktop for the global keys again, when the learner had switched them on.
  void invoke('anywhere_start', { texts: { lookup: t('desktop.anywhere.lookupName'), screen: t('desktop.anywhere.screenName') } }).catch(() => {});
  // What the browser on this computer brought to their common place comes in soon, not at the next round.
  const news = newsFrom(() => invoke<{ ok?: { name: string }[] }>('bridge', { ask: { op: 'list', dir: 'ops' } }).then((a) => a.ok?.map((f) => f.name) ?? []));
  setInterval(() => {
    void loadSync().then(async (s) => s?.kind === 'app' && (await news()) && (await syncSoon())).catch(() => {});
  }, 15_000);
  onLocaleChange(() => void sendMenu());
});
