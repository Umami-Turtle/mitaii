/**
 * W55: the library's background messages (`library:*`). Pages call them through `client.ts`.
 *
 * - `library:index` `{budgetMs?}` → `IndexStatus`: indexes what is new or changed; lists books a page must send.
 * - `library:indexBook` `{doc, units}` → boolean: a book's paragraphs, sent by a page.
 * - `library:entries` `{lang?}` → `LibraryEntry[]` (DISC-09, DISC-02).
 * - `library:hide` `{id, hidden}` → null: removes an entry from the library or brings it back (nothing else changes).
 * - `library:series` `{lang}` → `SeriesInfo[]`; `library:seriesWords` `{lang, series, limit?}` → `SeriesWords` (DISC-05).
 * - `library:mine` `{lang, items}` → `LibraryMineResult`; `library:unmine` `{made}` → number (one-click cards, one Undo).
 * - `library:search` `{lang, query}` → `SearchResult` (DISC-08).
 * - `library:wordUses` `{lang, key, url?, text?}` → `WordUses` (DICT-08, DICT-11, the word panel).
 * - `library:prime` `{lang, source?, lines?, title?}` → `Priming` (DISC-03).
 * - `library:time` `{lang?, days?}` → `TimeView`; `library:logTime` `{kind, lang, ms, source?}` → null;
 *   `library:addTime` `{entry}` → `ManualEntry`; `library:removeTime` `{id}` → the entry removed (DISC-13).
 * - `library:goals` `{lang}` → `GoalProgress[]`; `library:saveGoal` `{goal}`; `library:removeGoal` `{id}` (DISC-14).
 * - `library:progress` `{lang, weeks?}` → `LibraryProgress` (DISC-10).
 * - `library:againLines` `{lang, source, since}` → `UnitView[]`: lines understood since the first watching (DISC-11, W64).
 * - `library:missedLines` `{lang}` → `DrillLine[]` with the words most often missed by ear (KNOW-27, W64).
 * - `library:drillLines` `{lang}` → `DrillLine[]`; `library:drillResult` `{lang, caught, missed}` → null (LISTEN-03):
 *   words caught by ear get W54's `heard` event, words missed its `listenMiss` (as "Didn't catch that").
 * W73:
 * - `library:laterTab` `{tabId}` → `Plan`: the page in that tab, as the right-click menu saves it (`later-menu.ts`);
 * - `library:savePlan` `{plan, lines?, words?, rest?}` → `Plan`: a title on the learner's list, with its words when known;
 *   `library:dropPlan` `{id}` → what was removed, to put it back (DISC-06, DISC-07).
 * - `library:planned` `{lang, keys, except?}` → times each word comes up in what is still ahead (MINE-27).
 * - `library:bench` `{lang, voice}` → `BenchView`; `library:benchStart` `{lang, voice, fresh?}` → the questions;
 *   `library:benchDone` `{lang, set, ticks}` → `BenchResult` (DISC-12).
 * - `library:topics` `{lang}` → words typical of what the learner reads and watches (DISC-17).
 */
import type { KnowledgeEvent } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import { recordEvents } from '../db.ts';
import type { BulkMade } from '../mining/episode.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { setHidden } from './catalog.ts';
import type { Unit } from './corpus.ts';
import {
  addManual,
  drillLines,
  goalsView,
  indexBook,
  indexSome,
  libraryEntries,
  libraryProgress,
  logTime,
  mineFromLibrary,
  againLines,
  missedLines,
  primeFor,
  removeGoal,
  removeManual,
  saveGoal,
  searchLibrary,
  seriesList,
  seriesWords,
  timeView,
  undoLibraryMine,
  wordUses,
  dropPlan, // W73
  plannedWords,
  savePlan,
  topicWords,
  type MineItem,
  type PlanWords,
} from './service.ts';
import { benchView, finishBench, startBench } from './benchmark-service.ts'; // W73 (DISC-12)
import { saveForLater } from './later-menu.ts';
import { TIME_KINDS, type TimeKind } from './timelog.ts';

const str = (v: unknown, name: string, max = 2000): string => {
  if (typeof v !== 'string' || !v) throw new Error(`library: "${name}" is missing`);
  return v.slice(0, max);
};
const opt = (v: unknown, max = 2000) => (typeof v === 'string' && v ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const keys = (v: unknown) => (Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length < 400).slice(0, 400) : []);

/** Words heard in a drill: caught ones `heard`, missed ones `listenMiss` (W54's listening evidence). */
export async function drillResult(lang: string, caught: string[], missed: string[], at = Date.now()): Promise<null> {
  const missedSet = new Set(missed);
  const heard = caught.filter((k) => !missedSet.has(k));
  // An engine without the listening events (before W54's engine is built) records nothing; the drill still works.
  if (heard.length) await recordEvents(lang, heard, { type: 'heard', at } as KnowledgeEvent).catch(() => []);
  if (missed.length) await recordEvents(lang, [...missedSet], { type: 'listenMiss', at } as KnowledgeEvent).catch(() => []);
  return null;
}

