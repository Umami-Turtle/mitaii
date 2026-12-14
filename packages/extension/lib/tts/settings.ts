/**
 * The learner's choice about computer voices, under its own `storage.local` key (`tts`): whether the
 * downloaded built-in voice speaks even when the device has a voice for the language.
 */
import { browser } from 'wxt/browser';

export interface TtsSettings {
  /** Use the built-in voice before the device's (system) voice, when it is downloaded. */
  preferBuiltIn: boolean;
}

export const DEFAULT_TTS_SETTINGS: TtsSettings = { preferBuiltIn: false };

const KEY = 'tts';

export async function loadTtsSettings(): Promise<TtsSettings> {
  try {
    const stored = (await browser.storage.local.get(KEY))[KEY] as Partial<TtsSettings> | undefined;
    return { ...DEFAULT_TTS_SETTINGS, ...stored };
  } catch {
    return DEFAULT_TTS_SETTINGS;
  }
}

export async function updateTtsSettings(change: Partial<TtsSettings>): Promise<TtsSettings> {
  const next = { ...(await loadTtsSettings()), ...change };
  await browser.storage.local.set({ [KEY]: next });
  return next;
}
