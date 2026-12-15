/** ACQ-21: whether chosen files are remembered per title, and the next episode's fetched in advance. */
import { browser } from 'wxt/browser';

export const MEMORY_KEY = 'subtitleMemory';

export interface MemorySettings {
  /** Keep the file chosen for an episode and load it again next time. */
  remember: boolean;
  /** Fetch the next episode's file in advance, from the source used for this title. */
  prefetch: boolean;
}

export const DEFAULT_MEMORY: MemorySettings = { remember: true, prefetch: true };

export function normalizeMemory(raw: unknown): MemorySettings {
  const v = (raw ?? {}) as Partial<MemorySettings>;
  return { remember: v.remember ?? DEFAULT_MEMORY.remember, prefetch: v.prefetch ?? DEFAULT_MEMORY.prefetch };
}

export async function loadMemorySettings(): Promise<MemorySettings> {
  return normalizeMemory((await browser.storage.local.get(MEMORY_KEY))[MEMORY_KEY]);
}

export async function saveMemorySettings(settings: MemorySettings): Promise<void> {
  await browser.storage.local.set({ [MEMORY_KEY]: settings });
}
