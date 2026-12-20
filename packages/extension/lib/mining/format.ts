/** W51: a size for the learner, in the interface language ("3.2 MB", "850 kB"). */
import { getLocale } from '../i18n/core.ts';

export function formatBytes(bytes: number): string {
  const locale = getLocale();
  if (bytes < 1e6) return new Intl.NumberFormat(locale, { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 0 }).format(Math.max(0, bytes) / 1e3);
  return new Intl.NumberFormat(locale, { style: 'unit', unit: 'megabyte', maximumFractionDigits: bytes < 1e8 ? 1 : 0 }).format(bytes / 1e6);
}
