/**
 * W55: the library's background operations, behind the `library:*` messages (handler.ts). Each reads
 * what other modules keep through their own functions and the corpus index (store.ts), and writes only
 * the library's own data: the index, the time log, the goals and the hidden entries.
 */
import { browser } from 'wxt/browser';
import { classifyTokens, type Token } from '@mitaii/engine';
import type { KnowledgeRecord } from '@mitaii/engine/view';
import type { Card, MineRequest, SceneSource } from '../cards.ts';
import { cardsOf } from '../cards-db.ts';
import { knowledgeFor } from '../db.ts';
import { listLookups } from '../dictionaries/history.ts';
import { loadHistory } from '../knowledge/history.ts';
import { recordsOf, weekStart } from '../knowledge/progress.ts';
import { earEstimate, missedWords } from '../knowledge/listening.ts'; // W64 (KNOW-27, LISTEN-02)
import { analyzeLines, engineReady, entriesById } from '../languages.ts';
import { allReading as allMangaReading, listSeries, listVolumes } from '../manga/store.ts';
import { bulkMine, undoBulk, type BulkItem, type BulkResult } from '../mining/bulk.ts';
import type { BulkMade } from '../mining/episode.ts';
import { allEpisodes, getEpisode } from '../mining/episodes-db.ts';
import { suggestWords, type WordFacts } from '../mining/value.ts';
import { mineTarget } from '../overlay/words.ts';
import { getDoc, listDocs, listReading } from '../reader/store.ts';
import { mine, unmine } from '../reviews.ts';
import { loadBookmarks } from '../bookmarks.ts';
import { momentsOf } from '../capture/moments.ts';
import { earShare, inTurn, LINES_PER_WORD, MISSED_LINES, placesToHear, type EarOf } from './by-ear.ts'; // W64
import { buildCatalog, loadHidden, recordLookup, pagesOfWords, type LibraryEntry } from './catalog.ts';
import { buildIndex, fold, INDEX_VERSION, marksOf, mergeCounts, ownExamples, searchIndexes, seriesSources, unitPlace, wordCount, type AnalyzeOut, type SourceIndex, type SourceMeta, type Unit, type WordCount } from './corpus.ts';
import { seriesPace } from './rates.ts'; // W64 (LISTEN-07)
import { labelAtPace, type Pace } from './pace.ts';
import { understoodSince } from './nearness.ts'; // W64 (DISC-11)
import { labelFor, type Coverage, type DifficultyLabel } from './difficulty.ts';
import { cardsProgress, cleanGoal, cleanGoals, finishProgress, GOALS_KEY, minutesProgress, type Goal, type GoalProgress } from './goals.ts';
import { mangaUrl, readerUrl, videoMomentUrl } from './place.ts';
import { topicsOf } from './topics.ts'; // W73 (DISC-17)
import { volumeProgress } from '../manga/progress.ts';
import { progressOf as readerProgressOf } from '../reader/progress.ts';
import { bookMeta, listSources } from './sources.ts';
import { allIndexes, deleteIndexes, deleteRow, getIndex, getRow, indexFingerprints, putIndex, putRow, type PlanText } from './store.ts';
import { cleanPlan, loadPlans, putPlan, removePlan, type Plan } from './plans.ts'; // W73 (DISC-06)
import { plannedCounts, plannedSources } from './planned.ts'; // W73 (MINE-27)
import { addTime, cleanEntry, cleanTimeLog, daysBetween, listeningMinutes, minutesByDay, TIME_LOG_KEY, totalsOver, type DayTotals, type ManualEntry, type TimeKind, type TimeLog } from './timelog.ts';
import { coverageOf, coverageOver, stateAt, unknownWords, type UnknownList } from './words.ts';

const getURL = (path: string) => (browser.runtime.getURL as (p: string) => string)(path);
const primary = (lang: string) => lang.toLowerCase().split(/[-_]/)[0]!;

/** The engine's analysis with the classes that leave names and numbers out (KNOW-18). */
export async function analyzeWithClasses(lang: string, lines: string[]): Promise<AnalyzeOut> {
  const tokens = await analyzeLines(lang, lines);
  let classes: AnalyzeOut['classes'];
  try {
    classes = classifyTokens(tokens);
  } catch {
    classes = undefined;
  }
  return { tokens, classes };
}

// ------------------------------------------------------------------ indexing

export interface IndexStatus {
  /** Sources the background still has to index. */
  pending: number;
  /** Books whose paragraphs a page has to send (`library:indexBook`). */
  books: { id: string; doc: string; lang: string; title: string }[];
  indexed: number;
}

let indexing: Promise<IndexStatus> | undefined;

/** Indexes sources that are new or changed, for at most `budgetMs`; forgets the index of sources gone. */
export function indexSome(budgetMs = 6000): Promise<IndexStatus> {
  indexing ??= (async () => {
    const started = Date.now();
    const [listed, stored] = await Promise.all([listSources(), indexFingerprints()]);
    const wanted = new Set(listed.map((l) => l.meta.id));
    await deleteIndexes([...stored.keys()].filter((id) => !wanted.has(id)));
    const stale = listed.filter((l) => stored.get(l.meta.id) !== `${INDEX_VERSION}:${l.meta.fingerprint}`);
    let indexed = 0;
    const books: IndexStatus['books'] = [];
    let pending = 0;
    for (const item of stale) {
      if (!item.load) {
        books.push({ id: item.meta.id, doc: item.meta.id.slice('reader:'.length), lang: item.meta.lang, title: item.meta.title });
        continue;
      }
      if (Date.now() - started > budgetMs) {
        pending++;
        continue;
      }
      try {
        await putIndex(item.build ? await item.build(analyzeWithClasses) : await buildIndex(await item.load(), analyzeWithClasses)); // W73: build
        indexed++;
      } catch {
        // A source that cannot be read (a language without its pack) is tried again next time.
      }
    }
    // Meta that changes without the text (the session holding an episode's lines) is updated in place.
    for (const item of listed) {
      if (!item.load || item.meta.kind !== 'episode') continue;
      const index = stored.get(item.meta.id) === `${INDEX_VERSION}:${item.meta.fingerprint}` ? await getIndex(item.meta.id) : undefined;
      if (index && (index.episodeId !== item.meta.episodeId || index.at !== item.meta.at)) await putIndex({ ...index, episodeId: item.meta.episodeId, at: item.meta.at });
    }
    return { pending, books, indexed };
  })().finally(() => (indexing = undefined));
  return indexing;
}

