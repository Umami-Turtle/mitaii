/**
 * Reading Yomitan-format dictionaries: `index.json` plus numbered banks of JSON rows
 * (`term_bank_N.json`, `term_meta_bank_N.json` for frequency, pitch accent and IPA,
 * `kanji_bank_N.json`, `kanji_meta_bank_N.json`, `tag_bank_N.json`).
 *
 * Formats follow Yomitan's own JSON schemas (ext/data/schemas/dictionary-*-schema.json in
 * yomidevs/yomitan): term rows have 8 fields in format 3 and 5 + glosses in format 1;
 * definitions can be plain strings, `{type: 'text'}`, images, structured content (a small HTML-like
 * tree) or a "form of" pair `[base, [rules]]`. Everything here is pure: no storage, no browser.
 */
import { t } from '../i18n/core.ts';
import type { FreqValue, KanjiMetaRow, KanjiRow, Pitch, TermMetaRow, TermRow } from './types.ts';

export interface YomitanIndex {
  title: string;
  revision: string;
  format: number;
  sequenced?: boolean;
  author?: string;
  url?: string;
  description?: string;
  attribution?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  frequencyMode?: 'rank-based' | 'occurrence-based';
}

export type BankKind = 'term' | 'termMeta' | 'kanji' | 'kanjiMeta' | 'tag';

/** Plain-English messages for files that are not dictionaries mitaii can read. */
/** Why an import failed, in the interface language (`dict.import.*`). */
export const IMPORT_ERRORS = {
  get noIndex() {
    return t('dict.import.noIndex');
  },
  get badIndex() {
    return t('dict.import.badIndex');
  },
  get noTitle() {
    return t('dict.import.noTitle');
  },
  format: (format: unknown) => t('dict.import.format', { format: String(format) }),
  badBank: (name: string) => t('dict.import.badBank', { name }),
  get empty() {
    return t('dict.import.empty');
  },
  already: (title: string) => t('dict.import.already', { title }),
  get cancelled() {
    return t('dict.import.cancelled');
  },
};

export function parseIndex(text: string): YomitanIndex {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(stripBom(text)) as Record<string, unknown>;
  } catch {
    throw new Error(IMPORT_ERRORS.badIndex);
  }
  if (!raw || typeof raw !== 'object') throw new Error(IMPORT_ERRORS.badIndex);
  const format = Number(raw.format ?? raw.version);
  if (![1, 2, 3].includes(format)) throw new Error(IMPORT_ERRORS.format(raw.format ?? raw.version));
  const title = str(raw.title);
  const revision = raw.revision == null ? '' : String(raw.revision);
  if (!title || !revision) throw new Error(IMPORT_ERRORS.noTitle);
  const mode = raw.frequencyMode === 'rank-based' || raw.frequencyMode === 'occurrence-based' ? raw.frequencyMode : undefined;
  return {
    title,
    revision,
    format,
    sequenced: raw.sequenced === true,
    author: str(raw.author),
    url: str(raw.url),
    description: str(raw.description),
    attribution: str(raw.attribution),
    sourceLanguage: str(raw.sourceLanguage),
    targetLanguage: str(raw.targetLanguage),
    frequencyMode: mode,
  };
}

/** The kind of bank a file in the zip is, and its number for ordering; undefined for other files. */
export function bankOf(name: string): { kind: BankKind; n: number } | undefined {
  const base = name.split('/').pop() ?? name;
  const m = /^(term_meta|kanji_meta|term|kanji|tag)_bank_(\d+)\.json$/.exec(base);
  if (!m) return undefined;
  const kinds: Record<string, BankKind> = { term: 'term', term_meta: 'termMeta', kanji: 'kanji', kanji_meta: 'kanjiMeta', tag: 'tag' };
  return { kind: kinds[m[1]!]!, n: Number(m[2]) };
}

export function parseBank(name: string, text: string): unknown[] {
  try {
    const rows = JSON.parse(stripBom(text)) as unknown;
    if (Array.isArray(rows)) return rows;
  } catch {
    // reported below
  }
  throw new Error(IMPORT_ERRORS.badBank(name));
}

