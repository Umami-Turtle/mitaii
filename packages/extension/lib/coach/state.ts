/**
 * ONB-09: what the coach marks remember, under `coach` in `storage.local`: tips done (the learner
 * used what the tip teaches, or pressed "Got it"), how many sessions each tip was shown in, and
 * whether the learner asked for no more tips. Settings → Watching → "Show tips again" clears it.
 */
import { browser } from 'wxt/browser';

export const COACH_KEY = 'coach';

/** The tips, in the order they are taught. */
export const TIPS = ['hover', 'save', 'lines', 'hide', 'keys'] as const;
export type Tip = (typeof TIPS)[number];

export interface CoachState {
  done: Tip[];
  /** Sessions each tip was shown in. */
  shown: Partial<Record<Tip, number>>;
  /** "No more tips". */
  off?: boolean;
}

export const EMPTY_COACH: CoachState = { done: [], shown: {} };

export function normalizeCoach(stored: unknown): CoachState {
  const s = stored && typeof stored === 'object' ? (stored as Partial<CoachState>) : {};
  const done = Array.isArray(s.done) ? s.done.filter((tip): tip is Tip => (TIPS as readonly string[]).includes(tip)) : [];
  const shown: Partial<Record<Tip, number>> = {};
  if (s.shown && typeof s.shown === 'object') for (const tip of TIPS) if (typeof s.shown[tip] === 'number') shown[tip] = s.shown[tip];
  return { done: [...new Set(done)], shown, ...(s.off === true ? { off: true } : {}) };
}

export async function loadCoach(): Promise<CoachState> {
  try {
    return normalizeCoach((await browser.storage.local.get(COACH_KEY))[COACH_KEY]);
  } catch {
    // No extension storage (a test page): behave as on a first run.
    return { ...EMPTY_COACH };
  }
}

let writing: Promise<unknown> = Promise.resolve();

/** Change the stored state; writes are queued so two quick changes never undo each other. */
export function updateCoach(change: (s: CoachState) => CoachState): Promise<CoachState> {
  const run = writing.then(async () => {
    const next = normalizeCoach(change(await loadCoach()));
    await browser.storage.local.set({ [COACH_KEY]: next });
    return next;
  });
  writing = run.catch(() => {});
  return run;
}

/** "Show tips again": every tip is new again. */
export function resetCoach(): Promise<CoachState> {
  return updateCoach(() => ({ ...EMPTY_COACH }));
}
