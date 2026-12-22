/** What the popup knows about the page in the active tab, and turning mitaii on for a site. */
import { browser } from 'wxt/browser';
import { formatList } from '../../lib/i18n/format.ts';
import { send, type Request } from '../../lib/protocol.ts';
import { sessionsKey } from '../../lib/session-registry.ts';
import { ALL_HOSTS, companionOrigins, hostTurnedOn, loadSites, originPattern } from '../../lib/sites.ts';

export interface SiteInfo {
  tabId: number;
  host: string;
  pattern: string;
  /** Hosts of the page's iframes (shadow roots included), where players often live. */
  framePatterns: string[];
  /** Of those, frames big enough to be a player whose host is not granted. */
  unreachable: string[];
  /** Whether the page has a frame big enough to be a player at all. */
  playerFrame: boolean;
  /** Whether the page itself has a video element big enough to be watched. */
  pageVideo: boolean;
  builtIn: boolean;
  enabled: boolean;
  /** Turned on for every site. */
  everywhere: boolean;
  allHosts: boolean;
  /** Whether mitaii found a video in any frame of the tab. */
  hasVideo: boolean;
}

interface PageLook {
  frames: { src: string; big: boolean }[];
  video: boolean;
}

/** Runs in the page: its iframes, inside open shadow roots too, with whether each could hold a player, and whether it has a video. */
function lookAtPage(): PageLook {
  const out: PageLook = { frames: [], video: false };
  const walk = (root: Document | ShadowRoot) => {
    for (const el of root.querySelectorAll('*')) {
      if (el instanceof HTMLIFrameElement || el instanceof HTMLVideoElement) {
        const r = el.getBoundingClientRect();
        const big = r.width >= 320 && r.height >= 180;
        if (el instanceof HTMLIFrameElement) out.frames.push({ src: el.src, big });
        else out.video ||= big;
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  return out;
}

export async function currentSite(): Promise<SiteInfo | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id == null || !tab.url) return undefined;
  const pattern = originPattern(tab.url);
  if (!pattern) return undefined;
  const host = new URL(tab.url).hostname;
  const builtIn = /(^|\.)youtube\.com$/.test(host);
  let look: PageLook = { frames: [], video: false };
  try {
    // Opening this popup lets us look at the page once, without any site permission.
    const [result] = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: lookAtPage });
    look = (result?.result as PageLook | undefined) ?? look;
  } catch {
    // Pages the browser keeps to itself.
  }
  const { frames } = look;
  const patternsOf = (list: typeof frames) => [...new Set(list.map((f) => originPattern(f.src)).filter((p): p is string => Boolean(p) && p !== pattern))];
  const [choice, granted, allHosts, stored] = await Promise.all([
    loadSites(),
    browser.permissions.contains({ origins: [pattern] }),
    browser.permissions.contains({ origins: [ALL_HOSTS] }),
    browser.storage.session.get(sessionsKey(tab.id)),
  ]);
  const unreachable: string[] = [];
  for (const p of patternsOf(frames.filter((f) => f.big))) if (!(await browser.permissions.contains({ origins: [p] }))) unreachable.push(p);
  return {
    tabId: tab.id,
    host,
    pattern,
    framePatterns: patternsOf(frames),
    unreachable,
    playerFrame: frames.some((f) => f.big),
    pageVideo: look.video,
    builtIn,
    enabled: builtIn || (granted && hostTurnedOn(choice, host)),
    everywhere: choice.all,
    allHosts,
    hasVideo: ((stored[sessionsKey(tab.id)] as unknown[] | undefined) ?? []).length > 0,
  };
}

export const hostsOf = (patterns: string[]) => formatList(patterns.map((p) => p.replace(/^\*:\/\//, '').replace(/\/\*$/, '')));

// Permission requests must start straight from the click: Firefox refuses them after an await, and
// closes this popup when its prompt opens. So the background records the choice, not the popup.
export function ask(origins: string[], site: SiteInfo, record?: Request & { type: 'setSite' }): void {
  if (record) void send(record);
  void browser.permissions.request({ origins }).then((granted) => {
    if (granted) void send({ type: 'syncSites', tabId: site.tabId }).then(() => window.close());
  });
}

export const turnOnHere = (site: SiteInfo) => ask([site.pattern, ...site.framePatterns, ...companionOrigins(site.host)], site, { type: 'setSite', host: site.host, on: true });
export const turnOnEverywhere = (site: SiteInfo) => ask([ALL_HOSTS], site, { type: 'setSite', on: true, everywhere: true });

export async function turnOff(site: SiteInfo): Promise<void> {
  await send({ type: 'setSite', host: site.host, on: false, everywhere: false });
  window.close();
}

export async function openSubtitles(site: SiteInfo): Promise<void> {
  await send({ type: 'openSubtitleManager', tabId: site.tabId });
  window.close();
}
