/**
 * DATA-12 (W74): the list of people on this install, and changing it. Switching is done by the background
 * in one step: the new profile is written down, then the extension restarts, so no page or script is left
 * that was opened for the one before (`startProfiles` then opens what the learner should see).
 *
 * This keeps people's data apart, not secret: whoever uses the browser can switch.
 */
import { browser } from 'wxt/browser';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { MAIN_PROFILE, PROFILE_PREFIX, PROFILES_KEY, activeProfile, isProfileId, rawLocal, type Profile, type ProfileList } from './names.ts';

interface Stored extends ProfileList {
  /** What to open after the restart. */
  open?: 'options.html#data' | 'onboarding.html';
}
interface Raw {
  get(keys: string | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

const NAME_MAX = 40;
const cleanName = (name: unknown) => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '');
const raw = (): Raw => {
  const area = rawLocal() as Raw | undefined;
  if (!area) throw new Error('no storage here');
  return area;
};

async function read(): Promise<Stored> {
  const stored = (await raw().get(PROFILES_KEY))[PROFILES_KEY] as Partial<Stored> | undefined;
  const others = (stored?.list ?? []).filter((p) => isProfileId(p?.id));
  const main = stored?.list?.find((p) => p?.id === MAIN_PROFILE) ?? { id: MAIN_PROFILE, name: '', created: 0 };
  return { active: await activeProfile(), list: [main, ...others], ...(stored?.open && { open: stored.open }) };
}
const write = (value: Stored) => raw().set({ [PROFILES_KEY]: value });

/** Everyone on this install, the first person first. A name may be empty: it was never given. */
export async function loadProfiles(): Promise<ProfileList> {
  const { active, list } = await read();
  return { active, list };
}

export function newProfileId(): string {
  const letters = 'abcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => letters[b % letters.length]).join('');
}

async function rename(id: string, name: string): Promise<void> {
  const all = await read();
  await write({ ...all, list: all.list.map((p) => (p.id === id ? { ...p, name: cleanName(name) } : p)) });
}

/** Adds a person, and switches to them. `own`: a name for the one who adds, when they had none. */
async function add(name: string, own: string): Promise<void> {
  const all = await read();
  if (!cleanName(name)) throw new Error('profiles: a name is missing');
  const profile: Profile = { id: newProfileId(), name: cleanName(name), created: Date.now() };
  const list = all.list.map((p) => (p.id === all.active && cleanName(own) ? { ...p, name: cleanName(own) } : p));
  await write({ active: profile.id, list: [...list, profile], open: 'onboarding.html' });
}

async function change(id: string): Promise<boolean> {
  const all = await read();
  if (id === all.active || !all.list.some((p) => p.id === id)) return false;
  await write({ active: id, list: all.list, open: 'options.html#data' });
  return true;
}

/** Deletes a profile and all its data. Never the one in use, and never the first, whose data has no name of its own. */
export async function removeProfile(id: string): Promise<void> {
  const all = await read();
  if (!isProfileId(id) || id === all.active) throw new Error('profiles: this one cannot be deleted');
  if (!all.list.some((p) => p.id === id)) return;
  const names = (await indexedDB.databases()).flatMap((d) => (d.name?.endsWith(`@${id}`) ? [d.name] : []));
  for (const name of names)
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error(`could not delete ${name}`));
    });
  const prefix = `${PROFILE_PREFIX}${id}:`;
  await raw().remove(Object.keys(await raw().get(null)).filter((k) => k.startsWith(prefix)));
  // Last, so a deletion that was interrupted can be asked for again.
  await write({ ...all, list: all.list.filter((p) => p.id !== id) });
}

/** The answer goes out first; then everything of this extension closes and starts again. */
function restart(): null {
  setTimeout(() => browser.runtime.reload(), 150);
  return null;
}

async function handle(m: ModuleMessage): Promise<unknown> {
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (m.type) {
    case 'profiles:list':
      return loadProfiles();
    case 'profiles:add':
      await add(text(m.name), text(m.own));
      return restart();
    case 'profiles:switch':
      return (await change(text(m.id))) ? restart() : null;
    case 'profiles:rename':
      await rename(text(m.id), text(m.name));
      return loadProfiles();
    case 'profiles:remove':
      await removeProfile(text(m.id));
      return loadProfiles();
    default:
      throw new Error(`unknown message ${m.type}`);
  }
}
export const profilesHandler: ModuleHandler = (message) => (message.type.startsWith('profiles:') ? handle(message) : undefined);

/** At the background's start: after a switch, `ready` (what depends on the profile's settings), then the page to go on with. */
export async function startProfiles(ready: () => Promise<unknown>): Promise<void> {
  if (!rawLocal()) return;
  const { open, ...all } = await read();
  if (!open) return;
  await write(all);
  await ready().catch(() => undefined);
  await browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)(`/${open}`) });
}
