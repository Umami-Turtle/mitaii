/**
 * W70 (PLAT-20): access to a site that mitaii had and has no more. Both browsers let people switch an
 * extension's access to a site off (Firefox: about:addons → mitaii → Permissions; Chrome: "Site access"),
 * YouTube's too, and then nothing at all happens there. This notices it, marks the toolbar icon with "!", and
 * puts a small page (`access.html`) in the popup's place that asks for the access again with one click.
 *
 * Only access that was there once counts (and YouTube's, given at install): a prompt answered with "no" does
 * not come back. "Leave it off" is remembered until the access is given again.
 *
 * (Written for old Firefox versions, which never gave the access at install; mitaii needs Firefox 142, which does.)
 */
import { browser } from 'wxt/browser';
import { ALL_HOSTS, loadSites, originPattern } from './sites.ts';

export const YOUTUBE = '*://*.youtube.com/*';
const KEY = 'siteAccess';
/** The page in the popup's place. */
export const ACCESS_PAGE = 'access.html';
const POPUP = 'popup.html';

export interface AccessMemory {
  /** Patterns the browser let mitaii into at some time. */
  had: string[];
  /** Switched off on purpose. */
  left: string[];
}

async function memory(): Promise<AccessMemory> {
  const stored = ((await browser.storage.local.get(KEY)) as Record<string, Partial<AccessMemory> | undefined>)[KEY];
  return { had: stored?.had ?? [], left: stored?.left ?? [] };
}

/** The patterns mitaii wants: YouTube, and the sites the learner turned it on for. */
export async function wantedAccess(): Promise<string[]> {
  const { hosts, all } = await loadSites();
  return [YOUTUBE, ...(all ? [ALL_HOSTS] : hosts.map((h) => originPattern(`https://${h}/`)).filter((p): p is string => Boolean(p)))];
}

/** What to ask for, and what to remember. Pure, for the tests. */
export function compareAccess(wanted: string[], granted: string[], was: AccessMemory): { missing: string[]; next: AccessMemory } {
  const has = new Set(granted);
  const had = [...new Set([...was.had.filter((p) => wanted.includes(p)), ...granted])].sort();
  const left = was.left.filter((p) => wanted.includes(p) && !has.has(p));
  const missing = wanted.filter((p) => !has.has(p) && !left.includes(p) && (p === YOUTUBE || had.includes(p)));
  return { missing, next: { had, left } };
}

/** The patterns to ask for again now. */
export async function missingAccess(): Promise<string[]> {
  const wanted = await wantedAccess();
  const granted: string[] = [];
  for (const p of wanted) if (await browser.permissions.contains({ origins: [p] })) granted.push(p);
  const was = await memory();
  const { missing, next } = compareAccess(wanted, granted, was);
  if (JSON.stringify(next) !== JSON.stringify(was)) await browser.storage.local.set({ [KEY]: next });
  return missing;
}

/** "Leave it off": not asked again until the access was given and lost once more. */
export async function leaveAccess(patterns: string[]): Promise<void> {
  const was = await memory();
  await browser.storage.local.set({ [KEY]: { ...was, left: [...new Set([...was.left, ...patterns])] } });
}

/** The site's name for people: `*://*.youtube.com/*` → `youtube.com`. */
export const siteName = (pattern: string): string => pattern.replace(/^[^/]*:\/\/(\*\.)?/, '').replace(/\/.*$/, '');

let syncing: Promise<boolean> = Promise.resolve(false);

/** Put the asking page in the popup's place while access is missing, and the popup back afterwards. */
export function syncAccess(): Promise<boolean> {
  syncing = syncing.catch(() => false).then(async () => {
    const missing = (await missingAccess()).length > 0;
    const action = (browser as { action?: typeof browser.action }).action;
    await action?.setPopup({ popup: missing ? ACCESS_PAGE : POPUP });
    return missing;
  });
  return syncing;
}

/** Whether the icon shows "!" instead of the number of cards (lib/review/badge.ts). */
export const accessIsMissing = (): Promise<boolean> => syncing.catch(() => false);

/** YouTube's scripts belong to the manifest and start with the next page; start them in the tabs already open. */
async function startOnYouTube(): Promise<void> {
  for (const tab of await browser.tabs.query({ url: YOUTUBE })) {
    if (tab.id == null) continue;
    try {
      // Switched off and on again without a new page: the scripts from before are still there.
      const [here] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: () => Boolean(document.querySelector('[data-mitaii]')) });
      if (here?.result) continue;
      await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['/content-scripts/youtube-main.js'], world: 'MAIN' });
      await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['/content-scripts/youtube.js'] });
    } catch (error) {
      console.warn('[mitaii] could not start in the open YouTube tab', error);
    }
  }
}

/** Once from the background's top level. `changed`: the icon's text is to be drawn again. */
export function watchAccess(changed: () => void): void {
  const check = () => void syncAccess().then(changed, (error) => console.warn('[mitaii] could not check site access', error));
  browser.permissions.onAdded.addListener((added) => {
    check();
    if (added.origins?.some((o) => o === YOUTUBE || o === ALL_HOSTS || o === '<all_urls>')) void startOnYouTube();
  });
  browser.permissions.onRemoved.addListener(check);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) check();
  });
  check();
}
