/**
 * DISC-13 (W55): the immersion time log. Minutes per day, by language and kind:
 *
 * - **watching** comes from the watching history the overlay already keeps (`watchHistory.days`, see
 *   lib/knowledge/history.ts), so it is never counted twice;
 * - **reading** (the reader page) and **manga** (the manga page) are added here by those pages, through
 *   the background (`library:logTime`), while the page is in use (the reader's own idle rule, READ-07);
 * - **manual entries** for what was done outside the app: a podcast, a class, a book on paper.
 *
 * Kept in `storage.local` under `immersionLog`: small (a number per day and kind), and one writer (the
 * background), so two reading tabs never undo each other's minutes. Goes into backups (snapshot extras).
 */
import { dayOf } from '../knowledge/history.ts';

export const TIME_LOG_KEY = 'immersionLog';

/** What the time was spent on. Automatic: watch, read, manga. Manual: any of them, and the rest. */
export type TimeKind = 'watch' | 'read' | 'manga' | 'listen' | 'speak' | 'class' | 'other';
export const TIME_KINDS: readonly TimeKind[] = ['watch', 'read', 'manga', 'listen', 'speak', 'class', 'other'];
/** The kinds that count as listening (for "hours listened", DISC-10). */
export const LISTENING_KINDS: ReadonlySet<TimeKind> = new Set(['watch', 'listen']);
const AUTOMATIC: ReadonlySet<TimeKind> = new Set(['read', 'manga']);

export interface ManualEntry {
  id: string;
  lang: string;
  /** Local day, `YYYY-MM-DD`. */
  day: string;
  minutes: number;
  kind: TimeKind;
  note?: string;
  added: number;
}

export interface TimeLog {
  /** Milliseconds per language, local day and kind, for the kinds the pages add (read, manga). */
  days: Record<string, Record<string, Partial<Record<TimeKind, number>>>>;
  /** Milliseconds per source (`reader:<doc>`, `manga:<volume>`), for the library. */
  sources: Record<string, number>;
  manual: ManualEntry[];
}

export const emptyTimeLog = (): TimeLog => ({ days: {}, sources: {}, manual: [] });

/** At most this many manual entries are kept (years of daily entries). */
export const MAX_MANUAL = 3000;
/** A manual entry is at most a day long. */
export const MAX_ENTRY_MINUTES = 24 * 60;
/** One report from a page adds at most this much (a page that slept and woke adds no hours). */
export const MAX_REPORT_MS = 5 * 60_000;

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A stored log, checked (a damaged part is dropped, not the whole log). */
export function cleanTimeLog(value: unknown): TimeLog {
  const out = emptyTimeLog();
  if (!value || typeof value !== 'object') return out;
  const v = value as Partial<TimeLog>;
  if (v.days && typeof v.days === 'object')
    for (const [lang, days] of Object.entries(v.days)) {
      if (!days || typeof days !== 'object') continue;
      for (const [day, kinds] of Object.entries(days)) {
        if (!isDay(day) || !kinds || typeof kinds !== 'object') continue;
        for (const [kind, ms] of Object.entries(kinds)) if (TIME_KINDS.includes(kind as TimeKind) && finite(ms) && ms > 0) ((out.days[lang.slice(0, 16)] ??= {})[day] ??= {})[kind as TimeKind] = ms;
      }
    }
  if (v.sources && typeof v.sources === 'object') for (const [id, ms] of Object.entries(v.sources)) if (finite(ms) && ms > 0) out.sources[id.slice(0, 200)] = ms;
  if (Array.isArray(v.manual)) out.manual = v.manual.map(cleanEntry).filter((e): e is ManualEntry => Boolean(e)).slice(-MAX_MANUAL);
  return out;
}