/** A book's paragraphs, sent by a page (only a page can read them out of the stored HTML). */
export async function indexBook(docId: string, units: Unit[]): Promise<boolean> {
  const doc = await getDoc(docId);
  if (!doc) return false;
  const meta = bookMeta(doc);
  await putIndex(await buildIndex({ ...meta, units: units.filter((u) => typeof u.text === 'string' && Number.isFinite(u.at)).map((u) => ({ at: u.at, text: u.text.slice(0, 20_000) })) }, analyzeWithClasses));
  return true;
}

// ------------------------------------------------------------------ the library (DISC-09, DISC-02)

/** The learner's records by language, read once per call. */
async function recordsFor(langs: Iterable<string>): Promise<Map<string, KnowledgeRecord[]>> {
  const out = new Map<string, KnowledgeRecord[]>();
  for (const lang of new Set(langs)) out.set(lang, await recordsOf(lang).catch(() => []));
  return out;
}

/** W64 (LISTEN-02): by-ear estimates by language and word; undefined when the engine cannot be read. */
async function earLookup(records: ReadonlyMap<string, KnowledgeRecord[]>): Promise<((lang: string) => EarOf) | undefined> {
  try {
    await engineReady();
  } catch {
    return undefined;
  }
  const byLang = new Map<string, EarOf>();
  for (const [lang, list] of records) {
    const map = new Map(list.map((r) => [r.key, r]));
    byLang.set(lang, (key) => {
      const r = map.get(key);
      return r && earEstimate(r);
    });
  }
  return (lang) => byLang.get(lang) ?? (() => undefined);
}

export async function loadTimeLog(): Promise<TimeLog> {
  return cleanTimeLog((await browser.storage.local.get(TIME_LOG_KEY))[TIME_LOG_KEY]);
}

let logQueue: Promise<unknown> = Promise.resolve();
/** Changes the time log; one change at a time, so two pages never undo each other's minutes. */
export function changeTimeLog<T>(change: (log: TimeLog) => T): Promise<T> {
  const run = logQueue.then(async () => {
    const log = await loadTimeLog();
    const out = change(log);
    await browser.storage.local.set({ [TIME_LOG_KEY]: log });
    return out;
  });
  logQueue = run.catch(() => {});
  return run;
}

export async function libraryEntries(lang?: string): Promise<LibraryEntry[]> {
  const [history, episodes, docs, reading, volumes, mangaReading, indexes, lookups, log, hidden, series, plans] = await Promise.all([
    loadHistory(),
    allEpisodes().catch(() => []),
    listDocs().catch(() => []),
    listReading().catch(() => []),
    listVolumes().catch(() => []),
    allMangaReading().catch(() => []),
    allIndexes().catch(() => [] as SourceIndex[]),
    listLookups().catch(() => []),
    loadTimeLog(),
    loadHidden(),
    listSeries().catch(() => []),
    loadPlans().catch(() => [] as Plan[]), // W73
  ]);
  const langs = new Set([...history.sessions.map((s) => primary(s.lang)), ...docs.map((d) => primary(d.lang)), ...volumes.map((v) => primary(v.lang)), ...indexes.map((i) => i.lang), ...plans.map((p) => p.lang)].filter((l) => !lang || l === lang));
  const records = await recordsFor(langs);
  const earOf = await earLookup(records);
  const cards: Card[] = [];
  for (const l of langs) cards.push(...(await cardsOf(l).catch(() => [])));
  const entries = buildCatalog({
    sessions: history.sessions,
    episodes,
    docs,
    reading,
    volumes,
    mangaReading,
    indexes,
    cards,
    lookups,
    log,
    hidden,
    plans,
    recordOf: (l) => recordLookup(records.get(l) ?? []),
    ...(earOf && { earOf }),
    getURL,
    mangaSeries: new Map(series.map((s) => [s.id, s.title])),
  });
  return lang ? entries.filter((e) => e.lang === lang) : entries;
}

// ------------------------------------------------------------------ the learner's list (DISC-06, W73)

/** Lines kept of a saved title, at most. */
const MAX_PLAN_LINES = 6000;

export interface PlanWords {
  lines?: { text: string; startMs?: number; endMs?: number }[];
  words?: { text: string; count: number }[];
  rest?: number;
}

/** Puts a title on the list, with its lines or word counts when there are any, and reads those at once. */
export async function savePlan(value: unknown, given: PlanWords = {}): Promise<Plan | undefined> {
  const wanted = cleanPlan(value);
  if (!wanted) return undefined;
  const lines = (given.lines ?? []).filter((l) => l?.text?.trim()).slice(0, MAX_PLAN_LINES);
  const words = (given.words ?? []).filter((w) => w?.text && w.count > 0).slice(0, 4000);
  const has = lines.length ? ('lines' as const) : words.length ? ('jiten' as const) : undefined;
  const plan = await putPlan({ ...wanted, ...(has && { words: has, version: Date.now() }) });
  if (!plan || !has) return plan;
  await putRow('texts', { id: plan.id, ...(lines.length ? { units: lines.map((l, at) => ({ at, text: l.text.slice(0, 500), ...(Number.isFinite(l.startMs) && { startMs: l.startMs, endMs: l.endMs }) })) } : { words, rest: given.rest ?? 0 }) } satisfies PlanText);
  // One already being made may have listed the sources before this one was there.
  await indexing?.catch(() => {});
  await indexSome();
  return plan;
}

