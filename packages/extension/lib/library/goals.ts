/**
 * DISC-14 (W55): goals the learner chooses, counted by the week and forgiving. `(evidence, weak)`:
 * learners who set their own goals tend to keep going, but no study supports punishing a broken
 * streak, so nothing here breaks or resets.
 *
 * - **Minutes a day**: the week counts as met when its minutes reach seven days' worth, so a missed
 *   day can be made up on any other day of the week; days with time are shown, days without are not
 *   held against anyone.
 * - **A book or volume by a date**: how far it is, and the pages a day that would reach the date; a
 *   date that has passed just offers a new one.
 * - **Cards a week**: new cards made this week (any way: while watching, reading, from word lists).
 *
 * No streak to lose: the page says in how many of the last weeks the goal was met.
 */
import { dayOf, weekStart } from '../knowledge/history.ts';
import { dayMinutes, daysBetween, type DayTotals } from './timelog.ts';

export const GOALS_KEY = 'immersionGoals';
/** Weeks looked back on for "met in N of the last weeks". */
export const GOAL_WEEKS = 8;

export type Goal =
  | { id: string; kind: 'minutes'; lang: string; perDay: number; created: number }
  | { id: string; kind: 'finish'; lang: string; source: string; title: string; by: string; created: number }
  | { id: string; kind: 'cards'; lang: string; perWeek: number; created: number };

export type GoalKind = Goal['kind'];

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const positive = (v: unknown, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(max, Math.round(v)) : undefined);
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** A goal as sent by a page or stored, checked; undefined when it is not one. */
export function cleanGoal(value: unknown): Goal | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const lang = typeof v.lang === 'string' && v.lang ? v.lang.slice(0, 16) : undefined;
  if (!lang) return undefined;
  const id = typeof v.id === 'string' && v.id ? v.id.slice(0, 64) : newId();
  const created = typeof v.created === 'number' && Number.isFinite(v.created) ? v.created : Date.now();
  if (v.kind === 'minutes') {
    const perDay = positive(v.perDay, 24 * 60);
    return perDay ? { id, kind: 'minutes', lang, perDay, created } : undefined;
  }
  if (v.kind === 'cards') {
    const perWeek = positive(v.perWeek, 10_000);
    return perWeek ? { id, kind: 'cards', lang, perWeek, created } : undefined;
  }
  if (v.kind === 'finish' && typeof v.source === 'string' && v.source && isDay(v.by)) {
    return { id, kind: 'finish', lang, source: v.source.slice(0, 200), title: typeof v.title === 'string' ? v.title.slice(0, 300) : '', by: v.by, created };
  }
  return undefined;
}

export function cleanGoals(value: unknown): Goal[] {
  return (Array.isArray(value) ? value : []).map(cleanGoal).filter((g): g is Goal => Boolean(g)).slice(0, 50);
}

/** The days of the week a time falls in (Monday first). */
export function weekDays(at: number): string[] {
  const start = weekStart(at);
  return daysBetween(start, start + 6 * 86_400_000 + 3_600_000);
}

export interface MinutesWeek {
  /** Monday of the week. */
  start: number;
  minutes: number;
  /** The days with some time. */
  daysWithTime: number;
  met: boolean;
}

export interface MinutesProgress {
  goal: Extract<Goal, { kind: 'minutes' }>;
  /** This week so far. */
  week: MinutesWeek;
  /** Seven days' worth. */
  weekTarget: number;
  /** Per day of this week, Monday first: minutes, and whether the day is still to come. */
  days: { day: string; minutes: number; future: boolean }[];
  /** The weeks before this one (oldest first), at most `GOAL_WEEKS`, from the week the goal was set. */
  past: MinutesWeek[];
  /** Weeks met of `past`. */
  metWeeks: number;
}

/** How a minutes-a-day goal stands: this week, and the weeks before since it was set. */
export function minutesProgress(goal: Extract<Goal, { kind: 'minutes' }>, byDay: ReadonlyMap<string, DayTotals>, now: number): MinutesProgress {
  const target = goal.perDay * 7;
  const today = dayOf(now);
  const weekOf = (start: number): MinutesWeek => {
    const days = weekDays(start);
    const minutes = days.reduce((n, d) => n + dayMinutes(byDay.get(d)), 0);
    return { start: weekStart(start), minutes: Math.round(minutes), daysWithTime: days.filter((d) => dayMinutes(byDay.get(d)) >= 1).length, met: minutes >= target };
  };
  const thisWeek = weekStart(now);
  const past: MinutesWeek[] = [];
  const firstWeek = weekStart(goal.created);
  for (let i = GOAL_WEEKS; i >= 1; i--) {
    const start = weekStart(thisWeek - i * 7 * 86_400_000 + 86_400_000);
    if (start >= firstWeek) past.push(weekOf(start));
  }
  return {
    goal,
    week: weekOf(thisWeek),
    weekTarget: target,
    days: weekDays(now).map((day) => ({ day, minutes: Math.round(dayMinutes(byDay.get(day))), future: day > today })),
    past,
    metWeeks: past.filter((w) => w.met).length,
  };
}

export interface FinishProgress {
  goal: Extract<Goal, { kind: 'finish' }>;
  /** Share done, 0–1. */
  done: number;
  /** Whole days left until the date (0 on the day itself); negative once it has passed. */
  daysLeft: number;
  /** Pages (or a book's pages of 250 words) left, and how many a day reach the date. */
  pagesLeft: number;
  perDay: number;
  finished: boolean;
  passed: boolean;
}

/** How a "finish by a date" goal stands, from the share done and the pages the whole text has. */
export function finishProgress(goal: Extract<Goal, { kind: 'finish' }>, done: number, pages: number, now: number): FinishProgress {
  const [y, m, d] = goal.by.split('-').map(Number);
  const by = new Date(y!, m! - 1, d!, 12).getTime();
  const today = new Date(now);
  today.setHours(12, 0, 0, 0);
  const daysLeft = Math.round((by - today.getTime()) / 86_400_000);
  const share = Math.min(1, Math.max(0, done));
  const pagesLeft = Math.max(0, Math.ceil((1 - share) * pages));
  const finished = share >= 0.995;
  const passed = !finished && daysLeft < 0;
  return { goal, done: share, daysLeft, pagesLeft, perDay: finished || passed ? 0 : Math.ceil(pagesLeft / Math.max(1, daysLeft + 1)), finished, passed };
}

export interface CardsProgress {
  goal: Extract<Goal, { kind: 'cards' }>;
  /** New cards this week. */
  week: number;
  past: { start: number; cards: number; met: boolean }[];
  metWeeks: number;
}

/** How a cards-a-week goal stands, from the times cards were made. */
export function cardsProgress(goal: Extract<Goal, { kind: 'cards' }>, created: readonly number[], now: number): CardsProgress {
  const thisWeek = weekStart(now);
  const inWeek = (start: number) => created.filter((c) => c >= start && c < weekStart(start + 8 * 86_400_000)).length;
  const firstWeek = weekStart(goal.created);
  const past: CardsProgress['past'] = [];
  for (let i = GOAL_WEEKS; i >= 1; i--) {
    const start = weekStart(thisWeek - i * 7 * 86_400_000 + 86_400_000);
    if (start < firstWeek) continue;
    const cards = inWeek(start);
    past.push({ start, cards, met: cards >= goal.perWeek });
  }
  return { goal, week: inWeek(thisWeek), past, metWeeks: past.filter((w) => w.met).length };
}

export type GoalProgress = ({ kind: 'minutes' } & MinutesProgress) | ({ kind: 'finish' } & FinishProgress) | ({ kind: 'cards' } & CardsProgress);
