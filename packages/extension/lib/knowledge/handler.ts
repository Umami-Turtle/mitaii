/**
 * Background messages of the knowledge module (`knowledge:*`), listed in `lib/modules/index.ts`.
 * Pages call them through `messages.ts`.
 *
 * - `knowledge:explain` `{lang, key, autoIgnore?}` → `Explanation`: why the word is in its state
 *   (KNOW-14); `undoOf` is set when the change was automatic and can be taken back.
 * - `knowledge:undo` `{lang, key, of}` → `{record, explanation}`: takes back the automatic change
 *   made at `of` (an explanation's `undoOf`). Recorded as an `undo` event, so it replays.
 * - `knowledge:comprehension` `{lang, lines}` → `Comprehension`: share of known words in the
 *   lines, leaving out ignored words, names, numbers, interjections and junk (KNOW-18).
 * - `knowledge:rebuild` `{lang?, dryRun?}` → `RebuildResult`: every record rebuilt from the log.
 *
 * W35 (KNOW-09/10/11/22, DISC-04/10), see progress.ts and history.ts:
 * - `knowledge:fading` `{lang, keys}` → `string[]`: of these words, those taken as known that are fading.
 * - `knowledge:sweep` `{lang, limit?}` → `Sweep`: the weekly known-word sweep's words.
 * - `knowledge:sweepCount` `{lang}` → `{total, due, lastAt?}`.
 * - `knowledge:sweepAnswer` `{lang, key, known}` → the word's new record, or null when it changed meanwhile.
 * - `knowledge:sweepDone` → null: the learner went through the sweep to the end.
 * - `knowledge:watch` `{summary}` → null: a video session's summary, saved (from the overlay).
 * - `knowledge:progress` `{lang}` → `Progress`: words known and time watched by week, recent sessions.
 * - `knowledge:openProgress` `{session?}` → null: opens the progress page (at a session's summary).
 * - Test builds only: `knowledge:testClock` `{offsetMs}` moves the module's clock, and
 *   `knowledge:testEvents` `{lang, key, events}` records events with times in the past.
 *
 * W54 (knowing words, wave 11), see compact.ts, listening.ts, inference.ts, family.ts and due.ts:
 * - `knowledge:compact` `{lang?, before?}` → `CompactionResult`: folds old exposures now (KNOW-26);
 *   `knowledge:compaction` → the last result, or null.
 * - `knowledge:history` `{lang, key, limit?}` → the item's logged events, newest first.
 * - `knowledge:heard` `{lang, keys}` → count: a line heard before its text was shown (KNOW-19).
 * - `knowledge:channels` `{lang, key}` → `EarChannels | null`: read and by ear (KNOW-19).
 * - `knowledge:missedByEar` `{lang, limit?}` → `MissedWord[]` (KNOW-27, for the progress page).
 * - `knowledge:titleScores` `{lang, lines}` → `TitleScores`: reading and listening (LISTEN-02).
 * - `knowledge:inferences` `{lang?, limit?}` → `Inference[]`; `knowledge:withdrawInference`
 *   `{id?, lang?}` → words taken back (KNOW-08; all when no id).
 * - `knowledge:family` `{lang, key, parts?}` → `FamilyHint` (KNOW-20).
 * - `knowledge:due` `{lang, keys}` → the keys whose card is due today (SRS-15).
 * - `knowledge:gotIt` `{lang, keys}` → `WildAnswer & {key}`, null (no due word) or `{off: true}`: the
 *   got-it key on a due word (SRS-16).
 * W73 (KNOW-17), all → `GrammarRecords`: `knowledge:grammar` `{lang}`; `knowledge:grammarMet`
 *   `{lang, ids, line, title}`: a watched line had these patterns; `knowledge:grammarMark` `{lang, id, known}`.
 */
import { browser } from 'wxt/browser';
import { explainState, explainStateAt, linesComprehension, type AutoIgnore, type Comprehension, type Explanation, type KnowledgeEvent, type KnowledgeRecord } from '@mitaii/engine';
import { done, knowledgeFor, main, recordEvents } from '../db.ts';
import { lastCompaction, runCompaction } from './compact.ts'; // W54 (KNOW-26)
import { dueKeysIn, wildAnswer } from './due.ts'; // W54 (SRS-15, SRS-16)
import { familyHint } from './family.ts'; // W54 (KNOW-20)
import { loadGrammar, markGrammar, meetGrammar } from './grammar/store.ts'; // W73 (KNOW-17)
import { loadKnowingSettings } from './settings.ts'; // W54
import { recentInferences, withdrawInferences } from './inference.ts'; // W54 (KNOW-08)
import { channelsOf, missedWords, recordHeard, titleScoresOf } from './listening.ts'; // W54 (KNOW-19, KNOW-27, LISTEN-02)
import { rebuildKnowledge, type RebuildResult } from '../knowledge-rebuild.ts';
import { analyzeLines, engineReady } from '../languages.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { withSeedExplanation } from '../onboarding/seed.ts';
import { now, setClockOffset } from './clock.ts';
import { cleanSummary, saveSummary } from './history.ts';
import { answerSweep, fadingKeys, finishSweep, progressOf, sweepCount, sweepFor } from './progress.ts';
import { KNOWLEDGE_RULES } from './rules.ts';

