/**
 * W63 (PLAT-12): a site that used to give subtitles and stops.
 *
 * Sites change; when mitaii can no longer read their subtitles it looks as if the video had none. So each
 * site's last titles are remembered as "came" or "did not come" (only that: no titles, no addresses), and when
 * a site that nearly always had them gives none for the second title in a row, mitaii says that it is probably
 * its own fault, and what to try. At most once a day per site.
 *
 * Kept in `storage.local.siteHealth`; not in backups.
 */
import { browser } from 'wxt/browser';

export const SITE_HEALTH_KEY = 'siteHealth';
const KEEP = 12;
const MAX_SITES = 100;
/** "Used to work": this many titles with subtitles, and this share of those before the misses. */
const WORKED = 4;
const SHARE = 0.8;
/** This many titles in a row without. */
const MISSES = 2;
const QUIET_MS = 24 * 3_600_000;

export interface SiteHealth {
  /** Oldest first; 1: subtitles came. */
  last: (0 | 1)[];
  /** A short hash of the title seen last: a reload is not a second title. */
  title?: string;
  at: number;
  toldAt?: number;
}

/** Short and one-way: enough to see that it is the same title again. */
export function mark(title: string): string {
  let h = 2166136261;
  for (let i = 0; i < title.length; i++) h = Math.imul(h ^ title.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** The history after one more title. The same title again changes its own entry, and only for the better. */
export function record(before: SiteHealth | undefined, title: string, came: boolean, at: number): SiteHealth {
  const last = [...(before?.last ?? [])];
  const id = mark(title);
  if (before?.title === id && last.length) last[last.length - 1] = came || last[last.length - 1] ? 1 : 0;
  else last.push(came ? 1 : 0);
  return { ...before, last: last.slice(-KEEP), title: id, at };
}

/** Whether the site has stopped giving subtitles it used to give. */
export function stopped(h: SiteHealth): boolean {
  if (h.last.length < WORKED + MISSES || h.last.slice(-MISSES).some(Boolean)) return false;
  const earlier = h.last.slice(0, h.last.lastIndexOf(1) + 1);
  const worked = earlier.filter(Boolean).length;
  return worked >= WORKED && worked / earlier.length >= SHARE;
}

/** Notes how a title went; true when the learner should hear that the site has stopped working. */
export async function noteTitle(host: string, title: string, came: boolean, now = Date.now()): Promise<boolean> {
  const all = (((await browser.storage.local.get(SITE_HEALTH_KEY)) as Record<string, Record<string, SiteHealth> | undefined>)[SITE_HEALTH_KEY] ?? {});
  const next = record(all[host], title, came, now);
  const tell = !came && stopped(next) && now - (next.toldAt ?? 0) > QUIET_MS;
  if (tell) next.toldAt = now;
  all[host] = next;
  const hosts = Object.keys(all);
  if (hosts.length > MAX_SITES) for (const h of hosts.sort((a, b) => all[a]!.at - all[b]!.at).slice(0, hosts.length - MAX_SITES)) delete all[h];
  await browser.storage.local.set({ [SITE_HEALTH_KEY]: all });
  return tell;
}
