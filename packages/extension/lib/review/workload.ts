/**
 * Review forecast and workload simulation (SRS-23): how many reviews and minutes the coming days
 * hold, and where the daily time is heading at the current pace of new cards ("at this pace: about
 * 18 minutes a day in a month").
 *
 * The simulation itself is the engine's (`Scheduler.simulate`, Rust): every card is reviewed on the
 * day it falls due and remembered with the chance FSRS gives it then. `simulateGood` below is the
 * plain stand-in used when the engine has no simulation (unit tests with a stand-in scheduler).
 */
import type { CardMemory } from '@mitaii/engine';
import { DAY_MS } from '../cards.ts';
import type { AnswerSeconds } from './plan.ts';

export interface WorkloadDay {
  reviews: number;
  fresh: number;
  lapses: number;
}

export interface WorkloadPlan {
  cards: CardMemory[];
  todayStart: number;
  days: number;
  newPerDay: number;
  newAvailable?: number;
  freshAgain: number;
  seed: number;
}

/** Days the forecast shows. */
export const WORKLOAD_DAYS = 30;
/** New cards a day "at this pace" is the average over this many days. */
export const PACE_DAYS = 14;

/** One day of the forecast as the page shows it. */
export interface ForecastDay extends WorkloadDay {
  /** Start of the review day. */
  day: number;
  minutes: number;
}

export interface Workload {
  days: ForecastDay[];
  /** New cards a day the simulation assumed. */
  newPerDay: number;
  /** New cards a day over the last two weeks. */
  pace: number;
  /** New cards waiting to be introduced. */
  waiting: number;
  /** Cards under review. */
  reviewing: number;
  secondsPerReview: number;
  secondsPerNew: number;
  /** The learner's daily time; 0 for none. */
  minutesPerDay: number;
  /** Average minutes a day in the first week and in the last week of the window. */
  firstWeek: number;
  lastWeek: number;
}

/** Without the engine's simulation: every review answered "good" on its day, no misses. */
export function simulateGood(plan: WorkloadPlan, review: (memory: CardMemory | undefined, at: number) => CardMemory): WorkloadDay[] {
  const out: WorkloadDay[] = Array.from({ length: plan.days }, () => ({ reviews: 0, fresh: 0, lapses: 0 }));
  const cards = plan.cards.map((c) => ({ ...c }));
  let owed = 0;
  let left = plan.newAvailable;
  for (let d = 0; d < plan.days; d++) {
    const start = plan.todayStart + d * DAY_MS;
    const end = start + DAY_MS;
    for (let i = 0; i < cards.length; i++) {
      let card = cards[i]!;
      for (let n = 0; card.due < end && n < 4; n++) {
        out[d]!.reviews++;
        card = review(card, Math.max(start, Math.min(Math.max(card.due, start + DAY_MS / 2), end - 1)));
      }
      cards[i] = card.due < end ? { ...card, due: end } : card;
    }
    owed += Math.max(0, plan.newPerDay);
    let fresh = Math.floor(owed);
    owed -= fresh;
    if (left != null) {
      fresh = Math.min(fresh, left);
      left -= fresh;
    }
    for (let k = 0; k < fresh; k++) cards.push(review(undefined, start + DAY_MS / 2));
    out[d]!.fresh += fresh;
  }
  return out;
}

/** Minutes a day from the simulated answers; a miss costs one more review. */
export function summarize(days: WorkloadDay[], todayStart: number, seconds: AnswerSeconds): { days: ForecastDay[]; firstWeek: number; lastWeek: number } {
  const out = days.map((d, i) => ({ ...d, day: todayStart + i * DAY_MS, minutes: Math.round(((d.reviews * seconds.review + d.fresh * seconds.fresh) / 60) * 10) / 10 }));
  const mean = (xs: ForecastDay[]) => (xs.length ? Math.round((xs.reduce((a, x) => a + x.minutes, 0) / xs.length) * 10) / 10 : 0);
  return { days: out, firstWeek: mean(out.slice(0, 7)), lastWeek: mean(out.slice(-7)) };
}

/** New cards a day lately: first answers over the last `PACE_DAYS` days. */
export function recentPace(firstAnswers: number[], todayStart: number): number {
  const since = todayStart - (PACE_DAYS - 1) * DAY_MS;
  const n = firstAnswers.filter((at) => at >= since).length;
  return Math.round((n / PACE_DAYS) * 10) / 10;
}
