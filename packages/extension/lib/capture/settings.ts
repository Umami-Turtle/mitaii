/**
 * Capture settings, under their own `storage.local` key, changed in Settings → General → Cards.
 */
import { browser } from 'wxt/browser';

export interface CaptureSettings {
  /** Record the sound of lines for cards. */
  audio: boolean;
  /** Bring every clip to the same loudness. */
  normalise: boolean;
  /** Silence kept before and after the speech. */
  padBeforeMs: number;
  padAfterMs: number;
  /**
   * How the video's sound is tapped: `stream` copies it (`captureStream`, nothing else changes);
   * `element` routes the video's sound through mitaii (Web Audio), for players where `stream` is silent.
   */
  tap: 'stream' | 'element';
  /** The black-frame explanation has been shown once. */
  explainedBlackFrames: boolean;
  /** The explanation for a video from another site whose pictures cannot be copied has been shown once. */
  explainedCrossSiteFrames: boolean;
}

export const CAPTURE_KEY = 'capture';

export const CAPTURE_DEFAULTS: CaptureSettings = { audio: true, normalise: true, padBeforeMs: 150, padAfterMs: 250, tap: 'stream', explainedBlackFrames: false, explainedCrossSiteFrames: false };

export interface SettingsStore {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

const local = (): SettingsStore => browser.storage.local as unknown as SettingsStore;

export async function loadCaptureSettings(store: SettingsStore = local()): Promise<CaptureSettings> {
  const saved = (await store.get(CAPTURE_KEY).catch((): Record<string, unknown> => ({})))[CAPTURE_KEY] as Partial<CaptureSettings> | undefined;
  return { ...CAPTURE_DEFAULTS, ...saved };
}

export async function saveCaptureSettings(patch: Partial<CaptureSettings>, store: SettingsStore = local()): Promise<CaptureSettings> {
  const next = { ...(await loadCaptureSettings(store)), ...patch };
  await store.set({ [CAPTURE_KEY]: next });
  return next;
}
