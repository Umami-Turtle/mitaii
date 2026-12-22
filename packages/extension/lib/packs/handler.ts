/**
 * Background handler for the `packs:*` messages: language pack status, downloads and the data
 * sources shown on the About screen. Pages call these with `callModule`.
 *
 *   packs:info    { lang }        → PackInfo
 *   packs:list    {}              → PackInfo[] for every language with a pack here or on the release host
 *   packs:install { lang }        → PackInfo, once the download has started (poll packs:info for progress)
 *   packs:remove  { lang }        → PackInfo
 *   packs:warm    { lang }        → null, once the language is ready to answer (warm.ts)
 *   packs:sources {}              → PackCredits[] for every pack present
 */
import type { GlossFile, PackSource as DataSource } from '@mitaii/engine/view';
import { forgetLanguage, packInfo, packManifest, warmLanguage } from '../languages.ts';
import { loadGlossSettings, ownLanguage } from '../gloss-language.ts';
import type { ModuleHandler } from '../modules/types.ts';
import { installPack, releaseIndex } from './download.ts';
import { removePack, storedPacks } from './store.ts';
import type { PackInfo } from './types.ts';

/** Languages with a pack in this version of mitaii, whether bundled or downloadable. */
export const PACK_LANGUAGES = ['de', 'ja', 'zh'];

export interface PackCredits {
  lang: string;
  version: string;
  sources: DataSource[];
  glosses: GlossFile[];
}

async function languagesKnown(): Promise<string[]> {
  const langs = new Set(PACK_LANGUAGES);
  for (const p of await storedPacks().catch(() => [])) langs.add(p.lang);
  try {
    for (const p of (await releaseIndex()).languages) langs.add(p.lang);
  } catch {
    // Offline or not allowed to reach the release host: the known languages will do.
  }
  return [...langs].sort();
}

async function install(lang: string): Promise<PackInfo> {
  const settings = await loadGlossSettings();
  const glossLangs = [ownLanguage(settings, lang), ...(settings.monolingual ? [lang] : [])];
  void installPack(lang, glossLangs).then(
    () => forgetLanguage(lang),
    () => {},
  );
  // Let the download register before reporting, so the page sees it as started.
  await Promise.resolve();
  return packInfo(lang);
}

async function credits(): Promise<PackCredits[]> {
  const out: PackCredits[] = [];
  for (const lang of await languagesKnown()) {
    const manifest = await packManifest(lang);
    if (manifest) out.push({ lang, version: manifest.version, sources: manifest.sources, glosses: manifest.glosses ?? [] });
  }
  return out;
}

export const packsHandler: ModuleHandler = (message) => {
  const lang = typeof message.lang === 'string' ? message.lang : '';
  switch (message.type) {
    case 'packs:info':
      return packInfo(lang);
    case 'packs:list':
      return languagesKnown().then((langs) => Promise.all(langs.map(packInfo)));
    case 'packs:install':
      return install(lang);
    case 'packs:remove':
      return removePack(lang).then(() => {
        forgetLanguage(lang);
        return packInfo(lang);
      });
    case 'packs:warm': // W75 (PLAT-18)
      return warmLanguage(lang);
    case 'packs:sources':
      return credits();
    default:
      return undefined;
  }
};
