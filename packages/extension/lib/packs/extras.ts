/**
 * Extra files beside a language pack (W64, SRS-32): listed as the pack's `extras` in the release
 * index, which versions before them ignore, and never part of the pack itself. They are fetched when
 * a feature asks for one, checked like the pack's files, and kept in the same store under the pack's
 * version; a new version of the pack drops them, and the next use fetches the new ones.
 */
import { browser } from 'wxt/browser';
import { fetchExtra, releasePack } from './download.ts';
import { readStoredFile, storedPack } from './store.ts';

/** An extra file's bytes: from the build (development), the store, or the release host. Undefined when there is none or it cannot be reached. */
export async function packExtra(lang: string, path: string): Promise<Uint8Array | undefined> {
  const url = (name: string) => (browser.runtime.getURL as (p: string) => string)(`/packs/${lang}/${name}`);
  try {
    const res = await fetch(url(path));
    if (res.ok) return new Uint8Array(await res.arrayBuffer());
  } catch {
    // Not in this build.
  }
  try {
    const stored = await storedPack(lang);
    if (!stored) return undefined;
    const found = await readStoredFile(lang, stored.version, path);
    if (found) return found;
    const release = await releasePack(lang);
    const file = release?.pack.version === stored.version ? release.pack.extras?.find((f) => f.path === path) : undefined;
    return release && file && (await fetchExtra(lang, stored.version, release.index, file));
  } catch {
    // Offline, or a damaged file: the feature does without.
    return undefined;
  }
}