export async function dropPlan(id: string): Promise<{ plan: Plan; words?: PlanWords } | undefined> {
  const text = await getRow<PlanText>('texts', id).catch(() => undefined);
  const plan = await removePlan(id);
  await deleteRow('texts', id).catch(() => {});
  await deleteIndexes([`plan:${id}`]).catch(() => {});
  return plan && { plan, ...(text && { words: { ...(text.units && { lines: text.units }), ...(text.words && { words: text.words, rest: text.rest }) } }) };
}

/** MINE-27: how often words come up in what is still ahead of the learner, apart from the source being looked at. */
export async function plannedWords(lang: string, keys: readonly string[], except?: string): Promise<Record<string, number>> {
  const l = primary(lang);
  const indexes = (await allIndexes(l).catch(() => [] as SourceIndex[])).filter((i) => i.id !== except);
  if (!indexes.some((i) => i.kind !== 'episode')) return {};
  const [docs, reading, volumes, mangaReading, hidden] = await Promise.all([listDocs().catch(() => []), listReading().catch(() => []), listVolumes().catch(() => []), allMangaReading().catch(() => []), loadHidden()]);
  const done = new Set<string>(hidden);
  const at = new Map(reading.map((r) => [r.id, r.position]));
  for (const doc of docs) {
    const p = at.get(doc.id);
    if (p && readerProgressOf(doc.chapters.map((c) => c.chars), p.chapter, p.share ?? 0) >= 0.95) done.add(`reader:${doc.id}`);
  }
  const pages = new Map(volumes.map((v) => [v.id, v.pages]));
  for (const r of mangaReading) if (volumeProgress(r, pages.get(r.id) ?? Infinity) >= 0.95) done.add(`manga:${r.id}`);
  return plannedCounts(plannedSources(indexes, done), keys);
}

/** Words that set the texts the learner chose apart from each other, for ranking articles by subject (DISC-17). */
export async function topicWords(lang: string): Promise<Record<string, number>> {
  return topicsOf(await allIndexes(primary(lang)).catch(() => []));
}

// ------------------------------------------------------------------ series and their word lists (DISC-05)

export interface SeriesInfo {
  series: string;
  title: string;
  lang: string;
  kinds: SourceMeta['kind'][];
  sources: number;
  coverage: Coverage;
  label?: DifficultyLabel;
  /** W64 (LISTEN-07): spoken fast or slowly beside the learner's other titles. */
  pace?: Pace;
  /** Different words and running words not known yet. */
  unknownWords: number;
  unknownTokens: number;
  lastAt: number;
  /** Next episodes fetched ahead and not watched yet (for priming). */
  upcoming: { source: string; title: string; episode?: number; season?: number }[];
}

export async function seriesList(lang: string): Promise<SeriesInfo[]> {
  const indexes = await allIndexes(lang);
  const recordOf = recordLookup(await recordsOf(lang));
  const groups = new Map<string, SourceIndex[]>();
  for (const i of indexes) (groups.get(i.series) ?? groups.set(i.series, []).get(i.series)!).push(i);
  const out: SeriesInfo[] = [];
  for (const [series, all] of groups) {
    const sources = seriesSources(all, series);
    const { counts, auto, rest } = mergeCounts(sources);
    const coverage = coverageOf(counts, auto, recordOf, rest);
    const list = unknownWords(counts, auto, recordOf, 0);
    const pace = seriesPace(sources, indexes);
    const label = labelAtPace(labelFor(coverage), pace);
    const watched = new Set(all.filter((i) => i.kind === 'episode' && i.episode != null).map((i) => `${i.season ?? 0}|${i.episode}`));
    out.push({
      series,
      title: all[0]!.seriesTitle,
      lang,
      kinds: [...new Set(sources.map((s) => s.kind))],
      sources: sources.length,
      coverage,
      ...(label && { label }),
      ...(pace && { pace }),
      unknownWords: list.distinct,
      unknownTokens: list.unknown,
      lastAt: Math.max(...all.map((s) => s.at)),
      upcoming: all
        .filter((i) => i.kind === 'subtitles' && i.upcoming && !(i.episode != null && watched.has(`${i.season ?? 0}|${i.episode}`)))
        .map((i) => ({ source: i.id, title: i.title, ...(i.episode != null && { episode: i.episode }), ...(i.season != null && { season: i.season }) })),
    });
  }
  return out.sort((a, b) => b.lastAt - a.lastAt);
}

/** Where a unit is, for the learner: which episode, chapter or page. */
export interface PlaceLabel {
  kind: SourceMeta['kind'];
  title: string;
  seriesTitle: string;
  episode?: number;
  season?: number;
  volume?: number;
  chapter?: number;
  page?: number;
  /** A video line's moment. */
  atMs?: number;
}

export interface UnitView {
  source: string;
  unit: number;
  text: string;
  marks: [number, number][];
  place: PlaceLabel;
  /** The way back to it: the video at the moment, the book at the paragraph, the volume at the page. */
  open?: string;
}

function placeOf(index: SourceIndex, unit: Unit): PlaceLabel {
  const p = unitPlace(index.kind, unit.at);
  return {
    kind: index.kind,
    title: index.title,
    seriesTitle: index.seriesTitle,
    ...(index.episode != null && { episode: index.episode }),
    ...(index.season != null && { season: index.season }),
    ...(index.volume != null && { volume: index.volume }),
    ...(p.chapter != null && { chapter: p.chapter }),
    ...(p.page != null && { page: p.page }),
    ...(unit.startMs != null && { atMs: unit.startMs }),
  };
}

function openOf(index: SourceIndex, unit: Unit): string | undefined {
  if (index.kind === 'episode' && index.video) return videoMomentUrl(index.video, unit.startMs, getURL);
  const p = unitPlace(index.kind, unit.at);
  if (index.kind === 'book') return readerUrl(index.id.slice('reader:'.length), getURL, { chapter: p.chapter!, block: p.block! });
  if (index.kind === 'manga') return mangaUrl(index.id.slice('manga:'.length), p.page!, getURL, p.block);
  return undefined;
}

