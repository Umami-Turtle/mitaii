/**
 * The reader's settings that hold for every text, under `reader` in `storage.local`: hiding furigana
 * over known words (READ-18) and the look the next new text starts with (READ-06). Each text's own
 * look is kept with the text (store.ts).
 */
import { browser } from 'wxt/browser';
import type { Look } from './types.ts';

export interface ReaderSettings {
  /** Hide furigana written in a text over words the learner knows. */
  hideKnownRuby: boolean;
  /** The look last chosen, for the next new text. */
  lastLook?: Partial<Look>;
}

export const READER_SETTINGS_KEY = 'reader';
export const DEFAULT_READER_SETTINGS: ReaderSettings = { hideKnownRuby: true };

export function normalizeReaderSettings(saved: Partial<ReaderSettings> | undefined): ReaderSettings {
  return { hideKnownRuby: saved?.hideKnownRuby !== false, ...(saved?.lastLook && { lastLook: saved.lastLook }) };
}

export async function loadReaderSettings(): Promise<ReaderSettings> {
  try {
    return normalizeReaderSettings((await browser.storage.local.get(READER_SETTINGS_KEY))[READER_SETTINGS_KEY] as Partial<ReaderSettings> | undefined);
  } catch {
    return DEFAULT_READER_SETTINGS;
  }
}

export async function saveReaderSettings(patch: Partial<ReaderSettings>): Promise<ReaderSettings> {
  const next = normalizeReaderSettings({ ...(await loadReaderSettings()), ...patch });
  await browser.storage.local.set({ [READER_SETTINGS_KEY]: next });
  return next;
}
