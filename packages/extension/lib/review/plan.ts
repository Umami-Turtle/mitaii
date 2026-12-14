/**
 * Review planning: how long answers take, how many reviews the coming days hold, how many new
 * cards fit in the daily time, and how an overdue backlog is spread over days (SRS-10, 11, 12).
 *
 * Pure functions: the memory model (FSRS, in the Rust engine) comes in as a `step` function, so
 * all of this is tested without WebAssembly.
 */
import type { CardMemory } from '@mitaii/engine';
import { byRisk, DAY_MS, type Card } from '../cards.ts';

// ------------------------------------------------------------------ answer times

/** Seconds per answer assumed until the log has enough answers to say. */
export const DEFAULT_SECONDS = { review: 10, fresh: 25 };
/** Answers the default counts as, when blended with measured ones. */
const PRIOR_WEIGHT = 10;
/** A longer gap between two answers is a break, not thinking time. */
const BREAK_MS = 3 * 60_000;
const MIN_ANSWER_MS = 1_500;
const MAX_ANSWER_MS = 120_000;

export interface TimedAnswer {
  at: number;
  /** Measured by the review page; absent on older answers. */
  ms?: number;
  /** True for a card's first answer. */
  first: boolean;
}

/**
 * How long each answer took: measured where the page measured it, otherwise the gap since the
 * answer before it, when that gap is short enough to be one sitting. Sorted by time.
 */
