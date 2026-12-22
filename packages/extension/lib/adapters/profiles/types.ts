/**
 * Site profiles (PLAT-11, SUB-65): what mitaii has to know about a site's or a player's page, as data. Names of
 * elements and addresses change without notice; kept here, a fix is a new data file and not a new version of the
 * extension. The file is `sites.json` beside this one; a newer one is fetched once a day from the packs
 * repository's page (`update.ts`). It is only ever read as data: names of elements, paths and keys. Nothing in
 * it can run, and nothing in it can give mitaii access to a site (that is `lib/sites.ts`, in code).
 *
 * How it is used: `use.ts`. What a file has to be like: `validate.ts`. Documented in docs/architecture.md.
 */

/** The parts of a page a profile names, each as CSS selectors, the best first. */
export const PARTS = ['player', 'video', 'captions', 'controls', 'bar', 'advert'] as const;
/**
 * - `player`: the element the overlay goes into;
 * - `video`: the video inside it;
 * - `captions`: where the site draws its own subtitles (hidden while mitaii's line shows);
 * - `controls`: the player's controls at the bottom (the line stays above them while they show);
 * - `bar`: the progress bar, whose left and right edges are the video's start and end;
 * - `advert`: is there while an advert plays.
 */
export type Part = (typeof PARTS)[number];

export type Parts = Partial<Record<Part, string[]>>;

/** A player library many sites use. It counts for every page. */
export interface PlayerProfile extends Parts {
  id: string;
}

/** How a site's address says where to start (PLAT-24). */
export interface MomentRule {
  /** Only addresses whose path matches (`*` stands for anything). */
  path?: string;
  /** `query`: `?name=…`; `hash`: `#name=…`. */
  in: 'query' | 'hash';
  name: string;
  /** `90`, `90s` or `1m30s`. */
  as: 'number' | 'seconds' | 'clock';
}

export interface SiteProfile extends Parts {
  id: string;
  /** Host names; subdomains count too. */
  hosts: string[];
  /** Paths of the pages with a video (`*` stands for anything); without any, every page. */
  watch?: string[];
  /** Keys the site itself uses, as `keyName` writes them ("S", "Shift+N", "ArrowLeft"). */
  keys?: string[];
  moment?: MomentRule[];
  /** Addresses the site's own scripts ask, by the name the adapter knows them under: a path, or a whole https address on the site's hosts. */
  endpoints?: Record<string, string>;
}

export interface SiteProfiles {
  /** The layout of the file: a build reads only the one it knows. */
  format: 1;
  /** The day it was made and a count (`2026122201`): the higher one is used. */
  version: number;
  players: PlayerProfile[];
  sites: SiteProfile[];
}