const split = (value: unknown): string[] => (typeof value === 'string' && value.trim() ? value.trim().split(/\s+/) : []);
const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** Term rows. `start` numbers them within the dictionary. Malformed rows are skipped. */
export function convertTerms(rows: unknown[], format: number, dict: string, start: number): TermRow[] {
  const out: TermRow[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[0]) continue;
    const [term, reading, defTags, rules, score] = row as [string, unknown, unknown, unknown, unknown];
    const definitions: unknown[] = format === 1 ? row.slice(5) : Array.isArray(row[5]) ? (row[5] as unknown[]) : [];
    const glosses: string[] = [];
    let formOf: TermRow['formOf'];
    for (const d of definitions) {
      if (Array.isArray(d) && typeof d[0] === 'string' && Array.isArray(d[1])) {
        formOf = { term: d[0], rules: (d[1] as unknown[]).filter((r): r is string => typeof r === 'string') };
        continue;
      }
      glosses.push(...definitionLines(d));
    }
    if (!glosses.length && !formOf) continue;
    out.push({
      dict,
      i: start + out.length,
      term,
      reading: typeof reading === 'string' && reading !== term ? reading : '',
      tags: split(defTags),
      rules: split(rules),
      score: typeof score === 'number' && Number.isFinite(score) ? score : 0,
      glosses,
      sequence: format === 1 ? undefined : typeof row[6] === 'number' ? row[6] : undefined,
      termTags: format === 1 ? [] : split(row[7]),
      ...(formOf && { formOf }),
    });
  }
  return out;
}

/** A definition as lines of text: structured content is flattened, images are left out. */
export function definitionLines(definition: unknown): string[] {
  if (typeof definition === 'string') return definition.trim() ? [definition.trim()] : [];
  if (!definition || typeof definition !== 'object') return [];
  const d = definition as { type?: string; text?: unknown; content?: unknown; alt?: unknown; description?: unknown };
  if (d.type === 'text') return typeof d.text === 'string' && d.text.trim() ? [d.text.trim()] : [];
  if (d.type === 'structured-content') return contentLines(d.content);
  return [];
}

/** Block-level tags start a new line; the rest run on in the same line. */
const BLOCK = new Set(['div', 'ol', 'ul', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'details', 'summary']);
/** Lines longer than this are cut: a popup is not the place for a whole encyclopedia article. */
const MAX_LINE = 400;

export function contentLines(content: unknown): string[] {
  const lines: string[] = [];
  let line = '';
  const flush = () => {
    const text = line.replace(/\s+/g, ' ').trim();
    if (text) lines.push(text.length > MAX_LINE ? `${text.slice(0, MAX_LINE - 1)}…` : text);
    line = '';
  };
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      const parts = node.split('\n');
      parts.forEach((p, i) => {
        if (i > 0) flush();
        line += p;
      });
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const el = node as { tag?: string; content?: unknown };
    switch (el.tag) {
      case 'br':
        flush();
        return;
      case 'img':
        return;
      case 'rt':
      case 'rp':
        // Readings above characters would run into the text as plain characters.
        return;
      case 'td':
      case 'th':
        if (line.trim()) line += ' · ';
        walk(el.content);
        return;
    }
    const block = el.tag !== undefined && BLOCK.has(el.tag);
    if (block) flush();
    walk(el.content);
    if (block) flush();
  };
  walk(content);
  flush();
  return lines;
}

/** A frequency in any of the shapes the schema allows: a number, a string, or `{value, displayValue}`. */
export function freqValue(data: unknown): FreqValue | undefined {
  if (typeof data === 'number' && Number.isFinite(data)) return { value: data, display: String(data) };
  if (typeof data === 'string' && data.trim()) {
    const n = Number.parseFloat(data.replace(/[^\d.]/g, ''));
    return { value: Number.isFinite(n) ? n : 0, display: data.trim() };
  }
  if (data && typeof data === 'object' && 'value' in data) {
    const v = (data as { value: unknown; displayValue?: unknown }).value;
    if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
    const display = (data as { displayValue?: unknown }).displayValue;
    return { value: v, display: typeof display === 'string' && display.trim() ? display.trim() : String(v) };
  }
  return undefined;
}

const positions = (value: unknown): number[] | undefined => {
  if (typeof value === 'number') return [value];
  if (Array.isArray(value)) {
    const list = value.filter((v): v is number => typeof v === 'number');
    return list.length ? list : undefined;
  }
  return undefined;
};

