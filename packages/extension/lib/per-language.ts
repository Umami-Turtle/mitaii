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
import { modeSettings, type WatchSettings } from './watching.ts';

/** The settings that can be set per language. */
export const PER_LANGUAGE = ['readings', 'blurTranslation', 'gender'] as const;
export type PerLanguageKey = (typeof PER_LANGUAGE)[number];
export type LanguageValues = { [K in PerLanguageKey]?: boolean };

/**
 * Languages a setting does something for, where that is only some: readings exist for Japanese and
 * Chinese (and Latin letters over Russian, Korean, Arabic and Thai), gender colours for languages whose dictionary knows noun genders. A language missing from
 * this list (a new one) is offered every setting.
 */
export const APPLIES_TO: Partial<Record<PerLanguageKey, readonly string[]>> = {
  readings: ['ja', 'zh', 'ru', 'ko', 'ar', 'th'],
  gender: ['de', 'es', 'fr', 'ru', 'ar'],
};
const KNOWN_LANGUAGES = ['de', 'ja', 'zh', 'es', 'fr', 'ru', 'ko', 'ar', 'th'];

/** Whether a setting is worth showing for a language (`undefined`: all languages). */
export function appliesTo(key: PerLanguageKey, lang: string | undefined): boolean {
  const only = APPLIES_TO[key];
  return !lang || !only || only.includes(lang) || !KNOWN_LANGUAGES.includes(lang);
}

type WithLanguages = WatchSettings & { languages?: Record<string, LanguageValues> };

/** The languages' own values, cleaned of anything that is not a per-language boolean. */
export function languageValues(w: WatchSettings): Record<string, LanguageValues> {
  const stored = (w as WithLanguages).languages;
  const out: Record<string, LanguageValues> = {};
  if (!stored || typeof stored !== 'object') return out;
  for (const [lang, values] of Object.entries(stored)) {
    if (!values || typeof values !== 'object') continue;
    const clean: LanguageValues = {};
    for (const key of PER_LANGUAGE) if (typeof values[key] === 'boolean') clean[key] = values[key];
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
  return { ...w, overrides, colours };
}

/** Give one language its own value; the other languages keep theirs. */
export function setLanguageValue(w: WatchSettings, lang: string, key: PerLanguageKey, value: boolean): WatchSettings {
  const all = languageValues(w);
  return { ...w, languages: { ...all, [lang]: { ...all[lang], [key]: value } } } as WatchSettings;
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
