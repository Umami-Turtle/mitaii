/**
 * A language's support tier in plain words (LANG-02), under a language choice: "Full support:
 * words are split by a tool made for this language…". Asks the background once per language (and
 * again when `version` changes, e.g. after a download); shows nothing until it knows, or if the
 * background cannot tell.
 */
import { useEffect, useState } from 'react';
import { Rich, useT } from '../i18n/react.tsx';
import { supportTiers, type LanguageSupport } from './messages.ts';
import { tierHint, UNTIL_TEXT } from './tiers.ts';

/** The support of one language, or undefined while unknown. */
export function useLanguageSupport(lang: string | undefined, version: unknown = undefined): LanguageSupport | undefined {
  const [support, setSupport] = useState<LanguageSupport>();
  useEffect(() => {
    if (!lang) return;
    let live = true;
    supportTiers([lang]).then(
      ([s]) => live && setSupport(s && s.lang === lang ? s : undefined),
      () => live && setSupport(undefined),
    );
    return () => {
      live = false;
    };
  }, [lang, version]);
  return support?.lang === lang ? support : undefined;
}

/** The sentence for a known support: the tier, what it means, and what a download would bring. */
export function TierText({ support }: { support: LanguageSupport }) {
  const t = useT();
  const upgrade = support.withPack && support.withPack !== 'basic' ? t(UNTIL_TEXT[support.withPack]) : '';
  return (
    <>
      <Rich text={t(tierHint(support.lang, support.tier))} tags={STRONG} />
      {upgrade && ` ${upgrade}`}
    </>
  );
}

const STRONG = { strong: (chunk: string) => <strong className="tier-name">{chunk}</strong> };

export function TierNote({ lang, version, className = 'tier-note' }: { lang: string | undefined; version?: unknown; className?: string }) {
  const support = useLanguageSupport(lang, version);
  if (!support || !lang) return null;
  return (
    <p className={className} data-tier={support.tier} aria-live="polite">
      <TierText support={support} />
    </p>
  );
}
