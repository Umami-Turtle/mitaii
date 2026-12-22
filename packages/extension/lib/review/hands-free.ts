/**
 * SRS-20 (W73): the pace of a review by ear, pure. Each card goes: hear the line, time to think, hear it again
 * with its meaning, time to answer, next. The machine only says what comes next; the page plays and shows
 * (entrypoints/review/HandsFree.tsx). A card without an answer is passed over and stays due: silence is not
 * an answer, the learner may simply be away.
 */
export type HandsFreeStep = 'listen' | 'think' | 'answer' | 'decide';
export const STEPS: readonly HandsFreeStep[] = ['listen', 'think', 'answer', 'decide'];

export interface HandsFreeState {
  /** Index into the cards. */
  at: number;
  step: HandsFreeStep;
  paused: boolean;
}

/** Time to think and to answer, in seconds. **Assumed**; the learner chooses. */
export const WAITS = [3, 5, 8, 12] as const;
export const DEFAULT_WAIT = 5;

export const START: HandsFreeState = { at: 0, step: 'listen', paused: false };

/** The next step of the same card, or the next card. */
export function advance(state: HandsFreeState): HandsFreeState {
  const i = STEPS.indexOf(state.step);
  return i + 1 < STEPS.length ? { ...state, step: STEPS[i + 1]! } : { ...state, at: state.at + 1, step: 'listen' };
}

/** On to the next card, after an answer. */
export const nextCard = (state: HandsFreeState): HandsFreeState => ({ at: state.at + 1, step: 'listen', paused: false });

/** The meaning as it is read aloud: without brackets, and not a whole dictionary entry. */
export function spokenMeaning(gloss: string): string {
  return gloss
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .split(/[;；]/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 2)
    .join('; ')
    .slice(0, 120);
}

/** Keys while it runs. Letters are not used: they belong to the review itself. */
export type HandsFreeAction = 'pause' | 'knew' | 'forgot' | 'undo' | 'stop';
export const KEYS: Record<string, HandsFreeAction> = { ' ': 'pause', ArrowRight: 'knew', '2': 'knew', '3': 'knew', ArrowLeft: 'forgot', '1': 'forgot', z: 'undo', Escape: 'stop' };