export function answerDurations(log: TimedAnswer[]): (number | undefined)[] {
  return log.map((entry, i) => {
    if (entry.ms != null) return Math.min(MAX_ANSWER_MS, Math.max(MIN_ANSWER_MS, entry.ms));
    const gap = i > 0 ? entry.at - log[i - 1]!.at : Infinity;
    return gap <= BREAK_MS ? Math.min(MAX_ANSWER_MS, Math.max(MIN_ANSWER_MS, gap)) : undefined;
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface AnswerSeconds {
  review: number;
  fresh: number;
  /** Share of first answers that were "again", so the card is seen once more that day. */
  freshAgain: number;
}

/** Seconds per review and per new card, from the log, leaning on the defaults while it is short. */
export function estimateSeconds(log: (TimedAnswer & { again?: boolean })[]): AnswerSeconds {
  const durations = answerDurations(log);
  const pick = (first: boolean, fallback: number) => {
    const ms = durations.filter((d, i): d is number => d != null && log[i]!.first === first);
    if (!ms.length) return fallback;
    return (median(ms) / 1000 * ms.length + fallback * PRIOR_WEIGHT) / (ms.length + PRIOR_WEIGHT);
  };
  const firsts = log.filter((e) => e.first);
  return {
    review: pick(false, DEFAULT_SECONDS.review),
    fresh: pick(true, DEFAULT_SECONDS.fresh),
    freshAgain: firsts.length ? (firsts.filter((e) => e.again).length + 0.3 * PRIOR_WEIGHT) / (firsts.length + PRIOR_WEIGHT) : 0.3,
  };
}

/** Time the answers of a day took, in seconds; answers with no measure count as a usual review. */
export function secondsSpent(log: TimedAnswer[], since: number, seconds: AnswerSeconds): number {
  const durations = answerDurations(log);
  let total = 0;
  log.forEach((e, i) => {
    if (e.at >= since) total += durations[i] != null ? durations[i]! / 1000 : e.first ? seconds.fresh : seconds.review;
  });
  return total;
}

// --------------------------------------------------------------------- forecast

/** The memory after a successful review at `at` (the engine's "good"). */
export type Step = (memory: CardMemory | undefined, at: number) => CardMemory;

/** Days ahead the forecast looks. */
export const FORECAST_DAYS = 14;
/** Reviews in the simulation happen at midday. */
const MIDDAY = DAY_MS / 2;
/** A card simulated past this many reviews in the window is assumed to settle. */
const MAX_STEPS = 32;

/**
 * Reviews falling on each of the next `days` days (index 0 is today), if every review is
 * answered "good" on the day it falls due. Cards already overdue count today.
 */
export function forecast(cards: { memory: CardMemory; due: number }[], todayStart: number, days: number, step: Step): number[] {
  const out = new Array<number>(days).fill(0);
  const end = todayStart + days * DAY_MS;
  for (const card of cards) {
    let { memory, due } = card;
    for (let n = 0; due < end && n < MAX_STEPS; n++) {
      const day = Math.max(0, Math.floor((due - todayStart) / DAY_MS));
      out[day]!++;
      const at = Math.max(due, todayStart + day * DAY_MS + MIDDAY);
      memory = step(memory, at);
      due = Math.max(memory.due, todayStart + (day + 1) * DAY_MS);
    }
  }
  return out;
}

/**
 * Reviews per day caused by introducing one new card a day from today on: on day d, the sum of
 * the reviews that each card introduced on days 0..d has on that day.
 */
export function newCardLoad(todayStart: number, days: number, step: Step): number[] {
  // FSRS depends on elapsed time only, so every new card follows the same path, shifted by its day.
  const first = step(undefined, todayStart + MIDDAY);
  const path = forecast([{ memory: first, due: first.due }], todayStart, days, step);
  // Same-day repeats are part of a new card's own cost (`freshCost`), so day 0 of the path is left out.
  let sum = 0;
  return path.map((_, d) => (sum += d > 0 ? path[d]! : 0));
}

// ------------------------------------------------------------- new card budget

export interface Budget {
  /** Seconds a day; Infinity when the learner set no limit. */
  dailySeconds: number;
  /** Seconds already spent today. */
  spentToday: number;
  /** Reviews to do today (due today, plus the share of any backlog shown today). */
  reviewsToday: number;
  seconds: AnswerSeconds;
  /** Most new cards a day, whatever time is left. */
  maxNew: number;
  /** New cards today so far. */
  introducedToday: number;
  /** Reviews per day of the existing cards, from today (index 0). */
  forecast: number[];
  /** Reviews per day added by one new card a day (see `newCardLoad`). */
  perNew: number[];
}

/** Each review a card fails comes back once more the same day. */
const lapseFactor = (s: AnswerSeconds) => 1 + s.freshAgain / 3;

/** Seconds a new card costs on its first day: its first answer and, often, one more try. */
export const freshCost = (s: AnswerSeconds) => s.fresh + s.freshAgain * s.review;

/**
 * New cards to introduce today: as many as fit in what is left of today's time, and as many a day
 * as the coming weeks' reviews leave room for, if that many were introduced every day.
 */
export function newAllowance(b: Budget): number {
  const cap = Math.max(0, b.maxNew - b.introducedToday);
  if (!Number.isFinite(b.dailySeconds)) return cap;
  const perReview = b.seconds.review * lapseFactor(b.seconds);
  const leftToday = b.dailySeconds - b.spentToday - b.reviewsToday * perReview;
  const fitsToday = Math.floor(leftToday / freshCost(b.seconds));
  // Future days: reviews of existing cards plus k new cards a day (their reviews and their own
  // first answers) must fit the daily time, on average over each week ahead.
  let sustainable = b.maxNew;
  for (const [from, to] of [[1, 8], [8, b.forecast.length]] as const) {
    if (to <= from) continue;
    const mean = (xs: number[]) => xs.slice(from, to).reduce((a, x) => a + x, 0) / (to - from);
    const room = b.dailySeconds - mean(b.forecast) * perReview;
    const perCard = mean(b.perNew) * perReview + freshCost(b.seconds);
    sustainable = Math.min(sustainable, Math.floor(room / perCard));
  }
  return Math.max(0, Math.min(cap, fitsToday, sustainable));
}

// ---------------------------------------------------------------------- backlog

export interface DueCard {
  id: string;
  due: number;
  /** Estimated chance of recall now. */
  retrievability: number;
}

export interface ReviewPlan {
  /** Due cards to show today, most at risk first. */
  shown: DueCard[];
  /** Overdue cards left for the coming days. */
  heldBack: number;
}

/**
 * Which due cards to show. Cards due today are always shown. Cards overdue from earlier days (a
 * backlog after a break) are shown as far as today's time allows, most at risk first, and the rest
 * wait for the coming days, so a break never ends in a wall of reviews.
 */
export function planReviews(due: DueCard[], todayStart: number, secondsLeft: number, secondsPerReview: number, extra = 0): ReviewPlan {
  const sorted = [...due].sort(byRisk);
  const today = sorted.filter((c) => c.due >= todayStart);
  const overdue = sorted.filter((c) => c.due < todayStart);
  if (!Number.isFinite(secondsLeft) || sorted.length * secondsPerReview <= secondsLeft) return { shown: sorted, heldBack: 0 };
  const quota = Math.max(0, Math.floor(secondsLeft / secondsPerReview) - today.length) + extra;
  const kept = new Set(overdue.slice(0, quota).map((c) => c.id));
  return { shown: sorted.filter((c) => c.due >= todayStart || kept.has(c.id)), heldBack: Math.max(0, overdue.length - quota) };
}

/**
 * Days until a held-back backlog is cleared, if each day's spare time (what its own reviews leave)
 * goes to it. Today counts as day one. Infinity when no day has time to spare.
 */
export function catchUpDays(heldBack: number, dailyCapacity: number, forecastAhead: number[]): number {
  if (heldBack <= 0) return 0;
  let left = heldBack;
  let lastSpare = 0;
  for (let d = 0; d < forecastAhead.length; d++) {
    lastSpare = Math.max(0, dailyCapacity - forecastAhead[d]!);
    left -= lastSpare;
    if (left <= 0) return d + 2;
  }
  if (lastSpare <= 0) return Infinity;
  return forecastAhead.length + 1 + Math.ceil(left / lastSpare);
}

// -------------------------------------------------------------- new card value

/**
 * How much learning a new card is worth now (SRS-11): a word met often in what the learner
 * watches, mined in several scenes, or frequent in the language comes first. Cards whose inbox
 * flags are open wait behind the others.
 */
export function newCardValue(card: Pick<Card, 'kind' | 'scenes' | 'common' | 'rank' | 'flags'>, exposures = 0): number {
  let value = card.kind === 'sentence' ? 1 : 0;
  value += 2 * Math.log2(1 + exposures);
  value += 1.5 * Math.max(0, card.scenes.length - 1);
  if (card.common) value += 2;
  if (card.rank != null) value += card.rank <= 1000 ? 3 : card.rank <= 5000 ? 2 : card.rank <= 20000 ? 1 : 0;
  if (card.flags?.length) value -= 3;
  return value;
}

/** New cards in the order to introduce them: by value, then oldest first. */
export function byValue<T extends Pick<Card, 'kind' | 'scenes' | 'common' | 'rank' | 'flags' | 'created'> & { itemKey?: string }>(cards: T[], exposures: Map<string, number>): T[] {
  const scored = cards.map((card) => ({ card, value: newCardValue(card, card.itemKey ? exposures.get(card.itemKey) : 0) }));
  return scored.sort((a, b) => b.value - a.value || a.card.created - b.card.created).map((s) => s.card);
}
