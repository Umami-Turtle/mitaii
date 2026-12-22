/**
 * DATA-12 (W74): several people on one install. Everything a profile owns has the profile's name in it:
 * its databases are called `<name>@<profile>` and its keys in `storage.local` start with `p:<profile>:`
 * (lib/profiles/browser.ts). The first profile has neither, so an install with one person is unchanged and
 * nothing had to move. What is shared (dictionaries, voices, picture-reading models) has no profile.
 *
 * The profile in use is read once per page or background start and never changes under a running one:
 * switching restarts the extension. So nothing opened for one person is ever written to by another.
 */

/** `storage.local` keys that belong to the install, not to a profile. */
export const PROFILES_KEY = 'profiles';
export const SHARED_KEYS: ReadonlySet<string> = new Set([PROFILES_KEY]);
/** The first profile. */
export const MAIN_PROFILE = '';
export const PROFILE_PREFIX = 'p:';

export interface Profile {
  /** '' for the first one, else a few letters and digits. */
  id: string;
  name: string;
  created: number;
}

export interface ProfileList {
  active: string;
  list: Profile[];
}

interface LocalArea {
  get(keys: string): Promise<Record<string, unknown>>;
}

/** The browser's own storage, whatever profile is in use. */
export function rawLocal(): LocalArea | undefined {
  const g = globalThis as { browser?: { runtime?: { id?: string }; storage?: { local?: LocalArea } }; chrome?: { storage?: { local?: LocalArea } } };
  return (g.browser?.runtime?.id ? g.browser : g.chrome)?.storage?.local;
}

export const isProfileId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9]{4,12}$/.test(id);

let active: Promise<string> | undefined;
let known: string | undefined;

/** The profile this page or background runs for. */
export function activeProfile(): Promise<string> {
  active ??= (async () => {
    const area = rawLocal();
    if (!area) return MAIN_PROFILE;
    const stored = (await area.get(PROFILES_KEY))?.[PROFILES_KEY] as Partial<ProfileList> | undefined;
    // Only a profile that is in the list: a broken value must not open an empty app over someone's data.
    return isProfileId(stored?.active) && stored.list?.some((p) => p.id === stored.active) ? stored.active : MAIN_PROFILE;
  })();
  // A read that failed is tried again, never taken for the first profile.
  active.then((id) => (known = id)).catch(() => (active = undefined));
  return active;
}

/** The profile, once `activeProfile` has read it. */
export const knownProfile = (): string | undefined => known;

/** For tests: read the profile again. */
export function forgetActiveProfile(): void {
  active = undefined;
  known = undefined;
}

export const dbNameFor = (name: string, profile: string) => (profile ? `${name}@${profile}` : name);
/** A database's name for the profile in use. */
export const profileDb = async (name: string): Promise<string> => dbNameFor(name, await activeProfile());
