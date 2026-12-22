/**
 * Site profiles between the two halves of an adapter (PLAT-11). The page-world half has no extension API: it starts
 * with the bundled profile, and the extension-world half passes on what changed once it knows (`runAdapter` does).
 * An address in it is only ever asked from inside the page, as the page's own scripts could.
 */
import { PageProfile, type PageProfile as Profile } from './use.ts';

export const PROFILE = 'mitaii:profile';

/** Extension-world half: tells the page's half the site's addresses. */
export function tellPage(profile: Profile): void {
  document.dispatchEvent(new CustomEvent(PROFILE, { detail: JSON.stringify(profile.endpoints) }));
}

/** Page-world half: the address known under a name, as it is now. */
export function pageEndpoints(doc: Document = document, host = location.hostname): (name: string, fallback: string) => string {
  let endpoints = new PageProfile(undefined, host).endpoints;
  doc.addEventListener(PROFILE, (event) => {
    try {
      endpoints = { ...endpoints, ...(JSON.parse((event as CustomEvent<string>).detail) as Record<string, string>) };
    } catch {
      // Not ours.
    }
  });
  return (name, fallback) => (typeof endpoints[name] === 'string' ? endpoints[name] : fallback);
}

/** The stylesheet that hides a site's own subtitles; one rule each, so a wrong name spoils only itself. */
export const hidingRules = (names: readonly string[]) => names.map((name) => `${name}{display:none!important}`).join('\n');
