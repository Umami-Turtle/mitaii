/**
 * Reading ahead of playback (W39), under its own `storage.local` key (`ocrAhead`). Off by default
 * until it reads real videos as well as live reading does (wave 8: on YouTube and Bilibili it got
 * fewer lines exact and missed more); it can be turned on, or kept off while a laptop runs on its battery (where the browser tells: Chromium).
 */
import { browser } from 'wxt/browser';

export interface AheadSettings {
  /** Read the picture ahead of playback when reading subtitles from it. */
  enabled: boolean;
  /** Also while running on battery power. */
  onBattery: boolean;
}

export const DEFAULT_AHEAD_SETTINGS: AheadSettings = { enabled: false, onBattery: true };
export const AHEAD_SETTINGS_KEY = 'ocrAhead';

export function normalizeAheadSettings(stored: Partial<AheadSettings> | undefined): AheadSettings {
  const s = { ...DEFAULT_AHEAD_SETTINGS, ...stored };
  return { enabled: s.enabled === true, onBattery: s.onBattery !== false };
}

export async function loadAheadSettings(): Promise<AheadSettings> {
  try {
    return normalizeAheadSettings((await browser.storage.local.get(AHEAD_SETTINGS_KEY))[AHEAD_SETTINGS_KEY] as Partial<AheadSettings> | undefined);
  } catch {
    return DEFAULT_AHEAD_SETTINGS;
  }
}

export async function updateAheadSettings(change: Partial<AheadSettings>): Promise<AheadSettings> {
  const next = normalizeAheadSettings({ ...(await loadAheadSettings()), ...change });
  await browser.storage.local.set({ [AHEAD_SETTINGS_KEY]: next });
  return next;
}

interface BatteryLike {
  charging: boolean;
  addEventListener(type: 'chargingchange', listener: () => void): void;
  removeEventListener(type: 'chargingchange', listener: () => void): void;
}

/** The battery, where the browser tells (Chromium); undefined elsewhere (Firefox). */
export async function battery(nav: Navigator = navigator): Promise<BatteryLike | undefined> {
  const get = (nav as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery;
  if (typeof get !== 'function') return undefined;
  try {
    return await get.call(nav);
  } catch {
    return undefined;
  }
}
