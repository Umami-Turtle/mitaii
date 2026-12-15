/**
 * The learner's choices about reading subtitles from the picture, under their own `storage.local`
 * key (`ocr`). Read by the background (status), the settings page and the content scripts.
 */
import { browser } from 'wxt/browser';

/** Where the subtitles are looked for: found from the first lines read (bottom), or a fixed third. */
export type OcrBandChoice = 'auto' | 'bottom' | 'top';

export interface OcrSettings {
  /** Read subtitles from the picture (needs the text reader downloaded). */
  enabled: boolean;
  /** Start reading by itself when a video has no subtitles of its own. */
  auto: boolean;
  band: OcrBandChoice;
}

export const DEFAULT_OCR_SETTINGS: OcrSettings = { enabled: false, auto: true, band: 'auto' };

export const OCR_SETTINGS_KEY = 'ocr';

export function normalizeOcrSettings(stored: Partial<OcrSettings> | undefined): OcrSettings {
  const s = { ...DEFAULT_OCR_SETTINGS, ...stored };
  return { enabled: Boolean(s.enabled), auto: Boolean(s.auto), band: (['auto', 'bottom', 'top'] as const).includes(s.band) ? s.band : 'auto' };
}

export async function loadOcrSettings(): Promise<OcrSettings> {
  try {
    return normalizeOcrSettings((await browser.storage.local.get(OCR_SETTINGS_KEY))[OCR_SETTINGS_KEY] as Partial<OcrSettings> | undefined);
  } catch {
    return DEFAULT_OCR_SETTINGS;
  }
}

export async function updateOcrSettings(change: Partial<OcrSettings>): Promise<OcrSettings> {
  const next = normalizeOcrSettings({ ...(await loadOcrSettings()), ...change });
  await browser.storage.local.set({ [OCR_SETTINGS_KEY]: next });
  return next;
}
