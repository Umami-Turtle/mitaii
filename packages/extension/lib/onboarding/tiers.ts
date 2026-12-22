/**
 * How well mitaii supports a language right now (LANG-02), for the places where the learner picks
 * one: onboarding's language step, the toolbar popup and Settings → About.
 *
 * The engine decides the tier (`languageInfo`, the single source of truth): a dedicated analyser
 * with a dictionary pack is Full, the generic tokeniser with a pack (Wiktionary data) is Good,
 * anything without a pack is Basic. This module only says what is installed: a pack bundled or
 * downloaded, and whether one exists to download (then the page says what the tier will become).
 *
 * Pure and page-safe: the background fills in `TierSources` (handler.ts, `onboarding:tiers`);
 * pages call `supportTiers` in `messages.ts` and draw it with `TierNote` (tier-note.tsx).
 */
import type { SupportTier } from '@mitaii/engine/view';

export type { SupportTier };

export interface LanguageSupport {
  lang: string;
  /** The tier with what is installed now. */
  tier: SupportTier;
  /** The tier once the language's pack is downloaded, when one exists and is not installed. */
  withPack?: SupportTier;
}

export interface TierSources {
  /** The engine's `languageInfo(lang, hasPack).tier`. */
  tierOf(lang: string, hasPack: boolean): SupportTier;
  /** Whether a pack is installed (bundled or downloaded), and whether one can be downloaded. */
  pack(lang: string): Promise<{ installed: boolean; available: boolean }>;
}

export async function languageSupport(lang: string, sources: TierSources): Promise<LanguageSupport> {
  const pack = await sources.pack(lang).catch(() => ({ installed: false, available: false }));
  const tier = sources.tierOf(lang, pack.installed);
  if (pack.installed || !pack.available) return { lang, tier };
  const withPack = sources.tierOf(lang, true);
  return withPack === tier ? { lang, tier } : { lang, tier, withPack };
}

/** Message keys for a tier's name and its one-sentence explanation. */
export const TIER_TEXT = {
  full: { name: 'tier.full', hint: 'tier.fullHint' },
  good: { name: 'tier.good', hint: 'tier.goodHint' },
  basic: { name: 'tier.basic', hint: 'tier.basicHint' },
} as const satisfies Record<SupportTier, { name: string; hint: string }>;

/** W62: languages with rules of their own say what "Good" means for them, and what is still missing. */
const OWN_GOOD = {
  es: 'tier.good.es', fr: 'tier.good.fr', ru: 'tier.good.ru', ko: 'tier.good.ko', ar: 'tier.good.ar', th: 'tier.good.th',
  it: 'tier.good.it', pt: 'tier.good.pt', pl: 'tier.good.pl', uk: 'tier.good.uk', el: 'tier.good.el', nl: 'tier.good.nl', sv: 'tier.good.sv', tr: 'tier.good.tr', he: 'tier.good.he', fa: 'tier.good.fa', hi: 'tier.good.hi', id: 'tier.good.id', vi: 'tier.good.vi', yue: 'tier.good.yue',
} as const;

/** W75: languages whose dictionary is too small or too often wrong to be called good, though they have one. */
const OWN_BASIC = { ur: 'tier.basic.ur', lo: 'tier.basic.lo', km: 'tier.basic.km', my: 'tier.basic.my', bo: 'tier.basic.bo' } as const;

/** The explanation of a language's tier: its own where it has one, else the tier's. */
export function tierHint(lang: string, tier: SupportTier) {
  if (tier === 'basic' && lang in OWN_BASIC) return OWN_BASIC[lang as keyof typeof OWN_BASIC];
  return tier === 'good' && lang in OWN_GOOD ? OWN_GOOD[lang as keyof typeof OWN_GOOD] : TIER_TEXT[tier].hint;
}

/** What the tier will become once the pack is downloaded. */
export const UNTIL_TEXT = { full: 'tier.untilFull', good: 'tier.untilGood' } as const;
