/**
 * W73 (KNOW-17): what the learner has met of each grammar pattern and which ones they know. Kept apart from
 * the words (`grammarItems` in `storage.local`, in backups with the knowing settings): a pattern never counts
 * as a known word. Only the learner says a pattern is known; being met often changes nothing by itself.
 * Written by the background, one change at a time.
 */
import { browser } from 'wxt/browser';
import { GRAMMAR } from './patterns.ts';

export const GRAMMAR_KEY = 'grammarItems';

export interface GrammarRecord {
  /** Lines it was met in. */
  met: number;
  /** When it was last met. */
  last?: number;
  /** The learner knows it, since then. */
  known?: number;
  /** The last line it was met in. */
  line?: { text: string; title: string };
}

export type GrammarRecords = Record<string, GrammarRecord>;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Only patterns there are, with sound values. */
export function cleanGrammar(value: unknown): Record<string, GrammarRecords> {
  if (!value || typeof value !== 'object') return {};
  const all = value as Record<string, Record<string, Partial<GrammarRecord>>>;
  return Object.fromEntries(
    Object.entries(GRAMMAR).flatMap(([lang, items]) => {
      const records = items.flatMap(({ id }) => {
        const r = all[lang]?.[id];
        if (!r || typeof r !== 'object') return [];
        const line = text(r.line?.text, 300);
        return [[id, { met: Number.isFinite(r.met) ? Math.max(0, Math.round(r.met!)) : 0, ...(Number.isFinite(r.last) && { last: r.last }), ...(Number.isFinite(r.known) && { known: r.known }), ...(line && { line: { text: line, title: text(r.line?.title, 200) } }) }] as const];
      });
      return records.length ? [[lang, Object.fromEntries(records)]] : [];
    }),
  );
}

export async function loadGrammar(lang: string): Promise<GrammarRecords> {
  return cleanGrammar((await browser.storage.local.get(GRAMMAR_KEY))[GRAMMAR_KEY])[lang] ?? {};
}

let queue: Promise<unknown> = Promise.resolve();
function change(lang: string, edit: (records: GrammarRecords) => void): Promise<GrammarRecords> {
  const run = queue.then(async () => {
    const all = cleanGrammar((await browser.storage.local.get(GRAMMAR_KEY))[GRAMMAR_KEY]);
    const records = all[lang] ?? {};
    edit(records);
    await browser.storage.local.set({ [GRAMMAR_KEY]: cleanGrammar({ ...all, [lang]: records }) });
    return records;
  });
  queue = run.catch(() => {});
  return run;
}

/** A line shown while watching had these patterns. */
export function meetGrammar(lang: string, ids: readonly string[], line: string, title: string, at = Date.now()): Promise<GrammarRecords> {
  return change(lang, (records) => {
    for (const id of new Set(ids)) records[id] = { ...records[id], met: (records[id]?.met ?? 0) + 1, last: at, line: { text: line, title } };
  });
}

export function markGrammar(lang: string, id: string, known: boolean, at = Date.now()): Promise<GrammarRecords> {
  return change(lang, (records) => {
    const { known: _known, ...rest } = records[id] ?? { met: 0 };
    records[id] = known ? { ...rest, known: at } : rest;
  });
}
