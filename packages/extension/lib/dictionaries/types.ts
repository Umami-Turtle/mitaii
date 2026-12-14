/**
 * Shapes shared by the dictionary import, the dictionary database, the background lookups and the
 * word popup. Imported dictionaries are kept in mitaii's own simplified form, not Yomitan's raw rows:
 * structured content is flattened to text lines at import time, so a lookup reads small records.
 */

/** Id of the bundled language pack in the learner's dictionary order. */
export const PACK_ID = 'pack';

export type DictionaryStatus = 'importing' | 'ready';

/** One imported dictionary. */
export interface DictionaryInfo {
  id: string;
  title: string;
  revision: string;
  /** The language whose words it explains (a BCP 47 primary tag), chosen at import and changeable. */
  lang: string;
  /** Yomitan data format: 1 or 3 (2 is read like 3). */
  format: number;
  author?: string;
  url?: string;
  description?: string;
  attribution?: string;
  /** What the rows hold, so the settings can say "frequency" or "pitch accent". */
  counts: { terms: number; termMeta: number; kanji: number; kanjiMeta: number };
  has: { freq: boolean; pitch: boolean; ipa: boolean };
  /** For frequency dictionaries: whether a bigger number means rarer (`rank-based`) or commoner. */
  frequencyMode?: 'rank-based' | 'occurrence-based';
  status: DictionaryStatus;
  importedAt: number;
  /** Size of the zip file, in bytes. */
  size: number;
}

/** A frequency value as a dictionary gives it: a number to sort by and the text to show. */
export interface FreqValue {
  value: number;
  display: string;
}

export interface Pitch {
  /** Mora of the downstep (0: none, heiban), or a pattern of H and L per mora. */
  position: number | string;
  nasal?: number[];
  devoice?: number[];
  tags?: string[];
}

/** Rows as stored. `dict` + `i` is the key, so a whole dictionary is deleted with one key range. */
export interface TermRow {
  dict: string;
  i: number;
  term: string;
  /** Empty when it is the same as the term. */
  reading: string;
  /** Definition tags (part of speech, register...). */
  tags: string[];
  /** Inflection rule ids (`v5`, `adj-i`...). */
  rules: string[];
  score: number;
  /** Each definition flattened to one line of text. */
  glosses: string[];
  sequence?: number;
  termTags: string[];
  /** For rows that only say "this is a form of": the base word and the inflection chain. */
  formOf?: { term: string; rules: string[] };
}

export interface TermMetaRow {
  dict: string;
  i: number;
  term: string;
  mode: 'freq' | 'pitch' | 'ipa';
  /** The reading the data is for, when the dictionary says. */
  reading?: string;
  freq?: FreqValue;
  pitches?: Pitch[];
  ipa?: { ipa: string; tags?: string[] }[];
}

export interface KanjiRow {
  dict: string;
  i: number;
  char: string;
  onyomi: string[];
  kunyomi: string[];
  tags: string[];
  meanings: string[];
  stats: Record<string, string>;
}

export interface KanjiMetaRow {
  dict: string;
  i: number;
  char: string;
  mode: 'freq';
  freq: FreqValue;
}

export type StoreName = 'terms' | 'termMeta' | 'kanji' | 'kanjiMeta';

/** Rows of one kind, as the importer hands them to the database. */
export type Rows =
  | { store: 'terms'; rows: TermRow[] }
  | { store: 'termMeta'; rows: TermMetaRow[] }
  | { store: 'kanji'; rows: KanjiRow[] }
  | { store: 'kanjiMeta'; rows: KanjiMetaRow[] };

/** Rows with the same term and reading in one dictionary, shown as one headword. */
export interface TermGroup {
  term: string;
  reading: string;
  tags: string[];
  /** Definitions, one list per row (rows are usually one sense or one sequence each). */
  senses: { tags: string[]; glosses: string[] }[];
  formOf?: { term: string; rules: string[] };
}

/** What one imported dictionary has to say about a word. */
export interface DictionaryHit {
  id: string;
  title: string;
  terms: TermGroup[];
  freqs: { term: string; reading?: string; freq: FreqValue }[];
  pitches: { term: string; reading: string; pitches: Pitch[] }[];
  ipa: { term: string; reading?: string; ipa: string; tags?: string[] }[];
  kanji: KanjiRow[];
  kanjiFreqs: { char: string; freq: FreqValue }[];
}

/** A recording of a word, from Wikimedia Commons (Lingua Libre). */
export interface Recording {
  url: string;
  /** The file's page, which states the licence and the speaker. */
  page: string;
  /** Who uploaded (recorded) it. */
  author: string;
  license: string;
  licenseUrl?: string;
  title: string;
}
