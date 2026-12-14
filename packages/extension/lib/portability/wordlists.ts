/**
 * Known-word lists from other tools (ONB-05), read into words and states.
 *
 * Formats, and what each reader rests on (see docs/architecture.md, section "Import and export"):
 * - Plain text: one word per line; `word<TAB>reading` also works; `#` starts a comment.
 * - CSV / TSV: a header row naming the word column (word, term, expression, vocab, spelling,
 *   lemma, front, text...) and optionally reading and status columns; without a header, the first
 *   column is the word.
 * - jpdb `reviews.json` (Settings → Export reviews): `cards_vocabulary_jp_en` (and `_en_jp`), each
 *   card `{ vid, spelling, reading, reviews: [{ timestamp (seconds), grade }] }`. Documented by
 *   Jiten's open-source importer (Sirush/Jiten, VocabularyImportJpdbPanel.vue, UserController.cs).
 * - Jiten word export (Settings → Vocabulary → Export words): text with `=== MASTERED ===`,
 *   `=== MATURE ===`, `=== YOUNG ===`, `=== BLACKLISTED ===` sections, one word per line
 *   (UserController.ExportWords). Jiten's JSON backup (`cards` with `text`, `reading`, `state`,
 *   `stability`) also reads.
 * - Migaku (legacy extension, Word list → Export): JSON. No published description; we read
 *   `[word, status]` pairs, objects with word/status fields and `{ "word◴reading": status }` maps,
 *   with statuses 2 (or "known") known, 1 ("learning") learning, -1 ("ignored") ignored, from
 *   users' reports. **Assumed.**
 * - LingQ (Vocabulary → Export all LingQs): CSV with a term column and a status column. No
 *   published description; statuses 1–3 (or "recognized", "familiar") are read as learning and
 *   4 ("learned", "known") as known, or 0–3 when the file uses 0. **Assumed.**
 */
import { parseCsv } from './csv.ts';
import { t } from '../i18n/index.ts';
import type { ImportState } from './words.ts';

export type ListFormat = 'text' | 'csv' | 'jpdb' | 'jiten' | 'jitenJson' | 'migaku' | 'lingq';

export const FORMAT_LABELS: Record<ListFormat, string> = {
  text: 'Plain text (one word per line)',
  csv: 'Spreadsheet (CSV or TSV)',
  jpdb: 'jpdb (reviews.json)',
  jiten: 'Jiten (exported words)',
  jitenJson: 'Jiten (full backup)',
  migaku: 'Migaku (word list)',
  lingq: 'LingQ (exported LingQs)',
};

export interface ListEntry {
  word: string;
  reading?: string;
  state: ImportState;
}

export interface ParsedList {
  format: ListFormat;
  entries: ListEntry[];
  /** Rows read but left out: marked unknown or new, or empty. */
  skipped: number;
}

const DAY_S = 86_400;

/** A status written in a list, or undefined for "unknown", "new" and the like. */
export function stateFromText(value: string): ImportState | undefined {
  const v = value.trim().toLowerCase();
  if (/^(known|learned|mastered|mature|well ?known|never.?forget)$/.test(v)) return 'known';
  if (/^(learning|young|recognized|recognised|familiar|seen|tracked|in progress|review|relearning)$/.test(v)) return 'learning';
  if (/^(ignored?|blacklist(ed)?|skip(ped)?|names?|excluded)$/.test(v)) return 'ignored';
  return undefined;
}

const WORD_COLUMNS = ['word', 'term', 'expression', 'vocab', 'vocabulary', 'spelling', 'lemma', 'headword', 'front', 'text', 'kanji', 'hanzi', 'simplified', 'dictform', 'dictionary form', 'wort'];
const READING_COLUMNS = ['reading', 'kana', 'furigana', 'pinyin', 'pronunciation', 'secondary'];
const STATUS_COLUMNS = ['status', 'state', 'known', 'knownstatus', 'level', 'stage'];

