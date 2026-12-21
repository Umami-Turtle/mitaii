/**
 * W56 (LANG-12) in the toolbar popup: the learner's languages as one-click buttons with what is due in
 * each, and the offer to switch when what is on screen is in another language ("This looks like
 * Spanish. Switch?"). Declining is remembered for the tab; switching is undone the same way.
 *
 * What is on screen: the shown subtitle track's language (or its lines, guessed), else the browser's
 * own detection of the page's language (`tabs.detectLanguage`, no permission needed).
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { languageName } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { detectContentLanguage, switchOffer } from '../../lib/language-guess.ts';
import { decline, declinedIn, loadRecent, RECENT_KEY, switchLanguage, yourLanguages } from '../../lib/language-switch.ts';
import { LANGUAGES } from '../../lib/protocol.ts';
import type { DueCounts } from '../../lib/review/badge.ts';
import { trackOfTab } from './VideoEstimate.tsx';

/** The language of the active tab's content, if it can be told. */
async function contentLanguage(tabId: number): Promise<ReturnType<typeof detectContentLanguage>> {
  const track = await trackOfTab(tabId).catch(() => undefined);
  if (track) {
    const found = detectContentLanguage({ trackLang: track.lang, text: track.lines.slice(0, 300).join('\n') });
    if (found) return found;
  }
  const detect = (browser.tabs as { detectLanguage?: (tabId: number) => Promise<string> }).detectLanguage;
  const page = detect ? await detect(tabId).catch(() => undefined) : undefined;
  return detectContentLanguage({ pageLang: page });
}

export function LanguageSwitch({ lang, nativeLang, due, onSwitch }: { lang: string; nativeLang: string; due: DueCounts; onSwitch: (lang: string) => void }) {
  useT();
  const [recent, setRecent] = useState<string[]>([]);
  const [offer, setOffer] = useState<{ tabId: number; lang: string }>();
  const [shortcut, setShortcut] = useState<string>();
  useEffect(() => {
    void (browser as Partial<typeof browser> | undefined)?.commands
      ?.getAll?.()
      .then((all) => setShortcut(all.find((c) => c.name === 'switch-language')?.shortcut || undefined))
      .catch(() => {});
  }, []);
  useEffect(() => {
    void loadRecent().then(setRecent);
    // The language list above saves the recent languages too, a moment after the choice.
    const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && RECENT_KEY in changes) void loadRecent().then(setRecent);
    };
    const events = (browser as Partial<typeof browser> | undefined)?.storage?.onChanged;
    events?.addListener(changed);
    return () => events?.removeListener(changed);
  }, [lang]);
  useEffect(() => {
    let live = true;
    setOffer(undefined);
    void (async () => {
      const [tab] = (await (browser as Partial<typeof browser> | undefined)?.tabs?.query({ active: true, currentWindow: true })) ?? [];
      if (tab?.id == null) return;
      const detected = await contentLanguage(tab.id);
      const offered = switchOffer(lang, detected, { own: nativeLang, offered: LANGUAGES.map((l) => l.code), declined: await declinedIn(tab.id) });
      if (live && offered) setOffer({ tabId: tab.id, lang: offered });
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [lang, nativeLang]);

  const go = (to: string) => {
    void switchLanguage(to, lang).then(setRecent, () => {});
    onSwitch(to);
  };
  const mine = yourLanguages(lang, recent, due);

  return (
    <>
      {offer && (
        <section className="language-offer" aria-live="polite">
          <p>{t('langSwitch.offer', { language: languageName(offer.lang) })}</p>
          <div className="row">
            <Button data-variant="solid" onClick={() => go(offer.lang)}>
              {t('langSwitch.switch', { language: languageName(offer.lang) })}
            </Button>
            <Button
              data-variant="ghost"
              onClick={() => {
                void decline(offer.tabId, offer.lang);
                setOffer(undefined);
              }}
            >
              {t('langSwitch.notNow')}
            </Button>
          </div>
        </section>
      )}
      {mine.length > 1 && (
        <section className="your-languages" aria-label={t('langSwitch.yours')}>
          <span className="muted">{t('langSwitch.yours')}</span>
          <div className="row">
            {mine.map((code) => {
              const d = due[code];
              const count = (d?.due ?? 0) + (d?.fresh ?? 0);
              return (
                <Button
                  key={code}
                  data-variant={code === lang ? 'solid' : 'outline'}
                  aria-pressed={code === lang}
                  aria-label={t('langSwitch.choose', { language: languageName(code) }) + (count ? `, ${t('langSwitch.due', { count })}` : '')}
                  onClick={() => code !== lang && go(code)}
                >
                  {languageName(code)}
                  {count > 0 && <span className="due-count"> · {count}</span>}
                </Button>
              );
            })}
          </div>
          {shortcut && <span className="muted">{t('langSwitch.shortcut', { key: shortcut })}</span>}
        </section>
      )}
    </>
  );
}
