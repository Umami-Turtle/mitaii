/** Numbers, dates, language names and lists in the interface language (`Intl`). */
import { getLocale, t } from './index.ts';

const cache = new Map<string, unknown>();
function cached<T>(key: string, make: () => T): T {
  let value = cache.get(key) as T | undefined;
  if (value === undefined) cache.set(key, (value = make()));
  return value;
}

export function formatNumber(n: number, options: Intl.NumberFormatOptions = {}): string {
  const locale = getLocale();
  return cached(`n|${locale}|${JSON.stringify(options)}`, () => new Intl.NumberFormat(locale, options)).format(n);
}

/** "75%" from 0.75. */
export function formatPercent(fraction: number): string {
  return formatNumber(fraction, { style: 'percent' });
}

export function formatDate(ms: number, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }): string {
  const locale = getLocale();
  return cached(`d|${locale}|${JSON.stringify(options)}`, () => new Intl.DateTimeFormat(locale, options)).format(ms);
}

/** "German, Japanese and Chinese". */
export function formatList(items: string[], type: Intl.ListFormatType = 'conjunction'): string {
  const locale = getLocale();
  return cached(`l|${locale}|${type}`, () => new Intl.ListFormat(locale, { type })).format(items);
}

/** A language's name in the interface language: `de` is "German" in English, "Deutsch" in German. */
export function languageName(code: string | undefined): string {
  if (!code) return '';
  const locale = getLocale();
  try {
    return cached(`lang|${locale}`, () => new Intl.DisplayNames(locale, { type: 'language' })).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * How long until a card comes back, short: "1 min", "14 h", "4.8 d", "1.8 mo", "1.1 y" (with the
 * interface language's decimal sign and abbreviations).
 */
export function formatInterval(days: number): string {
  const minutes = days * 1440;
  if (minutes < 1.5) return t('review.interval.min', { n: 1 });
  if (minutes < 59.5) return t('review.interval.min', { n: Math.round(minutes) });
  const hours = minutes / 60;
  if (hours < 23.5) return t('review.interval.h', { n: Math.round(hours) });
  const short = (n: number) => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));
  if (days < 30.5) return t('review.interval.d', { n: short(days) });
  if (days < 365) return t('review.interval.mo', { n: short(days / 30.44) });
  return t('review.interval.y', { n: short(days / 365.25) });
}

/** "in 3 h", or "now", for when the next review is. */
export function formatUntil(due: number, now: number): string {
  const days = (due - now) / 86_400_000;
  return days <= 0 ? t('review.until.now') : t('review.until.in', { interval: formatInterval(days) });
}
