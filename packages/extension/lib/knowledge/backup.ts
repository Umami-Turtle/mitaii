/**
 * W54: Settings → Knowing words and the list of sentence inferences (KNOW-08) in backups, as one part
 * of the snapshot's `extras` (see portability/snapshot.ts). The inferences themselves are events in
 * the main database's log, which travels anyway; this keeps the list that shows and takes them back.
 */
import { browser } from 'wxt/browser';
import { INFERENCES_KEY, MAX_INFERENCES } from './inference.ts';
import { cleanKnowingSettings, KNOWING_SETTINGS_KEY } from './settings.ts';

export const KNOWING_PART = 'knowing';

export async function dumpKnowing(): Promise<{ settings?: unknown; inferences?: unknown }> {
  const stored = await browser.storage.local.get([KNOWING_SETTINGS_KEY, INFERENCES_KEY]);
  return { settings: stored[KNOWING_SETTINGS_KEY], inferences: stored[INFERENCES_KEY] };
}

export async function restoreKnowing(data: unknown): Promise<number> {
  const d = (data && typeof data === 'object' ? data : {}) as { settings?: unknown; inferences?: unknown };
  const inferences = Array.isArray(d.inferences) ? d.inferences.filter((i) => i && typeof i === 'object' && typeof (i as { id?: unknown }).id === 'string').slice(0, MAX_INFERENCES) : [];
  await browser.storage.local.set({ [KNOWING_SETTINGS_KEY]: cleanKnowingSettings(d.settings), [INFERENCES_KEY]: inferences });
  return inferences.length + (d.settings ? 1 : 0);
}
