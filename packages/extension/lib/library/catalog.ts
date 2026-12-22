/**
 * DISC-09 (W55): the library, everything watched and read in one place. Background only: it joins
 * what other modules keep, read through their own functions, and changes none of it.
 *
 * - Videos: the watching history's sessions (DISC-04, with the video and the moment it was left since
 *   W55), grouped by video; the after-watching page's records (W51) for the lines; subtitle files
 *   fetched ahead for the next episode (W34) as "next" entries.
 * - Books and texts: the reader's database (W46, W52): where the learner is, the time spent reading.
 * - Manga volumes: the manga database (W48): the page reached, the pages read.
 *
 * For each: progress, time spent, words met, words learned from it, cards made from it, and the way
 * back in (the video a moment before where it was left, the book at its place, the volume at its page),
 * with how hard it is for this learner (DISC-02) from the corpus index. Removing an entry only hides it
 * (`libraryHidden` in `storage.local`): the learner's knowledge, cards and the source itself stay.
 */
import { browser } from 'wxt/browser';
import type { KnowledgeRecord } from '@mitaii/engine/view';
import type { Card } from '../cards.ts';
import { loadHistory } from '../knowledge/history.ts';
import { wordOf } from '../knowledge/watch.ts';
import type { LookupRecord } from '../dictionaries/history.ts';
import { volumeProgress } from '../manga/progress.ts';
import type { MangaReading, MangaVolume } from '../manga/library.ts';
import { progressOf as readerProgressOf } from '../reader/progress.ts';
import type { ReaderDoc, ReadingState } from '../reader/types.ts';
import type { EpisodeRecord } from '../mining/episode.ts';
import { labelFor, type Coverage, type DifficultyLabel } from './difficulty.ts';
import { bookUnit, mangaUnit, mergeCounts, seriesSources, videoSeriesId, type SourceIndex } from './corpus.ts';
import { mangaUrl, readerUrl, videoMomentUrl, type PlacedSummary, type VideoPlace } from './place.ts';
import { videoKey } from './sources.ts';
import type { TimeLog } from './timelog.ts';
import { earShare, type EarOf } from './by-ear.ts'; // W64 (LISTEN-02)
import { firstWatching, understoodSince, wordsToReady } from './nearness.ts'; // W64 (DISC-11, DISC-15)
import { labelAtPace, paceOf, type Pace, type Rate } from './pace.ts'; // W64 (LISTEN-07)
import { ratesOf } from './rates.ts';
import { coverageOf, type RecordOf } from './words.ts';
import { pageKey, planParts, type Plan } from './plans.ts'; // W73 (DISC-06)

export const HIDDEN_KEY = 'libraryHidden';

export type EntryKind = 'video' | 'book' | 'manga';

