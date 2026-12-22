/**
 * What the learner taught mitaii about a site (SUB-65), as a profile entry someone can put into `sites.json`: where
 * the site draws its own subtitles, picked once with "Hide the site's subtitles". Offered as a filled-in GitHub
 * note, which the learner sends there or not. It holds the site's name and the element, never a page's address.
 */
import type { SiteProfile } from './types.ts';
import { siteIn, type PageProfile } from './use.ts';
import { selectorProblem } from './validate.ts';

const REPO = 'https://github.com/Umami-Turtle/mitaii';

/** The entry, when it says something the profiles do not: undefined for a site they know, or a pick only this page has. */
export function learnedEntry(host: string, hideSelector: string | undefined, profile: Pick<PageProfile, 'profiles'>): SiteProfile | undefined {
  const name = host.toLowerCase().replace(/^www\./, '');
  // A machine at home or a file: nobody else has it.
  if (!hideSelector || !/\.[a-z]{2,}$/.test(name) || /\.(?:local|lan|home|internal|localhost|test)$/.test(name) || selectorProblem(hideSelector)) return undefined;
  if (siteIn(profile.profiles, name)?.captions?.length) return undefined;
  return { id: name.replace(/[^a-z0-9]+/g, '-').slice(0, 40), hosts: [name], captions: [hideSelector] };
}

export function shareUrl(entry: SiteProfile): string {
  const body = ['The site’s own subtitles are here, so mitaii can hide them while its line shows.', '', 'Entry for packages/extension/lib/adapters/profiles/sites.json:', '```json', JSON.stringify(entry), '```'].join('\n');
  return `${REPO}/issues/new?${new URLSearchParams({ title: `Site profile: ${entry.hosts[0]}`, body })}`;
}
