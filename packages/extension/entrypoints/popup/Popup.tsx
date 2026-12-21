import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { callModule } from '../../lib/modules/types.ts';
import type { TabAudioStatus } from '../../lib/capture/messages.ts';
import { formatList, formatPercent, formatUntil, languageName } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { TierNote } from '../../lib/onboarding/tier-note.tsx';
import { sessionsKey } from '../../lib/session-registry.ts';
import type { DueCounts } from '../../lib/review/badge.ts';
import { callReviews } from '../../lib/review/messages.ts';
import { ALL_HOSTS, companionOrigins, hostTurnedOn, loadSites, originPattern } from '../../lib/sites.ts';
import { VideoEstimate, VocabularyCheck } from './VideoEstimate.tsx';
import { ProgressLink } from '../../lib/knowledge/ProgressLink.tsx'; // W35
import { LanguageSwitch } from './LanguageSwitch.tsx'; // W56 (LANG-12)
import { LanguageOption, languageItems, useLanguageTiers } from '../../lib/language-choice.tsx'; // W56 (LANG-02)
import { switchLanguage } from '../../lib/language-switch.ts'; // W56
import { DEFAULT_SETTINGS, LANGUAGES, loadSettings, saveSettings, send, type PackStatus, type Request, type ReviewCounts, type Settings } from '../../lib/protocol.ts';

const megabytes = (bytes: number) => t('settings.about.megabytes', { n: Math.max(1, Math.round(bytes / 1e6)) });

function packText(pack: PackStatus | undefined): string {
  if (!pack) return '';
  const install = pack.pack?.install;
  if (install?.state === 'downloading' || install?.state === 'verifying')
    return install.total ? t('popup.pack.downloadingPercent', { percent: formatPercent(Math.round((100 * install.received) / install.total) / 100) }) : t('popup.pack.downloading');
  if (install?.state === 'failed') return install.error ?? t('popup.pack.failed');
  if (pack.state === 'ready') return t('popup.pack.ready');
  if (pack.pack?.latest) return t('popup.pack.notDownloaded');
  return t('popup.pack.none');
}

/** PLAT-17: offers the language's pack when it is not bundled or installed, and shows the download. */
function PackDownload({ lang, pack, onChange }: { lang: string; pack: PackStatus; onChange: (p: PackStatus) => void }) {
  const install = pack.pack?.install.state;
  const busy = install === 'downloading' || install === 'verifying';
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void send({ type: 'packStatus', lang }).then(onChange, () => {}), 500);
    return () => clearInterval(timer);
  }, [busy, lang, onChange]);
  if (pack.state === 'ready' || !pack.pack?.latest) return null;
  const size = pack.pack.downloadSize;
  return (
    // Stays (disabled) while the download runs, so keyboard focus is not lost.
    <Button
      data-variant="solid"
      disabled={busy}
      focusableWhenDisabled
      onClick={() =>
        void (async () => {
          await callModule({ type: 'packs:install', lang }).catch(() => {});
          onChange(await send({ type: 'packStatus', lang }));
        })()
      }
    >
      {size ? t('popup.pack.downloadSize', { size: megabytes(size) }) : t('popup.pack.download')}
    </Button>
  );
}

function reviewText(counts: ReviewCounts | undefined): { title: string; detail: ReactNode } {
  if (!counts) return { title: t('popup.reviews.title'), detail: '' };
  const ready = counts.due + counts.fresh;
  if (ready) return { title: t('popup.reviews.ready', { count: ready }), detail: counts.fresh ? t('popup.reviews.dueAndNew', { due: counts.due, fresh: counts.fresh }) : t('popup.reviews.dueNow') };
  if (!counts.total) return { title: t('popup.reviews.noCards'), detail: <Rich text={t('popup.reviews.noCardsHint')} tags={KBD} /> };
  return {
    title: t('popup.reviews.caughtUp'),
    detail: counts.nextDue ? t('popup.reviews.next', { when: formatUntil(counts.nextDue, Date.now()) }) : t('popup.reviews.waiting', { count: counts.waiting }),
  };
}