export interface LibraryEntry {
  /** `video:<site>:<id>`, `upcoming:<file id>`, `reader:<doc>`, `manga:<volume>`. */
  id: string;
  kind: EntryKind;
  lang: string;
  title: string;
  /** The series, show or book (see `SourceMeta.series`), and its name. */
  series: string;
  seriesTitle: string;
  season?: number;
  episode?: number;
  volume?: number;
  /** A video's site (host, or the site's name). */
  site?: string;
  /** An episode not watched yet whose subtitles were fetched ahead. */
  upcoming?: boolean;
  /** How far through, 0–1, when known. */
  progress?: number;
  /** A video: where it was left and its length. */
  atMs?: number;
  durationMs?: number;
  /** Time spent on it (watching, reading). */
  timeMs: number;
  sessions?: number;
  /** Words met for the first time in it (videos), or different words in the part read (books, manga). */
  wordsMet?: number;
  /** Words met, looked up or made into cards here that are known now. */
  wordsLearned: number;
  cards: number;
  lastAt: number;
  /** The way back in. */
  open?: string;
  /** Its corpus index (search, word list, priming), when it has one. */
  source?: string;
  /** The watch session whose record keeps the lines (the after-watching page). */
  episodeId?: string;
  coverage?: Coverage;
  label?: DifficultyLabel;
  /** W64 (LISTEN-02): a video's share of running words probably caught by ear, 0–1. An estimate. */
  ear?: number;
  /** W64 (LISTEN-07): how fast its lines are spoken, and whether that is fast or slow for this library. */
  rate?: Rate;
  pace?: Pace;
  /** W64 (DISC-15): not started yet; the words still needed until 95 % of it is known (0: ready). */
  toReady?: number;
  /** W64 (DISC-11): watched again; lines all known now that were not at the first watching, which began at `since`. */
  again?: { since: number; lines: number };
  hidden?: boolean;
  /** Pages: a book's pages of 250 words, or a volume's pages; and those read. */
  pages?: number;
  pagesRead?: number;
  /** Manga: the page the reader is on, counted from 1. */
  atPage?: number;
  /** W73 (DISC-06): its page on the web, its author, and its place on the learner's list (`Plan.id`). */
  url?: string;
  author?: string;
  planned?: string;
  /** W73: what `coverage` is worked out from when it is not the title's own text, and from how many episodes. */
  basis?: 'series' | 'jiten';
  basisCount?: number;
  /** W73 (DISC-07): the title on Jiten its word counts are from. */
  jiten?: { id: number; title: string };
  /** W73: the newest episode watched of a series: the one after it, which mitaii has nothing of, and what to expect of it. */
  nextEpisode?: { season?: number; episode: number; coverage: Coverage; episodes: number };
}

/** A printed page holds about this many words (a common rule for novels). **Assumed.** */
export const WORDS_PER_PAGE = 250;
/** Japanese and Chinese: about this many characters to a printed page. **Assumed.** */
export const CHARS_PER_PAGE = 600;
const UNSPACED = new Set(['ja', 'zh', 'yue']);

export interface CatalogInput {
  sessions: PlacedSummary[];
  episodes: EpisodeRecord[];
  docs: ReaderDoc[];
  reading: ReadingState[];
  volumes: MangaVolume[];
  mangaReading: MangaReading[];
  indexes: SourceIndex[];
  cards: Card[];
  lookups: LookupRecord[];
  log: TimeLog;
  hidden: ReadonlySet<string>;
  /** The learner's record of a word, by language. */
  recordOf: (lang: string) => RecordOf;
  /** W64: a word's by-ear estimate, by language; absent when the engine could not be read. */
  earOf?: (lang: string) => EarOf;
  getURL: (path: string) => string;
  /** W73 (DISC-06): the learner's list. */
  plans?: readonly Plan[];
  /** Manga series titles by id. */
  mangaSeries: ReadonlyMap<string, string>;
}

const primary = (lang: string) => lang.toLowerCase().split(/[-_]/)[0]!;

/** Pages of a book: words read count when the text was read, otherwise its characters. */
export function bookPages(doc: Pick<ReaderDoc, 'chars' | 'lang'>): number {
  const lang = primary(doc.lang);
  return Math.max(1, Math.round(UNSPACED.has(lang) ? doc.chars / CHARS_PER_PAGE : doc.chars / 6 / WORDS_PER_PAGE));
}

/** Words read as pages (DISC-10: "pages read"). */
export function pagesOfWords(words: number, lang: string): number {
  return UNSPACED.has(primary(lang)) ? words / CHARS_PER_PAGE : words / WORDS_PER_PAGE;
}

function coverageEntry(index: SourceIndex | undefined, recordOf: RecordOf, rates: RatesFor, earOf?: EarOf, started = true): Pick<LibraryEntry, 'coverage' | 'label' | 'ear' | 'rate' | 'pace' | 'toReady'> {
  if (!index) return {};
  const counts = new Map(Object.entries(index.counts));
  const auto = new Set(index.auto);
  const coverage = coverageOf(counts, auto, recordOf, index.rest);
  const { rate, pace } = rates(index);
  const label = labelAtPace(labelFor(coverage), pace);
  const toReady = started ? undefined : wordsToReady(counts, auto, recordOf, undefined, index.rest);
  const ear = label && earOf ? earShare(counts, auto, recordOf, earOf) : undefined;
  return { coverage, ...(label && { label }), ...(ear !== undefined && { ear }), ...(rate && { rate }), ...(pace && { pace }), ...(toReady !== undefined && { toReady }) };
}

