/**
 * UX-11: settings a learner may want to differ between languages (readings over words for Japanese
 * but not for Chinese, gender colours for German, the translation blurred for one language and clear
 * for another). Stored inside the watching settings as `watching.languages[lang]`; a language without
 * its own value uses the value for all languages (the setting as it was before), so existing installs
 * see nothing change and need no migration.
 *
 * The overlay applies them with `watchingFor(w, lang)` for the language of the line it shows; the
 * settings page edits them with `setLanguageValue` / `clearLanguage` (General section).
 *
 * Settings that only ever apply to one language stay global: the Chinese reading (pinyin or zhuyin)
 * and the tone settings exist only for Chinese.
 */
import { cleanFontName } from './line-font.ts';
import { FONTS, modeSettings, type AutoPause, type LineStyle, type WatchSettings } from './watching.ts';

/** The settings that can be set per language. */
export const PER_LANGUAGE = ['readings', 'blurTranslation', 'gender'] as const;
export type PerLanguageKey = (typeof PER_LANGUAGE)[number];
/** W70 (UX-13): values that are not switches; `size` is relative to the size set for all languages. */
export interface LanguageLook {
  font?: LineStyle['font'];
  fontName?: string;
  size?: number;
  autoPause?: AutoPause;
  hoverDelayMs?: number;
}
export type LanguageValues = { [K in PerLanguageKey]?: boolean } & LanguageLook;

/** What a language's text size may be, relative to the others'. */
export const SIZE_RANGE = { min: 0.7, max: 1.7 };

const LOOK: { [K in keyof LanguageLook]-?: (v: unknown) => LanguageLook[K] | undefined } = {
  font: (v) => (typeof v === 'string' && v in FONTS ? (v as LineStyle['font']) : undefined),
  fontName: (v) => cleanFontName(v) || undefined,
  size: (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(SIZE_RANGE.max, Math.max(SIZE_RANGE.min, v)) : undefined),
  autoPause: (v) => (v === 'off' || v === 'unknown' || v === 'every' ? v : undefined),
  hoverDelayMs: (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1000, Math.max(0, v)) : undefined),
};

/**
 * Languages a setting does something for, where that is only some: readings exist for Japanese and
 * Chinese (and Latin letters over Russian, Korean, Arabic and Thai), gender colours for languages whose dictionary knows noun genders. A language missing from
 * this list (a new one) is offered every setting.
 */
export const APPLIES_TO: Partial<Record<PerLanguageKey, readonly string[]>> = {
  readings: ['ja', 'zh', 'ru', 'ko', 'ar', 'th', 'uk', 'el', 'he', 'fa', 'ur', 'hi', 'lo', 'km', 'my', 'bo', 'yue'], // W75
  gender: ['de', 'es', 'fr', 'ru', 'ar', 'it', 'pt', 'pl', 'uk', 'el', 'nl', 'he', 'hi', 'ur'],
};
const KNOWN_LANGUAGES = ['de', 'ja', 'zh', 'es', 'fr', 'ru', 'ko', 'ar', 'th', 'it', 'pt', 'pl', 'uk', 'el', 'tr', 'he', 'fa', 'vi', 'nl', 'sv', 'hi', 'id', 'ur', 'lo', 'km', 'my', 'bo', 'yue'];

/** Whether a setting is worth showing for a language (`undefined`: all languages). */
export function appliesTo(key: PerLanguageKey, lang: string | undefined): boolean {
  const only = APPLIES_TO[key];
  return !lang || !only || only.includes(lang) || !KNOWN_LANGUAGES.includes(lang);
}

type WithLanguages = WatchSettings & { languages?: Record<string, LanguageValues> };

/** The languages' own values, cleaned of anything that is not a per-language value. */
export function languageValues(w: WatchSettings): Record<string, LanguageValues> {
  const stored = (w as WithLanguages).languages;
  const out: Record<string, LanguageValues> = {};
  if (!stored || typeof stored !== 'object') return out;
  for (const [lang, values] of Object.entries(stored)) {
    if (!values || typeof values !== 'object') continue;
    const clean: LanguageValues = {};
    for (const key of PER_LANGUAGE) if (typeof values[key] === 'boolean') clean[key] = values[key];
    for (const key of Object.keys(LOOK) as (keyof LanguageLook)[]) { const v = LOOK[key](values[key]); if (v !== undefined) Object.assign(clean, { [key]: v }); } // W70
    if (Object.keys(clean).length) out[lang] = clean;
  }
  return out;
}

/** The value for all languages (what a language without its own value uses). */
export function globalValue(w: WatchSettings, key: PerLanguageKey): boolean {
  return key === 'gender' ? w.colours.gender : modeSettings(w)[key];
}

/** The value in effect for one language: its own, or the one for all languages. */
export function valueFor(w: WatchSettings, key: PerLanguageKey, lang: string | undefined): boolean {
  const own = lang ? languageValues(w)[lang]?.[key] : undefined;
  return own ?? globalValue(w, key);
}

/**
 * The watching settings as one language sees them: its own values put in place of the global ones
 * (readings and the translation blur as overrides of the mode, which they win over in both modes).
 */
export function watchingFor(w: WatchSettings, lang: string | undefined): WatchSettings {
  const own = lang ? languageValues(w)[lang] : undefined;
  if (!own) return w;
  const overrides = { ...w.overrides };
  if (own.readings !== undefined) overrides.readings = own.readings;
  if (own.blurTranslation !== undefined) overrides.blurTranslation = own.blurTranslation;
  const colours = own.gender === undefined ? w.colours : { ...w.colours, gender: own.gender };
  // W70 (UX-13)
  if (own.autoPause !== undefined) overrides.autoPause = own.autoPause;
  const line = { ...w.line, ...(own.font && { font: own.font }), ...(own.fontName && { fontName: own.fontName }), ...(own.size && { size: own.size }) };
  return { ...w, overrides, colours, line, ...(own.hoverDelayMs !== undefined && { hoverDelayMs: own.hoverDelayMs }) };
}

/** Give one language its own value (`undefined`: take it away); the other languages keep theirs. */
export function setLanguageValue<K extends keyof LanguageValues>(w: WatchSettings, lang: string, key: K, value: LanguageValues[K]): WatchSettings {
  const all = languageValues(w);
  const own = { ...all[lang], [key]: value };
  if (value === undefined) delete own[key];
  return { ...w, languages: { ...all, [lang]: own } } as WatchSettings;
}

/** A language goes back to the values for all languages. */
export function clearLanguage(w: WatchSettings, lang: string): WatchSettings {
  const all = languageValues(w);
  delete all[lang];
  return { ...w, languages: all } as WatchSettings;
}

/** Languages that have a value of their own. */
export function languagesWithOwnValues(w: WatchSettings): string[] {
  return Object.keys(languageValues(w));
}
