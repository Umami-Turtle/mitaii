/**
 * The toolbar popup. From the top: the language and the settings; the page in the active tab; the
 * reviews; a search for everything else (UX-08); and mitaii's pages, the most used in front
 * (UX-14). Something shows only while it is of use: a dictionary that is ready, reviews without
 * cards or a finished vocabulary check take no room.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { formatUntil, languageName } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { KBD, Rich, useLocale } from '../../lib/i18n/react.tsx';
import { switchLanguage } from '../../lib/language-switch.ts';
import { openOnboarding } from '../../lib/onboarding/open.ts';
import { DEFAULT_SETTINGS, LANGUAGES, loadSettings, saveSettings, send, type PackStatus, type ReviewCounts, type Settings } from '../../lib/protocol.ts';
import type { DueCounts } from '../../lib/review/badge.ts';
import type { SyncView } from '../../lib/sync/messages.ts';
import { library } from '../../lib/library/client.ts';
import { callModule } from '../../lib/modules/types.ts';
import type { ProfileList } from '../../lib/profiles/names.ts';
import { callReviews } from '../../lib/review/messages.ts';
import { GearIcon } from './icons.tsx';
import { extensionUrl, openTab } from './open.ts';
import { LanguageOffer, LanguagePicker, useYourLanguages } from './LanguageSwitch.tsx';
import { PackNotice, Suggestion, SyncNotice, syncNeedsYou } from './Notices.tsx';
import { PageCard, readPage, useTabSound } from './PageCard.tsx';
import { Palette, type Action } from './Palette.tsx';
import { Places } from './Places.tsx';
import { currentSite, openSubtitles, turnOff, turnOnEverywhere, turnOnHere, type SiteInfo } from './site.ts';

const openReviews = () => send({ type: 'openReviews' }).then(() => window.close());

/** What is due, with its button; one quiet line when nothing is; how to make a card, while a video plays and there is none. */
function Reviews({ counts, watching }: { counts: ReviewCounts; watching: boolean }) {
  const ready = counts.due + counts.fresh;
  if (!ready && !counts.total && !watching) return null;
  return (
    <section className="reviews" data-ready={ready > 0 || undefined} aria-label={t('popup.reviews.title')}>
      {ready > 0 ? (
        <>
          <div>
            <strong>{t('popup.reviews.ready', { count: ready })}</strong>
            <span className="muted">{!counts.fresh ? t('popup.reviews.dueNow') : counts.due ? t('popup.reviews.dueAndNew', { due: counts.due, fresh: counts.fresh }) : t('popup.reviews.allNew')}</span>
          </div>
          <Button data-variant="solid" onClick={() => void openReviews()}>
            {t('popup.review')}
          </Button>
        </>
      ) : (
        <p className="muted">
          {counts.total ? (
            <>
              {t('popup.reviews.caughtUp')} · {counts.nextDue ? t('popup.reviews.next', { when: formatUntil(counts.nextDue, Date.now()) }) : t('popup.reviews.waiting', { count: counts.waiting })}
            </>
          ) : (
            <Rich text={t('popup.reviews.noCardsHint')} tags={KBD} />
          )}
        </p>
      )}
    </section>
  );
}

