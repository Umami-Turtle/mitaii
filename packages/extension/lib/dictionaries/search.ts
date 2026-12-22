/**
 * W45 (DICT-18): the dictionary page's search, run in the background (`dict:search`). The language pack is
 * searched by the engine (forms, readings, romaji, pinyin, wildcards, meanings: crates/mitaii-core/src/search.rs);
 * imported dictionaries by their headword and reading indexes in IndexedDB (whole words, starts of words, and
 * patterns that begin with a letter) and by their own search index (word-index.ts: meanings, and patterns that
 * begin with a wildcard). Each hit comes with its entry and the learner's state.
 */
import type { Entry, KnowledgeState, SearchHit } from '@mitaii/engine/view';
import { orderFor, type DictionarySettings } from './settings.ts';
import { listDictionaries, openStore, termRows, wordIndexRecord } from './store.ts';
import { PACK_ID, type DictionaryInfo, type TermGroup, type TermRow } from './types.ts';
import { plainness, WordIndex } from './word-index.ts';
import { toHiragana } from './yomitan.ts';

export interface DictionarySearchHit extends SearchHit {
  entry: Entry;
  state: KnowledgeState;
}

/** What an imported dictionary has for a search: headwords grouped as the word panel groups them. */
export interface ImportedSearchHit {
  id: string;
  title: string;
  terms: TermGroup[];
  /** Words found by their meaning (W65). */
  meanings?: TermGroup[];
}

export interface DictionarySearch {
  query: string;
  /** The language has no pack (yet): only imported dictionaries were searched. */
  noPack?: boolean;
  hits: DictionarySearchHit[];
  total: number;
  wildcard: boolean;
  /** The language meanings were searched in. */
  meaningsLang?: string;
  imported: ImportedSearchHit[];
  /** Time the search took in the background, in milliseconds. */
  ms: number;
}

/** Headwords listed per imported dictionary. */
const MAX_IMPORTED = 12;
/** Rows read per written form and index. */
const ROWS_PER_FORM = 200;

const WILD = /[*?＊？]/;

/** A `*`/`?` pattern as a regular expression over whole text. */
export function patternRegExp(pattern: string): RegExp {
  const body = [...pattern.replace(/＊/g, '*').replace(/？/g, '?')].map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');
  return new RegExp(`^${body}$`, 'su');
}

/** Written forms worth trying in imported dictionaries: as typed, lower case, and kana as hiragana (Yomitan readings). */
export function importedForms(lang: string, query: string, extra: string[] = []): string[] {
  const q = query.trim();
  const out = [q, q.toLowerCase(), ...extra];
  if (lang === 'ja') out.push(toHiragana(q));
  if (lang === 'de' && q) out.push(q.charAt(0).toUpperCase() + q.slice(1).toLowerCase());
  return [...new Set(out.filter(Boolean))];
}

