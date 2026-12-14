/**
 * Settings of the subtitle line's words that are not part of the watching bundle, under their own
 * `storage.local` key (`overlayWords`). Changed in Settings → General.
 */
import { browser } from 'wxt/browser';
import type { ChineseReading } from './words.ts';

export interface OverlayWordSettings {
  /** The reading shown over Chinese words the learner does not know yet (LANG-52). */
  chineseReading: ChineseReading;
}

export const OVERLAY_WORDS_KEY = 'overlayWords';
export const OVERLAY_WORDS_DEFAULTS: OverlayWordSettings = { chineseReading: 'pinyin' };

export function normalizeOverlayWords(saved: Partial<OverlayWordSettings> | undefined): OverlayWordSettings {
  return { chineseReading: saved?.chineseReading === 'zhuyin' ? 'zhuyin' : 'pinyin' };
}

export async function loadOverlayWords(): Promise<OverlayWordSettings> {
  try {
    const saved = (await browser.storage.local.get(OVERLAY_WORDS_KEY))[OVERLAY_WORDS_KEY] as Partial<OverlayWordSettings> | undefined;
    return normalizeOverlayWords(saved);
  } catch {
    return OVERLAY_WORDS_DEFAULTS;
  }
}

export async function saveOverlayWords(patch: Partial<OverlayWordSettings>): Promise<OverlayWordSettings> {
  const next = normalizeOverlayWords({ ...(await loadOverlayWords()), ...patch });
  await browser.storage.local.set({ [OVERLAY_WORDS_KEY]: next });
  return next;
}