function units(value: unknown): Unit[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((u): u is Unit => Boolean(u) && typeof u === 'object' && typeof (u as Unit).text === 'string' && Number.isFinite((u as Unit).at))
    .slice(0, 200_000)
    .map((u) => ({ at: u.at, text: u.text }));
}

function mineItems(value: unknown): MineItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((i): i is MineItem => Boolean(i) && typeof i === 'object' && typeof (i as MineItem).key === 'string' && typeof (i as MineItem).source === 'string' && Number.isInteger((i as MineItem).unit))
    .slice(0, 200);
}

function handle(m: ModuleMessage): Promise<unknown> | undefined {
  switch (m.type) {
    case 'library:index':
      return indexSome(Math.min(20_000, Math.max(500, num(m.budgetMs) ?? 6000)));
    case 'library:indexBook':
      return indexBook(str(m.doc, 'doc'), units(m.units));
    case 'library:entries':
      return libraryEntries(opt(m.lang, 16));
    case 'library:hide':
      return setHidden(str(m.id, 'id'), m.hidden !== false).then(() => null);
    case 'library:series':
      return seriesList(str(m.lang, 'lang', 16));
    case 'library:seriesWords':
      return seriesWords(str(m.lang, 'lang', 16), str(m.series, 'series'), Math.min(200, Math.max(1, num(m.limit) ?? 50)));
    case 'library:mine':
      return mineFromLibrary(str(m.lang, 'lang', 16), mineItems(m.items));
    case 'library:unmine':
      return undoLibraryMine(Array.isArray(m.made) ? (m.made as BulkMade[]).slice(0, 400) : []);
    case 'library:search':
      return searchLibrary(str(m.lang, 'lang', 16), typeof m.query === 'string' ? m.query : '');
    case 'library:wordUses':
      return wordUses(str(m.lang, 'lang', 16), str(m.key, 'key', 400), { url: opt(m.url), text: opt(m.text) });
    case 'library:laterTab':
      // The popup's page: opening the popup lets us read its address and lines once.
      return browser.tabs.get(Number(m.tabId)).then((tab) => saveForLater({}, tab));
    case 'library:savePlan':
      return savePlan(m.plan, { lines: Array.isArray(m.lines) ? (m.lines as PlanWords['lines']) : undefined, words: Array.isArray(m.words) ? (m.words as PlanWords['words']) : undefined, rest: num(m.rest) });
    case 'library:dropPlan':
      return dropPlan(str(m.id, 'id', 40));
    case 'library:planned':
      return plannedWords(str(m.lang, 'lang', 16), Array.isArray(m.keys) ? m.keys.filter((k): k is string => typeof k === 'string').slice(0, 10_000) : [], opt(m.except));
    case 'library:topics':
      return topicWords(str(m.lang, 'lang', 16));
    case 'library:bench':
      return benchView(str(m.lang, 'lang', 16), m.voice === true);
    case 'library:benchStart':
      return startBench(str(m.lang, 'lang', 16), m.voice === true, m.fresh === true);
    case 'library:benchDone':
      return finishBench(str(m.lang, 'lang', 16), num(m.set) ?? 0, Array.isArray(m.ticks) ? m.ticks.map((line) => (Array.isArray(line) ? line.filter((x): x is number => Number.isInteger(x)) : [])) : []);
    case 'library:prime':
      return primeFor(str(m.lang, 'lang', 16), { source: opt(m.source), lines: Array.isArray(m.lines) ? m.lines.filter((l): l is string => typeof l === 'string') : undefined, title: opt(m.title, 300) });
    case 'library:time':
      return timeView(opt(m.lang, 16), Math.min(366, Math.max(7, num(m.days) ?? 28)));
    case 'library:logTime': {
      const kind = TIME_KINDS.includes(m.kind as TimeKind) ? (m.kind as TimeKind) : undefined;
      if (!kind) throw new Error('library: "kind" is not a kind of time');
      return logTime(kind, str(m.lang, 'lang', 16), num(m.ms) ?? 0, opt(m.source, 200)).then(() => null);
    }
    case 'library:addTime':
      return addManual(m.entry);
    case 'library:removeTime':
      return removeManual(str(m.id, 'id', 64));
    case 'library:goals':
      return goalsView(str(m.lang, 'lang', 16));
    case 'library:saveGoal':
      return saveGoal(m.goal);
    case 'library:removeGoal':
      return removeGoal(str(m.id, 'id', 64));
    case 'library:progress':
      return libraryProgress(str(m.lang, 'lang', 16), Math.min(52, Math.max(4, num(m.weeks) ?? 12)));
    case 'library:drillLines':
      return drillLines(str(m.lang, 'lang', 16));
    case 'library:againLines':
      return againLines(str(m.lang, 'lang', 16), str(m.source, 'source'), Number(m.since) || 0);
    case 'library:missedLines':
      return missedLines(str(m.lang, 'lang', 16));
    case 'library:drillResult':
      return drillResult(str(m.lang, 'lang', 16), keys(m.caught), keys(m.missed));
  }
  return undefined;
}

export const libraryHandler: ModuleHandler = (message) => (message.type.startsWith('library:') ? handle(message) : undefined);