interface SiteInfo {
  tabId: number;
  host: string;
  pattern: string;
  /** Hosts of the page's iframes (shadow roots included), where players often live. */
  framePatterns: string[];
  /** Of those, frames big enough to be a player whose host is not granted. */
  unreachable: string[];
  /** Whether the page has a frame big enough to be a player at all. */
  playerFrame: boolean;
  builtIn: boolean;
  enabled: boolean;
  /** Turned on for every site. */
  everywhere: boolean;
  allHosts: boolean;
  /** Whether mitaii found a video in any frame of the tab. */
  hasVideo: boolean;
}

/**
 * MINE-06, Chromium only: protected videos (Netflix and the like) cannot be recorded from the page,
 * but the tab's sound can, once the learner asks from here (Chrome allows it only after a click on
 * the extension). The permission is asked for at that moment, never at install.
 */
function TabSound({ tabId }: { tabId: number }) {
  useT();
  const [status, setStatus] = useState<TabAudioStatus>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    if (import.meta.env.FIREFOX) return;
    callModule<TabAudioStatus>({ type: 'capture:tabStatus', tabId }).then(setStatus, () => setStatus(undefined));
  }, [tabId]);
  if (import.meta.env.FIREFOX || status?.supported === false) return null;
  const run = (type: 'capture:tabStart' | 'capture:tabStop') =>
    callModule<TabAudioStatus>({ type, tabId }).then(
      (next) => (setStatus(next), setProblem(undefined)),
      (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)),
    );
  // On a copy-protected video (reported by the overlay) the offer says why and stands out (W32).
  const protectedVideo = status?.protectedVideo === true;
  return (
    <div className="tab-sound" data-protected={protectedVideo || undefined}>
      {protectedVideo && <p className="tab-sound-why">{t('capture.popupProtected')}</p>}
      {status?.running ? (
        <Button data-variant="ghost" onClick={() => void run('capture:tabStop')}>
          {t('popup.tabSound.stop')}
        </Button>
      ) : (
        <Button
          data-variant={protectedVideo ? 'solid' : 'ghost'}
          onClick={() =>
            // The request must be the first thing the click does, or the browser refuses it.
            void browser.permissions
              .request({ permissions: ['tabCapture'] })
              .then((granted) => (granted ? run('capture:tabStart') : setProblem(t('popup.tabSound.denied'))))
          }
        >
          {t('popup.tabSound.start')}
        </Button>
      )}
      <p className="muted">{problem ?? (status?.running ? t('popup.tabSound.running') : t('popup.tabSound.hint'))}</p>
    </div>
  );
}

/** Runs in the page: iframes, inside open shadow roots too, with whether each could hold a player. */
function pageFrames(): { src: string; big: boolean }[] {
  const out: { src: string; big: boolean }[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const el of root.querySelectorAll('*')) {
      if (el instanceof HTMLIFrameElement) {
        const r = el.getBoundingClientRect();
        out.push({ src: el.src, big: r.width >= 320 && r.height >= 180 });
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  return out;
}

async function currentSite(): Promise<SiteInfo | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id == null || !tab.url) return undefined;
  const pattern = originPattern(tab.url);
  if (!pattern) return undefined;
  const host = new URL(tab.url).hostname;
  const builtIn = /(^|\.)youtube\.com$/.test(host);
  let frames: { src: string; big: boolean }[] = [];
  try {
    // Opening this popup lets us look at the page once, without any site permission.
    const [result] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: pageFrames });
    frames = (result?.result as typeof frames | undefined) ?? [];
  } catch {
    // Pages the browser keeps to itself.
  }
  const patternsOf = (list: typeof frames) => [...new Set(list.map((f) => originPattern(f.src)).filter((p): p is string => Boolean(p) && p !== pattern))];
  const [choice, granted, allHosts, stored] = await Promise.all([
    loadSites(),
    browser.permissions.contains({ origins: [pattern] }),
    browser.permissions.contains({ origins: [ALL_HOSTS] }),
    browser.storage.session.get(sessionsKey(tab.id)),
  ]);
  const unreachable: string[] = [];
  for (const p of patternsOf(frames.filter((f) => f.big))) if (!(await browser.permissions.contains({ origins: [p] }))) unreachable.push(p);
  return {
    tabId: tab.id,
    host,
    pattern,
    framePatterns: patternsOf(frames),
    unreachable,
    playerFrame: frames.some((f) => f.big),
    builtIn,
    enabled: builtIn || (granted && hostTurnedOn(choice, host)),
    everywhere: choice.all,
    allHosts,
    hasVideo: ((stored[sessionsKey(tab.id)] as unknown[] | undefined) ?? []).length > 0,
  };
}

