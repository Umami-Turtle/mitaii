/**
 * Interface text inside web pages (UX-01): the overlay, the word popup and the page lookup run in
 * content scripts, which are single files shipped into every page with a video. They import `t`
 * from `lib/i18n/core.ts`, which bundles only the English of the areas they show; another
 * language's texts for those areas are asked of the background (`overlay:texts`, see handler.ts),
 * which has every language anyway. So no translation ships inside a content script, and a new
 * language costs content scripts nothing.
 *
 * Never call `bindDocumentLanguage` here: the page's own `lang` belongs to the page.
 */
import { CONTENT_AREAS } from '../i18n/en/content.ts';
import { ensureI18n, extendI18n, getLocale, hasLocaleLoader, type LocaleTexts } from '../i18n/core.ts';
import { callModule } from '../modules/types.ts';

/** Keys of the areas content scripts show, by their prefix ("overlay.", "word.", …). */
export const CONTENT_PREFIXES: readonly string[] = [
  ...new Set(
    Object.values(CONTENT_AREAS)
      .flatMap((area) => Object.keys(area))
      .map((key) => key.slice(0, key.indexOf('.') + 1)),
  ),
];

/** The part of a language's texts content scripts need (for the background's `overlay:texts`). */
export function contentTexts(texts: LocaleTexts): LocaleTexts {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(texts)) if (CONTENT_PREFIXES.some((p) => key.startsWith(p))) out[key] = value;
  return out as LocaleTexts;
}

let ready: Promise<void> | undefined;

/**
 * Load the interface language for a content script, once. In a page or the background (where
 * `lib/i18n/index.ts` set the bundled loader) this is just `ensureI18n()`.
 */
export function ensureOverlayI18n(): Promise<void> {
  return (ready ??= (() => {
    if (!hasLocaleLoader()) extendI18n({ load: (locale) => callModule<LocaleTexts>({ type: 'overlay:texts', locale }) });
    return ensureI18n();
  })());
}

/** A number formatted for the interface language, e.g. a speed of 0.75 or 1.0002. */
export function formatDecimal(n: number, fractionDigits: { min?: number; max?: number } = {}): string {
  return new Intl.NumberFormat(getLocale(), { minimumFractionDigits: fractionDigits.min ?? 0, maximumFractionDigits: fractionDigits.max ?? 3 }).format(n);
}

/** A language's name in the interface language ("German", "Deutsch"); the code when unknown. */
export function languageNameOf(code: string | undefined): string {
  if (!code) return '';
  try {
    return new Intl.DisplayNames([getLocale()], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Joins a list for the interface language: "a, b and c". */
export function joinList(items: string[], type: Intl.ListFormatType = 'conjunction'): string {
  try {
    return new Intl.ListFormat(getLocale(), { type }).format(items);
  } catch {
    return items.join(', ');
  }
}

/** For tests: forget that the language was loaded. */
export function resetOverlayI18n(): void {
  ready = undefined;
}
