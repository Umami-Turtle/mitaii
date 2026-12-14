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
 */
import { explainState, linesComprehension, type AutoIgnore, type Comprehension, type Explanation, type KnowledgeRecord } from '@mitaii/engine';
import { knowledgeFor, recordEvents } from '../db.ts';
import { rebuildKnowledge, type RebuildResult } from '../knowledge-rebuild.ts';
import { analyzeLines, engineReady } from '../languages.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { withSeedExplanation } from '../onboarding/seed.ts';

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
  // W8 (KNOW-24): a word seeded from the vocabulary check says so.
  return withSeedExplanation(lang, key, records.get(key), explainState(records.get(key), autoIgnore));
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
    default:
      throw new Error(`knowledge: unknown message ${message.type}`);
  }
}

const MESSAGES = new Set(['knowledge:explain', 'knowledge:undo', 'knowledge:comprehension', 'knowledge:rebuild']);

export const knowledgeHandler: ModuleHandler = (message: ModuleMessage) => (MESSAGES.has(message?.type) ? handle(message) : undefined);