const TEST_BUILD = Boolean(import.meta.env.WXT_E2E_HOSTS);

const AUTO_IGNORE: readonly AutoIgnore[] = ['name', 'number', 'interjection', 'junk'];

function str(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value) throw new Error(`knowledge: "${field}" must be a non-empty string`);
  return value;
}

function strings(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) throw new Error(`knowledge: "${field}" must be a list of strings`);
  return value as string[];
}

/** W54: an item's logged events, newest first (to inspect what changed it, KNOW-08 and KNOW-14). */
async function itemHistory(lang: string, key: string, limit: number): Promise<KnowledgeEvent[]> {
  const db = await main();
  const tx = db.transaction('events');
  const req = tx.objectStore('events').index('item').getAll([lang, key]);
  await done(tx);
  return (req.result as KnowledgeEvent[]).sort((a, b) => b.at - a.at).slice(0, Math.max(1, Math.min(1000, limit)));
}

function time(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`knowledge: "${field}" must be a time in milliseconds`);
  return value;
}

export async function explain(lang: string, key: string, autoIgnore?: AutoIgnore): Promise<Explanation> {
  const [records] = await Promise.all([knowledgeFor(lang, [key]), engineReady()]);
  // W35 (KNOW-22): explained at this moment, so a word not met for months says it may be fading.
  const explanation = explainStateAt(records.get(key), autoIgnore, now(), KNOWLEDGE_RULES);
  // W8 (KNOW-24): a word seeded from the vocabulary check says so. The engine now says the same
  // (an exposure-based assumption has its own cause, `seenOften`), and its text keeps the fading note.
  return explanation.fading ? explanation : withSeedExplanation(lang, key, records.get(key), explanation);
}

export async function undo(lang: string, key: string, of: number): Promise<{ record: KnowledgeRecord; explanation: Explanation }> {
  const [record] = await recordEvents(lang, [key], { type: 'undo', at: Date.now(), of });
  return { record: record!, explanation: explainState(record) };
}

export async function comprehensionOfLines(lang: string, lines: string[]): Promise<Comprehension> {
  const tokens = await analyzeLines(lang, lines);
  const keys = new Set<string>();
  for (const t of tokens.flat()) if (t.isWord && t.itemKey) keys.add(t.itemKey);
  return linesComprehension(tokens, await knowledgeFor(lang, [...keys]));
}