type RatesFor = (index: SourceIndex) => { rate?: Rate; pace?: Pace };

/** Each title's speech rate, and how it compares with the others of its language. */
function ratesFor(indexes: readonly SourceIndex[]): RatesFor {
  const rates = ratesOf(indexes);
  return (index) => {
    const rate = rates.get(index.id);
    if (!rate) return {};
    const others = indexes.filter((i) => i.lang === index.lang && i.id !== index.id).flatMap((i) => rates.get(i.id)?.perMinute ?? []);
    const pace = paceOf(rate.perMinute, others);
    return { rate, ...(pace && { pace }) };
  };
}

/** Keys of words first met before a place: their first place's unit is at or before it. */
function wordsBefore(index: SourceIndex | undefined, unitAt: number): number {
  if (!index) return 0;
  let n = 0;
  const auto = new Set(index.auto);
  for (const [key, places] of Object.entries(index.places)) {
    if (auto.has(key)) continue;
    const first = index.units[places[0] ?? -1];
    if (first && first.at <= unitAt) n++;
  }
  return n;
}

/** Distinct words (names and numbers aside) of a video's lines up to a moment: all lines when it has none. */
function wordsHeardBefore(index: SourceIndex | undefined, atMs: number | undefined): number {
  if (!index) return 0;
  let n = 0;
  const auto = new Set(index.auto);
  for (const [key, places] of Object.entries(index.places)) {
    if (auto.has(key)) continue;
    const first = index.units[places[0] ?? -1];
    if (first && (atMs === undefined || (first.startMs ?? 0) <= atMs)) n++;
  }
  return n;
}

const known = (recordOf: RecordOf, keys: Iterable<string>) => {
  let n = 0;
  for (const key of new Set(keys)) if (recordOf(key)?.state === 'known') n++;
  return n;
};