const header = (cell: string) => cell.trim().toLowerCase().replace(/[_-]+/g, ' ');

function column(row: string[], names: string[]): number {
  const cells = row.map(header);
  for (const name of names) {
    const exact = cells.indexOf(name);
    if (exact >= 0) return exact;
  }
  return -1;
}

/** Reads a number or word status, given how the format numbers its statuses. */
type NumberScale = (n: number) => ImportState | undefined;
const MIGAKU_SCALE: NumberScale = (n) => (n >= 2 ? 'known' : n === 1 ? 'learning' : n < 0 ? 'ignored' : undefined);

function lingqScale(statuses: number[]): NumberScale {
  // LingQ's statuses run 1 (new) to 4 (learned), or 0 to 3 in its API's numbering.
  const zeroBased = statuses.some((s) => s === 0);
  const known = zeroBased ? 3 : 4;
  return (n) => (n >= known ? 'known' : n >= (zeroBased ? 0 : 1) ? 'learning' : n < 0 ? 'ignored' : undefined);
}

function statusOf(raw: unknown, scale: NumberScale | undefined, fallback: ImportState): ImportState | undefined {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'number' || (typeof raw === 'string' && /^-?\d+$/.test(raw.trim()))) {
    const n = Number(raw);
    return scale ? scale(n) : n > 0 ? fallback : undefined;
  }
  if (typeof raw === 'boolean') return raw ? 'known' : undefined;
  return typeof raw === 'string' ? stateFromText(raw) : fallback;
}

/** Word and reading from Migaku's `word◴reading` (or `word\treading`) keys. */
function splitWord(text: string): { word: string; reading?: string } {
  const [word, reading] = text.split(/[◴\t]/);
  return { word: (word ?? '').trim(), ...(reading?.trim() && { reading: reading.trim() }) };
}

function readText(text: string, fallback: ImportState): ParsedList {
  const entries: ListEntry[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    const clean = line.replace(/^﻿/, '').trim();
    if (!clean || clean.startsWith('#')) continue;
    const { word, reading } = splitWord(clean);
    if (word) entries.push({ word, ...(reading && { reading }), state: fallback });
    else skipped++;
  }
  return { format: 'text', entries, skipped };
}

function readJitenText(text: string): ParsedList {
  const SECTIONS: Record<string, ImportState> = { MASTERED: 'known', MATURE: 'known', YOUNG: 'learning', BLACKLISTED: 'ignored' };
  const entries: ListEntry[] = [];
  let state: ImportState | undefined;
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    const clean = line.trim();
    const section = /^===\s*([A-Z]+)\s*===$/.exec(clean);
    if (section) {
      state = SECTIONS[section[1]!];
      continue;
    }
    if (!clean) continue;
    if (state) entries.push({ word: clean, state });
    else skipped++;
  }
  return { format: 'jiten', entries, skipped };
}

function readTable(text: string, format: 'csv' | 'lingq', fallback: ImportState): ParsedList {
  const rows = parseCsv(text);
  if (!rows.length) return { format, entries: [], skipped: 0 };
  let wordCol = column(rows[0]!, WORD_COLUMNS);
  const hasHeader = wordCol >= 0 || column(rows[0]!, STATUS_COLUMNS) >= 0;
  if (wordCol < 0) wordCol = 0;
  const readingCol = hasHeader ? column(rows[0]!, READING_COLUMNS) : -1;
  const statusCol = hasHeader ? column(rows[0]!, STATUS_COLUMNS) : -1;
  const body = hasHeader ? rows.slice(1) : rows;
  const scale = format === 'lingq' ? lingqScale(body.map((r) => Number(r[statusCol])).filter((n) => Number.isFinite(n))) : undefined;
  const entries: ListEntry[] = [];
  let skipped = 0;
  for (const row of body) {
    const { word, reading: inline } = splitWord(row[wordCol] ?? '');
    const reading = readingCol >= 0 ? row[readingCol]?.trim() || undefined : inline;
    const state = statusCol >= 0 ? statusOf(row[statusCol], scale, fallback) : fallback;
    if (!word || !state) {
      skipped++;
      continue;
    }
    entries.push({ word, ...(reading && { reading }), state });
  }
  return { format, entries, skipped };
}

