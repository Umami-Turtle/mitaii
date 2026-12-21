/**
 * The learner's watching history (DISC-04, DISC-10), kept by the background in `storage.local`
 * under `watchHistory`: the latest video sessions' summaries (see watch.ts) and the time watched per
 * day and language, which outlives the summaries. Also when the weekly sweep (KNOW-11) was last
 * done, under `knowledgeSweep`.
 *
 * `storage.local` rather than the learner database: it is small (a few hundred summaries), written
 * a few times a minute at most, and needs no upgrade of the database other modules share.
 */
import { browser } from 'wxt/browser';
import { cleanPlace, type PlacedSummary } from '../library/place.ts'; // W55 (DISC-09)
import { MAX_HARD, MAX_WORDS, type WatchSummary } from './watch.ts';

export const HISTORY_KEY = 'watchHistory';
export const SWEEP_KEY = 'knowledgeSweep';
/** Summaries kept; the time per day is kept for good. */
export const MAX_SESSIONS = 300;

export interface WatchHistory {
  /** Newest first. W55: with the video and the moment it was left at, when the overlay sent them. */
  sessions: PlacedSummary[];
  /** Milliseconds watched per language and local day (`YYYY-MM-DD`). */
  days: Record<string, Record<string, number>>;
}

export interface SweepState {
  /** When the learner last went through the sweep to the end. */
  lastAt?: number;
}

/** Monday 00:00 (local time) of the week a time falls in. W55: here, so pages can use it without the engine. */
export function weekStart(at: number): number {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** The local day of a time, as `YYYY-MM-DD`. */
export function dayOf(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const strings = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max).map((x) => x.slice(0, 200)) : []);

/** A summary as sent by a content script, checked and trimmed; undefined when it is not one. */
export function cleanSummary(value: unknown): PlacedSummary | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const id = str(v.id, 64);
  const lang = str(v.lang, 16);
  if (!id || !lang || !num(v.startedAt)) return undefined;
  const hard = Array.isArray(v.hardLines) ? v.hardLines : [];
  return {
    id,
    lang,
    title: str(v.title, 200),
    host: str(v.host, 200),
    startedAt: num(v.startedAt),
    endedAt: Math.max(num(v.endedAt), num(v.startedAt)),
    watchedMs: num(v.watchedMs),
    lines: num(v.lines),
    newWords: strings(v.newWords, MAX_WORDS),
    newCount: num(v.newCount),
    nowKnown: strings(v.nowKnown, MAX_WORDS),
    mined: strings(v.mined, MAX_WORDS),
    hardLines: hard
      .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === 'object')
      .slice(0, MAX_HARD)
      .map((l) => ({ text: str(l.text, 500), atMs: num(l.atMs), lookups: num(l.lookups), replays: num(l.replays) })),
    // W55 (DISC-09): the video and where it was left, for the library's way back in.
    ...placeOf(v.place),
  } satisfies PlacedSummary;
}

function placeOf(value: unknown): { place?: PlacedSummary['place'] } {
  const place = cleanPlace(value);
  return place ? { place } : {};
}

export async function loadHistory(): Promise<WatchHistory> {
  const stored = (await browser.storage.local.get(HISTORY_KEY))[HISTORY_KEY] as Partial<WatchHistory> | undefined;
  return { sessions: Array.isArray(stored?.sessions) ? stored.sessions : [], days: stored?.days && typeof stored.days === 'object' ? stored.days : {} };
}

let queue: Promise<unknown> = Promise.resolve();

/** Adds or updates a session's summary (by id), adding the time watched since its last save to its day. */
export function saveSummary(summary: WatchSummary): Promise<WatchHistory> {
  const run = queue.then(async () => {
    const history = await loadHistory();
    const at = history.sessions.findIndex((s) => s.id === summary.id);
    const before = at >= 0 ? history.sessions[at]!.watchedMs : 0;
    if (at >= 0) history.sessions.splice(at, 1);
    history.sessions.unshift(summary);
    history.sessions.sort((a, b) => b.startedAt - a.startedAt);
    history.sessions.length = Math.min(history.sessions.length, MAX_SESSIONS);
    const days = (history.days[summary.lang] ??= {});
    const day = dayOf(summary.startedAt);
    days[day] = Math.max(0, (days[day] ?? 0) + summary.watchedMs - before);
    await browser.storage.local.set({ [HISTORY_KEY]: history });
    return history;
  });
  queue = run.catch(() => {});
  return run;
}

export async function loadSweepState(): Promise<SweepState> {
  const stored = (await browser.storage.local.get(SWEEP_KEY))[SWEEP_KEY] as SweepState | undefined;
  return { lastAt: typeof stored?.lastAt === 'number' ? stored.lastAt : undefined };
}

export async function saveSweepState(state: SweepState): Promise<void> {
  await browser.storage.local.set({ [SWEEP_KEY]: state });
}
