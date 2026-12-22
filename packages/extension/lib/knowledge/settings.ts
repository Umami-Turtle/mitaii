/**
 * Settings → Knowing words (W54), stored under `knowingSettings`. The review setting SRS-17
 * (`exposureNudge`) stays with the review settings, where W50 reserved it.
 *
 * Framework-free and without the engine: the overlay reads it inside video pages.
 */
import { browser } from 'wxt/browser';

export interface KnowingSettings {
  /** KNOW-08 (a bet): looking up one word of a line is a small sign the line's other plain words were understood. */
  sentenceInference: boolean;
  /** SRS-15: a small dot over words whose card is due today, in videos, the reader and manga. */
  dueDots: boolean;
  /** SRS-16 (a bet): the "got it" key passes a due word's card; looking a due word up fails it. */
  wildReview: boolean;
  /** KNOW-17 (W73): marks grammar patterns in lines; off by default. */
  grammarLens: boolean;
}

export const KNOWING_SETTINGS_KEY = 'knowingSettings';

export const DEFAULT_KNOWING_SETTINGS: KnowingSettings = {
  sentenceInference: true,
  dueDots: true,
  wildReview: false,
  grammarLens: false,
};

export function cleanKnowingSettings(saved: unknown): KnowingSettings {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<keyof KnowingSettings, unknown>>;
  const flag = (k: keyof KnowingSettings) => (typeof s[k] === 'boolean' ? (s[k] as boolean) : DEFAULT_KNOWING_SETTINGS[k]);
  return { sentenceInference: flag('sentenceInference'), dueDots: flag('dueDots'), wildReview: flag('wildReview'), grammarLens: flag('grammarLens') };
}

export async function loadKnowingSettings(): Promise<KnowingSettings> {
  try {
    return cleanKnowingSettings((await browser.storage.local.get(KNOWING_SETTINGS_KEY))[KNOWING_SETTINGS_KEY]);
  } catch {
    return DEFAULT_KNOWING_SETTINGS;
  }
}

export async function saveKnowingSettings(patch: Partial<KnowingSettings>): Promise<KnowingSettings> {
  const next = cleanKnowingSettings({ ...(await loadKnowingSettings()), ...patch });
  await browser.storage.local.set({ [KNOWING_SETTINGS_KEY]: next });
  return next;
}
