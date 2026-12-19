/**
 * What onboarding remembers, under its own `storage.local` key (`onboarding`): whether the welcome
 * page was finished or skipped, the last vocabulary check per language, and when words were seeded
 * from it (so a re-run can take an earlier seeding back, see `seed.ts`).
 */
import { browser } from 'wxt/browser';

export const ONBOARDING_KEY = 'onboarding';

export interface CheckResult {
  at: number;
  /** Words known among the 10,000 most common (corrected), and the rounded figure shown. */
  known: number;
  rounded: number;
  /** Rough share of a typical video's words, 0–1. */
  coverage: number;
  seedRank: number;
  reliable: boolean;
}

export interface OnboardingState {
  /** When the learner reached the end of the welcome page, or chose to skip it. */
  finishedAt?: number;
  skipped?: boolean;
  /** The last vocabulary check, by language. */
  results: Record<string, CheckResult>;
  /** Times words were seeded as known, by language. */
  seedTimes: Record<string, number[]>;
  /** Starter decks added, by language. */
  starter: Record<string, { at: number; added: number }>;
  /** ONB-11: the level last chosen, by language, and when its words were seeded. */
  levels: Record<string, { name: string; at: number; seeded: number }>;
  /** ONB-11: times words were seeded from a level, by language (a lower level takes them back). */
  levelTimes: Record<string, number[]>;
}

export const EMPTY_ONBOARDING: OnboardingState = { results: {}, seedTimes: {}, starter: {}, levels: {}, levelTimes: {} };

export function normalizeOnboarding(stored: Partial<OnboardingState> | undefined): OnboardingState {
  const obj = <T>(v: unknown): Record<string, T> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, T>) : {});
  return {
    finishedAt: typeof stored?.finishedAt === 'number' ? stored.finishedAt : undefined,
    skipped: stored?.skipped === true || undefined,
    results: obj<CheckResult>(stored?.results),
    seedTimes: obj<number[]>(stored?.seedTimes),
    starter: obj<{ at: number; added: number }>(stored?.starter),
    levels: obj<{ name: string; at: number; seeded: number }>(stored?.levels),
    levelTimes: obj<number[]>(stored?.levelTimes),
  };
}

export async function loadOnboarding(): Promise<OnboardingState> {
  const stored = (await browser.storage.local.get(ONBOARDING_KEY))[ONBOARDING_KEY] as Partial<OnboardingState> | undefined;
  return normalizeOnboarding(stored);
}

let writing: Promise<unknown> = Promise.resolve();

/** Change the state; writes from this page or service are queued so none is lost. */
export function updateOnboarding(change: (s: OnboardingState) => OnboardingState): Promise<OnboardingState> {
  const run = writing.then(async () => {
    const next = normalizeOnboarding(change(await loadOnboarding()));
    await browser.storage.local.set({ [ONBOARDING_KEY]: next });
    return next;
  });
  writing = run.catch(() => {});
  return run;
}
