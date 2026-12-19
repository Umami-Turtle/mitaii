/**
 * The welcome page's (ONB-01..03) and the popup's comprehension estimate's (DISC-01) logic around
 * text: the steps, the next-step search, percentages and what a share of known words means. The
 * texts themselves are in the interface catalogue (`lib/i18n/en/onboarding.ts`, `popup.ts`).
 */
import { t } from '../i18n/index.ts';

/** The step names, for the progress line and screen readers. */
export const STEPS = ['onboarding.step.languages', 'onboarding.step.setup', 'onboarding.step.check', 'onboarding.step.result'] as const;

// ------------------------------------------------------------ next step

const SEARCHES: Record<string, [beginner: string, middle: string, advanced: string]> = {
  de: ['comprehensible input German beginner', 'Deutsch lernen B1 einfach erklärt', 'Dokumentation deutsch'],
  ja: ['comprehensible input Japanese beginner', '日本語 聴解 中級', '日本語 ドキュメンタリー'],
  zh: ['comprehensible input Chinese beginner', '中文 听力 中级', '中文 纪录片'],
};

/** Below this many words the beginner path is suggested first. **Assumed.** */
export const BEGINNER_BELOW = 800;

/** A YouTube search for videos at about this level (no recommendation engine: a search). */
export function suggestedSearch(lang: string, known: number): string | undefined {
  const terms = SEARCHES[lang];
  if (!terms) return undefined;
  const query = known < 2500 ? terms[0] : known < 6000 ? terms[1] : terms[2];
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

// ------------------------------------------------- per-video comprehension

/** Percent for showing: never rounds up to 100 while a word is unknown. */
export function percentOf(ratio: number): number {
  const p = Math.round(ratio * 100);
  return p === 100 && ratio < 1 ? 99 : p;
}

/**
 * What a share of known words means for watching, in plain words. `(evidence)` in DISC-01: about
 * 95% is watchable with support, 98% comfortable (Hu & Nation 2000 for reading; Webb & Rodgers 2009
 * for television).
 */
export function comprehensionAdvice(ratio: number): string {
  if (ratio >= 0.98) return t('popup.estimate.comfortable');
  if (ratio >= 0.95) return t('popup.estimate.watchable');
  if (ratio >= 0.9) return t('popup.estimate.stretch');
  return t('popup.estimate.hard');
}
