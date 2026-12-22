/**
 * The learner's own language for meanings (LANG-04), and whether to show definitions written in
 * the language being learned (DICT-12). Kept under the `glossLanguage` storage key.
 *
 * Packs have English meanings; a pack may also carry files of meanings in other languages (from
 * JMdict, HanDeDict, CFDICT and the German Wiktionary; see the About screen). Where the chosen
 * language has no meaning for a word, the English one is shown and labelled as English.
 *
 * The React controls for these settings are in `gloss-language-setting.tsx`; their texts are in
 * the interface catalogue (`lib/i18n/en/glossLanguage.ts`). This file is also loaded by content
 * scripts, so it does not import the catalogue itself.
 */
import type { Entry, PackManifest } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';

export const GLOSS_SETTINGS_KEY = 'glossLanguage';

export interface GlossSettings {
  /** ISO 639-1 code of the learner's own language; `''` follows the browser's language. */
  lang: string;
  /** Show definitions written in the language being learned, where the pack has them. */
  monolingual: boolean;
  /**
   * W75 (LANG-13): a language learned through another one than the learner's own: Japanese with German
   * meanings, `{ ja: 'de' }`. Its second subtitle line is in that language too (`loadSettings`).
   */
  through?: Record<string, string>;
}

export const DEFAULT_GLOSS_SETTINGS: GlossSettings = { lang: '', monolingual: false };

/** Languages some pack has meanings in, with their names in English and in themselves. */
export const GLOSS_LANGUAGES: { code: string; name: string; native: string }[] = [
  { code: 'en', name: 'English', native: 'English' },
  { code: 'cs', name: 'Czech', native: 'Čeština' },
  { code: 'de', name: 'German', native: 'Deutsch' },
  { code: 'es', name: 'Spanish', native: 'Español' },
  { code: 'fr', name: 'French', native: 'Français' },
  { code: 'hu', name: 'Hungarian', native: 'Magyar' },
  { code: 'it', name: 'Italian', native: 'Italiano' },
  { code: 'nl', name: 'Dutch', native: 'Nederlands' },
  { code: 'pl', name: 'Polish', native: 'Polski' },
  { code: 'pt', name: 'Portuguese', native: 'Português' },
  { code: 'ru', name: 'Russian', native: 'Русский' },
  { code: 'sl', name: 'Slovenian', native: 'Slovenščina' },
  { code: 'sv', name: 'Swedish', native: 'Svenska' },
  { code: 'tr', name: 'Turkish', native: 'Türkçe' },
  { code: 'uk', name: 'Ukrainian', native: 'Українська' },
];

/** A gloss language's English name (pages show `languageName` from `lib/i18n/format.ts` instead). */
export function glossLanguageName(code: string): string {
  return GLOSS_LANGUAGES.find((l) => l.code === code)?.name ?? code;
}

/** The browser's language when some pack has meanings in it, English otherwise. */
export function browserGlossLanguage(languages: readonly string[] = globalThis.navigator?.languages ?? []): string {
  for (const tag of languages) {
    const code = tag.toLowerCase().split('-')[0]!;
    if (GLOSS_LANGUAGES.some((l) => l.code === code)) return code;
  }
  return 'en';
}

export function normalizeGlossSettings(stored: Partial<GlossSettings> | undefined): GlossSettings {
  const lang = typeof stored?.lang === 'string' && (stored.lang === '' || GLOSS_LANGUAGES.some((l) => l.code === stored.lang)) ? stored.lang : '';
  const through = Object.fromEntries(Object.entries(stored?.through ?? {}).filter(([learned, code]) => learned !== code && GLOSS_LANGUAGES.some((l) => l.code === code)));
  return { lang, monolingual: stored?.monolingual === true, ...(Object.keys(through).length && { through }) };
}

export async function loadGlossSettings(): Promise<GlossSettings> {
  const stored = (await browser.storage.local.get(GLOSS_SETTINGS_KEY))[GLOSS_SETTINGS_KEY] as Partial<GlossSettings> | undefined;
  return normalizeGlossSettings(stored);
}

let writing: Promise<unknown> = Promise.resolve();

/** Change the settings; writes are queued so two quick changes do not lose one. */
export function updateGlossSettings(change: (s: GlossSettings) => GlossSettings): Promise<GlossSettings> {
  const run = writing.then(async () => {
    const next = normalizeGlossSettings(change(await loadGlossSettings()));
    await browser.storage.local.set({ [GLOSS_SETTINGS_KEY]: next });
    return next;
  });
  writing = run.catch(() => {});
  return run;
}

/** The learner's own language, with "same as the browser" resolved; for a `learned` language, the one it is learned through. */
export function ownLanguage(settings: GlossSettings, learned?: string): string {
  return (learned && settings.through?.[learned]) || settings.lang || browserGlossLanguage();
}

/** Learn a language through another one, or (undefined) through the learner's own again. */
export function learnThrough(settings: GlossSettings, learned: string, code: string | undefined): GlossSettings {
  const through = { ...settings.through };
  if (code && code !== learned) through[learned] = code;
  else delete through[learned];
  return { lang: settings.lang, monolingual: settings.monolingual, ...(Object.keys(through).length && { through }) };
}

/**
 * Which gloss file to use for a pack: the language itself when monolingual definitions are on and
 * the pack has them, else the learner's language when the pack has meanings in it. Undefined
 * means the pack's own meanings (English).
 */
export function glossFileFor(manifest: Pick<PackManifest, 'lang' | 'glossLang' | 'glosses'>, settings: GlossSettings): { lang: string; file: string } | undefined {
  const files = manifest.glosses ?? [];
  if (settings.monolingual) {
    const own = files.find((g) => g.lang === manifest.lang);
    if (own) return { lang: own.lang, file: own.file };
  }
  const lang = ownLanguage(settings, manifest.lang);
  if (lang === manifest.glossLang) return undefined;
  const file = files.find((g) => g.lang === lang);
  return file && { lang: file.lang, file: file.file };
}

/** The gloss languages a pack offers besides its own: for the settings page. */
export function glossLanguagesOf(manifest: Pick<PackManifest, 'glosses'>): string[] {
  return (manifest.glosses ?? []).map((g) => g.lang);
}

// ------------------------------------------------------------------ AI hook

/**
 * Translates meanings when no data exists in the learner's language (LANG-04's fallback). AI help
 * (W5) registers one with `setGlossTranslator`; until then, English meanings are shown, labelled.
 *
 * It receives entries whose senses are still in `entry.glossLang ?? manifest.glossLang` and
 * returns them with senses in `lang` and `glossLang` set to `lang` (or unchanged when it cannot).
 * It should label its output as machine-translated (e.g. a sense tag `ai`).
 */
export type GlossTranslator = (entries: Entry[], lang: string, packLang: string) => Promise<Entry[]>;

let translator: GlossTranslator | undefined;

export function setGlossTranslator(fn: GlossTranslator | undefined): void {
  translator = fn;
}

export function glossTranslator(): GlossTranslator | undefined {
  return translator;
}
