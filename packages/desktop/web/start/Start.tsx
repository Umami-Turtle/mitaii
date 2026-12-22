/**
 * PLAT-04: the page the desktop app opens with. What was begun, what is due, and mitaii's pages;
 * a part with nothing in it is not shown. The pages open here, in this window; the menu and Alt+Home
 * lead back.
 */
import { invoke } from '@tauri-apps/api/core';
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { browser } from 'wxt/browser';
import { PLACE_ICONS } from '../../../extension/entrypoints/popup/icons.tsx';
import { LanguagePicker, useYourLanguages } from '../../../extension/entrypoints/popup/LanguageSwitch.tsx';
import { hasSites, missingMedia } from '../../../extension/lib/desktop.ts';
import { formatUntil, languageName } from '../../../extension/lib/i18n/format.ts';
import { useT } from '../../../extension/lib/i18n/react.tsx';
import { switchLanguage } from '../../../extension/lib/language-switch.ts';
import type { LibraryEntry } from '../../../extension/lib/library/catalog.ts';
import { library } from '../../../extension/lib/library/client.ts';
import { clock, percent } from '../../../extension/lib/library/ui.tsx';
import { countPlace, PLACES, placeUrl, type PlaceId } from '../../../extension/lib/places.ts';
import { loadSettings, send, type ReviewCounts } from '../../../extension/lib/protocol.ts';
import type { DueCounts } from '../../../extension/lib/review/badge.ts';
import { callReviews } from '../../../extension/lib/review/messages.ts';
import { toContinue } from './continue.ts';

/** A website to watch on, in a window of its own (src-tauri/src/sites.rs). What was typed is understood there. */
const openSite = (text: string) => invoke('open_site', { text });

function WatchOnSite() {
  const t = useT();
  const [text, setText] = useState('');
  return (
    <form
      className="site"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) void openSite(text).then(() => setText(''));
      }}
    >
      <Field>
        <FieldLabel>{t('desktop.start.site')}</FieldLabel>
        <div className="site-row">
          <Input value={text} placeholder={t('desktop.start.site.hint')} onChange={(e) => setText(e.currentTarget.value)} />
          <Button type="submit">{t('desktop.start.site.open')}</Button>
        </div>
      </Field>
    </form>
  );
}

