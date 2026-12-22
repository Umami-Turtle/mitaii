/**
 * W73 (DISC-06): what to watch or read next, best first. Pure: it ranks the library's entries (catalog.ts)
 * and adds nothing to them. `(bet)`
 *
 *     score = fit × (1 + taste)
 *
 * - `fit`: how well the learner is expected to understand it, from the share of its running words they
 *   know. Best from 95 % to 98 % and a little less above (nothing new to meet), 0.8 at 90 %, 0.4 at 80 %, down
 *   to 0.1 (the marks of difficulty.ts; Webb & Rodgers 2009 for television). A share worked out from
 *   the other episodes of its series is an expectation, and says so.
 * - `taste`: started and not finished +0.5, a series followed +0.35 (one series repeats its vocabulary),
 *   an author read before +0.2, on the learner's list +0.25, and up to +0.15 for the kind of thing they
 *   spend their time on. What is started or followed fades with a half-life of 30 days.
 *
 * A title whose words are not known gets no invented number: it comes after every title that can be
 * judged, unless it is one the learner is in the middle of. One suggestion per series. The weights are
 * our own guess (**Assumed**): measure before trusting them.
 */
import type { EntryKind, LibraryEntry } from './catalog.ts';
import { MIN_WORDS, STRETCH_AT, type Coverage } from './difficulty.ts';

export type NextKind = 'continue' | 'start' | 'nextEpisode';
export type Reason = 'left' | 'series' | 'author' | 'planned';

export interface NextPick {
  entry: LibraryEntry;
  kind: NextKind;
  /** The share of running words known, 0–1; missing when nothing is known about its words. */
  known?: number;
  /** What the share is from: its own text, the other episodes of the series, or a public word count. */
  basis?: 'text' | 'series' | 'jiten';
  /** How many episodes the expectation is from. */
  episodes?: number;
  reasons: Reason[];
  score: number;
}

const DAY = 86_400_000;
const HALF_LIFE = 30 * DAY;
/** Left this long ago, a title is not one the learner is in the middle of. **Assumed.** */
export const STALE_AFTER = 120 * DAY;

const line = (x: number, x0: number, y0: number, x1: number, y1: number) => y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);

/** How good a share of known words is for watching or reading next, 0–1. */
export function fitOf(known: number): number {
  if (known > 0.98) return line(Math.min(1, known), 0.98, 1, 1, 0.85);
  if (known >= 0.95) return 1;
  if (known >= STRETCH_AT) return line(known, STRETCH_AT, 0.8, 0.95, 1);
  if (known >= 0.8) return line(known, 0.8, 0.4, STRETCH_AT, 0.8);
  if (known >= 0.5) return line(known, 0.5, 0.1, 0.8, 0.4);
  return 0.1;
}

const shareOf = (c: Coverage | undefined) => (c && c.total >= MIN_WORDS ? c.known / c.total : undefined);
const started = (e: LibraryEntry) => e.progress !== undefined && e.progress > 0.02;
const finished = (e: LibraryEntry) => (e.progress ?? 0) >= 0.95;

export function rankNext(entries: readonly LibraryEntry[], now = Date.now()): NextPick[] {
  const fresh = (at: number) => 0.5 ** (Math.max(0, now - at) / HALF_LIFE);
  const live = entries.filter((e) => !e.hidden);
  // What the learner spends time on, and the series and authors they have been with.
  const time: Record<EntryKind, number> = { video: 0, book: 0, manga: 0 };
  const followed = new Map<string, number>();
  const authors = new Map<string, number>();
  for (const e of live) {
    time[e.kind] += e.timeMs * fresh(e.lastAt);
    if (!started(e) && !e.sessions) continue;
    followed.set(e.series, Math.max(followed.get(e.series) ?? 0, e.lastAt));
    if (e.author) authors.set(e.author, Math.max(authors.get(e.author) ?? 0, e.lastAt));
  }
  const allTime = time.video + time.book + time.manga;

  const picks: NextPick[] = [];
  for (const entry of live) {
    const reasons: Reason[] = [];
    let kind: NextKind;
    let known = shareOf(entry.coverage);
    let basis: NextPick['basis'] = known === undefined ? undefined : (entry.basis ?? 'text');
    let episodes = entry.basisCount;
    let taste = allTime ? 0.15 * (time[entry.kind] / allTime) : 0;
    const planned = Boolean(entry.planned);
    if (finished(entry)) {
      if (!entry.nextEpisode) continue;
      kind = 'nextEpisode';
      known = shareOf(entry.nextEpisode.coverage);
      basis = known === undefined ? undefined : 'series';
      episodes = entry.nextEpisode.episodes;
      reasons.push('series');
      taste += 0.35 * fresh(entry.lastAt);
    } else if (started(entry) && !entry.upcoming) {
      if (now - entry.lastAt > STALE_AFTER && !planned) continue;
      kind = 'continue';
      reasons.push('left');
      taste += 0.5 * fresh(entry.lastAt);
    } else {
      // Opened for a moment and left: no wish to go on, unless it is on the list.
      if (entry.kind === 'video' && !entry.upcoming && !planned) continue;
      kind = 'start';
      const series = followed.get(entry.series);
      const author = entry.author ? authors.get(entry.author) : undefined;
      if (series !== undefined) {
        reasons.push('series');
        taste += 0.35 * fresh(series);
      } else if (author !== undefined) {
        reasons.push('author');
        taste += 0.2 * fresh(author);
      }
    }
    if (planned) {
      reasons.push('planned');
      taste += 0.25;
    }
    picks.push({ entry, kind, ...(known !== undefined && { known, basis }), ...(basis === 'series' && episodes && { episodes }), reasons, score: Math.round((known === undefined ? 0.5 : fitOf(known)) * (1 + taste) * 1000) / 1000 });
  }
  // What cannot be judged comes last, unless the learner is in the middle of it.
  const unsure = (p: NextPick) => Number(p.known === undefined && p.kind !== 'continue');
  picks.sort((a, b) => unsure(a) - unsure(b) || b.score - a.score || (a.entry.volume ?? a.entry.episode ?? 0) - (b.entry.volume ?? b.entry.episode ?? 0) || b.entry.lastAt - a.entry.lastAt);
  // One per series: what is started first, else the lowest number not started (an episode is not skipped).
  const best = new Map<string, NextPick>();
  for (const p of picks) {
    const there = best.get(p.entry.series);
    if (!there || before(p, there)) best.set(p.entry.series, p);
  }
  return picks.filter((p) => best.get(p.entry.series) === p);
}

const order = (e: LibraryEntry) => (e.season ?? 0) * 10_000 + (e.volume ?? e.episode ?? Infinity);
function before(a: NextPick, b: NextPick): boolean {
  const rank = { continue: 0, start: 1, nextEpisode: 2 } as const;
  if (a.kind !== b.kind) return rank[a.kind] < rank[b.kind];
  return a.kind === 'start' && order(a.entry) < order(b.entry);
}
