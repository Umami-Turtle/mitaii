/**
 * SUB-68: the subtitles' look kept for one site, over the look set for every site. Kept in
 * `storage.local` under `subtitleSiteLook` (host → the settings that differ); the subtitle
 * manager's "Only on this site" switch writes it.
 */
import { browser } from 'wxt/browser';
import { DEFAULT_APPEARANCE, type Appearance } from '../overlay-appearance.ts';

export const SITE_LOOK_KEY = 'subtitleSiteLook';

export type SiteLooks = Record<string, Partial<Appearance>>;

export const lookHost = (host: string) => host.replace(/^www\./, '').toLowerCase();

export async function loadSiteLooks(): Promise<SiteLooks> {
  return ((await browser.storage.local.get(SITE_LOOK_KEY))[SITE_LOOK_KEY] as SiteLooks | undefined) ?? {};
}

export async function loadSiteLook(host: string): Promise<Partial<Appearance> | undefined> {
  return (await loadSiteLooks())[lookHost(host)];
}

/** Keeps a look for the site, or (undefined) goes back to the look for every site. */
export async function setSiteLook(host: string, look: Partial<Appearance> | undefined): Promise<void> {
  const looks = await loadSiteLooks();
  if (look) looks[lookHost(host)] = look;
  else delete looks[lookHost(host)];
  await browser.storage.local.set({ [SITE_LOOK_KEY]: looks });
}

export function withSiteLook(global: Partial<Appearance> | undefined, look: Partial<Appearance> | undefined): Appearance {
  return { ...DEFAULT_APPEARANCE, ...global, ...look };
}
