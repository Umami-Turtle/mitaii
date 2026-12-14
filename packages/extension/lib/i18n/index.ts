/**
 * Interface text (UX-01): `t(key, params)` returns the text for the chosen interface language.
 *
 * - English (`en/`) is the source and is always bundled; other languages are loaded when chosen
 *   (`locales/<code>/index.ts`, its own chunk in extension pages).
 * - Keys and parameters are typed from the English text, so a missing key or parameter fails `tsc`.
 * - A key a language lacks shows in English, with one console warning per key.
 * - Plurals use `Intl.PluralRules` on the `count` parameter; numbers in parameters are formatted
 *   with `Intl.NumberFormat` for the language.
 *
 * The learner picks the language in settings (`setting.ts`); by default it follows the browser.
 * For extension pages and the background. The engine itself is `core.ts`: content scripts import
 * that instead, so they do not carry every page's texts and every language (see core.ts).
 */
import { en } from './en/index.ts';
import { extendI18n, type LocaleTexts } from './core.ts';
import type { Locale } from './locales.ts';

export * from './core.ts';

/** How to load each language other than English. Add a line here when adding a language. */
const LOADERS: Record<Exclude<Locale, 'en'>, () => Promise<{ default: LocaleTexts }>> = {
  de: () => import('./locales/de/index.ts'),
};

extendI18n({ texts: en, load: async (locale) => (await LOADERS[locale]()).default });
