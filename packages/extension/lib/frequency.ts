/**
 * How common a word is, as a simple band (DICT-07).
 *
 * Packs carry each entry's rank in a frequency list (`Entry.freq`, 1 = the most common word,
 * from wordfreq; see the About screen). The rank is exact but means little on its own, so views
 * show a band and keep the rank for the full panel.
 *
 * The bands follow common vocabulary-size milestones: about 2,000 words cover most everyday
 * speech, and a learner who knows 10,000 rarely meets an unknown word that is not specialised.
 */
import type { Entry } from '@mitaii/engine/view';
import { getLocale, t } from './i18n/core.ts';

export type FrequencyBand = 'very-common' | 'common' | 'rare';

/** Highest rank in each band; anything beyond `common` is rare. */
export const BAND_LIMITS = { 'very-common': 2_000, common: 10_000 } as const;

/** Band names in the interface language. */
export const BAND_LABELS: Readonly<Record<FrequencyBand, string>> = {
  get 'very-common'() {
    return t('dict.band.very-common');
  },
  get common() {
    return t('dict.band.common');
  },
  get rare() {
    return t('dict.band.rare');
  },
};

/** The band for a rank; undefined when the word has no rank (not in the frequency list). */
export function frequencyBand(rank: number | undefined | null): FrequencyBand | undefined {
  if (rank == null || !Number.isFinite(rank) || rank < 1) return undefined;
  if (rank <= BAND_LIMITS['very-common']) return 'very-common';
  if (rank <= BAND_LIMITS.common) return 'common';
  return 'rare';
}

/** What a view needs to show an entry's frequency. */
export interface FrequencyInfo {
  band: FrequencyBand;
  /** "Very common", "Common", "Rare". */
  label: string;
  rank: number;
  /** For the full panel or a tooltip: "Very common: the 412th most frequent word". */
  detail: string;
}

const ordinal = new Intl.PluralRules('en', { type: 'ordinal' });
const SUFFIX: Record<string, string> = { one: 'st', two: 'nd', few: 'rd', other: 'th' };

/** `412` → "412th", `1001` → "1,001st". */
export function ordinalRank(rank: number): string {
  return `${rank.toLocaleString('en')}${SUFFIX[ordinal.select(rank)] ?? 'th'}`;
}

/**
 * A rank as an ordinal in the interface language: "412th" in English, "412." in German; other
 * languages get the bare number until someone writes their rule.
 */
export function localOrdinal(rank: number): string {
  const locale = getLocale();
  if (locale === 'en') return ordinalRank(rank);
  const n = rank.toLocaleString(locale);
  return locale === 'de' ? `${n}.` : n;
}

/** Frequency of an entry, or undefined when its pack has no rank for it. */
export function entryFrequency(entry: Pick<Entry, 'freq'>): FrequencyInfo | undefined {
  const band = frequencyBand(entry.freq);
  if (!band) return undefined;
  const rank = entry.freq!;
  const label = BAND_LABELS[band];
  return { band, label, rank, detail: t('dict.rankDetail', { band: label, rank: rank === 1 ? t('dict.rankFirst') : t('dict.rank', { ordinal: localOrdinal(rank) }) }) };
}