async function handle(message: ModuleMessage): Promise<unknown> {
  switch (message.type) {
    case 'knowledge:explain': {
      const auto = AUTO_IGNORE.find((a) => a === message.autoIgnore);
      return explain(str(message.lang, 'lang'), str(message.key, 'key'), auto);
    }
    case 'knowledge:undo':
      return undo(str(message.lang, 'lang'), str(message.key, 'key'), time(message.of, 'of'));
    case 'knowledge:comprehension': {
      const lines = message.lines;
      if (!Array.isArray(lines) || !lines.every((l) => typeof l === 'string')) throw new Error('knowledge: "lines" must be a list of strings');
      return comprehensionOfLines(str(message.lang, 'lang'), lines as string[]);
    }
    case 'knowledge:rebuild':
      return rebuildKnowledge({
        lang: typeof message.lang === 'string' ? message.lang : undefined,
        dryRun: message.dryRun === true,
      }) satisfies Promise<RebuildResult>;
    // W35
    case 'knowledge:fading': {
      const keys = message.keys;
      if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) throw new Error('knowledge: "keys" must be a list of strings');
      return fadingKeys(str(message.lang, 'lang'), keys as string[]);
    }
    case 'knowledge:sweep':
      return sweepFor(str(message.lang, 'lang'), typeof message.limit === 'number' ? message.limit : undefined);
    case 'knowledge:sweepCount':
      return sweepCount(str(message.lang, 'lang'));
    case 'knowledge:sweepAnswer':
      return (await answerSweep(str(message.lang, 'lang'), str(message.key, 'key'), message.known === true)) ?? null;
    case 'knowledge:sweepDone':
      await finishSweep();
      return null;
    case 'knowledge:watch': {
      const summary = cleanSummary(message.summary);
      if (!summary) throw new Error('knowledge: "summary" is not a watch summary');
      await saveSummary(summary);
      return null;
    }
    case 'knowledge:progress':
      return progressOf(str(message.lang, 'lang'));
    case 'knowledge:openProgress': {
      const session = typeof message.session === 'string' ? `#session-${encodeURIComponent(message.session)}` : '';
      await browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)(`/progress.html${session}`) });
      return null;
    }
    case 'knowledge:testClock':
      if (!TEST_BUILD) throw new Error(`knowledge: unknown message ${message.type}`);
      setClockOffset(time(message.offsetMs, 'offsetMs'));
      return null;
    case 'knowledge:testEvents': {
      if (!TEST_BUILD || !Array.isArray(message.events)) throw new Error(`knowledge: unknown message ${message.type}`);
      const lang = str(message.lang, 'lang');
      const key = str(message.key, 'key');
      let record: KnowledgeRecord | undefined;
      for (const event of message.events as KnowledgeEvent[]) [record] = await recordEvents(lang, [key], event);
      return record ?? null;
    }
    // W54
    case 'knowledge:compact':
      return runCompaction({ lang: typeof message.lang === 'string' ? message.lang : undefined, before: typeof message.before === 'number' ? message.before : undefined });
    case 'knowledge:compaction':
      return lastCompaction();
    case 'knowledge:history':
      return itemHistory(str(message.lang, 'lang'), str(message.key, 'key'), typeof message.limit === 'number' ? message.limit : 100);
    case 'knowledge:heard':
      return recordHeard(str(message.lang, 'lang'), strings(message.keys, 'keys'));
    case 'knowledge:channels':
      return channelsOf(str(message.lang, 'lang'), str(message.key, 'key'));
    case 'knowledge:missedByEar':
      return missedWords(str(message.lang, 'lang'), typeof message.limit === 'number' ? message.limit : 50);
    case 'knowledge:titleScores':
      return titleScoresOf(str(message.lang, 'lang'), strings(message.lines, 'lines'));
    case 'knowledge:inferences':
      return recentInferences(typeof message.lang === 'string' ? message.lang : undefined, typeof message.limit === 'number' ? message.limit : 50);
    case 'knowledge:withdrawInference':
      return withdrawInferences(typeof message.id === 'string' ? message.id : undefined, typeof message.lang === 'string' ? message.lang : undefined);
    case 'knowledge:family': {
      const parts = Array.isArray(message.parts) ? (message.parts as unknown[]).filter((p): p is { key: string; lemma: string } => Boolean(p && typeof (p as { key?: unknown }).key === 'string' && typeof (p as { lemma?: unknown }).lemma === 'string')) : [];
      return familyHint(str(message.lang, 'lang'), str(message.key, 'key'), parts);
    }
    case 'knowledge:due':
      return dueKeysIn(str(message.lang, 'lang'), strings(message.keys, 'keys'));
    // W73 (KNOW-17): grammar patterns met and marked, see grammar/store.ts.
    case 'knowledge:grammarMet':
      return meetGrammar(str(message.lang, 'lang'), strings(message.ids, 'ids').slice(0, 30), typeof message.line === 'string' ? message.line : '', typeof message.title === 'string' ? message.title : '');
    case 'knowledge:grammarMark':
      return markGrammar(str(message.lang, 'lang'), str(message.id, 'id'), message.known === true);
    case 'knowledge:grammar':
      return loadGrammar(str(message.lang, 'lang'));
    case 'knowledge:gotIt': {
      // The first due word of those on screen; `{off: true}` when the setting is off.
      const lang = str(message.lang, 'lang');
      if (!(await loadKnowingSettings()).wildReview) return { off: true };
      for (const key of await dueKeysIn(lang, strings(message.keys, 'keys'))) {
        const answered = await wildAnswer(lang, key, true);
        if (answered) return { ...answered, key };
      }
      return null;
    }
    default:
      throw new Error(`knowledge: unknown message ${message.type}`);
  }
}

const MESSAGES = new Set([
  'knowledge:explain',
  'knowledge:undo',
  'knowledge:comprehension',
  'knowledge:rebuild',
  // W35
  'knowledge:fading',
  'knowledge:sweep',
  'knowledge:sweepCount',
  'knowledge:sweepAnswer',
  'knowledge:sweepDone',
  'knowledge:watch',
  'knowledge:progress',
  'knowledge:openProgress',
  'knowledge:testClock',
  'knowledge:testEvents',
  // W54
  'knowledge:compact',
  'knowledge:compaction',
  'knowledge:history',
  'knowledge:heard',
  'knowledge:channels',
  'knowledge:missedByEar',
  'knowledge:titleScores',
  'knowledge:inferences',
  'knowledge:withdrawInference',
  'knowledge:family',
  'knowledge:due',
  'knowledge:gotIt',
  // W73
  'knowledge:grammar',
  'knowledge:grammarMet',
  'knowledge:grammarMark',
]);

export const knowledgeHandler: ModuleHandler = (message: ModuleMessage) => (MESSAGES.has(message?.type) ? handle(message) : undefined);
