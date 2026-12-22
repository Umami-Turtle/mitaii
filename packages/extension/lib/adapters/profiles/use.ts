/**
 * Using the site profiles (PLAT-11, SUB-65): the ones in effect are the newer of the bundled file and the last good
 * update. Where an element is looked for, the update's names come first and the bundled ones after: an update that
 * names nothing on the page does no harm.
 *
 * Works in every place that needs it: page scripts (no extension API there: only the bundled file, or what the
 * other half passes on), content scripts, the background and the extension's pages.
 */
import { browser } from 'wxt/browser';
import bundledFile from './sites.json';
import type { Part, SiteProfile, SiteProfiles } from './types.ts';

export const BUNDLED = bundledFile as SiteProfiles;

/** Where the last good update is kept, already checked (`update.ts` writes it). */
export const PROFILES_KEY = 'siteProfiles';

export interface StoredProfiles {
  profiles?: SiteProfiles;
  /** When the site was last asked, and what went wrong if anything did. */
  checkedAt: number;
  error?: string;
}

/** The host's profile: the site itself or a subdomain; the longest name wins (`music.youtube.com` over `youtube.com`). */
export function siteIn(profiles: SiteProfiles, host: string): SiteProfile | undefined {
  const h = host.toLowerCase();
  let best: SiteProfile | undefined;
  let length = 0;
  for (const site of profiles.sites) {
    for (const name of site.hosts) if ((h === name || h.endsWith(`.${name}`)) && name.length > length) [best, length] = [site, name.length];
  }
  return best;
}

/** `*` stands for anything; the rest is taken as it is. */
export function pathMatches(pattern: string, path: string): boolean {
  const pieces = pattern.split('*');
  if (pieces.length === 1) return path === pattern;
  if (!path.startsWith(pieces[0]!)) return false;
  let at = pieces[0]!.length;
  for (const piece of pieces.slice(1, -1)) {
    const found = path.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
  }
  const last = pieces.at(-1)!;
  return path.length - last.length >= at && path.endsWith(last);
}

type Root = Document | ShadowRoot | Element;

/** `querySelector` that takes a wrong selector for one that finds nothing. */
function query(root: Root, selector: string): HTMLElement | null {
  try {
    return root.querySelector<HTMLElement>(selector);
  } catch {
    return null;
  }
}

/** The profiles as seen from one page. */
export class PageProfile {
  private readonly site: SiteProfile | undefined;
  /** The bundled site profile, when the one in effect came from an update. */
  private readonly before: SiteProfile | undefined;

  constructor(
    readonly profiles: SiteProfiles = BUNDLED,
    readonly host: string = location.hostname,
  ) {
    this.site = siteIn(profiles, host);
    this.before = profiles === BUNDLED ? undefined : siteIn(BUNDLED, host);
  }

  get id(): string | undefined {
    return this.site?.id ?? this.before?.id;
  }

  /** The names for a part of this page: the site's own, then the known players'. */
  names(part: Part): string[] {
    const own = [this.site?.[part], this.before?.[part], ...[this.profiles, BUNDLED].flatMap((p) => p.players.map((x) => x[part]))];
    return [...new Set(own.flatMap((x) => x ?? []))];
  }

  /** The names the site itself has for a part, without the players'. */
  own(part: Part): string[] {
    return [...new Set([...(this.site?.[part] ?? []), ...(this.before?.[part] ?? [])])];
  }

  /** The first element a part's names find. */
  find(part: Part, root: Root = document): HTMLElement | undefined {
    for (const name of this.names(part)) {
      const found = query(root, name);
      if (found) return found;
    }
    return undefined;
  }

  /** Whether an element is one of a part's (`#movie_player.ad-showing`). */
  is(part: Part, el: Element | null | undefined): boolean {
    return Boolean(el) && this.own(part).some((name) => {
      try {
        return el!.matches(name);
      } catch {
        return false;
      }
    });
  }

  /** Whether the site has a video on this path. A site without paths of its own says nothing against it. */
  watches(path: string = location.pathname): boolean {
    const patterns = [...(this.site?.watch ?? []), ...(this.before?.watch ?? [])];
    return !patterns.length || patterns.some((p) => pathMatches(p, path));
  }

  get keys(): string[] {
    return this.site?.keys ?? this.before?.keys ?? [];
  }

  endpoint(name: string): string | undefined {
    return this.site?.endpoints?.[name] ?? this.before?.endpoints?.[name];
  }

  get endpoints(): Record<string, string> {
    return { ...this.before?.endpoints, ...this.site?.endpoints };
  }
}

/** The newer of the bundled file and the update kept. */
export function newer(stored: StoredProfiles | undefined): SiteProfiles {
  const update = stored?.profiles;
  return update && update.format === BUNDLED.format && update.version > BUNDLED.version ? update : BUNDLED;
}

export async function loadProfiles(): Promise<SiteProfiles> {
  try {
    return newer((await browser.storage.local.get(PROFILES_KEY))[PROFILES_KEY] as StoredProfiles | undefined);
  } catch {
    return BUNDLED;
  }
}

let page: PageProfile | undefined;
let loading: Promise<PageProfile> | undefined;

/** This page's profile: the bundled one until `loadPageProfile` is through. */
export function pageProfile(): PageProfile {
  return (page ??= new PageProfile());
}

/** Reads the profiles in effect, once per page. */
export function loadPageProfile(): Promise<PageProfile> {
  return (loading ??= loadProfiles().then((profiles) => (page = new PageProfile(profiles))));
}

/** For tests. */
export function forgetPageProfile(profile?: PageProfile): void {
  page = profile;
  loading = undefined;
}