export function convertTermMeta(rows: unknown[], dict: string, start: number): TermMetaRow[] {
  const out: TermMetaRow[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[0]) continue;
    const [term, mode, data] = row as [string, unknown, unknown];
    const base = { dict, i: start + out.length, term };
    if (mode === 'freq') {
      const withReading = data && typeof data === 'object' && 'reading' in data && 'frequency' in data;
      const freq = freqValue(withReading ? (data as { frequency: unknown }).frequency : data);
      if (!freq) continue;
      out.push({ ...base, mode, freq, ...(withReading ? { reading: String((data as { reading: unknown }).reading) } : {}) });
    } else if (mode === 'pitch' && data && typeof data === 'object') {
      const d = data as { reading?: unknown; pitches?: unknown };
      if (typeof d.reading !== 'string' || !Array.isArray(d.pitches)) continue;
      const pitches: Pitch[] = [];
      for (const p of d.pitches as Record<string, unknown>[]) {
        if (!p || (typeof p.position !== 'number' && typeof p.position !== 'string')) continue;
        const nasal = positions(p.nasal);
        const devoice = positions(p.devoice);
        const tags = Array.isArray(p.tags) ? p.tags.filter((t): t is string => typeof t === 'string') : undefined;
        pitches.push({ position: p.position, ...(nasal && { nasal }), ...(devoice && { devoice }), ...(tags?.length && { tags }) });
      }
      if (pitches.length) out.push({ ...base, mode, reading: d.reading, pitches });
    } else if (mode === 'ipa' && data && typeof data === 'object') {
      const d = data as { reading?: unknown; transcriptions?: unknown };
      if (!Array.isArray(d.transcriptions)) continue;
      const ipa = (d.transcriptions as Record<string, unknown>[])
        .filter((t) => t && typeof t.ipa === 'string')
        .map((t) => {
          const tags = Array.isArray(t.tags) ? t.tags.filter((x): x is string => typeof x === 'string') : [];
          return { ipa: t.ipa as string, ...(tags.length ? { tags } : {}) };
        });
      if (ipa.length) out.push({ ...base, mode, ...(typeof d.reading === 'string' && { reading: d.reading }), ipa });
    }
  }
  return out;
}

export function convertKanji(rows: unknown[], format: number, dict: string, start: number): KanjiRow[] {
  const out: KanjiRow[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[0]) continue;
    const meanings = (format === 1 ? row.slice(4) : Array.isArray(row[4]) ? row[4] : []).filter((m): m is string => typeof m === 'string' && m.trim() !== '');
    const stats: Record<string, string> = {};
    if (format !== 1 && row[5] && typeof row[5] === 'object') for (const [k, v] of Object.entries(row[5] as object)) stats[k] = String(v);
    out.push({ dict, i: start + out.length, char: row[0], onyomi: split(row[1]), kunyomi: split(row[2]), tags: split(row[3]), meanings, stats });
  }
  return out;
}

export function convertKanjiMeta(rows: unknown[], dict: string, start: number): KanjiMetaRow[] {
  const out: KanjiMetaRow[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || row[1] !== 'freq') continue;
    const freq = freqValue(row[2]);
    if (freq) out.push({ dict, i: start + out.length, char: row[0], mode: 'freq', freq });
  }
  return out;
}

/** Tag names with their explanation, for showing what `n`, `vt` or `P` mean. */
export function convertTags(rows: unknown[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) if (Array.isArray(row) && typeof row[0] === 'string' && typeof row[3] === 'string' && row[3]) out[row[0]] = row[3];
  return out;
}

/** The language a dictionary's words look like, from a sample of terms; undefined when unsure. */
export function guessLanguage(terms: string[]): string | undefined {
  let kana = 0;
  let han = 0;
  let hangul = 0;
  for (const t of terms) {
    if (/[぀-ヿ]/.test(t)) kana++;
    else if (/\p{Script=Han}/u.test(t)) han++;
    else if (/\p{Script=Hangul}/u.test(t)) hangul++;
  }
  const total = terms.length || 1;
  // Japanese dictionaries hold many words written in kanji alone, so any real share of kana decides.
  if (kana / total > 0.1) return 'ja';
  if (han / total > 0.5) return 'zh';
  if (hangul / total > 0.5) return 'ko';
  // Latin script could be any of dozens of languages: the learner picks.
  return undefined;
}

// --------------------------------------------------------------- pitch accent

const SMALL = new Set('ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ');

/** Splits kana into morae: a small kana belongs to the one before it. */
export function morae(reading: string): string[] {
  const out: string[] = [];
  for (const ch of reading) {
    if (SMALL.has(ch) && out.length) out[out.length - 1] += ch;
    else out.push(ch);
  }
  return out;
}

/**
 * High (true) or low (false) for each mora, plus one more for a following particle.
 * Tokyo accent: heiban (0) starts low and stays high; atamadaka (1) starts high and drops;
 * otherwise low, high until the downstep, then low.
 */
export function pitchLevels(moraCount: number, position: number | string): boolean[] {
  if (typeof position === 'string') return [...position].map((c) => c === 'H');
  const levels: boolean[] = [];
  for (let i = 0; i <= moraCount; i++) {
    if (position === 0) levels.push(i > 0);
    else if (position === 1) levels.push(i === 0);
    else levels.push(i > 0 && i < position);
  }
  return levels;
}

/** Katakana to hiragana, since Yomitan dictionaries write readings in hiragana. */
export function toHiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}
