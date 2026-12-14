/** The interface languages mitaii has. Add a language here, in `index.ts` (its loader) and under `locales/`. */
export const LOCALES = [
  { code: 'en', name: 'English' },
  { code: 'de', name: 'Deutsch' },
] as const;

/** A language code as the browser writes it (`de`, later `pt-BR`); its folder under `_locales` uses `_`. */
export type Locale = (typeof LOCALES)[number]['code'];

export const SOURCE_LOCALE: Locale = 'en';

export function isLocale(code: unknown): code is Locale {
  return LOCALES.some((l) => l.code === code);
}