export function Popup() {
  const locale = useLocale();
  const [site, setSite] = useState<SiteInfo>();
  // The page was looked at, whatever came of it (the browser checks wait for this).
  const [looked, setLooked] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [pack, setPack] = useState<PackStatus>();
  const [counts, setCounts] = useState<ReviewCounts>();
  // SRS-31: reviews due per language, kept by the background's count (lib/review/badge.ts).
  const [due, setDue] = useState<DueCounts>({});
  const [asking, setAsking] = useState(false);
  // W74: where this browser syncs, and the people who use it; both only for those who set them up.
  const [sync, setSync] = useState<SyncView>();
  const [people, setPeople] = useState<ProfileList>();
  useEffect(() => {
    void currentSite().then(setSite, () => {}).finally(() => setLooked(true));
    void callReviews({ type: 'reviews:dueCounts' }).then((d) => setDue(d ?? {}), () => {});
    void loadSettings().then(setSettings);
    void callModule<SyncView>({ type: 'datasync:view' }).then((v) => setSync(v ?? undefined), () => {});
    void callModule<ProfileList>({ type: 'profiles:list' }).then((p) => setPeople(p ?? undefined), () => {});
  }, []);

  const lang = settings.targetLang;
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

  const change = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    void saveSettings(patch);
  }, []);
  const [mine, setRecent] = useYourLanguages(lang, due);
  const learn = useCallback(
    (to: string) => {
      // Remembers both languages as the learner's; saving the choice is the popup's, at once.
      void switchLanguage(to, lang).then(setRecent, () => {});
      change({ targetLang: to });
    },
    [lang, change],
  );
  const sound = useTabSound(site?.tabId, Boolean(site?.hasVideo));

  const actions = useMemo<Action[]>(() => {
    const list: Action[] = [
      { id: 'reviews', label: t('popup.review'), words: t('popup.act.review.syn'), run: openReviews },
      { id: 'settings', label: t('popup.openSettings'), words: t('popup.act.settings.syn'), run: () => browser.runtime.openOptionsPage().then(() => window.close()) },
      { id: 'enabled', label: settings.enabled ? t('popup.act.subtitlesOff') : t('popup.act.subtitlesOn'), words: t('popup.act.subtitles.syn'), run: () => change({ enabled: !settings.enabled }) },
      { id: 'translation', label: settings.showTranslation ? t('popup.act.translationOff') : t('popup.act.translationOn'), words: t('popup.act.translation.syn'), run: () => change({ showTranslation: !settings.showTranslation }) },
      { id: 'check', label: t('popup.vocabCheck'), words: t('popup.act.check.syn'), run: () => openOnboarding('check').then(() => window.close()) },
      { id: 'ear', label: t('popup.act.ear'), words: t('popup.act.ear.syn'), run: () => openTab(extensionUrl('/library.html#drills=missed')) },
      { id: 'journal', label: t('popup.act.journal'), words: t('popup.act.journal.syn'), run: () => openTab(extensionUrl('/write.html')) },
    ];
    if (site) {
      list.push({ id: 'read-page', label: t('popup.site.readPage'), words: t('popup.act.readPage.syn'), run: () => readPage(site) });
      if (site.enabled) list.push({ id: 'subtitles', label: t('popup.site.subtitles'), words: t('popup.act.subtitleFiles.syn'), run: () => openSubtitles(site) });
      if (!site.enabled) list.push({ id: 'turn-on', label: t('popup.site.turnOn'), run: () => turnOnHere(site) }, { id: 'turn-on-all', label: t('popup.site.allSites'), run: () => turnOnEverywhere(site) });
      else if (!site.builtIn) list.push({ id: 'turn-off', label: site.everywhere ? t('popup.site.turnOffEverywhere') : t('popup.site.turnOff'), run: () => turnOff(site) });
    }
    if (sync?.place) list.push({ id: 'sync', label: t('sync.now'), words: t('sync.syn'), run: () => {
        // The settings show how far it is, and what went wrong.
        void callModule({ type: 'datasync:now' }).catch(() => {});
        return openTab(extensionUrl('/options.html#data'));
      } });
    for (const p of people?.list ?? []) if (p.id !== people!.active) list.push({ id: `person:${p.id || 'first'}`, label: t('profiles.switchTo', { name: p.name || t('profiles.first') }), words: t('profiles.syn'), run: () => void callModule({ type: 'profiles:switch', id: p.id }).catch(() => {}) });
    if (site) list.push({ id: 'later', label: t('popup.act.later'), words: t('popup.act.later.syn'), run: () => void library.laterTab(site.tabId).then(() => window.close(), () => {}) });
    if (sound) list.push(sound.status?.running ? { id: 'sound', label: t('popup.tabSound.stop'), run: sound.stop } : { id: 'sound', label: t('popup.tabSound.start'), run: sound.start });
    const others = [...mine, ...LANGUAGES.map((l) => l.code).filter((code) => !mine.includes(code))].filter((code) => code !== lang);
    for (const code of others) list.push({ id: `learn:${code}`, label: t('langSwitch.choose', { language: languageName(code) }), words: languageName(code), run: () => learn(code) });
    return list;
  }, [settings.enabled, settings.showTranslation, site, sync?.place, people, sound?.status, mine.join(), lang, locale, change, learn]);

  return (
    <main className="popup" data-loaded={(looked && counts !== undefined) || undefined}>
      <header className="popup-head">
        <h1>
          <img src="/icon/32.png" width="18" height="18" alt="" />
          mitaii
        </h1>
        <LanguagePicker lang={lang} mine={mine} due={due} onSwitch={learn} />
        <Button className="icon-button" data-variant="ghost" aria-label={t('popup.openSettings')} title={t('popup.openSettings')} onClick={() => void browser.runtime.openOptionsPage().then(() => window.close())}>
          <GearIcon />
        </Button>
      </header>

      {/* While something is asked, the results have the popup to themselves. */}
      <div className="now" hidden={asking}>
        <LanguageOffer lang={lang} nativeLang={settings.nativeLang} onSwitch={learn} />
        <PackNotice lang={lang} pack={pack} onChange={setPack} />
        {site && <PageCard site={site} lang={lang} sound={sound} />}
        <section className="settings" aria-label={t('popup.settings.label')}>
          <Field className="setting">
            <FieldLabel>{t('popup.enabled')}</FieldLabel>
            <Switch checked={settings.enabled} onCheckedChange={(enabled) => change({ enabled })}>
              <SwitchThumb />
            </Switch>
          </Field>
          <Field className="setting">
            <FieldLabel>{t('popup.translation')}</FieldLabel>
            <Switch checked={settings.showTranslation} onCheckedChange={(showTranslation) => change({ showTranslation })}>
              <SwitchThumb />
            </Switch>
          </Field>
        </section>
        {counts && <Reviews counts={counts} watching={Boolean(site?.hasVideo)} />}
        {/* One thing at a time: without its dictionary there is nothing to check words with. */}
        {syncNeedsYou(sync) ? <SyncNotice /> : pack?.state === 'ready' && <Suggestion lang={lang} />}
      </div>

      <Palette lang={lang} actions={actions} onAsking={setAsking} />
      <div hidden={asking}>
        <Places lang={lang} />
      </div>
    </main>
  );
}
