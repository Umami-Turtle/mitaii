/**
 * Looking a word up in the imported dictionaries (background service). The word panel asks with every
 * written form it knows (the form in the text, the dictionary form the engine found, the reading, the
 * bundled entry's headword and variants) and gets back, per dictionary in the learner's order, the
 * matching headwords, frequencies, pitch accents and character entries.
 */
import { orderFor, type DictionarySettings } from './settings.ts';
import { findKanji, findKanjiMeta, findTermMeta, findTerms, listDictionaries } from './store.ts';
import { PACK_ID, type DictionaryHit, type TermGroup, type TermRow } from './types.ts';
import { toHiragana } from './yomitan.ts';

/** Headwords per dictionary: enough for a word with several readings, not a wall of text. */
const MAX_GROUPS = 4;

export interface LookupQuery {
  lang: string;
  /** Written forms to look for, best first (it decides which headword is listed first). */
  keys: string[];
  /** Characters for the character breakdown (kanji, hanzi). */
  chars?: string[];
}

/** Every form worth trying for a key: as written, in hiragana (Yomitan readings), and lower case. */
export function expandKeys(lang: string, keys: string[]): string[] {
  const out: string[] = [];
  for (const raw of keys) {
    const k = raw?.trim();
    if (!k) continue;
    out.push(k);
    if (lang === 'ja') out.push(toHiragana(k));
    const lower = k.toLowerCase();
    if (lower !== k) out.push(lower);
    // German nouns are capitalised; a lowercase form in the text may still be listed capitalised.
    if (lang === 'de' && lower === k) out.push(k.charAt(0).toUpperCase() + k.slice(1));
  }
  return [...new Set(out)];
}

/** Rows grouped by headword and reading, best match first: a key's position, then the dictionary's score. */
export function groupTerms(rows: TermRow[], keys: string[]): TermGroup[] {
  const groups = new Map<string, TermGroup & { rank: number; score: number }>();
  const rankOf = (row: TermRow) => {
    const byTerm = keys.indexOf(row.term);
    const byReading = row.reading ? keys.indexOf(row.reading) : -1;
    // A headword match beats a reading match: 橋 asked as はし should not put 箸 first if 橋 was a key.
    return Math.min(byTerm < 0 ? Infinity : byTerm * 2, byReading < 0 ? Infinity : byReading * 2 + 1);
  };
  for (const row of [...rows].sort((a, b) => a.i - b.i)) {
    const id = `${row.term}\u0000${row.reading}`;
    let group = groups.get(id);
    if (!group) {
      group = { term: row.term, reading: row.reading, tags: [...row.termTags], senses: [], rank: rankOf(row), score: row.score };
      groups.set(id, group);
    }
    group.score = Math.max(group.score, row.score);
    if (row.formOf) group.formOf ??= row.formOf;
    if (row.glosses.length) group.senses.push({ tags: row.tags, glosses: row.glosses });
  }
  return [...groups.values()]
    .sort((a, b) => a.rank - b.rank || b.score - a.score)
    .slice(0, MAX_GROUPS)
    .map(({ rank: _rank, score: _score, ...group }) => group);
}

export async function lookupImported(query: LookupQuery, settings: Pick<DictionarySettings, 'order' | 'disabled'>): Promise<DictionaryHit[]> {
  const dictionaries = await listDictionaries();
  const ids = orderFor(query.lang, dictionaries, settings).filter((id) => id !== PACK_ID && !settings.disabled.includes(id));
  if (!ids.length) return [];
  const keys = expandKeys(query.lang, query.keys);
  const chars = [...new Set(query.chars ?? [])];
  const [terms, meta, kanji, kanjiMeta] = await Promise.all([findTerms(ids, keys), findTermMeta(ids, keys), findKanji(ids, chars), findKanjiMeta(ids, chars)]);
  const byId = new Map(dictionaries.map((d) => [d.id, d]));
  const hits: DictionaryHit[] = [];
  for (const id of ids) {
    const info = byId.get(id)!;
    const mine = <T extends { dict: string }>(rows: T[]) => rows.filter((r) => r.dict === id);
    const metaRows = mine(meta);
    const hit: DictionaryHit = {
      id,
      title: info.title,
      terms: groupTerms(mine(terms), keys),
      freqs: metaRows.filter((m) => m.mode === 'freq' && m.freq).map((m) => ({ term: m.term, reading: m.reading, freq: m.freq! })),
      pitches: metaRows.filter((m) => m.mode === 'pitch' && m.pitches).map((m) => ({ term: m.term, reading: m.reading ?? m.term, pitches: m.pitches! })),
      ipa: metaRows.flatMap((m) => (m.mode === 'ipa' ? (m.ipa ?? []).map((t) => ({ term: m.term, reading: m.reading, ...t })) : [])),
      kanji: chars.flatMap((c) => mine(kanji).filter((k) => k.char === c).slice(0, 1)),
      kanjiFreqs: mine(kanjiMeta).map((k) => ({ char: k.char, freq: k.freq })),
    };
    // A frequency list ranks a word once per reading; keep the best-matching key's first.
    hit.freqs.sort((a, b) => keys.indexOf(a.term) - keys.indexOf(b.term));
    if (hit.terms.length || hit.freqs.length || hit.pitches.length || hit.ipa.length || hit.kanji.length || hit.kanjiFreqs.length) hits.push(hit);
  }
  return hits;
}
