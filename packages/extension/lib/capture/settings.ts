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
  /** W51 (MINE-08): keep the sound of the lines before and after a mined line too. */
  aroundAudio: boolean;
  /** W51 (MINE-09): keep a few seconds of video with sound instead of a still. */
  clip: boolean;
  /** W51 (MINE-09): the most space clips may take, in megabytes; past it, new cards keep a still. */
  clipStorageMb: number;
  /** W51 (SUB-78): a saved line (B) keeps the picture and sound of its moment. */
  momentMedia: boolean;
  /** W51 (SUB-78): the most space saved lines' pictures and sounds may take, in megabytes; the oldest go first. */
  momentStorageMb: number;
  /** W51: why a clip could not be made has been said once per reason. */
  explainedClip?: string[];
}

export const CAPTURE_KEY = 'capture';

export const CAPTURE_DEFAULTS: CaptureSettings = { audio: true, normalise: true, padBeforeMs: 150, padAfterMs: 250, tap: 'stream', explainedBlackFrames: false, explainedCrossSiteFrames: false, aroundAudio: false, clip: false, clipStorageMb: 300, momentMedia: true, momentStorageMb: 100 };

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