/** Term rows of `dicts` whose headword or reading starts with `prefix`, at most `limit` per index. */
async function rowsStartingWith(prefix: string, dicts: Set<string>, limit: number): Promise<TermRow[]> {
  const db = await openStore();
  const tx = db.transaction('terms');
  const store = tx.objectStore('terms');
  const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
  const read = (index: string) =>
    new Promise<TermRow[]>((resolve, reject) => {
      const req = store.index(index).getAll(range, limit) as IDBRequest<TermRow[]>;
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const [byTerm, byReading] = await Promise.all([read('term'), read('reading')]);
  return [...byTerm, ...byReading].filter((r) => dicts.has(r.dict));
}

/** The indexes read last (W65): a search is typed letter by letter, and the next one needs the same. */
const INDEX_KEPT_MS = 120_000;
const indexes = new Map<string, { index: Promise<WordIndex>; forget: ReturnType<typeof setTimeout> }>();

function wordIndex(info: DictionaryInfo): Promise<WordIndex> {
  const kept = indexes.get(info.id);
  clearTimeout(kept?.forget);
  const index = kept?.index ?? wordIndexRecord(info).then((record) => new WordIndex(record));
  indexes.set(info.id, { index, forget: setTimeout(() => indexes.delete(info.id), INDEX_KEPT_MS) });
  index.catch(() => indexes.delete(info.id));
  return index;
}

/** For tests, and when a dictionary is removed. */
export function forgetIndexes(): void {
  for (const kept of indexes.values()) clearTimeout(kept.forget);
  indexes.clear();
}

/** The indexes of a language's imported dictionaries made or read ahead (`dict:prepare`). */
export async function prepareImported(lang: string, settings: Pick<DictionarySettings, 'order' | 'disabled'>): Promise<void> {
  const dictionaries = await listDictionaries().catch(() => []);
  const ids = orderFor(lang, dictionaries, settings).filter((id) => id !== PACK_ID && !settings.disabled.includes(id));
  for (const id of ids) {
    const info = dictionaries.find((d) => d.id === id);
    if (info?.counts.terms) await wordIndex(info).catch(() => undefined);
  }
}

/** Rows found by meaning, looked at one by one before they are ordered. */
const MEANINGS_READ = 160;

/**
 * Imported dictionaries' headwords for a query: the forms as typed first, then forms starting with them, then
 * (W65, DICT-18) words whose meanings have it. A pattern is read from the database's index by the letters
 * before its first wildcard; one that starts with a wildcard (DICT-32) from the text of all headwords.
 */
export async function searchImported(lang: string, query: string, settings: Pick<DictionarySettings, 'order' | 'disabled'>, extraForms: string[] = []): Promise<ImportedSearchHit[]> {
  const dictionaries = await listDictionaries().catch(() => []);
  const ids = orderFor(lang, dictionaries, settings).filter((id) => id !== PACK_ID && !settings.disabled.includes(id));
  if (!ids.length || !query.trim()) return [];
  const dicts = new Set(ids);
  const wildcard = WILD.test(query);
  const forms = importedForms(lang, query, extraForms);
  const rows: TermRow[] = [];
  const tests: ((row: TermRow) => boolean)[] = [];
  const open: string[] = [];
  for (const form of forms) {
    if (wildcard) {
      const re = patternRegExp(form);
      tests.push((r) => re.test(r.term) || (r.reading !== '' && re.test(r.reading)));
      const prefix = form.split(WILD)[0]!;
      if (prefix) rows.push(...(await rowsStartingWith(prefix, dicts, ROWS_PER_FORM)));
      else open.push(form);
    } else {
      tests.push((r) => r.term.startsWith(form) || r.reading.startsWith(form));
      rows.push(...(await rowsStartingWith(form, dicts, ROWS_PER_FORM)));
    }
  }
  const exact = new Set(forms);
  const byId = new Map(dictionaries.map((d) => [d.id, d]));
  const out: ImportedSearchHit[] = [];
  for (const id of ids) {
    const info = byId.get(id)!;
    const index = info.counts.terms && (open.length || !wildcard) ? await wordIndex(info).catch(() => undefined) : undefined;
    const numbers = index ? open.flatMap((form) => index.matching(form, ROWS_PER_FORM)) : [];
    const mine = [...rows.filter((r) => r.dict === id), ...(await termRows(id, [...new Set(numbers)]))].filter((r) => tests.some((test) => test(r)));
    const terms = groupRows(mine, exact);
    const known = new Set(terms.map((g) => `${g.term}\u0000${g.reading}`));
    const meanings = index && !wildcard ? groupMeanings(await termRows(id, index.meaning(query, MEANINGS_READ)), query).filter((g) => !known.has(`${g.term}\u0000${g.reading}`)) : [];
    if (terms.length || meanings.length) out.push({ id, title: info.title, terms, ...(meanings.length ? { meanings } : {}) });
  }
  return out;
}

/** Rows found by meaning, grouped by headword: the plainest meaning first, then the dictionary's score. */
function groupMeanings(rows: TermRow[], query: string): TermGroup[] {
  const plain = new Map<string, number>();
  for (const row of rows) {
    const id = `${row.term}\u0000${row.reading}`;
    plain.set(id, Math.min(plain.get(id) ?? 9, plainness(row.glosses, query)));
  }
  const score = new Map<string, number>();
  for (const row of rows) score.set(`${row.term}\u0000${row.reading}`, Math.max(score.get(`${row.term}\u0000${row.reading}`) ?? -Infinity, row.score));
  return groupRows(rows, new Set(), Infinity)
    .map((g) => ({ g, id: `${g.term}\u0000${g.reading}` }))
    .sort((a, b) => plain.get(a.id)! - plain.get(b.id)! || score.get(b.id)! - score.get(a.id)! || a.g.term.length - b.g.term.length)
    .slice(0, MAX_IMPORTED)
    .map(({ g }) => g);
}

/** Rows grouped by headword and reading: whole-word matches first, then the dictionary's score, then shorter words. */
export function groupRows(rows: TermRow[], exact: Set<string>, most = MAX_IMPORTED): TermGroup[] {
  const groups = new Map<string, TermGroup & { exact: boolean; score: number; first: number }>();
  const seen = new Set<string>();
  for (const row of [...rows].sort((a, b) => a.i - b.i)) {
    const rowId = `${row.dict}\u0000${row.i}`;
    if (seen.has(rowId)) continue;
    seen.add(rowId);
    const id = `${row.term}\u0000${row.reading}`;
    let group = groups.get(id);
    if (!group) {
      group = { term: row.term, reading: row.reading, tags: [...row.termTags], senses: [], exact: exact.has(row.term) || exact.has(row.reading), score: row.score, first: row.i };
      groups.set(id, group);
    }
    group.score = Math.max(group.score, row.score);
    if (row.formOf) group.formOf ??= row.formOf;
    if (row.glosses.length) group.senses.push({ tags: row.tags, glosses: row.glosses });
  }
  return [...groups.values()]
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || a.term.length - b.term.length || a.first - b.first)
    .slice(0, most)
    .map(({ exact: _e, score: _s, first: _f, ...group }) => group);
}