/**
 * Units as shown, with the words of `keys` marked (from analysing them again; a few dozen at a time).
 * A hit with its own `key` marks only that word (a word list's scene shows its word, not its neighbours).
 */
async function unitViews(lang: string, hits: { index: SourceIndex; unit: number; key?: string }[], keys: ReadonlySet<string>, text?: string): Promise<UnitView[]> {
  const units = hits.map((h) => h.index.units[h.unit]!).filter(Boolean);
  const tokens = keys.size ? await analyzeLines(lang, units.map((u) => u.text)).catch(() => [] as Token[][]) : [];
  const needle = text ? fold(text.replace(/[*?]/g, '')) : '';
  return hits.map(({ index, unit, key }, i) => {
    const u = index.units[unit]!;
    let marks: [number, number][] = keys.size ? (tokens[i] ?? []).filter((t) => t.isWord && t.itemKey && keys.has(t.itemKey) && (!key || t.itemKey === key)).map((t) => [t.start, t.end]) : [];
    if (!marks.length && needle) {
      const at = fold(u.text).indexOf(needle);
      if (at >= 0 && fold(u.text).length === u.text.length) marks = [[at, at + needle.length]];
    }
    return { source: index.id, unit, text: u.text, marks, place: placeOf(index, u), ...((o) => (o ? { open: o } : {}))(openOf(index, u)) };
  });
}

export interface SeriesWord {
  key: string;
  headword: string;
  reading?: string;
  gloss?: string;
  pos?: string;
  entryId?: number;
  count: number;
  share: number;
  cumulative: number;
  state?: string;
  /** A line it occurs in, the easiest of a few, with the way back to it. */
  scene?: UnitView;
}

export interface SeriesWords {
  series: string;
  title: string;
  lang: string;
  list: Omit<UnknownList, 'words'>;
  coverage: Coverage;
  label?: DifficultyLabel;
  pace?: Pace;
  words: SeriesWord[];
}

/** DISC-05: "the 50 words that make up most of what you don't know here", each with a scene. */
export async function seriesWords(lang: string, series: string, limit = 50): Promise<SeriesWords | undefined> {
  const indexes = await allIndexes(lang);
  const all = indexes.filter((i) => i.series === series);
  if (!all.length) return undefined;
  const sources = seriesSources(all, series).sort((a, b) => b.at - a.at);
  const recordOf = recordLookup(await recordsOf(lang));
  const { counts, auto, rest: unlisted } = mergeCounts(sources);
  const coverage = coverageOf(counts, auto, recordOf, unlisted);
  const { words: list, ...rest } = unknownWords(counts, auto, recordOf, limit);
  // A scene for each: its first place in the newest source that has it (an episode's line plays back).
  const hits: { index: SourceIndex; unit: number; key: string }[] = [];
  for (const w of list) {
    const index = sources.find((s) => s.places[w.key]?.length && (s.kind !== 'subtitles' || !sources.some((o) => o.kind !== 'subtitles' && o.places[w.key]?.length)));
    const unit = index?.places[w.key]?.[0];
    if (index && unit !== undefined) hits.push({ index, unit, key: w.key });
  }
  const views = await unitViews(lang, hits, new Set(list.map((w) => w.key)));
  const tokens = await analyzeLines(lang, hits.map((h) => h.index.units[h.unit]!.text)).catch(() => [] as Token[][]);
  const byKey = new Map(hits.map((h, i) => [h.key, { view: views[i]!, token: tokens[i]?.find((t) => t.itemKey === h.key) }]));
  const entryIds = [...byKey.values()].map((v) => v.token?.entryIds?.[0]).filter((x): x is number => x != null);
  const entries = new Map((await entriesById(lang, entryIds).catch(() => [])).map((e) => [e.id, e]));
  const words: SeriesWord[] = list.map((w) => {
    const found = byKey.get(w.key);
    const token = found?.token;
    const entry = token?.entryIds?.[0] != null ? entries.get(token.entryIds[0]) : undefined;
    const head = all.find((i) => i.heads[w.key])?.heads[w.key] ?? w.key;
    return {
      key: w.key,
      headword: token?.lemma ?? entry?.headword ?? head,
      ...((token?.reading ?? entry?.reading) && { reading: token?.reading ?? entry?.reading }),
      ...((token?.gloss ?? entry?.senses[0]?.glosses.slice(0, 2).join('; ')) && { gloss: token?.gloss ?? entry?.senses[0]?.glosses.slice(0, 2).join('; ') }),
      ...(token?.pos && { pos: token.pos }),
      ...(token?.entryIds?.[0] != null && { entryId: token.entryIds[0] }),
      count: w.count,
      share: w.share,
      cumulative: w.cumulative,
      ...(w.state && { state: w.state }),
      ...(found && { scene: found.view }),
    };
  });
  const pace = seriesPace(sources, indexes);
  const label = labelAtPace(labelFor(coverage), pace);
  return { series, title: all[0]!.seriesTitle, lang, list: rest, coverage, ...(label && { label }), ...(pace && { pace }), words };
}

// ------------------------------------------------------------------ one-click cards from the library

export interface MineItem {
  key: string;
  source: string;
  unit: number;
}

export interface LibraryMineResult {
  made: BulkMade[];
  duplicates: number;
  failed: number;
  withMedia: number;
}

const flat = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();
const deps = { mine, unmine };

