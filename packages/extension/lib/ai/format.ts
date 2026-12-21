/**
 * W58: numbers and money in the interface language, for AI help's parts in content scripts as well as
 * pages (it imports `i18n/core.ts`, not `i18n/index.ts`, which content scripts must not bundle).
 */
import { getLocale } from '../i18n/core.ts';

export function formatNumberIn(n: number, options: Intl.NumberFormatOptions = {}): string {
  try {
    return new Intl.NumberFormat(getLocale(), options).format(n);
  } catch {
    return String(n);
  }
}

/** US dollars: cents for amounts of a dollar or more, more digits for small ones ("$0.0031"). */
export function formatUsd(n: number): string {
  const digits = n === 0 ? 2 : n < 0.01 ? 4 : n < 1 ? 3 : 2;
  return formatNumberIn(n, { style: 'currency', currency: 'USD', minimumFractionDigits: n === 0 ? 2 : Math.min(2, digits), maximumFractionDigits: digits });
}

/** "12,000" tokens, rounded to two significant digits past a thousand. */
export function formatTokens(n: number): string {
  const rounded = n >= 1000 ? Number(n.toPrecision(2)) : Math.round(n);
  return formatNumberIn(rounded);
}
