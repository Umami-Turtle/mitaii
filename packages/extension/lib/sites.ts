/**
 * Sites the learner enabled mitaii on, beyond the built-in YouTube adapter.
 *
 * Two things are kept apart. *Turned on* is the list of sites (the page in the address bar)
 * the learner wants subtitles on, in `storage.local.sites`. *Granted* is the hosts the browser
 * lets the scripts into. Players are often embedded from another host, sometimes one that
 * changes on every load (an embed hoster rotating domains), so a site can need every host
 * granted; the scripts then run in every frame, ask whether their tab's site is turned on,
 * and stay idle if not.
 *
 * The any-site scripts are not in the manifest: they are registered at run time for the
 * granted hosts, so installing mitaii asks for no access to other sites.
 */
import { browser } from 'wxt/browser';
import { COMMONS_ORIGINS } from './dictionaries/audio.ts';
import { OLD_PACK_ORIGINS } from './packs/config.ts';
import { onDesktop } from './desktop.ts'; // W84
import { activeProvider, loadAiSettings, providerOrigin } from './ai/settings.ts';

const MAIN_ID = 'mitaii-generic-main';
const ISOLATED_ID = 'mitaii-generic';
const MAIN_FILE = '/content-scripts/generic-main.js';
const ISOLATED_FILE = '/content-scripts/generic.js';
/** Word lookup on page text (DICT-14, entrypoints/lookup.content.ts): same sites as the video scripts. */
const LOOKUP_ID = 'mitaii-lookup';
const LOOKUP_FILE = '/content-scripts/lookup.js';
/** Sites with their own adapter. */
const OWN_ADAPTER = ['*://*.youtube.com/*'];

/** Host patterns the learner granted, other than those with their own adapter. */
export async function grantedOrigins(): Promise<string[]> {
  const { origins = [] } = await browser.permissions.getAll();
  // The AI provider's address is granted for AI help, not as a site to watch videos on.
  const ai = await loadAiSettings().catch(() => undefined);
  const provider = ai?.enabled ? providerOrigin(activeProvider(ai).baseUrl) : undefined;
  // Likewise Wikimedia Commons (dictionary recordings) and GitHub (language packs, before 0.2.2).
  return origins.filter((o) => !OWN_ADAPTER.includes(o) && o !== provider && !COMMONS_ORIGINS.includes(o) && !OLD_PACK_ORIGINS.includes(o));
}

export const ALL_HOSTS = '*://*/*';

/** Sites the learner turned mitaii on for, by host name; `all` turns it on everywhere. */
export interface SiteChoice {
  hosts: string[];
  all: boolean;
}

export async function loadSites(): Promise<SiteChoice> {
  const { sites } = (await browser.storage.local.get('sites')) as { sites?: Partial<SiteChoice> };
  return { hosts: sites?.hosts ?? [], all: sites?.all ?? false };
}

let writing: Promise<unknown> = Promise.resolve();

/** Change the list; writes are queued so two quick changes do not lose one. */
export function updateSites(change: (choice: SiteChoice) => SiteChoice): Promise<SiteChoice> {
  const run = writing.then(async () => {
    const next = change(await loadSites());
    next.hosts = [...new Set(next.hosts)].sort();
    await browser.storage.local.set({ sites: next });
    return next;
  });
  writing = run.catch(() => {});
  return run;
}

