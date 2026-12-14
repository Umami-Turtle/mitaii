/**
 * The extension's name and description for each interface language, as the browser's
 * `_locales/<lang>/messages.json` (the manifest says `__MSG_extName__`). The browser picks these by
 * its own language, not the learner's choice; they are what the add-on stores and the browser's
 * extension list show. Written to `public/_locales` by `write-manifest-locales.ts`; a test checks
 * the files match.
 */
import { en } from './en/index.ts';
import type { LocaleTexts } from './index.ts';
import { LOCALES, SOURCE_LOCALE, type Locale } from './locales.ts';

export interface ManifestMessages {
  extName: { message: string; description: string };
  extDescription: { message: string; description: string };
}

export function manifestMessages(texts: LocaleTexts): ManifestMessages {
  return {
    extName: { message: texts['manifest.name'] ?? en['manifest.name'], description: 'The extension’s name.' },
    extDescription: { message: texts['manifest.description'] ?? en['manifest.description'], description: 'The extension’s description in the browser and the add-on stores.' },
  };
}

/** `_locales` folder names use `_` where language tags use `-` (`pt-BR` → `pt_BR`). */
export function localeFolder(locale: Locale): string {
  return locale.replace('-', '_');
}

export async function allManifestMessages(): Promise<{ locale: Locale; folder: string; json: string }[]> {
  return Promise.all(
    LOCALES.map(async ({ code }) => {
      const texts: LocaleTexts = code === SOURCE_LOCALE ? en : (await import(`./locales/${code}/index.ts`)).default;
      return { locale: code, folder: localeFolder(code), json: `${JSON.stringify(manifestMessages(texts), null, 2)}\n` };
    }),
  );
}