/** Cards for words at their scenes: an episode's line through the after-watching page's bulk mining (W51), others directly. */
export async function mineFromLibrary(lang: string, items: MineItem[]): Promise<LibraryMineResult> {
  const out: LibraryMineResult = { made: [], duplicates: 0, failed: 0, withMedia: 0 };
  const indexes = new Map<string, SourceIndex | undefined>();
  const indexOf = async (id: string) => (indexes.has(id) ? indexes.get(id) : (indexes.set(id, await getIndex(id)), indexes.get(id)));
  const lines: string[] = [];
  const found: { item: MineItem; index: SourceIndex; unit: Unit }[] = [];
  for (const item of items.slice(0, 200)) {
    const index = await indexOf(item.source);
    const unit = index?.units[item.unit];
    if (!index || !unit?.text) {
      out.failed++;
      continue;
    }
    found.push({ item, index, unit });
    lines.push(unit.text);
  }
  const tokens = await analyzeLines(lang, lines).catch(() => [] as Token[][]);
  const byEpisode = new Map<string, BulkItem[]>();
  for (const [i, { item, index, unit }] of found.entries()) {
    const line = tokens[i] ?? [];
    const at = line.findIndex((t) => t.itemKey === item.key);
    const target = at >= 0 ? mineTarget(line, at, true) : undefined;
    if (!target?.itemKey) {
      out.failed++;
      continue;
    }
    if (index.kind === 'episode' && index.episodeId) {
      const list = byEpisode.get(index.episodeId) ?? [];
      list.push({ kind: 'word', line: unit.at, itemKey: target.itemKey, headword: target.headword, ...(target.reading && { reading: target.reading }), ...(target.pos && { pos: target.pos }), ...(target.gloss && { gloss: target.gloss }), ...(target.entryIds?.[0] != null && { entryId: target.entryIds[0] }), marks: target.marks });
      byEpisode.set(index.episodeId, list);
      continue;
    }
    const p = unitPlace(index.kind, unit.at);
    const source: SceneSource =
      index.kind === 'book'
        ? { site: 'reader', id: index.id.slice('reader:'.length), title: index.title, url: readerUrl(index.id.slice('reader:'.length), getURL, { chapter: p.chapter!, block: p.block! }), startMs: 0, endMs: 0 }
        : index.kind === 'manga'
          ? { site: 'manga', id: index.id.slice('manga:'.length), title: index.title, url: mangaUrl(index.id.slice('manga:'.length), p.page!, getURL, p.block), startMs: 0, endMs: 0 }
          : { site: 'web', id: index.id, title: index.title, url: '', startMs: Math.round(unit.startMs ?? 0), endMs: Math.round(unit.endMs ?? 0) };
    const request: MineRequest = { lang, kind: 'word', itemKey: target.itemKey, headword: target.headword, reading: target.reading, pos: target.pos, gloss: target.gloss, entryId: target.entryIds?.[0], scene: { sentence: flat(unit.text), marks: target.marks, source } };
    try {
      const mined = await mine(request);
      if (mined.outcome === 'duplicate' || !mined.undo) out.duplicates++;
      else out.made.push({ ...mined.undo, itemKey: mined.card.itemKey, created: mined.outcome === 'created' });
    } catch {
      out.failed++;
    }
  }
  for (const [episodeId, list] of byEpisode) {
    const episode = await getEpisode(episodeId);
    if (!episode) {
      out.failed += list.length;
      continue;
    }
    const r: BulkResult = await bulkMine(episode, list, deps);
    out.made.push(...r.made);
    out.duplicates += r.duplicates;
    out.failed += r.failed;
    out.withMedia += r.withMedia;
  }
  return out;
}

export function undoLibraryMine(made: BulkMade[]): Promise<number> {
  return undoBulk(made, deps);
}

// ------------------------------------------------------------------ search (DISC-08)

export interface SearchGroup {
  source: string;
  title: string;
  kind: SourceMeta['kind'];
  seriesTitle: string;
  hits: UnitView[];
}

export interface SearchResult {
  query: string;
  /** The word's forms searched (its dictionary form), when the query is one word. */
  words: string[];
  total: number;
  groups: SearchGroup[];
}

/** Every line, paragraph or bubble with the word in any form, or with the text or pattern. */
export async function searchLibrary(lang: string, query: string, limit = 200): Promise<SearchResult> {
  const q = query.trim().slice(0, 200);
  if (!q) return { query: q, words: [], total: 0, groups: [] };
  const indexes = (await allIndexes(lang)).sort((a, b) => b.at - a.at);
  const pattern = /[*?]/.test(q);
  const tokens = pattern ? [] : ((await analyzeLines(lang, [q]).catch(() => [] as Token[][]))[0] ?? []);
  const words = tokens.filter((t) => t.isWord && t.itemKey && t.partOf == null);
  // One word: every form of it. Several: the text as typed.
  const keys = words.length === 1 ? [words[0]!.itemKey!] : [];
  const { hits, total } = searchIndexes(indexes, { keys, heads: words.length === 1 ? [q] : [], text: q }, limit);
  const byId = new Map(indexes.map((i) => [i.id, i]));
  const views = await unitViews(
    lang,
    hits.map((h) => ({ index: byId.get(h.source)!, unit: h.unit })),
    new Set(keys),
    q,
  );
  const groups: SearchGroup[] = [];
  for (const view of views) {
    let group = groups.at(-1);
    if (!group || group.source !== view.source) {
      const index = byId.get(view.source)!;
      group = { source: index.id, title: index.title, kind: index.kind, seriesTitle: index.seriesTitle, hits: [] };
      groups.push(group);
    }
    group.hits.push(view);
  }
  return { query: q, words: words.length === 1 ? [words[0]!.lemma ?? words[0]!.text] : [], total, groups };
}

// ------------------------------------------------------------------ the word panel (DICT-08, DICT-11)

export interface WordUses {
  count: WordCount;
  examples: UnitView[];
}

/** How often the word appears in the learner's library and in this series, and lines they met it in. */
export async function wordUses(lang: string, key: string, context: { url?: string; text?: string } = {}): Promise<WordUses> {
  const indexes = await allIndexes(primary(lang));
  const url = context.url?.split('#')[0];
  const here = url ? indexes.find((i) => i.video?.url && i.video.url.split('#')[0] === url) ?? indexes.find((i) => (i.kind === 'book' && url.includes(`doc=${encodeURIComponent(i.id.slice(7))}`)) || (i.kind === 'manga' && url.includes(`v=${encodeURIComponent(i.id.slice(6))}`))) : undefined;
  const count = wordCount(indexes, key, here?.series);
  const hits = ownExamples(indexes, key, { series: here?.series, except: here ? { source: here.id, text: context.text } : context.text ? { source: '', text: context.text } : undefined, limit: 3 });
  const byId = new Map(indexes.map((i) => [i.id, i]));
  const examples = await unitViews(primary(lang), hits.map((h) => ({ index: byId.get(h.source)!, unit: h.unit })), new Set([key]));
  return { count, examples };
}

