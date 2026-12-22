/**
 * Keeping the site profiles up to date (PLAT-11), in the background: once a day the packs repository's page is
 * asked for `sites.json` (the same place the dictionaries come from; nothing about the learner is sent, and no
 * permission is needed). A file that is checked and newer is kept; anything else, no net, no file, a broken or an
 * older one, changes nothing.
 */
import { browser } from 'wxt/browser';
import { PACK_REPO, packIndexUrl } from '../../packs/config.ts';
import { BUNDLED, PROFILES_KEY, type StoredProfiles } from './use.ts';
import { MAX_BYTES, readProfiles } from './validate.ts';

export const PROFILES_URL = packIndexUrl(PACK_REPO).replace(/packs\.json$/, 'sites.json');
export const CHECK_MS = 24 * 60 * 60 * 1000;

async function stored(): Promise<StoredProfiles | undefined> {
  return (await browser.storage.local.get(PROFILES_KEY))[PROFILES_KEY] as StoredProfiles | undefined;
}

/** Asks for a newer file now. True when one was taken. */
export async function refreshProfiles(url = PROFILES_URL, now = Date.now()): Promise<boolean> {
  const before = await stored();
  // An extension update can bring a newer file than the one kept: that one has had its time.
  const kept = before?.profiles && before.profiles.version > BUNDLED.version ? before.profiles : undefined;
  let next: StoredProfiles = { ...(kept && { profiles: kept }), checkedAt: now };
  let taken = false;
  try {
    const res = await fetch(url, { cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    if (body.length > MAX_BYTES) throw new Error('too large');
    const profiles = readProfiles(JSON.parse(body));
    if (profiles.version > (kept ?? BUNDLED).version) {
      next = { profiles, checkedAt: now };
      taken = true;
    }
  } catch (error) {
    next.error = error instanceof Error ? error.message : String(error);
  }
  await browser.storage.local.set({ [PROFILES_KEY]: next });
  return taken;
}

let running: Promise<unknown> | undefined;

/** Refreshes when the last look is a day old. Called when the background starts and when a video page does. */
export function refreshProfilesIfDue(now = Date.now()): Promise<unknown> {
  return (running ??= (async () => {
    const last = (await stored())?.checkedAt ?? 0;
    // A clock set back must not keep updates out for good.
    if (now - last >= CHECK_MS || last > now) await refreshProfiles(PROFILES_URL, now);
  })()
    .catch(() => {})
    .finally(() => (running = undefined)));
}
