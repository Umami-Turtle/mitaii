/**
 * Settings of the subtitle line's words that are not part of the watching bundle, under their own
 * `storage.local` key (`overlayWords`). Changed in Settings → General.
 */
import { browser } from 'wxt/browser';
import type { ChineseReading } from './words.ts';
import { normalizeSpacing, type SpacingMode } from '../lang-details/spacing.ts'; // W57 (LANG-54)

export interface OverlayWordSettings {
  /** The reading shown over Chinese words the learner does not know yet (LANG-52). */
  chineseReading: ChineseReading;
  /** Colour each Chinese character (LANG-53) and Thai syllable (LANG-63) in the line by its tone. Off by default. */
  toneColours: boolean;
  /**
   * Show Chinese tones as said, after the tone-change rules (你好 ní hǎo, 不是 bú shì), in the readings
   * and tone colours of the line (LANG-53). On by default; the popup always shows both.
   */
  toneChanges: boolean;
  /** W57 (LANG-54): thin spaces between Japanese and Chinese words; "auto" fades them as the line is known. */
  wordSpacing: SpacingMode;
  /** W62 (LANG-09, LANG-69): Russian stress marks and Arabic vowel marks on words not known yet. On by default. */
  wordMarks: boolean;
}

export const OVERLAY_WORDS_KEY = 'overlayWords';
export const OVERLAY_WORDS_DEFAULTS: OverlayWordSettings = { chineseReading: 'pinyin', toneColours: false, toneChanges: true, wordSpacing: 'auto', wordMarks: true };

export function normalizeOverlayWords(saved: Partial<OverlayWordSettings> | undefined): OverlayWordSettings {
  return {
    chineseReading: saved?.chineseReading === 'zhuyin' ? 'zhuyin' : 'pinyin',
    toneColours: saved?.toneColours === true,
    toneChanges: saved?.toneChanges !== false,
    wordSpacing: normalizeSpacing(saved?.wordSpacing),
    wordMarks: saved?.wordMarks !== false,
  };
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