const hostsOf = (patterns: string[]) => formatList(patterns.map((p) => p.replace(/^\*:\/\//, '').replace(/\/\*$/, '')));

// Permission requests must start straight from the click: Firefox refuses them after an await, and
// closes this popup when its prompt opens. So the background records the choice, not the popup.
function ask(origins: string[], site: SiteInfo, record?: Request & { type: 'setSite' }) {
  if (record) void send(record);
  void browser.permissions.request({ origins }).then((granted) => {
    if (granted) void send({ type: 'syncSites', tabId: site.tabId }).then(() => window.close());
  });
}

function SiteSection({ site }: { site: SiteInfo }) {
  useT();
  const openManager = async () => {
    await send({ type: 'openSubtitleManager', tabId: site.tabId });
    window.close();
  };
  if (site.enabled) {
    const turnOff = async () => {
      await send({ type: 'setSite', host: site.host, on: false, everywhere: false });
      window.close();
    };
    // The site is on but no video turned up, and a frame big enough for a player is out of reach.
    const playerOutOfReach = !site.builtIn && !site.hasVideo && site.playerFrame && (site.unreachable.length > 0 || !site.allHosts);
    return (
      <section className="site" aria-label={t('popup.site.label')}>
        <div className="site-row">
          <span className="muted">{site.everywhere ? t('popup.site.onAll') : t('popup.site.onHost', { host: site.host })}</span>
          <div className="site-actions">
            <Button onClick={openManager}>{t('popup.site.subtitles')}</Button>
            {!site.builtIn && (
              <Button data-variant="ghost" onClick={turnOff}>
                {site.everywhere ? t('popup.site.turnOffEverywhere') : t('popup.site.turnOff')}
              </Button>
            )}
          </div>
        </div>
        {playerOutOfReach && (
          <div className="site-hint">
            <span className="muted">{t('popup.site.noVideo')}</span>
            <div className="site-actions">
              {site.unreachable.length > 0 && <Button onClick={() => ask(site.unreachable, site)}>{t('popup.site.allowHosts', { hosts: hostsOf(site.unreachable) })}</Button>}
              {!site.allHosts && (
                <Button data-variant={site.unreachable.length ? 'ghost' : undefined} onClick={() => ask([ALL_HOSTS], site)}>
                  {t('popup.site.allowAny')}
                </Button>
              )}
            </div>
          </div>
        )}
      </section>
    );
  }
  return (
    <section className="site" aria-label={t('popup.site.label')}>
      <div>
        <strong>{t('popup.site.offHost', { host: site.host })}</strong>
        <span className="muted">{t('popup.site.offHint')}</span>
      </div>
      <div className="site-actions">
        <Button data-variant="solid" onClick={() => ask([site.pattern, ...site.framePatterns, ...companionOrigins(site.host)], site, { type: 'setSite', host: site.host, on: true })}>
          {t('popup.site.turnOn')}
        </Button>
        <Button data-variant="ghost" onClick={() => ask([ALL_HOSTS], site, { type: 'setSite', on: true, everywhere: true })}>
          {t('popup.site.allSites')}
        </Button>
      </div>
    </section>
  );
}

export function Popup() {
  useT();
  const [site, setSite] = useState<SiteInfo>();

  useEffect(() => {
    void currentSite().then(setSite, () => {});
  }, []);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [pack, setPack] = useState<PackStatus>();
  const [counts, setCounts] = useState<ReviewCounts>();
  // SRS-31: reviews due per language, kept by the background's count (lib/review/badge.ts).
  const [due, setDue] = useState<DueCounts>({});
  useEffect(() => {
    void callReviews({ type: 'reviews:dueCounts' }).then((d) => setDue(d ?? {}), () => {});
  }, []);

  useEffect(() => {
    void loadSettings().then(setSettings);
  }, []);

  const lang = settings.targetLang;
  const tiers = useLanguageTiers(LANGUAGES.map((l) => l.code)); // W56 (LANG-02): each language's tier in the list
  useEffect(() => {
    let current = true;
    setPack(undefined);
    setCounts(undefined);
    send({ type: 'packStatus', lang }).then((p) => current && setPack(p), () => {});
    send({ type: 'reviewCounts', lang }).then((c) => current && setCounts(c), () => {});
    return () => {
      current = false;
    };
  }, [lang]);

  const change = (patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    void saveSettings(patch);
  };
  const review = reviewText(counts);

  return (
    <main className="popup">
      <h1>
        <img src="/icon/32.png" width="18" height="18" alt="" />
        mitaii
      </h1>

      {site && <SiteSection site={site} />}
      {site && <VideoEstimate tabId={site.tabId} lang={lang} hasVideo={site.hasVideo} />}
      {site?.hasVideo && <TabSound tabId={site.tabId} />}

      <section className="reviews" aria-label={t('popup.reviews.title')}>
        <div>
          <strong>{review.title}</strong>
          <span className="muted">{review.detail}</span>
        </div>
        <Button
          data-variant={counts && counts.due + counts.fresh ? 'solid' : undefined}
          onClick={async () => {
            await send({ type: 'openReviews' });
            window.close();
          }}
        >
          {t('popup.review')}
        </Button>
      </section>

      {/* W24 (MINE-07): watch a video file from the computer in the player page. */}
      <Button
        className="open-video"
        data-variant="ghost"
        onClick={() => void browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)('/player.html') }).then(() => window.close())}
      >
        {t('player.open')}
      </Button>
      {/* W46 (READ-03): read a pasted text, a file or a book in the reader page. */}
      <Button
        className="open-video"
        data-variant="ghost"
        onClick={() => void browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)('/reader.html') }).then(() => window.close())}
      >
        {t('reader.open')}
      </Button>
      {/* W48 (MANGA-01): the learner's own manga and comics. */}
      <Button
        className="open-video open-manga"
        data-variant="ghost"
        onClick={() => void browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)('/manga.html') }).then(() => window.close())}
      >
        {t('manga.popupLink')}
      </Button>
      {/* W45 (DICT-18): search the dictionary, and the words looked up. */}
      <Button
        className="open-video open-dictionary"
        data-variant="ghost"
        onClick={() => void browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)(`/dictionary.html?lang=${encodeURIComponent(lang)}`) }).then(() => window.close())}
      >
        {t('dictPage.popupLink')}
      </Button>
      {/* W55 (DISC-09): everything watched and read, word lists, search and listening drills. */}
      <Button
        className="open-video open-library"
        data-variant="ghost"
        onClick={() => void browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)('/library.html') }).then(() => window.close())}
      >
        {t('library.popupLink')}
      </Button>

      <VocabularyCheck lang={lang} />
      <ProgressLink lang={lang} />

      <LanguageSwitch lang={lang} nativeLang={settings.nativeLang} due={due} onSwitch={(targetLang) => change({ targetLang })} />

      <section className="settings" aria-label={t('popup.settings.label')}>
        <Field className="setting">
          <FieldLabel>{t('popup.enabled')}</FieldLabel>
          <Switch checked={settings.enabled} onCheckedChange={(enabled) => change({ enabled })}>
            <SwitchThumb />
          </Switch>
        </Field>
        <Field className="setting">
          <FieldLabel>{t('popup.learning')}</FieldLabel>
          <Select value={settings.targetLang} items={languageItems()} onValueChange={(value) => value && (void switchLanguage(String(value), settings.targetLang).catch(() => {}), change({ targetLang: String(value) }))}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code} value={l.code} label={languageName(l.code)}>
                  <LanguageOption code={l.code} support={tiers[l.code]} extra={due[l.code]?.due ? ` · ${t('popup.languageDue', { count: due[l.code]!.due })}` : ''} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <TierNote lang={lang} version={pack?.state} className="tier-note muted" />
        <Field className="setting">
          <FieldLabel>{t('popup.translation')}</FieldLabel>
          <Switch checked={settings.showTranslation} onCheckedChange={(showTranslation) => change({ showTranslation })}>
            <SwitchThumb />
          </Switch>
        </Field>
      </section>

      <footer className="popup-footer">
        <div className="pack-status">
          <p className="status muted">{packText(pack)}</p>
          {pack && <PackDownload lang={lang} pack={pack} onChange={setPack} />}
        </div>
        <Button data-variant="ghost" onClick={() => void browser.runtime.openOptionsPage().then(() => window.close())}>
          {t('popup.openSettings')}
        </Button>
      </footer>
    </main>
  );
}