/** Every entry of the library, newest first. */
export function buildCatalog(input: CatalogInput): LibraryEntry[] {
  const { getURL } = input;
  const indexes = new Map(input.indexes.map((i) => [i.id, i]));
  const episodes = new Map(input.episodes.map((e) => [e.id, e]));
  const rates = ratesFor(input.indexes);
  const out: LibraryEntry[] = [];

  // Cards and lookups by where they came from.
  const cardsFrom = new Map<string, Card[]>();
  for (const card of input.cards) {
    const seen = new Set<string>();
    for (const scene of card.scenes) {
      const key = `${scene.source.site}:${scene.source.id || scene.source.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      (cardsFrom.get(key) ?? cardsFrom.set(key, []).get(key)!).push(card);
    }
  }
  const lookupsAt = (match: (l: LookupRecord) => boolean) => input.lookups.filter(match).map((l) => l.key).filter((k): k is string => Boolean(k));

  // ---- videos, grouped by video
  const groups = new Map<string, { sessions: PlacedSummary[]; place?: VideoPlace; record?: EpisodeRecord }>();
  for (const s of input.sessions) {
    const record = episodes.get(s.id);
    const key = s.place ? `${s.place.site}:${s.place.id || s.place.url}` : record ? videoKey(record.source) : `host:${s.host}|${s.title}`;
    const g = groups.get(key) ?? { sessions: [] };
    g.sessions.push(s);
    g.place ??= s.place?.atMs !== undefined ? s.place : undefined;
    g.place ??= s.place;
    g.record ??= record;
    groups.set(key, g);
  }
  // The record of a video may belong to a session the history no longer keeps the newest of.
  for (const record of input.episodes) {
    const key = videoKey(record.source);
    const g = groups.get(key);
    if (g && !g.record) g.record = record;
  }
  for (const [key, g] of groups) {
    const latest = g.sessions[0]!;
    const lang = primary(latest.lang);
    const recordOf = input.recordOf(lang);
    const index = indexes.get(`ep:${key}`);
    const video = g.place ?? (g.record && { ...g.record.source, atMs: undefined, durationMs: g.record.lines.at(-1)?.endMs });
    const durationMs = g.place?.durationMs || g.record?.lines.at(-1)?.endMs;
    const atMs = g.place?.atMs;
    const ended = g.record?.ended || (atMs !== undefined && durationMs ? atMs >= durationMs * 0.97 : false);
    const cards = cardsFrom.get(key) ?? [];
    const learnedFrom = [...g.sessions.flatMap((s) => [...s.newWords, ...s.nowKnown]), ...cards.map((c) => c.itemKey).filter((k): k is string => Boolean(k)), ...(video ? lookupsAt((l) => Boolean(l.url) && l.url === video.url.split('#')[0]) : [])];
    const id = `video:${key}`;
    const since = index && firstWatching(g.sessions, durationMs);
    const again = since !== undefined ? understoodSince(index!, recordOf, since).length : 0;
    out.push({
      id,
      kind: 'video',
      lang,
      title: latest.title || video?.title || latest.host,
      series: index?.series ?? `video:${lang}:${(latest.title || latest.host).toLowerCase()}`,
      seriesTitle: index?.seriesTitle ?? latest.title,
      ...(index?.season != null && { season: index.season }),
      ...(index?.episode != null && { episode: index.episode }),
      site: latest.host || video?.site,
      ...(video?.url && { url: video.url }),
      ...(ended ? { progress: 1 } : atMs !== undefined && durationMs ? { progress: Math.min(1, atMs / durationMs) } : {}),
      ...(atMs !== undefined && { atMs }),
      ...(durationMs && { durationMs }),
      timeMs: g.sessions.reduce((n, s) => n + s.watchedMs, 0),
      sessions: g.sessions.length,
      // The sessions' count of words met; when they counted none (a session too short to finish its
      // count), the words of the lines up to where it was left.
      wordsMet: g.sessions.reduce((n, s) => n + s.newCount, 0) || wordsHeardBefore(index, ended ? undefined : atMs),
      wordsLearned: known(recordOf, learnedFrom),
      cards: cards.length,
      lastAt: Math.max(...g.sessions.map((s) => s.endedAt)),
      ...(video?.url && { open: videoMomentUrl(video, ended ? undefined : atMs, getURL) }),
      ...(index && { source: index.id }),
      ...((index?.episodeId ?? g.record?.id) && { episodeId: index?.episodeId ?? g.record!.id }),
      ...coverageEntry(index, recordOf, rates, input.earOf?.(lang)),
      ...(again > 0 && { again: { since: since!, lines: again } }),
      ...(input.hidden.has(id) && { hidden: true }),
    });
  }

  // ---- the next episodes, fetched ahead
  const watchedEpisodes = new Set(input.indexes.filter((i) => i.kind === 'episode' && i.episode != null).map((i) => `${i.series}|${i.season ?? 0}|${i.episode}`));
  for (const index of input.indexes) {
    if (index.kind !== 'subtitles' || !index.upcoming || index.id.startsWith('plan:')) continue;
    if (index.episode != null && watchedEpisodes.has(`${index.series}|${index.season ?? 0}|${index.episode}`)) continue;
    const id = `upcoming:${index.id.slice(4)}`;
    out.push({
      id,
      kind: 'video',
      lang: index.lang,
      title: index.title,
      series: index.series,
      seriesTitle: index.seriesTitle,
      ...(index.season != null && { season: index.season }),
      ...(index.episode != null && { episode: index.episode }),
      upcoming: true,
      timeMs: 0,
      wordsLearned: 0,
      cards: 0,
      lastAt: index.at,
      source: index.id,
      ...coverageEntry(index, input.recordOf(index.lang), rates, input.earOf?.(index.lang), false),
      ...(input.hidden.has(id) && { hidden: true }),
    });
  }

  // ---- books and texts
  const reading = new Map(input.reading.map((r) => [r.id, r]));
  for (const doc of input.docs) {
    const lang = primary(doc.lang);
    const recordOf = input.recordOf(lang);
    const state = reading.get(doc.id);
    const index = indexes.get(`reader:${doc.id}`);
    const position = state?.position;
    const progress = position ? readerProgressOf(doc.chapters.map((c) => c.chars), position.chapter, position.share ?? 0) : 0;
    const cards = cardsFrom.get(`reader:${doc.id}`) ?? [];
    const pages = bookPages(doc);
    const id = `reader:${doc.id}`;
    out.push({
      id,
      kind: 'book',
      lang,
      title: doc.title,
      series: id,
      seriesTitle: doc.title,
      ...(doc.source?.site && { site: doc.source.site }),
      ...(doc.source?.url && { url: doc.source.url }),
      ...(doc.author && { author: doc.author }),
      progress,
      timeMs: Math.max(state?.readingMs ?? 0, input.log.sources[id] ?? 0),
      wordsMet: position ? wordsBefore(index, bookUnit(position.chapter, position.block)) : 0,
      wordsLearned: known(recordOf, [...cards.map((c) => c.itemKey).filter((k): k is string => Boolean(k)), ...lookupsAt((l) => l.url.includes(`doc=${encodeURIComponent(doc.id)}`))]),
      cards: cards.length,
      lastAt: doc.opened,
      open: readerUrl(doc.id, getURL),
      ...(index && { source: index.id }),
      ...coverageEntry(index, recordOf, rates, undefined, progress > 0),
      pages,
      pagesRead: Math.min(pages, Math.round(Math.max(progress * pages, pagesOfWords((state?.readWords ?? 0) + (state?.markedWords ?? 0), lang)))),
      ...(input.hidden.has(id) && { hidden: true }),
    });
  }

  // ---- manga volumes
  const mangaReading = new Map(input.mangaReading.map((r) => [r.id, r]));
  for (const volume of input.volumes) {
    const lang = primary(volume.lang);
    const recordOf = input.recordOf(lang);
    const state = mangaReading.get(volume.id);
    const index = indexes.get(`manga:${volume.id}`);
    const cards = cardsFrom.get(`manga:${volume.id}`) ?? [];
    const lastPage = Math.max(state?.page ?? 0, ...(state?.read ?? []));
    const id = `manga:${volume.id}`;
    out.push({
      id,
      kind: 'manga',
      lang,
      title: volume.title,
      series: `manga:${volume.series}`,
      seriesTitle: input.mangaSeries.get(volume.series) ?? volume.title,
      ...(volume.number != null && { volume: volume.number }),
      progress: state ? volumeProgress(state, volume.pages) : 0,
      timeMs: input.log.sources[id] ?? 0,
      wordsMet: state ? wordsBefore(index, mangaUnit(lastPage, 999)) : 0,
      wordsLearned: known(recordOf, [...cards.map((c) => c.itemKey).filter((k): k is string => Boolean(k)), ...lookupsAt((l) => l.url.includes(`v=${encodeURIComponent(volume.id)}`))]),
      cards: cards.length,
      lastAt: volume.opened,
      open: mangaUrl(volume.id, state?.page ?? 0, getURL),
      ...(index && { source: index.id }),
      ...coverageEntry(index, recordOf, rates, undefined, Boolean(state?.read.length || state?.page)),
      pages: volume.pages,
      pagesRead: state?.read.length ?? 0,
      ...(state && { atPage: Math.min(volume.pages, state.page + 1) }),
      ...(input.hidden.has(id) && { hidden: true }),
    });
  }
  addPlans(out, input, rates);
  addNextEpisodes(out, input);
  return out.sort((a, b) => b.lastAt - a.lastAt);
}

/** W73: the share of a series' watched episodes known, as what to expect of another episode of it. */
function seriesExpectation(input: CatalogInput, lang: string, series: string): { coverage: Coverage; episodes: number } | undefined {
  const watched = seriesSources(input.indexes.filter((i) => i.lang === lang && i.kind === 'episode'), series);
  if (!watched.length) return undefined;
  const { counts, auto } = mergeCounts(watched);
  const coverage = coverageOf(counts, auto, input.recordOf(lang));
  return labelFor(coverage) && { coverage, episodes: watched.length };
}

/** W73 (DISC-06): the learner's list: marks what is in the library already, and adds what is not. */
function addPlans(out: LibraryEntry[], input: CatalogInput, rates: RatesFor): void {
  const byPage = new Map(out.flatMap((e) => (e.url ? [[`${e.lang}|${pageKey(e.url)}`, e] as const] : [])));
  for (const plan of input.plans ?? []) {
    const { seriesTitle, season, episode } = planParts(plan);
    const series = videoSeriesId(plan.lang, seriesTitle);
    const there =
      (plan.url && byPage.get(`${plan.lang}|${pageKey(plan.url)}`)) ||
      (episode != null && out.find((e) => !e.planned && e.series === series && e.episode === episode && (e.season ?? 1) === (season ?? 1)));
    if (there) {
      there.planned = plan.id;
      continue;
    }
    const index = input.indexes.find((i) => i.id === `plan:${plan.id}`);
    const own = coverageEntry(index, input.recordOf(plan.lang), rates, input.earOf?.(plan.lang), false);
    const expected = own.label ? undefined : seriesExpectation(input, plan.lang, series);
    out.push({
      id: `plan:${plan.id}`,
      kind: plan.kind,
      lang: plan.lang,
      title: plan.title,
      series,
      seriesTitle,
      ...(season != null && { season }),
      ...(episode != null && { episode }),
      ...(plan.url && { url: plan.url, open: plan.url, site: new URL(plan.url).hostname.replace(/^www\./, '') }),
      planned: plan.id,
      timeMs: 0,
      wordsLearned: 0,
      cards: 0,
      lastAt: plan.added,
      ...own,
      ...(index && own.label && { source: index.id, upcoming: true }),
      ...(index?.rest !== undefined || plan.words === 'jiten' ? { basis: 'jiten' as const, ...(plan.jiten && { jiten: plan.jiten }) } : {}),
      ...(expected && { coverage: expected.coverage, label: labelFor(expected.coverage), basis: 'series' as const, basisCount: expected.episodes }),
    });
  }
}

/** W73 (DISC-06): the episode after the newest one watched to its end, when nothing in the library is that episode. */
function addNextEpisodes(out: LibraryEntry[], input: CatalogInput): void {
  const newest = new Map<string, LibraryEntry>();
  const place = (e: LibraryEntry) => (e.season ?? 1) * 10_000 + e.episode!;
  for (const e of out) if (e.kind === 'video' && e.episode != null && !e.upcoming && !e.id.startsWith('plan:') && (!newest.has(e.series) || place(e) > place(newest.get(e.series)!))) newest.set(e.series, e);
  for (const [series, entry] of newest) {
    if ((entry.progress ?? 0) < 0.95) continue;
    if (out.some((e) => e.series === series && e.episode != null && place(e) === place(entry) + 1)) continue;
    const expected = seriesExpectation(input, entry.lang, series);
    if (expected) entry.nextEpisode = { ...(entry.season != null && { season: entry.season }), episode: entry.episode! + 1, ...expected };
  }
}

/** Entries removed from the library (hidden; nothing else is touched). */
export async function loadHidden(): Promise<Set<string>> {
  const stored = (await browser.storage.local.get(HIDDEN_KEY))[HIDDEN_KEY];
  return new Set(Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []);
}

export async function setHidden(id: string, hidden: boolean): Promise<void> {
  const set = await loadHidden();
  if (hidden) set.add(id);
  else set.delete(id);
  await browser.storage.local.set({ [HIDDEN_KEY]: [...set].slice(-5000) });
}

/** The learner's records of a language as a lookup. */
export function recordLookup(records: readonly KnowledgeRecord[]): RecordOf {
  const map = new Map(records.map((r) => [r.key, r]));
  return (key) => map.get(key);
}

/** A word's key as shown (for lists that only have keys). */
export const keyWord = wordOf;