function Continue({ entries }: { entries: LibraryEntry[] }) {
  const t = useT();
  if (!entries.length) return null;
  return (
    <section aria-labelledby="continue">
      <h2 id="continue">{t('desktop.start.continue')}</h2>
      <ul className="continue">
        {entries.map((e) => (
          <li key={e.id}>
            <a
              href={e.open}
              onClick={(event) => {
                // A video on a website goes on in the app, not in the browser.
                if (!hasSites || !/^https?:/.test(e.open ?? '')) return;
                event.preventDefault();
                void openSite(e.open!);
              }}
            >
              <span className="continue-kind">{PLACE_ICONS[e.kind === 'video' ? 'video' : e.kind === 'manga' ? 'manga' : 'reader']}</span>
              <span className="continue-text">
                <strong lang={e.lang}>{e.title}</strong>
                <span className="muted">
                  {t(`library.entry.${e.kind}`)} · {e.kind === 'video' && e.atMs !== undefined && e.durationMs ? t('library.entry.leftAt', { at: clock(e.atMs), length: clock(e.durationMs) }) : t('library.entry.read', { percent: percent(e.progress!) })}
                </span>
                <Progress value={Math.round(e.progress! * 100)} max={100} aria-label={t('library.entry.progress', { title: e.title })}>
                  <ProgressTrack>
                    <ProgressIndicator />
                  </ProgressTrack>
                </Progress>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Reviews({ counts }: { counts: ReviewCounts }) {
  const t = useT();
  const ready = counts.due + counts.fresh;
  if (!ready && !counts.total) return null;
  return (
    <section className="due" data-ready={ready > 0 || undefined} aria-label={t('popup.reviews.title')}>
      <p>
        <strong>{ready ? t('popup.reviews.ready', { count: ready }) : t('popup.reviews.caughtUp')}</strong>
        <span className="muted">
          {ready ? (!counts.fresh ? t('popup.reviews.dueNow') : counts.due ? t('popup.reviews.dueAndNew', { due: counts.due, fresh: counts.fresh }) : t('popup.reviews.allNew')) : counts.nextDue ? t('popup.reviews.next', { when: formatUntil(counts.nextDue, Date.now()) }) : t('popup.reviews.waiting', { count: counts.waiting })}
        </span>
      </p>
      {ready > 0 && (
        <Button data-variant="solid" render={<a href="/review.html" />}>
          {t('popup.review')}
        </Button>
      )}
    </section>
  );
}

function Pages({ lang }: { lang: string }) {
  const t = useT();
  const open = (id: PlaceId) => (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    // Counted first (the popup's order of pages uses it); leaving the page would cut the write short.
    void countPlace(id).finally(() => location.assign(placeUrl(id, lang)));
  };
  return (
    <nav aria-label={t('popup.places')}>
      <ul className="pages">
        {PLACES.map((p) => (
          <li key={p.id}>
            <a href={placeUrl(p.id, lang)} data-place={p.id} onClick={open(p.id)}>
              {PLACE_ICONS[p.id]}
              <span>
                <strong>{t(p.name)}</strong>
                <span className="muted">{t(p.about)}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Start() {
  const t = useT();
  const [lang, setLang] = useState<string>();
  const [entries, setEntries] = useState<LibraryEntry[]>();
  const [counts, setCounts] = useState<ReviewCounts>();
  const [due, setDue] = useState<DueCounts>({});
  const [mine, setRecent] = useYourLanguages(lang ?? '', due);

  useEffect(() => {
    const load = () => void loadSettings().then((s) => setLang(s.targetLang), () => {});
    load();
    void callReviews({ type: 'reviews:dueCounts' }).then((d) => setDue(d ?? {}), () => {});
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'settings' in changes) load();
    };
    browser.storage.onChanged.addListener(changed);
    return () => browser.storage.onChanged.removeListener(changed);
  }, []);

  const refresh = useCallback(() => {
    if (!lang) return () => {};
    let live = true;
    library.entries(lang).then((e) => live && setEntries(toContinue(e)), () => live && setEntries([]));
    send({ type: 'reviewCounts', lang }).then((c) => live && setCounts(c), () => {});
    return () => {
      live = false;
    };
  }, [lang]);
  useEffect(refresh, [refresh]);
  // Cards answered or a book read on in another window: up to date when the learner comes back here.
  useEffect(() => {
    addEventListener('focus', refresh);
    return () => removeEventListener('focus', refresh);
  }, [refresh]);

  if (!lang) return <main className="start" aria-busy="true" />;
  return (
    <main className="start" data-loaded={(entries !== undefined && counts !== undefined) || undefined}>
      <header>
        <h1>
          <img src="/icon/48.png" width="28" height="28" alt="" />
          mitaii
        </h1>
        <LanguagePicker
          lang={lang}
          mine={mine.filter(Boolean)}
          due={due}
          onSwitch={(to) => {
            setLang(to);
            void switchLanguage(to, lang).then(setRecent, () => {});
          }}
        />
        <Button data-variant="ghost" render={<a href="/options.html" />}>
          {t('desktop.menu.settings')}
        </Button>
      </header>
      {counts && <Reviews counts={counts} />}
      {entries && <Continue entries={entries} />}
      {entries && counts && !entries.length && !counts.total && <p className="welcome muted">{t('desktop.start.empty', { language: languageName(lang) })}</p>}
      <Pages lang={lang} />
      {hasSites && <WatchOnSite />}
      {missingMedia && <p role="note">{t('desktop.start.missingMedia', { name: missingMedia })}</p>}
    </main>
  );
}
