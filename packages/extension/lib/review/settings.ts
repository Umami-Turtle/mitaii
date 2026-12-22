/**
 * Review settings (SRS-30), kept under their own storage key. The first time they are read,
 * the older shared settings (`settings.retention`, `settings.newPerDay`) seed them.
 */
import { browser } from 'wxt/browser';
import { CARD_LAYOUTS, type CardLayout } from './layouts.ts';

export interface ReviewSettings {
  /** Share of reviews the learner wants to get right (0.75 to 0.97); higher means more reviews. */
  retention: number;
  /** Time to spend on reviews each day, in minutes; 0 means no limit. */
  minutesPerDay: number;
  /** Most new cards introduced in a day, whatever time is left. */
  maxNewPerDay: number;
  /** Two answers (forgot, remembered) instead of four. */
  simpleMode: boolean;
  /** SRS-29: the hour (0 to 23, local time) at which a new review day starts. */
  dayStartsAt: number;
  /** SRS-05: stable words with a recorded line are sometimes asked by ear (picture and sound, no text). */
  listening: boolean;
  /** SRS-06: mature words with a recorded line are sometimes asked as a gap in the line while it plays. */
  audioCloze: boolean;
  /** SRS-18: languages whose words and readings are typed rather than recalled in the head. */
  typedLangs: string[];
  /** SRS-07: mature words are sometimes asked from the line's translation and picture: say or type the word. */
  production: boolean;
  /** SRS-33: stable cards with a line to hear sometimes ask to type the whole line. */
  dictation: boolean;
  /** DICT-13: questions about a word's meaning first offer four meanings to choose from. */
  guessFirst: boolean;
  /** SRS-17 (bet): seeing a word in the wild without looking it up nudges its review a little later. */
  exposureNudge: boolean;
  /** SRS-26 (W73): how the answer side of a card is laid out (review/layouts.ts). */
  layout: CardLayout;
}

export const REVIEW_SETTINGS_KEY = 'reviewSettings';

export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = {
  retention: 0.9,
  minutesPerDay: 20,
  maxNewPerDay: 10,
  simpleMode: false,
  dayStartsAt: 4,
  listening: true,
  audioCloze: true,
  typedLangs: [],
  production: false,
  dictation: false,
  guessFirst: false,
  exposureNudge: false,
  layout: 'meaning',
};

export const LIMITS = {
  retention: { min: 0.75, max: 0.97, step: 0.01 },
  minutesPerDay: { min: 0, max: 240, step: 5 },
  maxNewPerDay: { min: 0, max: 100, step: 1 },
  dayStartsAt: { min: 0, max: 23, step: 1 },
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
    dayStartsAt: Math.round(clamp(saved?.dayStartsAt, LIMITS.dayStartsAt, base.dayStartsAt)),
    listening: typeof saved?.listening === 'boolean' ? saved.listening : base.listening,
    audioCloze: typeof saved?.audioCloze === 'boolean' ? saved.audioCloze : base.audioCloze,
    typedLangs: Array.isArray(saved?.typedLangs) ? [...new Set(saved.typedLangs.filter((l): l is string => typeof l === 'string' && /^[a-z]{2,3}$/.test(l)))] : base.typedLangs,
    production: typeof saved?.production === 'boolean' ? saved.production : base.production,
    dictation: typeof saved?.dictation === 'boolean' ? saved.dictation : base.dictation,
    guessFirst: typeof saved?.guessFirst === 'boolean' ? saved.guessFirst : base.guessFirst,
    exposureNudge: typeof saved?.exposureNudge === 'boolean' ? saved.exposureNudge : base.exposureNudge,
    layout: CARD_LAYOUTS.find((l) => l === saved?.layout) ?? base.layout,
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
