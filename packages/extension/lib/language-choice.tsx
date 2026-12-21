/**
 * W56 (LANG-02, LANG-12): a language as it is offered in a language choice (welcome page, toolbar
 * popup, Settings): its name with its support tier ("Spanish · Good support"), so a learner sees
 * before choosing how much mitaii can do for it. The tiers come from the engine through the
 * background (`onboarding:tiers`), asked once for the whole list.
 */
import { useEffect, useState } from 'react';
import { languageName } from './i18n/format.ts';
import { t } from './i18n/index.ts';
import { useT } from './i18n/react.tsx';
import { LANGUAGES } from './protocol.ts';
import { supportTiers, type LanguageSupport } from './onboarding/messages.ts';
import { TIER_TEXT } from './onboarding/tiers.ts';

/** Each language's support, by code; empty until the background answers. */
export function useLanguageTiers(langs: readonly string[]): Record<string, LanguageSupport> {
  const [tiers, setTiers] = useState<Record<string, LanguageSupport>>({});
  const key = langs.join(',');
  useEffect(() => {
    let live = true;
    supportTiers([...langs]).then(
      (list) => live && setTiers(Object.fromEntries(list.map((s) => [s.lang, s]))),
      () => {},
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return tiers;
}

/** The tier words shown after a language's name: the tier now, or the one a download brings. */
export function tierLabel(support: LanguageSupport | undefined): string {
  if (!support) return '';
  const tier = support.withPack ?? support.tier;
  return support.withPack ? t('langChoice.withDownload', { tier: t(TIER_TEXT[tier].name) }) : t(TIER_TEXT[tier].name);
}

/**
 * The language list as a select's item data: the value and the plain name, which the trigger, typing
 * a name and agents use; the items drawn in the list add the tier (`LanguageOption`).
 */
export function languageItems(): { value: string; label: string }[] {
  return LANGUAGES.map((l) => ({ value: l.code, label: languageName(l.code) }));
}

/** "Spanish · Good support" for a select item. */
export function LanguageOption({ code, support, extra }: { code: string; support?: LanguageSupport; extra?: string }) {
  useT();
  const tier = tierLabel(support);
  return (
    <>
      {languageName(code)}
      {tier && <span className="tier-label"> · {tier}</span>}
      {extra}
    </>
  );
}