interface JpdbCard {
  vid?: number;
  spelling?: string;
  reading?: string;
  reviews?: { timestamp: number; grade: string }[];
}

const JPDB_FAIL = new Set(['nothing', 'unknown', 'fail', 'something']);
const JPDB_RANK: Record<ImportState, number> = { ignored: 0, learning: 1, known: 2 };

/**
 * A jpdb card's state from its reviews: known when marked "known" (or "never forget") last, or
 * when it has been answered correctly for 21 days or more since its last failure; otherwise learning.
 */
export function jpdbState(reviews: { timestamp: number; grade: string }[]): ImportState | undefined {
  const sorted = [...reviews].sort((a, b) => a.timestamp - b.timestamp);
  const last = sorted.at(-1);
  if (!last) return undefined;
  if (last.grade === 'known' || last.grade === 'never-forget') return 'known';
  if (JPDB_FAIL.has(last.grade)) return 'learning';
  let streakStart = sorted.length - 1;
  while (streakStart > 0 && !JPDB_FAIL.has(sorted[streakStart - 1]!.grade)) streakStart--;
  const passing = sorted.length - streakStart;
  return passing >= 3 && last.timestamp - sorted[streakStart]!.timestamp >= 21 * DAY_S ? 'known' : 'learning';
}

function readJpdb(data: Record<string, unknown>): ParsedList {
  const byWord = new Map<string, ListEntry>();
  let skipped = 0;
  for (const deck of ['cards_vocabulary_jp_en', 'cards_vocabulary_en_jp']) {
    const cards = data[deck];
    if (!Array.isArray(cards)) continue;
    for (const card of cards as JpdbCard[]) {
      const state = card.spelling ? jpdbState(card.reviews ?? []) : undefined;
      if (!card.spelling || !state) {
        skipped++;
        continue;
      }
      const id = `${card.vid ?? card.spelling}\t${card.reading ?? ''}`;
      const existing = byWord.get(id);
      if (!existing || JPDB_RANK[state] > JPDB_RANK[existing.state]) byWord.set(id, { word: card.spelling, ...(card.reading && { reading: card.reading }), state });
    }
  }
  return { format: 'jpdb', entries: [...byWord.values()], skipped };
}

const JITEN_STATES: Record<string, number> = { new: 0, learning: 1, review: 2, relearning: 3, blacklisted: 4, mastered: 5, suspended: 6 };

function readJitenJson(data: { cards?: unknown[] }): ParsedList {
  const entries: ListEntry[] = [];
  let skipped = 0;
  for (const card of (data.cards ?? []) as { text?: string; reading?: string; state?: number | string; stability?: number | null }[]) {
    const state = typeof card.state === 'string' ? JITEN_STATES[card.state.toLowerCase()] : card.state;
    const mapped: ImportState | undefined =
      state === 5 ? 'known' : state === 4 ? 'ignored' : state === 2 ? ((card.stability ?? 0) >= 21 ? 'known' : 'learning') : state === 1 || state === 3 ? 'learning' : undefined;
    if (!card.text || !mapped) {
      skipped++;
      continue;
    }
    entries.push({ word: card.text, ...(card.reading && card.reading !== card.text && { reading: card.reading }), state: mapped });
  }
  return { format: 'jitenJson', entries, skipped };
}

const WORD_KEYS = ['word', 'dictForm', 'dictform', 'term', 'text', 'spelling', 'lemma', 'expression', 'headword', 'key'];
const READING_KEYS = ['reading', 'secondary', 'kana', 'furigana', 'pinyin'];
const STATUS_KEYS = ['status', 'knownStatus', 'state', 'known', 'level'];