// ------------------------------------------------------------------ priming (DISC-03)

export interface PrimeWord {
  key: string;
  headword: string;
  reading?: string;
  gloss?: string;
  pos?: string;
  entryId?: number;
  /** Times in this episode, and in other episodes of the series. */
  count: number;
  seriesCount: number;
  /** A line of the episode with it (`unit` in its source's index), its moment, and where it is in the line. */
  unit: number;
  line: string;
  marks: [number, number][];
  atMs?: number;
}

export interface Priming {
  title: string;
  lang: string;
  /** The source's index id, for cards from its lines; the video, to watch it after. */
  source?: string;
  open?: string;
  coverage: Coverage;
  label?: DifficultyLabel;
  words: PrimeWord[];
  /** The share known once these words are known too. */
  after: Coverage;
}

/** Words in priming: about two minutes at 15 s a word. **Assumed.** */
export const PRIME_WORDS = 8;

/**
 * DISC-03: the handful of words that matter most in an episode, for two minutes before watching it:
 * the after-watching page's value score (W51, lib/mining/value.ts), so a word that comes back often,
 * here and in the series, and is common in the language comes first; each with its easiest line.
 */
export async function primeFor(lang: string, input: { source?: string; lines?: string[]; title?: string }, limit = PRIME_WORDS): Promise<Priming | undefined> {
  const l = primary(lang);
  let units: Unit[] = [];
  let title = input.title ?? '';
  let series: string | undefined;
  let self: string | undefined;
  let open: string | undefined;
  if (input.source) {
    const index = await getIndex(input.source);
    if (!index) return undefined;
    units = index.units;
    title = index.title;
    series = index.series;
    self = index.id;
    if (index.video?.url) open = videoMomentUrl(index.video, undefined, getURL);
  } else if (input.lines?.length) units = input.lines.slice(0, 4000).map((text, at) => ({ at, text }));
  if (!units.length) return undefined;
  const { tokens: raw, classes } = await analyzeWithClasses(l, units.map((u) => u.text));
  const tokens = raw.map((line, i) => line.map((t, j) => (classes?.[i]?.[j] ? { ...t, isWord: false } : t)));
  const keys = [...new Set(tokens.flat().filter((t) => t.isWord && t.itemKey).map((t) => t.itemKey!))];
  const records = await knowledgeFor(l, keys);
  const states = Object.fromEntries([...records].map(([k, r]) => [k, r.state]));
  const ids = [...new Set(tokens.flat().map((t) => t.entryIds?.[0]).filter((x): x is number => x != null))];
  const ranks = new Map((await entriesById(l, ids).catch(() => [])).map((e) => [e.id, e.freq]));
  const cards = new Set((await cardsOf(l).catch(() => [])).map((c) => c.itemKey).filter(Boolean));
  const facts: Record<string, WordFacts> = {};
  for (const t of tokens.flat()) {
    if (!t.isWord || !t.itemKey || facts[t.itemKey]) continue;
    const r = records.get(t.itemKey);
    const rank = t.entryIds?.[0] != null ? ranks.get(t.entryIds[0]) : undefined;
    facts[t.itemKey] = { ...(rank && { rank }), watched: r?.exposures ?? 0, lookedUpBefore: (r?.lookups ?? 0) > 0, hasCard: cards.has(t.itemKey) };
  }
  let seriesCounts: Record<string, number> = {};
  if (series) {
    const others = seriesSources((await allIndexes(l)).filter((i) => i.series === series && i.id !== self), series);
    seriesCounts = Object.fromEntries(mergeCounts(others).counts);
  }
  const plannedElsewhere = await plannedWords(l, keys, self); // W73 (MINE-27)
  const suggestions = suggestWords({ lang: l, tokens, states, facts, seriesCounts, plannedCounts: plannedElsewhere }).filter((s) => !s.skip);
  const picked = suggestions.slice(0, limit);
  const counts = new Map<string, number>();
  const auto = new Set<string>();
  raw.forEach((line, i) => line.forEach((t, j) => {
    if (!t.isWord || !t.itemKey || t.partOf != null) return;
    counts.set(t.itemKey, (counts.get(t.itemKey) ?? 0) + 1);
    if (classes?.[i]?.[j]) auto.add(t.itemKey);
  }));
  const recordOf = (k: string) => records.get(k);
  const coverage = coverageOf(counts, auto, recordOf);
  const learnt = new Set(picked.map((p) => p.key));
  const after = coverageOf(counts, auto, (k) => (learnt.has(k) ? { state: 'known' } : records.get(k)));
  const label = labelFor(coverage);
  return {
    title,
    lang: l,
    ...(self && { source: self }),
    ...(open && { open }),
    coverage,
    ...(label && { label }),
    after,
    words: picked.map((s) => {
      const line = tokens[s.bestLine] ?? [];
      const target = mineTarget(line, s.bestToken, true);
      return {
        key: s.key,
        headword: s.headword,
        ...(s.reading && { reading: s.reading }),
        ...(s.gloss && { gloss: s.gloss }),
        ...(s.pos && { pos: s.pos }),
        ...(s.entryId != null && { entryId: s.entryId }),
        count: s.count,
        seriesCount: s.seriesCount,
        unit: s.bestLine,
        line: units[s.bestLine]!.text,
        marks: target?.marks ?? marksOf(line, s.key),
        ...(units[s.bestLine]!.startMs != null && { atMs: units[s.bestLine]!.startMs }),
      };
    }),
  };
}

// ------------------------------------------------------------------ time (DISC-13), goals (DISC-14)

