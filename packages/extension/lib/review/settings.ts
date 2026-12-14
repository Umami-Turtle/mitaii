/**
 * Review settings (SRS-30), kept under their own storage key. The first time they are read,
 * the older shared settings (`settings.retention`, `settings.newPerDay`) seed them.
 */
import { browser } from 'wxt/browser';

export interface ReviewSettings {
  /** Share of reviews the learner wants to get right (0.75 to 0.97); higher means more reviews. */
  retention: number;
  /** Time to spend on reviews each day, in minutes; 0 means no limit. */
  minutesPerDay: number;
  /** Most new cards introduced in a day, whatever time is left. */
  maxNewPerDay: number;
  /** Two answers (forgot, remembered) instead of four. */
  simpleMode: boolean;
}

export const REVIEW_SETTINGS_KEY = 'reviewSettings';

export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = {
  retention: 0.9,
  minutesPerDay: 20,
  maxNewPerDay: 10,
  simpleMode: false,
};

export const LIMITS = {
  retention: { min: 0.75, max: 0.97, step: 0.01 },
  minutesPerDay: { min: 0, max: 240, step: 5 },
  maxNewPerDay: { min: 0, max: 100, step: 1 },
} as const;

const clamp = (n: unknown, { min, max }: { min: number; max: number }, fallback: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback);

/** Settings as stored, cleaned up: anything missing or out of range takes its default. */
export function normalize(saved: Partial<ReviewSettings> | undefined, seed: Partial<ReviewSettings> = {}): ReviewSettings {
  const base = { ...DEFAULT_REVIEW_SETTINGS, ...seed };
  return {
    retention: clamp(saved?.retention, LIMITS.retention, clamp(base.retention, LIMITS.retention, DEFAULT_REVIEW_SETTINGS.retention)),
    minutesPerDay: Math.round(clamp(saved?.minutesPerDay, LIMITS.minutesPerDay, base.minutesPerDay)),
    maxNewPerDay: Math.round(clamp(saved?.maxNewPerDay, LIMITS.maxNewPerDay, clamp(base.maxNewPerDay, LIMITS.maxNewPerDay, DEFAULT_REVIEW_SETTINGS.maxNewPerDay))),
    simpleMode: typeof saved?.simpleMode === 'boolean' ? saved.simpleMode : base.simpleMode,
  };
}

export async function loadReviewSettings(): Promise<ReviewSettings> {
  const stored = await browser.storage.local.get([REVIEW_SETTINGS_KEY, 'settings']);
  const shared = stored.settings as { retention?: number; newPerDay?: number } | undefined;
  return normalize(stored[REVIEW_SETTINGS_KEY] as Partial<ReviewSettings> | undefined, { retention: shared?.retention, maxNewPerDay: shared?.newPerDay });
}

export async function saveReviewSettings(patch: Partial<ReviewSettings>): Promise<ReviewSettings> {
  const next = normalize({ ...(await loadReviewSettings()), ...patch });
  await browser.storage.local.set({ [REVIEW_SETTINGS_KEY]: next });
  return next;
}