function readMigaku(data: unknown, fallback: ImportState): ParsedList {
  const entries: ListEntry[] = [];
  let skipped = 0;
  const add = (wordText: unknown, readingText: unknown, status: unknown) => {
    if (typeof wordText !== 'string') {
      skipped++;
      return;
    }
    const { word, reading: inline } = splitWord(wordText);
    const reading = typeof readingText === 'string' && readingText.trim() ? readingText.trim() : inline;
    const state = statusOf(status, MIGAKU_SCALE, fallback);
    if (!word || !state) {
      skipped++;
      return;
    }
    entries.push({ word, ...(reading && { reading }), state });
  };
  const pick = (o: Record<string, unknown>, keys: string[]) => keys.map((k) => o[k]).find((v) => v !== undefined);
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (Array.isArray(item)) add(item[0], typeof item[2] === 'string' ? item[2] : undefined, item[1]);
        else if (typeof item === 'string') add(item, undefined, undefined);
        else if (item && typeof item === 'object') add(pick(item as Record<string, unknown>, WORD_KEYS), pick(item as Record<string, unknown>, READING_KEYS), pick(item as Record<string, unknown>, STATUS_KEYS));
      }
    } else if (value && typeof value === 'object') {
      const object = value as Record<string, unknown>;
      // A wrapper ({ words: [...] }) or a map from word to status.
      const list = Object.values(object).find(Array.isArray);
      if (list && Object.keys(object).length <= 4) return visit(list);
      for (const [word, status] of Object.entries(object)) {
        if (status && typeof status === 'object' && !Array.isArray(status)) add(word, pick(status as Record<string, unknown>, READING_KEYS), pick(status as Record<string, unknown>, STATUS_KEYS));
        else add(word, undefined, status);
      }
    }
  };
  visit(data);
  return { format: 'migaku', entries, skipped };
}

/** The format a file most likely is, from its name and its first bytes. */
export function detectFormat(name: string, text: string): ListFormat {
  const head = text.slice(0, 4000).trimStart();
  if (head.startsWith('{') || head.startsWith('[')) {
    if (/"cards_vocabulary_(jp_en|en_jp)"/.test(head)) return 'jpdb';
    if (/"cards"\s*:/.test(head) && /"(readingIndex|wordId)"/i.test(head)) return 'jitenJson';
    return 'migaku';
  }
  if (/^===\s*(MASTERED|MATURE|YOUNG|BLACKLISTED)\s*===\s*$/m.test(head)) return 'jiten';
  if (/lingq/i.test(name)) return 'lingq';
  if (/\.(csv|tsv)$/i.test(name)) return 'csv';
  const lines = head.split(/\r?\n/).filter(Boolean).slice(0, 5);
  if (lines.length > 1 && lines.every((l) => /[,;\t]/.test(l)) && /,|;/.test(lines[0]!)) return 'csv';
  return 'text';
}

/**
 * Reads a list. `fallback` is the state of words whose list says nothing about state (plain
 * lists, spreadsheets without a status column).
 */
export function parseList(text: string, options: { name?: string; format?: ListFormat; fallback?: ImportState } = {}): ParsedList {
  const format = options.format ?? detectFormat(options.name ?? '', text);
  const fallback = options.fallback ?? 'known';
  if (format === 'jpdb' || format === 'jitenJson' || format === 'migaku') {
    let data: unknown;
    try {
      data = JSON.parse(text.replace(/^﻿/, ''));
    } catch {
      throw new Error(t('errors.list.notJson', { format: t(`data.format.${format}`) }));
    }
    if (format === 'jpdb') return readJpdb(data as Record<string, unknown>);
    if (format === 'jitenJson') return readJitenJson(data as { cards?: unknown[] });
    return readMigaku(data, fallback);
  }
  if (format === 'jiten') return readJitenText(text);
  if (format === 'csv' || format === 'lingq') return readTable(text, format, fallback);
  return readText(text, fallback);
}
