/**
 * ACQ-21 / SUB-68: what a remembered subtitle file belongs to. A title is a site plus a series
 * (its name as the page gives it) or, for a page that is not an episode, the page itself; an
 * episode adds the season and episode number. So the file chosen for episode 3 of a series on
 * one site is found again for episode 3, and the source used is known for episode 4.
 */
import type { TitleGuess } from '../title-guess.ts';

/** As `normalizeTitle` in sources/types.ts; repeated here so content scripts do not bundle the page texts that module brings. */
const normalizeTitle = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export interface TitleIds {
  /** The site: a host name (`www.` dropped), or `local` for files on the computer. */
  site: string;
  /** The title across episodes. */
  titleId: string;
  /** This episode (the same as `titleId` for a film or a page with no episode). */
  episodeId: string;
  series?: string;
  season?: number;
  episode?: number;
}

export function siteOf(titleKey: string, host: string): string {
  if (titleKey.startsWith('local:')) return 'local';
  return host.replace(/^www\./, '').toLowerCase() || titleKey.split(':')[0]!;
}

export function titleIds(titleKey: string, host: string, guess?: TitleGuess): TitleIds {
  const site = siteOf(titleKey, host);
  const series = guess?.title ? normalizeTitle(guess.title) : '';
  if (series && guess?.episode != null) {
    const titleId = `${site}|${series}`;
    const season = guess.season ?? 0;
    return { site, titleId, episodeId: `${titleId}|${season}|${guess.episode}`, series, season, episode: guess.episode };
  }
  const id = `${site}|${titleKey}`;
  return { site, titleId: id, episodeId: id, ...(series && { series }) };
}

/** The next episode's ids, when this one has a number. */
export function nextEpisode(ids: TitleIds): TitleIds | undefined {
  if (ids.episode == null || ids.series == null) return undefined;
  const episode = ids.episode + 1;
  return { ...ids, episode, episodeId: `${ids.titleId}|${ids.season ?? 0}|${episode}` };
}
