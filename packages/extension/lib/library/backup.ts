/**
 * W55: the library's own data in backups (the `library` part of a snapshot's extras): the time log with
 * its manual entries (DISC-13), the goals (DISC-14) and the entries removed from the library (DISC-09).
 * The corpus index is not in it: it is made again from the sources.
 */
import { browser } from 'wxt/browser';
import { HIDDEN_KEY } from './catalog.ts';
import { cleanGoals, GOALS_KEY } from './goals.ts';
import { cleanTimeLog, TIME_LOG_KEY } from './timelog.ts';

export const LIBRARY_PART = 'library';

export interface LibraryBackup {
  log: unknown;
  goals: unknown;
  hidden: unknown;
}

export async function dumpLibrary(): Promise<LibraryBackup | undefined> {
  const stored = await browser.storage.local.get([TIME_LOG_KEY, GOALS_KEY, HIDDEN_KEY]);
  if (stored[TIME_LOG_KEY] === undefined && stored[GOALS_KEY] === undefined && stored[HIDDEN_KEY] === undefined) return undefined;
  return { log: stored[TIME_LOG_KEY] ?? null, goals: stored[GOALS_KEY] ?? [], hidden: stored[HIDDEN_KEY] ?? [] };
}

/** Puts the backup's log, goals and removed entries back; returns how many manual entries and goals came back. */
export async function restoreLibrary(data: unknown): Promise<number> {
  if (!data || typeof data !== 'object') return 0;
  const v = data as Partial<LibraryBackup>;
  const log = cleanTimeLog(v.log);
  const goals = cleanGoals(v.goals);
  const hidden = Array.isArray(v.hidden) ? v.hidden.filter((x): x is string => typeof x === 'string').slice(-5000) : [];
  await browser.storage.local.set({ [TIME_LOG_KEY]: log, [GOALS_KEY]: goals, [HIDDEN_KEY]: hidden });
  return log.manual.length + goals.length;
}
