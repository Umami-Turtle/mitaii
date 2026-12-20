/**
 * What happened while watching one video (DISC-04): time watched, words met for the first time,
 * words now taken as known (KNOW-10, so it is never silent), cards mined and the lines that were
 * hard. The subtitle overlay keeps one `WatchTracker` per video session and saves its summary
 * through the background (`knowledge:watch`) every half minute while something changed, and when
 * the session ends; the progress page lists the summaries and the end card shows the latest.
 *
 * Framework-free and without the engine: it runs inside every video page.
 */

/** A line that was hard: words looked up in it, and how often it was replayed. */
export interface HardLine {
  text: string;
  /** Where it starts in the video, in milliseconds. */
  atMs: number;
  lookups: number;
  replays: number;
}

export interface WatchSummary {
  /** Unique per video session. */
  id: string;
  lang: string;
  title: string;
  host: string;
  startedAt: number;
  endedAt: number;
  /** Time the video played while the learner was watching (see exposure.ts). */
  watchedMs: number;
  /** Lines shown while watching. */
  lines: number;
  /** Item keys of words met for the first time (up to `MAX_WORDS`), and how many there were. */
  newWords: string[];
  newCount: number;
  /** Item keys of words that came to be taken as known from being seen often (KNOW-10). */
  nowKnown: string[];
  /** Headwords (or the sentence) of cards saved. */
  mined: string[];
  /** The hardest lines, most looked up and replayed first (up to `MAX_HARD`). */
  hardLines: HardLine[];
}

export const MAX_WORDS = 200;
export const MAX_HARD = 5;
/** Shorter sessions with nothing done in them are not kept: a few seconds of a trailer is not a session. */
export const MIN_WATCH_MS = 60_000;
/** How often a changed summary is saved while watching. */
export const SAVE_EVERY_MS = 30_000;

/** The words' display form: the part of an item key before its part of speech ("gehen|verb" → "gehen"). */
export function wordOf(key: string): string {
  const bar = key.indexOf('|');
  return bar < 0 ? key : key.slice(0, bar);
}

/** Lines ranked by how hard they were: lookups count double, replays once. Ties keep video order. */
export function rankHardLines(lines: Iterable<HardLine>, max = MAX_HARD): HardLine[] {
  return [...lines]
    .filter((l) => l.lookups + l.replays > 0)
    .sort((a, b) => 2 * b.lookups + b.replays - (2 * a.lookups + a.replays) || a.atMs - b.atMs)
    .slice(0, max);
}

/** Whether a summary is worth keeping. */
export function worthKeeping(s: Pick<WatchSummary, 'watchedMs' | 'mined' | 'hardLines' | 'nowKnown'>): boolean {
  return s.watchedMs >= MIN_WATCH_MS || s.mined.length > 0 || s.hardLines.length > 0 || s.nowKnown.length > 0;
}

export interface WatchTrackerOptions {
  lang: string;
  host: string;
  title: () => string;
  save: (summary: WatchSummary) => Promise<unknown>;
  now?: () => number;
}

export class WatchTracker {
  readonly id: string;
  private readonly startedAt: number;
  private watchedMs = 0;
  private readonly lines = new Set<number>();
  private readonly newWords = new Set<string>();
  private newCount = 0;
  private readonly nowKnown = new Set<string>();
  private readonly mined: string[] = [];
  private readonly hard = new Map<number, HardLine>();
  private readonly looked = new Map<number, Set<string>>();
  private dirty = false;
  private savedAt = 0;
  private readonly now: () => number;

  constructor(private readonly options: WatchTrackerOptions) {
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
    this.savedAt = this.startedAt;
    this.id = `${this.startedAt.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  /** The video played for `ms` while the learner watched. Long gaps (a frozen tab) count as one second. */
  played(ms: number): void {
    if (!(ms > 0)) return;
    this.watchedMs += Math.min(ms, 1000);
    this.dirty = true;
  }

  /** A line was shown while watching. */
  lineSeen(index: number): void {
    this.lines.add(index);
  }

  /** A word was on screen; `before` is its state then (undefined for a word with no record). */
  met(key: string, before: string | undefined): void {
    if (before !== undefined && before !== 'new') return;
    if (this.newWords.has(key)) return;
    this.newCount++;
    if (this.newWords.size < MAX_WORDS) this.newWords.add(key);
    this.dirty = true;
  }

  /** The background answered with a word's new state after exposures: known now (KNOW-10). */
  becameKnown(key: string): void {
    if (this.nowKnown.has(key)) return;
    this.nowKnown.add(key);
    this.dirty = true;
  }

  /** A word of a line was looked up (a glance or the full entry); each word counts once per line. */
  lookedUp(index: number, text: string, atMs: number, key: string): void {
    const words = this.looked.get(index) ?? new Set<string>();
    this.looked.set(index, words);
    if (words.has(key)) return;
    words.add(key);
    this.line(index, text, atMs).lookups++;
    this.dirty = true;
  }

  /** W51 (MINE-13, MINE-22): every word looked up, by line index, for the after-watching page. */
  lookedUpKeys(): { line: number; key: string }[] {
    return [...this.looked].flatMap(([line, keys]) => [...keys].map((key) => ({ line, key })));
  }

  replayed(index: number, text: string, atMs: number): void {
    this.line(index, text, atMs).replays++;
    this.dirty = true;
  }

  minedCard(name: string): void {
    this.mined.push(name);
    this.dirty = true;
  }

  /** The last card was taken back. */
  unmined(): void {
    this.mined.pop();
    this.dirty = true;
  }

  private line(index: number, text: string, atMs: number): HardLine {
    let line = this.hard.get(index);
    if (!line) this.hard.set(index, (line = { text, atMs: Math.round(atMs), lookups: 0, replays: 0 }));
    return line;
  }

  summary(): WatchSummary {
    return {
      id: this.id,
      lang: this.options.lang,
      title: this.options.title().trim().slice(0, 200),
      host: this.options.host,
      startedAt: this.startedAt,
      endedAt: this.now(),
      watchedMs: Math.round(this.watchedMs),
      lines: this.lines.size,
      newWords: [...this.newWords],
      newCount: this.newCount,
      nowKnown: [...this.nowKnown],
      mined: [...this.mined],
      hardLines: rankHardLines(this.hard.values()),
    };
  }

  /** Saves when something changed and it is time (`force`: now, as the session ends). */
  save(force = false): Promise<unknown> | undefined {
    if (!this.dirty) return undefined;
    if (!force && this.now() - this.savedAt < SAVE_EVERY_MS) return undefined;
    const summary = this.summary();
    if (!worthKeeping(summary)) return undefined;
    this.dirty = false;
    this.savedAt = this.now();
    return this.options.save(summary).catch(() => {
      this.dirty = true;
    });
  }
}
