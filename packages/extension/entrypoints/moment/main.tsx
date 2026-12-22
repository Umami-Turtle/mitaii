/**
 * W53 (PLAT-24): the moment page. A card's, bookmark's or lookup's link to a video on a site without an
 * adapter of its own comes here first: the moment is kept for this tab (lib/adapters/moment.ts), then
 * the video's address opens in its place, with the time in it where the site reads one. The any-site
 * adapter seeks there once the video is ready.
 */
import '../../lib/problems/watch.ts'; // W74 (ENG-09)
import '../../ui/global.css';
import '@ui-sdk/core/web.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { addressWithTime, MOMENT_PREFIX, momentTarget, type PendingMoment } from '../../lib/adapters/moment.ts';
import { loadProfiles } from '../../lib/adapters/profiles/use.ts'; // W71 (PLAT-11)
import { bindDocumentLanguage, ensureI18n } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';

const target = momentTarget(location.search);

function Moment() {
  const t = useT();
  return (
    <main className="moment">
      <p>{target ? t('moment.opening') : t('moment.broken')}</p>
      {target && (
        <p>
          <a href={target.url}>{target.url}</a>
        </p>
      )}
    </main>
  );
}

async function go(): Promise<void> {
  if (!target) return;
  try {
    const tab = await browser.tabs.getCurrent();
    if (tab?.id !== undefined && target.seconds > 0) {
      const pending: PendingMoment = { url: target.url, seconds: target.seconds, at: Date.now() };
      await browser.storage.session.set({ [`${MOMENT_PREFIX}${tab.id}`]: pending });
    }
  } catch {
    // Without the tab the address still opens; only the seek is lost.
  }
  location.replace(addressWithTime(target.url, target.seconds, await loadProfiles()) ?? target.url);
}

void ensureI18n().finally(() => {
  bindDocumentLanguage();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Moment />
    </StrictMode>,
  );
  void go();
});
