/**
 * LANG-12 in the toolbar popup: the language being learned, in the header. Its list has the learner's
 * own languages first, with what is due in each, then every other one with how well it is supported
 * (LANG-02). And the offer to switch when what is on screen is in another language ("This looks like
 * Spanish. Switch?"). Declining is remembered for the tab; switching is undone the same way.
 *
 * What is on screen: the shown subtitle track's language (or its lines, guessed), else the browser's
 * own detection of the page's language (`tabs.detectLanguage`, no permission needed).
 */
import { Button } from '@ui-sdk/react/button';
import { Select, SelectContent, SelectGroup, SelectGroupLabel, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { languageName } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { LanguageOption, languageItems, useLanguageTiers } from '../../lib/language-choice.tsx';
import { detectContentLanguage, switchOffer } from '../../lib/language-guess.ts';
import { decline, declinedIn, loadRecent, yourLanguages } from '../../lib/language-switch.ts';
import { LANGUAGES } from '../../lib/protocol.ts';
import type { DueCounts } from '../../lib/review/badge.ts';
import { trackOfTab } from './VideoEstimate.tsx';

/**
 * The learner's languages: the active one, those switched to before, and those with cards due. And
 * the way to tell it of a switch: the stored list is read once, since read again on a switch it
 * could still be the one from before, without the language just left.
 */
export function useYourLanguages(lang: string, due: DueCounts): [string[], (recent: string[]) => void] {
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    void loadRecent().then(setRecent);
  }, []);
  return [yourLanguages(lang, recent, due), setRecent];
}

export function LanguagePicker({ lang, mine, due, onSwitch }: { lang: string; mine: string[]; due: DueCounts; onSwitch: (lang: string) => void }) {
  useT();
  const tiers = useLanguageTiers(LANGUAGES.map((l) => l.code));
  const option = (code: string) => {
    const count = (due[code]?.due ?? 0) + (due[code]?.fresh ?? 0);
    return (
      <SelectItem key={code} value={code} label={languageName(code)}>
        <LanguageOption code={code} support={tiers[code]} extra={count ? ` · ${t('langSwitch.due', { count })}` : ''} />
      </SelectItem>
    );
  };
  const others = LANGUAGES.map((l) => l.code).filter((code) => !mine.includes(code));
  return (
    <Select value={lang} items={languageItems()} onValueChange={(value) => value && value !== lang && onSwitch(String(value))}>
      <SelectTrigger className="language" aria-label={t('popup.learning')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {mine.length > 1 ? (
          <>
            <SelectGroup>
              <SelectGroupLabel>{t('langSwitch.yours')}</SelectGroupLabel>
              {mine.map(option)}
            </SelectGroup>
            <SelectGroup>
              <SelectGroupLabel>{t('langSwitch.others')}</SelectGroupLabel>
              {others.map(option)}
            </SelectGroup>
          </>
        ) : (
          LANGUAGES.map((l) => option(l.code))
        )}
      </SelectContent>
    </Select>
  );
}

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

export function LanguageOffer({ lang, nativeLang, onSwitch }: { lang: string; nativeLang: string; onSwitch: (lang: string) => void }) {
  useT();
  const [offer, setOffer] = useState<{ tabId: number; lang: string }>();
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
  if (!offer) return null;
  return (
    <section className="notice language-offer" aria-live="polite">
      <p>{t('langSwitch.offer', { language: languageName(offer.lang) })}</p>
      <div className="actions">
        <Button data-variant="solid" onClick={() => onSwitch(offer.lang)}>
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
  );
}
