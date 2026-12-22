/**
 * The interface-text engine (UX-01): `t()`, the language state and its loading, without the
 * catalogues of the extension pages. `index.ts` is this plus every English area and a loader for
 * each language; pages and the background import that.
 *
 * Why the split: content scripts are single files (docs/architecture.md, section 26), so whatever
 * they import ships inside every page with a video. Code that runs in a content script imports
 * `t` from here, which bundles only the areas content scripts show (`en/content.ts`) and no other
 * language; `lib/overlay/i18n.ts` then fetches the chosen language's texts for those areas from
 * the background. In a page or the background `index.ts` has added everything, so `t` from either
 * module is the same function with the same state.
 */
import { onDesktop } from '../desktop.ts'; // W84
import { content } from './en/content.ts';
import type { en } from './en/index.ts';
import { browserUiLanguage, readInterfaceLanguage, watchInterfaceLanguage } from './setting.ts';
import { isLocale, SOURCE_LOCALE, type Locale } from './locales.ts';
import type { Message, ParamsOf, ParamValue, Plural, PluralCategory } from './types.ts';

export { isLocale, LOCALES, SOURCE_LOCALE, type Locale } from './locales.ts';

export type Catalogue = typeof en;
export type Key = keyof Catalogue & string;
/** A complete or partial translation of every area. */
export type LocaleTexts = { [K in Key]?: Catalogue[K] extends string ? string : Plural };
/** Loads the texts of a language other than English. */
export type LocaleLoader = (locale: Exclude<Locale, 'en'>) => Promise<LocaleTexts>;

type Args<K extends Key> = [ParamsOf<Catalogue[K]>] extends [never] ? [params?: undefined] : [params: Record<ParamsOf<Catalogue[K]>, ParamValue>];

/** The English texts known here: the content scripts' areas, plus whatever `extendI18n` added. */
const source: Record<string, Message> = { ...content };
let loader: LocaleLoader | undefined;
let current: Locale = SOURCE_LOCALE;
let texts: LocaleTexts = {};
const warned = new Set<string>();
const listeners = new Set<() => void>();
const formats = new Map<string, { plural: Intl.PluralRules; number: Intl.NumberFormat }>();

/**
 * Add English texts and set how other languages load. `index.ts` adds every area with the bundled
 * loaders; a content script sets a loader that asks the background (`lib/overlay/i18n.ts`).
 */
export function extendI18n(options: { texts?: Record<string, Message>; load?: LocaleLoader }): void {
  if (options.texts) Object.assign(source, options.texts);
  if (options.load) loader = options.load;
}

/** Whether a loader for other languages is set. */
export function hasLocaleLoader(): boolean {
  return loader !== undefined;
}

function formatsFor(locale: Locale) {
  let f = formats.get(locale);
  if (!f) formats.set(locale, (f = { plural: new Intl.PluralRules(locale), number: new Intl.NumberFormat(locale) }));
  return f;
}

/** The interface language in use. */
export function getLocale(): Locale {
  return current;
}

/** Called whenever the language changes. Returns a function that stops listening. */
export function onLocaleChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The texts of one language, as shipped (for tests and tools). Without a loader, only English. */
export async function loadLocaleTexts(locale: Locale): Promise<LocaleTexts> {
  if (locale === SOURCE_LOCALE) return source as LocaleTexts;
  return loader ? loader(locale as Exclude<Locale, 'en'>) : {};
}

/** Switch the interface language. Unknown codes fall back to English. */
export async function setLocale(locale: string): Promise<void> {
  const next: Locale = isLocale(locale) ? locale : SOURCE_LOCALE;
  const loaded = next === SOURCE_LOCALE ? {} : await loadLocaleTexts(next);
  if (next === current && loaded === texts) return;
  current = next;
  texts = loaded;
  warned.clear();
  for (const listener of [...listeners]) listener();
}

/**
 * The language to use: the learner's choice if mitaii has it, otherwise the first of the browser's
 * languages it has (by primary subtag: `de-AT` uses `de`), otherwise English.
 */
export function resolveLocale(choice: string | undefined, browserLanguages: readonly string[]): Locale {
  if (choice && isLocale(choice)) return choice;
  for (const tag of browserLanguages) {
    if (isLocale(tag)) return tag;
    const base = tag.toLowerCase().split(/[-_]/)[0];
    if (isLocale(base)) return base;
  }
  return SOURCE_LOCALE;
}

/** The browser's languages: its interface language first, then the page's preferences. */
export function browserLanguages(): string[] {
  const ui = browserUiLanguage();
  return [...(ui ? [ui] : []), ...(globalThis.navigator?.languages ?? [])];
}

let started: Promise<void> | undefined;

/**
 * Read the learner's choice and load that language, once; later changes made in settings apply
 * everywhere on their own. Safe to call many times. Without extension storage (tests) the
 * browser's language decides.
 */
export function ensureI18n(): Promise<void> {
  return (started ??= (async () => {
    const choice = await readInterfaceLanguage().catch(() => undefined);
    await setLocale(resolveLocale(choice, browserLanguages())).catch((e: unknown) => console.warn('[mitaii] could not load the interface language', e));
    watchInterfaceLanguage((next) => void setLocale(resolveLocale(next, browserLanguages())).catch((e: unknown) => console.warn('[mitaii] could not load the interface language', e)));
  })());
}

/** Forget that `ensureI18n` ran and go back to English (tests). */
export function resetI18n(): void {
  started = undefined;
  current = SOURCE_LOCALE;
  texts = {};
  warned.clear();
}

function pick(message: Plural, count: number, locale: Locale): string {
  const category = formatsFor(locale).plural.select(count) as PluralCategory;
  return message[category] ?? message.other;
}

function fill(text: string, params: Record<string, ParamValue> | undefined, locale: Locale): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    if (value === undefined) return whole;
    return typeof value === 'number' ? formatsFor(locale).number.format(value) : value;
  });
}

/** Format a message that is not from the catalogue (tests, tools). */
export function formatMessage(message: Message, params: Record<string, ParamValue> | undefined, locale: Locale): string {
  const text = typeof message === 'string' ? message : pick(message, Number(params?.count ?? 0), locale);
  return fill(text, params, locale);
}

/** The text for `key` in the interface language, with `params` filled in. */
export function t<K extends Key>(key: K, ...[params]: Args<K>): string {
  if (onDesktop && `desktop.at.${key}` in source) key = `desktop.at.${key}` as K; // W84: the desktop app's wording
  let locale = current;
  let message: Message | undefined = locale === SOURCE_LOCALE ? undefined : texts[key];
  if (message === undefined) {
    if (locale !== SOURCE_LOCALE && !warned.has(key)) {
      warned.add(key);
      console.warn(`[mitaii] no ${locale} text for "${key}"; showing English`);
    }
    locale = SOURCE_LOCALE;
    message = source[key];
    if (message === undefined) return key;
  }
  return formatMessage(message, params as Record<string, ParamValue> | undefined, locale);
}

/** The English text for `key`, whatever the interface language (to compare with English from elsewhere). */
export function englishText<K extends Key>(key: K, ...[params]: Args<K>): string {
  const message = source[key];
  return message === undefined ? key : formatMessage(message, params as Record<string, ParamValue> | undefined, SOURCE_LOCALE);
}

/**
 * Keep `<html lang>` on the interface language, for screen readers and hyphenation. For mitaii's
 * own pages only: a content script must never change the page's language.
 */
export function bindDocumentLanguage(doc: Document = document): () => void {
  const apply = () => (doc.documentElement.lang = current);
  apply();
  return onLocaleChange(apply);
}
