/**
 * DATA-12 (W74): `wxt/browser`, as every page, content script and the background gets it from the build
 * (the alias in wxt.config.ts). It is the browser's own API but for `storage.local`, which shows the profile
 * in use its own keys and nothing else: reading, writing, listing everything, and hearing of changes. So no
 * feature has to know that there are profiles, and a new one cannot forget them.
 *
 * With one profile it is the browser's own storage, key for key. The end-to-end checks and
 * lib/profiles/profiles.ts, which look past this, use `globalThis.browser` / `chrome`.
 */
import type { browser as Real } from 'wxt/browser';
import { activeProfile, knownProfile, PROFILE_PREFIX, SHARED_KEYS } from './names.ts';

export type { Browser } from 'wxt/browser';

type Api = typeof Real;
type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type Listener = (changes: Changes, area: string) => void;
interface Local {
  get(keys?: unknown): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

/** What a stored key is called for a profile, or undefined when it is not one of this profile's. */
export function innerKey(key: string, profile: string): string | undefined {
  if (SHARED_KEYS.has(key)) return key;
  if (!profile) return key.startsWith(PROFILE_PREFIX) ? undefined : key;
  const prefix = `${PROFILE_PREFIX}${profile}:`;
  return key.startsWith(prefix) ? key.slice(prefix.length) : undefined;
}
export const outerKey = (key: string, profile: string) => (!profile || SHARED_KEYS.has(key) ? key : `${PROFILE_PREFIX}${profile}:${key}`);

function inside<T>(stored: Record<string, T>, profile: string): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(stored)) {
    const inner = innerKey(key, profile);
    if (inner !== undefined) out[inner] = value;
  }
  return out;
}
const outside = <T>(items: Record<string, T>, profile: string) => Object.fromEntries(Object.entries(items).map(([k, v]) => [outerKey(k, profile), v]));

/** `storage.local` for the profile in use. Calls go out in the order they were made. */
export function profileLocal(real: () => Local): Local {
  return {
    async get(keys) {
      const profile = await activeProfile();
      const asked = typeof keys === 'string' ? outerKey(keys, profile) : Array.isArray(keys) ? keys.map((k: string) => outerKey(k, profile)) : keys && typeof keys === 'object' ? outside(keys as Record<string, unknown>, profile) : null;
      return inside(await real().get(asked), profile);
    },
    async set(items) {
      const profile = await activeProfile();
      return real().set(profile ? outside(items, profile) : items);
    },
    async remove(keys) {
      const profile = await activeProfile();
      return real().remove(typeof keys === 'string' ? outerKey(keys, profile) : keys.map((k) => outerKey(k, profile)));
    },
  };
}

/** `storage.onChanged`, with this profile's changes only. */
export function profileChanges(real: { addListener(l: Listener): void; removeListener(l: Listener): void }) {
  const wrapped = new Map<Listener, Listener>();
  return {
    addListener(listener: Listener) {
      if (wrapped.has(listener)) return;
      const tell = (changes: Changes, profile: string) => {
        const own = inside(changes, profile);
        if (wrapped.has(listener) && Object.keys(own).length) listener(own, 'local');
      };
      const outer: Listener = (changes, area) => {
        if (area !== 'local') return listener(changes, area);
        const profile = knownProfile();
        if (profile !== undefined) return tell(changes, profile);
        void activeProfile().then((p) => tell(changes, p));
      };
      wrapped.set(listener, outer);
      real.addListener(outer);
    },
    removeListener(listener: Listener) {
      const outer = wrapped.get(listener);
      if (outer) real.removeListener(outer);
      wrapped.delete(listener);
    },
    hasListener: (listener: Listener) => wrapped.has(listener),
  };
}

/** The browser's API with `storage` as above. Everything else is asked of the browser itself, when it is used. */
export function withProfiles(real: Api): Api {
  let storage: unknown;
  const wrapStorage = () => {
    const own = real.storage;
    const parts: Record<PropertyKey, unknown> = { local: profileLocal(() => real.storage.local as unknown as Local), onChanged: profileChanges(own.onChanged as never) };
    return new Proxy({}, { get: (_, key) => parts[key] ?? (own as unknown as Record<PropertyKey, unknown>)[key], has: (_, key) => key in own });
  };
  return new Proxy({} as Api, {
    // In a page's own world there is no storage, and in a content script only some of the API.
    get: (_, key) => (key === 'storage' && real.storage ? (storage ??= wrapStorage()) : (real as unknown as Record<PropertyKey, unknown>)[key]),
    has: (_, key) => key in real,
  });
}

const g = globalThis as unknown as { browser?: Api; chrome?: Api };
const real = g.browser?.runtime?.id ? g.browser : g.chrome;
export const browser = (real && withProfiles(real)) as Api;