export function hostOf(url: string | undefined): string | undefined {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a host is turned on: listed itself, or a subdomain of a listed host (www.). */
export function hostTurnedOn(choice: SiteChoice, host: string | undefined): boolean {
  if (!host) return false;
  if (choice.all) return true;
  const bare = host.replace(/^www\./, '');
  return choice.hosts.some((h) => {
    const listed = h.replace(/^www\./, '');
    return bare === listed || bare.endsWith(`.${listed}`);
  });
}

/** Whether the scripts in a frame of this tab should run: the tab's own page decides. */
export async function siteActive(tabUrl: string | undefined): Promise<boolean> {
  // W84: a site in a window of the desktop app is there because the learner opened it to watch with mitaii.
  if (onDesktop) return hostOf(tabUrl) !== undefined;
  return hostTurnedOn(await loadSites(), hostOf(tabUrl));
}

/**
 * Versions before the list treated every granted host as turned on. Carry that over once:
 * granted hosts become turned-on sites, and a grant of every host turns on every site.
 */
export async function migrateSites(): Promise<void> {
  const { sites } = await browser.storage.local.get('sites');
  if (sites) return;
  const origins = await grantedOrigins();
  const hosts = origins.filter((o) => o !== ALL_HOSTS).map((o) => /^[a-z*]+:\/\/(?:\*\.)?([^/:]+)/.exec(o)?.[1]).filter((h): h is string => Boolean(h));
  await updateSites(() => ({ hosts, all: origins.includes(ALL_HOSTS) }));
}

let syncing: Promise<unknown> = Promise.resolve();

/** Register the any-site scripts for the granted hosts and, given a tab, start them there now. */
export function syncSites(tabId?: number): Promise<{ origins: string[] }> {
  const run = syncing.then(async () => {
    const origins = await grantedOrigins();
    const registered = await browser.scripting.getRegisteredContentScripts({ ids: [MAIN_ID, ISOLATED_ID, LOOKUP_ID] });
    if (registered.length) await browser.scripting.unregisterContentScripts({ ids: registered.map((s) => s.id) });
    if (origins.length) {
      await browser.scripting.registerContentScripts([
        { id: MAIN_ID, js: [MAIN_FILE], matches: origins, excludeMatches: OWN_ADAPTER, allFrames: true, runAt: 'document_start', world: 'MAIN', persistAcrossSessions: true },
        { id: ISOLATED_ID, js: [ISOLATED_FILE], matches: origins, excludeMatches: OWN_ADAPTER, allFrames: true, runAt: 'document_idle', persistAcrossSessions: true },
        { id: LOOKUP_ID, js: [LOOKUP_FILE], matches: origins, excludeMatches: OWN_ADAPTER, allFrames: true, runAt: 'document_idle', persistAcrossSessions: true },
      ]);
    }
    if (tabId != null && origins.length) await startIn(tabId);
    return { origins };
  });
  syncing = run.catch(() => {});
  return run;
}

/**
 * Start the scripts in a page that was already open. Its player may have fetched its
 * subtitles before the page-world half was there to see it; the session then says so.
 */
async function startIn(tabId: number): Promise<void> {
  const target = { tabId, allFrames: true };
  try {
    await browser.scripting.executeScript({ target, files: [MAIN_FILE], world: 'MAIN' });
    await browser.scripting.executeScript({ target, files: [ISOLATED_FILE] });
    await browser.scripting.executeScript({ target, files: [LOOKUP_FILE] });
  } catch (error) {
    // Frames from hosts that were not granted are skipped; anything else is worth a note.
    console.warn('[mitaii] could not start in the open tab', error);
  }
}

/**
 * After the learner grants hosts, start the scripts in the open tabs on those hosts. The
 * popup that asked may already be gone: Firefox closes it when the permission prompt opens.
 */
export async function startInGrantedTabs(origins: string[]): Promise<void> {
  const wanted = origins.filter((o) => !OWN_ADAPTER.includes(o));
  if (!wanted.length) return;
  await syncSites();
  const tabs = await browser.tabs.query({ url: wanted });
  for (const tab of tabs) if (tab.id != null) await startIn(tab.id);
}

/** The pattern that grants one site, e.g. `https://example.com/*` → `*://example.com/*`. */
/**
 * Hosts a site needs beside its own, asked for in the same prompt when the learner turns mitaii on
 * for it: Netflix's artwork, the card picture there (its video frames are black under DRM), comes
 * from its image CDN (W33, **Assumed** from the artwork addresses in its metadata; not yet seen on
 * real Netflix).
 */
export const COMPANION_ORIGINS: Record<string, string[]> = {
  'netflix.com': ['https://*.nflxso.net/*'],
};

/** The companion hosts of a site (its own host or any subdomain of a listed one). */
export function companionOrigins(host: string): string[] {
  const h = host.toLowerCase();
  return Object.entries(COMPANION_ORIGINS).flatMap(([site, origins]) => (h === site || h.endsWith(`.${site}`) ? origins : []));
}

export function originPattern(url: string): string | undefined {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    return `*://${u.hostname}/*`;
  } catch {
    return undefined;
  }
}
