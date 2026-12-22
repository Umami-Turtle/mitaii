/**
 * W65 (DICT-33): the lookup history taken along: as a table (CSV), in backups, and as word cards made
 * from several lookups at once.
 */
import type { MineRequest } from '../cards.ts';
import { toCsv } from '../portability/csv.ts';
import { cleanLookup, listLookups, replaceLookups, wordRanges, type LookupRecord } from './history.ts';
import type { DictionarySearchHit } from './search.ts';

/** The columns of the table, in the learner's language. */
export type LookupColumns = readonly [word: string, form: string, reading: string, sentence: string, title: string, address: string, moment: string, language: string, date: string];

/** The lookups as a table, one row each. `moment` is the time in the video, as seconds a reader can sort by. */
export function lookupsCsv(records: readonly LookupRecord[], columns: LookupColumns): string {
  return toCsv([
    [...columns],
    ...records.map((r) => [r.word, r.text ?? '', r.reading ?? '', r.sentence, r.title, r.url, r.startMs === undefined ? '' : String(Math.round(r.startMs / 1000)), r.lang, new Date(r.at).toISOString()]),
  ]);
}

// ------------------------------------------------------------------ backups

export const LOOKUPS_PART = 'lookups';

/** Every lookup without its number in this browser's database; nothing when there are none. */
export async function dumpLookups(): Promise<LookupRecord[] | undefined> {
  const all = await listLookups();
  return all.length ? all.map(({ id: _id, ...rest }) => rest) : undefined;
}

/** Puts a backup's lookups in the place of the ones here. Returns how many came back. */
export async function restoreLookups(data: unknown): Promise<number> {
  if (!Array.isArray(data)) return 0;
  const records = data.flatMap((row: unknown) => {
    const at = (row as { at?: unknown } | null)?.at;
    const clean = typeof at === 'number' && Number.isFinite(at) ? cleanLookup(row, at) : undefined;
    return clean ? [clean] : [];
  });
  return replaceLookups(records);
}

// ------------------------------------------------------------------ cards

/** The dictionary's word a lookup was about: the same word, with the same reading when it had one. */
export function hitFor(record: Pick<LookupRecord, 'word' | 'reading' | 'key'>, hits: readonly DictionarySearchHit[]): DictionarySearchHit | undefined {
  const same = hits.filter((h) => h.entry.headword === record.word);
  return (record.key && same.find((h) => h.itemKey === record.key)) || (record.reading && same.find((h) => h.entry.reading === record.reading)) || same[0];
}

/** A word card for a lookup: the sentence it was looked up in, and where that was. */
export function lookupCard(record: LookupRecord, hit?: DictionarySearchHit): MineRequest {
  const entry = hit?.entry;
  return {
    lang: record.lang,
    kind: 'word',
    ...((record.key ?? hit?.itemKey) && { itemKey: record.key ?? hit!.itemKey }),
    headword: record.word,
    reading: record.reading ?? entry?.reading,
    pos: entry?.pos[0],
    gloss: entry?.senses[0]?.glosses.slice(0, 3).join('; '),
    entryId: hit?.id,
    scene: {
      sentence: record.sentence,
      marks: wordRanges(record),
      source: { site: record.site ?? 'web', id: record.url || `lookup:${record.lang}`, title: record.title, url: record.url, startMs: record.startMs ?? 0, endMs: record.startMs ?? 0 },
    },
  };
}

/** One lookup per word: the newest one that has a sentence, else the newest. */
export function onePerWord(records: readonly LookupRecord[]): LookupRecord[] {
  const out = new Map<string, LookupRecord>();
  for (const r of [...records].sort((a, b) => b.at - a.at)) {
    const id = `${r.lang}|${r.key ?? `${r.word}|${r.reading ?? ''}`}`;
    const kept = out.get(id);
    if (!kept || (!kept.sentence && r.sentence)) out.set(id, r);
  }
  return [...out.values()];
}

export interface LookupCardsDeps {
  /** The dictionary's hits for a word. */
  search(lang: string, word: string): Promise<readonly DictionarySearchHit[]>;
  mine(card: MineRequest): Promise<{ outcome: string; undo?: unknown }>;
}

export interface LookupCards {
  made: number;
  /** Words that had a card with this sentence already. */
  there: number;
  undo: unknown[];
}

/** Makes a card for each word chosen. A word that is in no dictionary still gets one, without a meaning. */
export async function lookupsToCards(records: readonly LookupRecord[], deps: LookupCardsDeps): Promise<LookupCards> {
  const out: LookupCards = { made: 0, there: 0, undo: [] };
  for (const record of onePerWord(records)) {
    const hits = await deps.search(record.lang, record.word).catch(() => []);
    const result = await deps.mine(lookupCard(record, hitFor(record, hits)));
    if (result.outcome === 'duplicate') out.there++;
    else out.made++;
    if (result.outcome !== 'duplicate' && result.undo) out.undo.push(result.undo);
  }
  return out;
}
