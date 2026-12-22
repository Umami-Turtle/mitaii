/**
 * W55: the library's messages as functions, for pages (and the word panel, which only uses `wordUses`).
 * Framework-free and without the engine.
 */
import type { BulkMade } from '../mining/episode.ts';
import { callModule } from '../modules/types.ts';
import type { LibraryEntry } from './catalog.ts';
import type { Unit } from './corpus.ts';
import type { Goal, GoalProgress } from './goals.ts';
import type { DrillLine, IndexStatus, LibraryMineResult, LibraryProgress, MineItem, PlanWords, Priming, SearchResult, SeriesInfo, SeriesWords, TimeView, UnitView, WordUses } from './service.ts';
import type { ManualEntry, TimeKind } from './timelog.ts';
import type { Plan } from './plans.ts';
import type { BenchQuestion, BenchResult, BenchView } from './benchmark.ts';

export const library = {
  index: (budgetMs?: number) => callModule<IndexStatus>({ type: 'library:index', budgetMs }),
  indexBook: (doc: string, units: Unit[]) => callModule<boolean>({ type: 'library:indexBook', doc, units }),
  entries: (lang?: string) => callModule<LibraryEntry[]>({ type: 'library:entries', lang }),
  hide: (id: string, hidden: boolean) => callModule<null>({ type: 'library:hide', id, hidden }),
  series: (lang: string) => callModule<SeriesInfo[]>({ type: 'library:series', lang }),
  seriesWords: (lang: string, series: string, limit?: number) => callModule<SeriesWords | undefined>({ type: 'library:seriesWords', lang, series, limit }),
  mine: (lang: string, items: MineItem[]) => callModule<LibraryMineResult>({ type: 'library:mine', lang, items }),
  unmine: (made: BulkMade[]) => callModule<number>({ type: 'library:unmine', made }),
  search: (lang: string, query: string) => callModule<SearchResult>({ type: 'library:search', lang, query }),
  wordUses: (lang: string, key: string, context: { url?: string; text?: string } = {}) => callModule<WordUses>({ type: 'library:wordUses', lang, key, ...context }),
  prime: (lang: string, input: { source?: string; lines?: string[]; title?: string }) => callModule<Priming | undefined>({ type: 'library:prime', lang, ...input }),
  time: (lang?: string, days?: number) => callModule<TimeView>({ type: 'library:time', lang, days }),
  logTime: (kind: TimeKind, lang: string, ms: number, source?: string) => callModule<null>({ type: 'library:logTime', kind, lang, ms, source }),
  addTime: (entry: Omit<ManualEntry, 'id' | 'added'> & { id?: string; added?: number }) => callModule<ManualEntry | undefined>({ type: 'library:addTime', entry }),
  removeTime: (id: string) => callModule<ManualEntry | undefined>({ type: 'library:removeTime', id }),
  goals: (lang: string) => callModule<GoalProgress[]>({ type: 'library:goals', lang }),
  saveGoal: (goal: Partial<Goal> & { kind: Goal['kind']; lang: string }) => callModule<Goal | undefined>({ type: 'library:saveGoal', goal }),
  removeGoal: (id: string) => callModule<Goal | undefined>({ type: 'library:removeGoal', id }),
  progress: (lang: string, weeks?: number) => callModule<LibraryProgress>({ type: 'library:progress', lang, weeks }),
  drillLines: (lang: string) => callModule<DrillLine[]>({ type: 'library:drillLines', lang }),
  /** W64 (DISC-11): lines understood since the first watching. */
  againLines: (lang: string, source: string, since: number) => callModule<UnitView[]>({ type: 'library:againLines', lang, source, since }),
  /** W64 (KNOW-27): lines with the words most often missed by ear. */
  missedLines: (lang: string) => callModule<DrillLine[]>({ type: 'library:missedLines', lang }),
  /** W73 (DISC-06): the learner's list. */
  laterTab: (tabId: number) => callModule<Plan | undefined>({ type: 'library:laterTab', tabId }),
  savePlan: (plan: Pick<Plan, 'lang' | 'title'> & Partial<Plan>, words: PlanWords = {}) => callModule<Plan | undefined>({ type: 'library:savePlan', plan, ...words }),
  dropPlan: (id: string) => callModule<{ plan: Plan; words?: PlanWords } | undefined>({ type: 'library:dropPlan', id }),
  /** W73 (MINE-27). */
  planned: (lang: string, keys: string[], except?: string) => callModule<Record<string, number>>({ type: 'library:planned', lang, keys, except }),
  /** W73 (DISC-12): the monthly listening check; `voice` says whether a computer voice can read lines here. */
  bench: (lang: string, voice: boolean) => callModule<BenchView>({ type: 'library:bench', lang, voice }),
  benchStart: (lang: string, voice: boolean, fresh = false) => callModule<{ set: number; questions: BenchQuestion[] } | null>({ type: 'library:benchStart', lang, voice, fresh }),
  benchDone: (lang: string, set: number, ticks: number[][]) => callModule<BenchResult | null>({ type: 'library:benchDone', lang, set, ticks }),
  /** W73 (DISC-17). */
  topics: (lang: string) => callModule<Record<string, number>>({ type: 'library:topics', lang }),
  drillResult: (lang: string, caught: string[], missed: string[]) => callModule<null>({ type: 'library:drillResult', lang, caught, missed }),
};