export interface TimeView {
  lang?: string;
  /** The last `days` days, oldest first, with minutes per kind. */
  days: { day: string; totals: DayTotals }[];
  week: { minutes: number; kinds: DayTotals };
  month: { minutes: number; kinds: DayTotals };
  all: { minutes: number; kinds: DayTotals };
  listenedMinutes: number;
  /** Manual entries, newest first. */
  manual: ManualEntry[];
}

export async function timeView(lang: string | undefined, days = 28, now = Date.now()): Promise<TimeView> {
  const [log, history] = await Promise.all([loadTimeLog(), loadHistory()]);
  const byDay = minutesByDay(log, history.days, lang);
  const list = daysBetween(now - (days - 1) * 86_400_000, now);
  const allDays = [...byDay.keys()];
  return {
    ...(lang && { lang }),
    days: list.map((day) => ({ day, totals: byDay.get(day) ?? {} })),
    week: totalsOver(byDay, daysBetween(weekStart(now), now)),
    month: totalsOver(byDay, daysBetween(now - 29 * 86_400_000, now)),
    all: totalsOver(byDay, allDays),
    listenedMinutes: Math.round(listeningMinutes(byDay)),
    manual: log.manual.filter((e) => !lang || e.lang === lang).sort((a, b) => b.day.localeCompare(a.day) || b.added - a.added).slice(0, 200),
  };
}

export function logTime(kind: TimeKind, lang: string, ms: number, source?: string, at = Date.now()): Promise<void> {
  return changeTimeLog((log) => void addTime(log, kind, primary(lang), ms, at, source));
}

export function addManual(value: unknown): Promise<ManualEntry | undefined> {
  const entry = cleanEntry(value);
  if (!entry) return Promise.resolve(undefined);
  return changeTimeLog((log) => {
    log.manual = log.manual.filter((e) => e.id !== entry.id);
    log.manual.push(entry);
    return entry;
  });
}

export function removeManual(id: string): Promise<ManualEntry | undefined> {
  return changeTimeLog((log) => {
    const entry = log.manual.find((e) => e.id === id);
    log.manual = log.manual.filter((e) => e.id !== id);
    return entry;
  });
}

export async function loadGoals(): Promise<Goal[]> {
  return cleanGoals((await browser.storage.local.get(GOALS_KEY))[GOALS_KEY]);
}

export async function saveGoal(value: unknown): Promise<Goal | undefined> {
  const goal = cleanGoal(value);
  if (!goal) return undefined;
  const goals = (await loadGoals()).filter((g) => g.id !== goal.id);
  await browser.storage.local.set({ [GOALS_KEY]: [...goals, goal] });
  return goal;
}

export async function removeGoal(id: string): Promise<Goal | undefined> {
  const goals = await loadGoals();
  const goal = goals.find((g) => g.id === id);
  await browser.storage.local.set({ [GOALS_KEY]: goals.filter((g) => g.id !== id) });
  return goal;
}

/** Every goal of a language with how it stands now. */
export async function goalsView(lang: string, now = Date.now()): Promise<GoalProgress[]> {
  const goals = (await loadGoals()).filter((g) => g.lang === primary(lang));
  if (!goals.length) return [];
  const [log, history] = await Promise.all([loadTimeLog(), loadHistory()]);
  const byDay = minutesByDay(log, history.days, primary(lang));
  const out: GoalProgress[] = [];
  let entries: LibraryEntry[] | undefined;
  let created: number[] | undefined;
  for (const goal of goals) {
    if (goal.kind === 'minutes') out.push({ ...minutesProgress(goal, byDay, now), kind: 'minutes' });
    else if (goal.kind === 'cards') {
      created ??= (await cardsOf(goal.lang).catch(() => [])).map((c) => c.created);
      out.push({ ...cardsProgress(goal, created, now), kind: 'cards' });
    } else {
      entries ??= await libraryEntries(goal.lang);
      const entry = entries.find((e) => e.id === goal.source);
      out.push({ ...finishProgress(goal, entry?.progress ?? 0, entry?.pages ?? 1, now), kind: 'finish' });
    }
  }
  return out;
}

// ------------------------------------------------------------------ progress over time (DISC-10)

export interface SeriesOverTime {
  /** W64 (LISTEN-07). */
  pace?: Pace;
  series: string;
  title: string;
  kinds: SourceMeta['kind'][];
  /** The share known at the end of each of the last weeks, oldest first, and now. */
  weeks: { start: number; ratio: number; total: number }[];
  now: Coverage;
  /** W64 (LISTEN-02): for videos, the share probably caught by ear, 0–1. An estimate. */
  ear?: number;
}

export interface LibraryProgress {
  series: SeriesOverTime[];
  listenedMinutes: number;
  readMinutes: number;
  /** Books' pages (of about 250 words) and manga pages read. */
  pagesRead: number;
  mangaPages: number;
}

