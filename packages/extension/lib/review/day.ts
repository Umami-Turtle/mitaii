/**
 * SRS-29: the review day. A new day starts at the hour the learner chose (4:00 by default), in
 * the time zone the computer is in now; what is due and what was done "today" are counted by that
 * day. The rules (the day never goes back when travelling west, keeps the moment it began, and a
 * new one starts after the last answers of the one before) are the engine's (`srs::day` in Rust);
 * the day is remembered under `storage.local.reviewDay` so they can be applied across restarts.
 */
import { reviewDay, type CardMemory, type ReviewDay } from '@mitaii/engine';
import { browser } from 'wxt/browser';
import { engineReady } from '../languages.ts';
import { loadReviewSettings } from './settings.ts';

export const DAY_KEY = 'reviewDay';
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Minutes the local clock is ahead of UTC at `at` (Berlin in winter: 60). */
export function offsetMinutes(at: number): number {
  return -new Date(at).getTimezoneOffset();
}

/** When the review day holding `at` began, for a clock that stays where it is now (no memory of travels). */
export function turnOverBefore(at: number, offset: number, hour: number): number {
  const shifted = at + offset * 60_000 - hour * HOUR_MS;
  return at - (((shifted % DAY_MS) + DAY_MS) % DAY_MS);
}

/** The same day without the engine (it failed to load): the turn-over before now and after it. */
function plainDay(now: number, offset: number, hour: number, last?: ReviewDay): ReviewDay {
  const start = turnOverBefore(now, offset, hour);
  const day = Math.floor((start + offset * 60_000) / DAY_MS);
  if (last && last.day === day && last.start <= now) return { ...last, end: start + DAY_MS, seen: Math.max(now, last.seen) };
  return { day, start, end: start + DAY_MS, seen: now };
}

async function stored(): Promise<ReviewDay | undefined> {
  try {
    const day = (await browser.storage.local.get(DAY_KEY))[DAY_KEY] as ReviewDay | undefined;
    return day && typeof day.day === 'number' && typeof day.start === 'number' && typeof day.seen === 'number' ? day : undefined;
  } catch {
    return undefined;
  }
}

/** Reads and remembers the review day at `now`; `offset` is for tests that travel. */
export async function currentDay(now = Date.now(), offset = offsetMinutes(now)): Promise<ReviewDay> {
  const [{ dayStartsAt }, last] = await Promise.all([loadReviewSettings(), stored()]);
  let day: ReviewDay;
  try {
    await engineReady();
    day = reviewDay(now, offset, dayStartsAt, last);
  } catch {
    day = plainDay(now, offset, dayStartsAt, last);
  }
  if (!last || last.day !== day.day || last.start !== day.start || last.seen !== day.seen || last.end !== day.end) {
    await browser.storage.local.set({ [DAY_KEY]: day }).catch(() => {});
  }
  return day;
}

/**
 * SRS-29: whether a card counts as due on this review day. A card from an earlier day that falls
 * due at any time today is shown from the day's start; a card answered today (a miss, a short
 * step) waits for its own time.
 */
export function dueToday(card: { due: number; memory?: Pick<CardMemory, 'lastReview'> }, day: Pick<ReviewDay, 'start' | 'end'>, now: number): boolean {
  if (card.due <= now) return true;
  return card.due < day.end && (card.memory?.lastReview ?? 0) < day.start;
}

/** When a card due at `due` is first shown: the start of its review day, unless it was answered today. */
export function shownFrom(card: { due: number; memory?: Pick<CardMemory, 'lastReview'> }, day: Pick<ReviewDay, 'start' | 'end'>, offset: number, hour: number): number {
  if ((card.memory?.lastReview ?? 0) >= day.start) return card.due;
  if (card.due < day.end) return day.start;
  return Math.max(day.end, turnOverBefore(card.due, offset, hour));
}
