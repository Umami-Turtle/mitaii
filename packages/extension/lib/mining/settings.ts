/**
 * W51: mining settings that are not about capturing media (those are in lib/capture/settings.ts), under
 * their own `storage.local` key, changed in Settings → Cards and Anki.
 */
import { browser } from 'wxt/browser';

export interface MiningSettings {
  /** MINE-22: when a video ends, make a card for every word looked up in it. Off unless the learner turns it on. */
  autoMineLookups: boolean;
  /** MINE-16: a card mined in the reader gets the sentence spoken by the installed voice of its language. */
  readerVoice: boolean;
  /** MINE-16: a card mined in a book gets the book's cover as its picture. */
  readerCover: boolean;
}

export const MINING_KEY = 'mining';
export const MINING_DEFAULTS: MiningSettings = { autoMineLookups: false, readerVoice: true, readerCover: true };

interface Store {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}
const local = (): Store => browser.storage.local as unknown as Store;

export async function loadMiningSettings(store: Store = local()): Promise<MiningSettings> {
  const saved = (await store.get(MINING_KEY).catch((): Record<string, unknown> => ({})))[MINING_KEY] as Partial<MiningSettings> | undefined;
  return { ...MINING_DEFAULTS, ...saved };
}

export async function saveMiningSettings(patch: Partial<MiningSettings>, store: Store = local()): Promise<MiningSettings> {
  const next = { ...(await loadMiningSettings(store)), ...patch };
  await store.set({ [MINING_KEY]: next });
  return next;
}
