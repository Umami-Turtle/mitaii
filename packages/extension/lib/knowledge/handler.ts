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
 */
import { browser } from 'wxt/browser';
import { explainState, explainStateAt, linesComprehension, type AutoIgnore, type Comprehension, type Explanation, type KnowledgeEvent, type KnowledgeRecord } from '@mitaii/engine';
import { knowledgeFor, recordEvents } from '../db.ts';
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
]);

export const knowledgeHandler: ModuleHandler = (message: ModuleMessage) => (MESSAGES.has(message?.type) ? handle(message) : undefined);
