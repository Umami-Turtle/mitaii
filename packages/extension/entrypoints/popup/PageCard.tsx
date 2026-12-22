/**
 * The page in the active tab, as one card: whether mitaii is on there, how much of its video the
 * learner knows, and the one or two things worth doing now. What is needed rarely (turning a site
 * off, every site, recording the tab's sound) is in the card's menu.
 */
import { Button } from '@ui-sdk/react/button';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { TabAudioStatus } from '../../lib/capture/messages.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { callModule } from '../../lib/modules/types.ts';
import { MENU_PAGE, readFromTab } from '../../lib/reader/context-menu.ts';
import { DotsIcon } from './icons.tsx';
import { ALL_HOSTS } from '../../lib/sites.ts';
import { ask, hostsOf, openSubtitles, turnOff, turnOnEverywhere, turnOnHere, type SiteInfo } from './site.ts';
import { VideoEstimate } from './VideoEstimate.tsx';

export interface TabSound {
  status?: TabAudioStatus;
  problem?: string;
  start: () => void;
  stop: () => void;
}

/**
 * MINE-06, Chromium only: protected videos (Netflix and the like) cannot be recorded from the page,
 * but the tab's sound can, once the learner asks from here (Chrome allows it only after a click on
 * the extension). The permission is asked for at that moment, never at install.
 */
export function useTabSound(tabId: number | undefined, hasVideo: boolean): TabSound | undefined {
  const [status, setStatus] = useState<TabAudioStatus>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    if (import.meta.env.FIREFOX || tabId == null || !hasVideo) return;
    callModule<TabAudioStatus>({ type: 'capture:tabStatus', tabId }).then(setStatus, () => setStatus(undefined));
  }, [tabId, hasVideo]);
  if (import.meta.env.FIREFOX || tabId == null || !hasVideo || !status || status.supported === false) return undefined;
  const run = (type: 'capture:tabStart' | 'capture:tabStop') =>
    void callModule<TabAudioStatus>({ type, tabId }).then(
      (next) => (setStatus(next), setProblem(undefined)),
      (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)),
    );
  return {
    status,
    problem,
    // The request must be the first thing the click does, or the browser refuses it.
    start: () =>
      void browser.permissions
        .request({ permissions: ['tabCapture'] })
        .then((granted) => (granted ? run('capture:tabStart') : setProblem(t('popup.tabSound.denied')))),
    stop: () => run('capture:tabStop'),
  };
}

/** The active page in mitaii's reader. */
export async function readPage(site: SiteInfo): Promise<void> {
  const tab = await browser.tabs.get(site.tabId);
  await readFromTab(MENU_PAGE, { pageUrl: tab.url }, tab);
  window.close();
}

/** The sound of a protected video: the offer when cards need it, and Stop while it is recorded. */
function SoundRow({ sound }: { sound: TabSound }) {
  const { status, problem } = sound;
  // On a copy-protected video (reported by the overlay) the offer says why and stands out (W32).
  if (!status?.running && !status?.protectedVideo && !problem) return null;
  return (
    <div className="tab-sound" data-protected={status?.protectedVideo || undefined}>
      <p className="note" role="status">
        {problem ?? (status?.running ? t('popup.tabSound.running') : t('capture.popupProtected'))}
      </p>
      {status?.running ? (
        <Button data-variant="outline" onClick={sound.stop}>
          {t('popup.tabSound.stop')}
        </Button>
      ) : (
        <Button data-variant="solid" onClick={sound.start}>
          {t('popup.tabSound.start')}
        </Button>
      )}
    </div>
  );
}

export function PageCard({ site, lang, sound }: { site: SiteInfo; lang: string; sound: TabSound | undefined }) {
  useT();
  const video = site.hasVideo || site.pageVideo || site.playerFrame;
  // The site is on but no video turned up, and a frame big enough for a player is out of reach.
  const playerOutOfReach = site.enabled && !site.builtIn && !site.hasVideo && site.playerFrame && (site.unreachable.length > 0 || !site.allHosts);

  const menu: { value: string; label: string; run: () => unknown }[] = [];
  if (!site.enabled) menu.push({ value: 'everywhere', label: t('popup.site.allSites'), run: () => turnOnEverywhere(site) });
  // Page and video each have their own main button; the other one is in the menu.
  if (site.enabled && !site.hasVideo) menu.push({ value: 'subtitles', label: t('popup.site.subtitles'), run: () => openSubtitles(site) });
  if (video) menu.push({ value: 'read', label: t('popup.site.readPage'), run: () => readPage(site) });
  if (sound && !sound.status?.running && !sound.status?.protectedVideo) menu.push({ value: 'sound', label: t('popup.tabSound.start'), run: sound.start });
  if (site.enabled && !site.builtIn) menu.push({ value: 'off', label: site.everywhere ? t('popup.site.turnOffEverywhere') : t('popup.site.turnOff'), run: () => turnOff(site) });

  const state = site.enabled ? (site.everywhere ? t('popup.site.onAll') : t('popup.site.on')) : t('popup.site.off');
  return (
    <section className="page" aria-label={t('popup.site.label')}>
      <div className="page-head">
        <span className="dot" data-on={site.enabled || undefined} aria-hidden="true" />
        <strong className="host" title={site.host}>
          {site.host.replace(/^www\./, '')}
        </strong>
        <span className="muted page-state">{state}</span>
        {site.enabled && site.hasVideo && (
          <Button data-variant="outline" onClick={() => void openSubtitles(site)}>
            {t('popup.site.subtitles')}
          </Button>
        )}
        {menu.length > 0 && (
          <Menu onAction={(value) => void menu.find((m) => m.value === value)?.run()}>
            <MenuTrigger className="icon-button" data-variant="ghost" aria-label={t('popup.site.more')}>
              <DotsIcon />
            </MenuTrigger>
            <MenuContent align="end">
              {menu.map((m) => (
                <MenuItem key={m.value} value={m.value}>
                  {m.label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        )}
      </div>

      {site.enabled && <VideoEstimate tabId={site.tabId} lang={lang} hasVideo={site.hasVideo} />}
      {!site.enabled && <p className="note">{video ? t('popup.site.offHint') : t('popup.site.offPageHint')}</p>}
      {site.enabled && !video && <p className="note">{site.builtIn ? t('popup.site.openVideo') : t('popup.site.lookupHint')}</p>}

      {playerOutOfReach ? (
        <>
          <p className="note">{t('popup.site.noVideo')}</p>
          <div className="actions">
            {site.unreachable.length > 0 && <Button onClick={() => ask(site.unreachable, site)}>{t('popup.site.allowHosts', { hosts: hostsOf(site.unreachable) })}</Button>}
            {!site.allHosts && (
              <Button data-variant={site.unreachable.length ? 'ghost' : undefined} onClick={() => ask([ALL_HOSTS], site)}>
                {t('popup.site.allowAny')}
              </Button>
            )}
          </div>
        </>
      ) : (!site.enabled || (!video && !site.builtIn)) && (
        <div className="actions">
          {!site.enabled && (
            <Button data-variant={video ? 'solid' : 'outline'} onClick={() => turnOnHere(site)}>
              {t('popup.site.turnOn')}
            </Button>
          )}
          {!video && !site.builtIn && (
            <Button data-variant="outline" onClick={() => void readPage(site)}>
              {t('popup.site.readPage')}
            </Button>
          )}
        </div>
      )}
      {sound && <SoundRow sound={sound} />}
    </section>
  );
}