/** A manual entry as sent by a page, checked; undefined when it is not one. */
export function cleanEntry(value: unknown): ManualEntry | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Partial<ManualEntry>;
  if (typeof v.lang !== 'string' || !v.lang || !isDay(v.day) || !finite(v.minutes) || v.minutes <= 0) return undefined;
  const kind = TIME_KINDS.includes(v.kind as TimeKind) ? (v.kind as TimeKind) : 'other';
  const note = typeof v.note === 'string' ? v.note.trim().slice(0, 200) : '';
  return {
    id: typeof v.id === 'string' && v.id ? v.id.slice(0, 64) : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    lang: v.lang.slice(0, 16),
    day: v.day,
    minutes: Math.min(MAX_ENTRY_MINUTES, Math.round(v.minutes)),
    kind,
    ...(note && { note }),
    added: finite(v.added) ? v.added : Date.now(),
  };
}

/** Adds time a page spent on a source (reading, manga) to its day and to the source. */
export function addTime(log: TimeLog, kind: TimeKind, lang: string, ms: number, at: number, source?: string): TimeLog {
  if (!AUTOMATIC.has(kind) || !(ms > 0) || !lang) return log;
  const add = Math.min(ms, MAX_REPORT_MS);
  const day = dayOf(at);
  const kinds = ((log.days[lang] ??= {})[day] ??= {});
  kinds[kind] = (kinds[kind] ?? 0) + add;
  if (source) log.sources[source] = (log.sources[source] ?? 0) + add;
  return log;
}

/** Minutes per kind on one day. */
export type DayTotals = Partial<Record<TimeKind, number>>;

/**
 * Minutes per local day and kind in one language (or all, when `lang` is undefined): watching from the
 * watching history, reading and manga from the log, and manual entries.
 */
export function minutesByDay(log: TimeLog, watchDays: Record<string, Record<string, number>>, lang?: string): Map<string, DayTotals> {
  const out = new Map<string, DayTotals>();
  const add = (day: string, kind: TimeKind, minutes: number) => {
    if (!(minutes > 0)) return;
    const totals = out.get(day) ?? {};
    totals[kind] = (totals[kind] ?? 0) + minutes;
    out.set(day, totals);
  };
  const langs = (record: Record<string, unknown>) => Object.keys(record).filter((l) => lang === undefined || l === lang);
  for (const l of langs(watchDays)) for (const [day, ms] of Object.entries(watchDays[l] ?? {})) add(day, 'watch', ms / 60_000);
  for (const l of langs(log.days)) for (const [day, kinds] of Object.entries(log.days[l] ?? {})) for (const [kind, ms] of Object.entries(kinds)) add(day, kind as TimeKind, (ms ?? 0) / 60_000);
  for (const e of log.manual) if (lang === undefined || e.lang === lang) add(e.day, e.kind, e.minutes);
  return out;
}

/** Total minutes of a day's totals. */
export const dayMinutes = (totals: DayTotals | undefined) => Object.values(totals ?? {}).reduce((a, b) => a + (b ?? 0), 0);

/** The local days from `from` to `to` (inclusive), as `YYYY-MM-DD`. */
export function daysBetween(from: number, to: number): string[] {
  const out: string[] = [];
  const d = new Date(from);
  d.setHours(12, 0, 0, 0);
  const end = new Date(to);
  end.setHours(12, 0, 0, 0);
  while (d.getTime() <= end.getTime() && out.length < 5000) {
    out.push(dayOf(d.getTime()));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** Minutes per kind over some days, and their sum. */
export function totalsOver(byDay: ReadonlyMap<string, DayTotals>, days: readonly string[]): { minutes: number; kinds: DayTotals } {
  const kinds: DayTotals = {};
  for (const day of days) for (const [kind, m] of Object.entries(byDay.get(day) ?? {})) kinds[kind as TimeKind] = (kinds[kind as TimeKind] ?? 0) + (m ?? 0);
  return { minutes: dayMinutes(kinds), kinds };
}

/** Minutes spent listening (watching and manual listening), in all time. */
export function listeningMinutes(byDay: ReadonlyMap<string, DayTotals>): number {
  let n = 0;
  for (const totals of byDay.values()) for (const [kind, m] of Object.entries(totals)) if (LISTENING_KINDS.has(kind as TimeKind)) n += m ?? 0;
  return n;
}