export async function libraryProgress(lang: string, weeks = 12, now = Date.now()): Promise<LibraryProgress> {
  const l = primary(lang);
  const [indexes, records, log, history, entries] = await Promise.all([allIndexes(l), recordsOf(l), loadTimeLog(), loadHistory(), libraryEntries(l)]);
  const recordOf = recordLookup(records);
  const earOf = (await earLookup(new Map([[l, records]])))?.(l);
  const ends: number[] = [];
  const thisWeek = weekStart(now);
  for (let i = weeks - 1; i >= 0; i--) ends.push(Math.min(now, weekStart(thisWeek - i * 7 * 86_400_000 + 86_400_000) + 7 * 86_400_000 - 1));
  const groups = new Map<string, SourceIndex[]>();
  for (const i of indexes) (groups.get(i.series) ?? groups.set(i.series, []).get(i.series)!).push(i);
  const series: SeriesOverTime[] = [];
  for (const [id, all] of groups) {
    const sources = seriesSources(all, id);
    const { counts, auto } = mergeCounts(sources);
    const over = coverageOver(counts, auto, recordOf, ends);
    const nowCov = coverageOf(counts, auto, recordOf);
    if (nowCov.total < 20) continue;
    const kinds = [...new Set(sources.map((s) => s.kind))];
    const ear = earOf && kinds.some((k) => k === 'episode' || k === 'subtitles') ? earShare(counts, auto, recordOf, earOf) : undefined;
    const pace = seriesPace(sources, indexes);
    series.push({ series: id, title: all[0]!.seriesTitle, kinds, ...(pace && { pace }), ...(ear !== undefined && { ear }), weeks: over.map((c, i) => ({ start: weekStart(ends[i]!), ratio: c.total ? c.known / c.total : 0, total: c.total })), now: nowCov });
  }
  series.sort((a, b) => Math.max(...(groups.get(b.series) ?? []).map((s) => s.at)) - Math.max(...(groups.get(a.series) ?? []).map((s) => s.at)));
  const byDay = minutesByDay(log, history.days, l);
  let readMinutes = 0;
  for (const totals of byDay.values()) readMinutes += (totals.read ?? 0) + (totals.manga ?? 0);
  return {
    series: series.slice(0, 12),
    listenedMinutes: Math.round(listeningMinutes(byDay)),
    readMinutes: Math.round(readMinutes),
    pagesRead: Math.round(entries.filter((e) => e.kind === 'book').reduce((n, e) => n + (e.pagesRead ?? 0), 0)),
    mangaPages: entries.filter((e) => e.kind === 'manga').reduce((n, e) => n + (e.pagesRead ?? 0), 0),
  };
}

// ------------------------------------------------------------------ watched again (DISC-11, W64)

/** Lines shown at most: the learner reads a few, not an episode. */
const MAX_AGAIN = 100;

/** The lines of a video all known now and not at the first watching, the words learned since marked. */
export async function againLines(lang: string, source: string, since: number): Promise<UnitView[]> {
  const index = await getIndex(source);
  if (!index || index.lang !== primary(lang)) return [];
  const recordOf = recordLookup(await recordsOf(index.lang));
  const units = understoodSince(index, recordOf, since).slice(0, MAX_AGAIN);
  const gained = new Set(Object.keys(index.places).filter((key) => recordOf(key)?.state === 'known' && stateAt(recordOf(key), since) !== 'known'));
  return unitViews(index.lang, units.map((unit) => ({ index, unit })), gained);
}

// ------------------------------------------------------------------ listening drills (LISTEN-03)

export interface DrillLine {
  /** `card:<card>:<scene>`, `line:<saved line>`, or `text:<source>:<unit>` for a line without sound (W64). */
  id: string;
  /** W64: `voice` is a line of the library whose sound is not kept: a computer voice reads it. */
  kind: 'card' | 'line' | 'voice';
  text: string;
  translation?: string;
  marks: [number, number][];
  /** The card's word, for a card's scene. */
  itemKey?: string;
  headword?: string;
  title: string;
  /** For a card scene: where its sound is (`sceneAudio`); for a saved line: its id (`mining:moment`). */
  sceneId?: string;
  lineId?: string;
  at: number;
  /** W64 (KNOW-27): the word often missed by ear this line is practised for, and the way back to the line. */
  focus?: string;
  open?: string;
}

/** Lines already heard whose sound is stored: cards' scenes with sound, and saved lines with their moment. */
export async function drillLines(lang: string, limit = 300): Promise<DrillLine[]> {
  const l = primary(lang);
  const out: DrillLine[] = [];
  for (const card of await cardsOf(l).catch(() => [])) {
    for (const scene of card.scenes) {
      if (!scene.hasAudio || !scene.sentence.trim()) continue;
      out.push({ id: `card:${card.id}:${scene.id}`, kind: 'card', text: scene.sentence, ...(scene.translation && { translation: scene.translation }), marks: scene.marks, ...(card.itemKey && { itemKey: card.itemKey }), headword: card.headword, title: scene.source.title, sceneId: scene.id, at: card.created });
    }
  }
  const [saved, moments] = await Promise.all([loadBookmarks(l).catch(() => []), momentsOf(l).catch(() => ({}) as Record<string, { audio?: boolean }>)]);
  for (const b of saved) {
    if (!moments[b.id]?.audio || !b.text.trim()) continue;
    out.push({ id: `line:${b.id}`, kind: 'line', text: b.text, marks: [], title: b.source.title, lineId: b.id, at: b.at });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}

// ------------------------------------------------------------------ words often missed by ear (KNOW-27, W64)

/**
 * Lines to practise for the words most often missed by ear: first lines whose sound is kept, then lines
 * of the library with the word, which a computer voice reads. A few per word, the words in turn.
 */
export async function missedLines(lang: string, limit = MISSED_LINES): Promise<DrillLine[]> {
  const l = primary(lang);
  const words = (await missedWords(l, 50)).map((w) => w.key);
  if (!words.length) return [];
  const wanted = new Set(words);
  const lines = new Map<string, DrillLine[]>(words.map((w) => [w, []]));
  const kept = await drillLines(l);
  const tokens = await analyzeLines(l, kept.map((k) => k.text)).catch(() => [] as Token[][]);
  kept.forEach((line, i) => {
    const keys = new Set((tokens[i] ?? []).map((t) => t.itemKey).filter((k): k is string => Boolean(k) && wanted.has(k!)));
    if (line.itemKey && wanted.has(line.itemKey)) keys.add(line.itemKey);
    for (const key of keys) lines.get(key)!.push(line);
  });
  const indexes = await allIndexes(l).catch(() => [] as SourceIndex[]);
  for (const key of words) {
    const list = lines.get(key)!;
    if (list.length >= LINES_PER_WORD) continue;
    for (const { index, unit } of placesToHear(indexes, key, LINES_PER_WORD)) {
      const u = index.units[unit]!;
      const open = openOf(index, u);
      list.push({ id: `text:${index.id}:${unit}`, kind: 'voice', text: u.text.replace(/\s*\n\s*/g, ' ').trim(), marks: [], title: index.title, at: index.at, ...(open && { open }) });
    }
  }
  return inTurn(words, (key) => lines.get(key)!, limit);
}
