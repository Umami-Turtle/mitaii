import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { initEngine, type Token } from '@mitaii/engine';
import { IDBFactory } from 'fake-indexeddb';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeMain, knowledgeFor, main, recordEvents, result } from '../../lib/db.ts';
import { parseCsv, toCsv } from '../../lib/portability/csv.ts';
import { detectFormat, jpdbState, parseList } from '../../lib/portability/wordlists.ts';
import { applyStates, keyFromTokens, resolveKeys, type Analyzer } from '../../lib/portability/words.ts';

vi.mock('wxt/browser', () => ({ browser: { runtime: { getURL: (path: string) => path } } }));

const DAY = 86_400;

describe('CSV', () => {
  it('reads quoted fields, other delimiters and a byte-order mark', () => {
    expect(parseCsv('﻿term,hint\n"Haus, das","house ""home"""\n\nBaum,tree\r\n')).toEqual([['term', 'hint'], ['Haus, das', 'house "home"'], ['Baum', 'tree']]);
    expect(parseCsv('a;b\nc;d')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(parseCsv('a\tb, c\nd\te')).toEqual([['a', 'b, c'], ['d', 'e']]);
  });

  it('writes what it reads', () => {
    const rows = [['word', 'note'], ['Haus', 'a "big" one, really'], ['食べる', 'line\nbreak']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});

describe('word lists', () => {
  it('reads plain lists with comments and readings', () => {
    expect(parseList('# my words\nHaus\n\n食べる\tたべる\n', { name: 'words.txt' })).toEqual({
      format: 'text',
      entries: [{ word: 'Haus', state: 'known' }, { word: '食べる', reading: 'たべる', state: 'known' }],
      skipped: 0,
    });
    expect(parseList('Haus', { fallback: 'learning' }).entries[0]!.state).toBe('learning');
  });

  it('reads spreadsheets with a header, a status column or neither', () => {
    expect(parseList('Word,Reading,Status\n猫,ねこ,known\n犬,いぬ,learning\n鳥,とり,unknown\n', { name: 'list.csv' })).toEqual({
      format: 'csv',
      entries: [{ word: '猫', reading: 'ねこ', state: 'known' }, { word: '犬', reading: 'いぬ', state: 'learning' }],
      skipped: 1,
    });
    expect(parseList('Haus,house\nBaum,tree', { name: 'x.csv' }).entries.map((e) => e.word)).toEqual(['Haus', 'Baum']);
  });

  it('reads a jpdb reviews.json, judging each card by its reviews', () => {
    const t = 1_700_000_000;
    const file = JSON.stringify({
      cards_vocabulary_jp_en: [
        { vid: 1, spelling: '食べる', reading: 'たべる', reviews: [{ timestamp: t, grade: 'okay' }, { timestamp: t + 5 * DAY, grade: 'okay' }, { timestamp: t + 30 * DAY, grade: 'okay' }] },
        { vid: 2, spelling: '猫', reading: 'ねこ', reviews: [{ timestamp: t, grade: 'known' }] },
        { vid: 3, spelling: '犬', reading: 'いぬ', reviews: [{ timestamp: t, grade: 'okay' }, { timestamp: t + DAY, grade: 'fail' }] },
        { vid: 4, spelling: '鳥', reading: 'とり', reviews: [] },
      ],
      cards_vocabulary_en_jp: [{ vid: 3, spelling: '犬', reading: 'いぬ', reviews: [{ timestamp: t, grade: 'known' }] }],
      cards_kanji_keyword_char: [{ character: '犬' }],
    });
    expect(detectFormat('reviews.json', file)).toBe('jpdb');
    const list = parseList(file, { name: 'reviews.json' });
    expect(list.entries).toEqual([
      { word: '食べる', reading: 'たべる', state: 'known' },
      { word: '猫', reading: 'ねこ', state: 'known' },
      { word: '犬', reading: 'いぬ', state: 'known' },
    ]);
    expect(list.skipped).toBe(1);
    expect(jpdbState([{ timestamp: 0, grade: 'okay' }, { timestamp: 2 * DAY, grade: 'hard' }])).toBe('learning');
  });

  it('reads Jiten\'s word export and backup', () => {
    const text = '=== MASTERED ===\n食べる\n=== MATURE ===\n猫\n=== YOUNG ===\n犬\n=== BLACKLISTED ===\nラ\n';
    expect(detectFormat('jiten-vocabulary-export-2026-12-14.txt', text)).toBe('jiten');
    expect(parseList(text).entries.map((e) => `${e.word}:${e.state}`)).toEqual(['食べる:known', '猫:known', '犬:learning', 'ラ:ignored']);
    const backup = JSON.stringify({ exportDate: '2026-12-14', cards: [
      { wordId: 1, readingIndex: 0, text: '食べる', reading: 'たべる', state: 2, stability: 40 },
      { wordId: 2, readingIndex: 0, text: '犬', reading: 'いぬ', state: 'learning' },
      { wordId: 3, readingIndex: 0, text: '鳥', state: 0 },
    ] });
    expect(parseList(backup, { name: 'backup.json' })).toEqual({
      format: 'jitenJson',
      entries: [{ word: '食べる', reading: 'たべる', state: 'known' }, { word: '犬', reading: 'いぬ', state: 'learning' }],
      skipped: 1,
    });
  });

  it('reads Migaku word lists in the shapes users report', () => {
    expect(parseList(JSON.stringify([['食べる◴たべる', 2], ['犬', 1], ['ラ', -1], ['鳥', 0]]), { name: 'migaku.json' }).entries).toEqual([
      { word: '食べる', reading: 'たべる', state: 'known' },
      { word: '犬', state: 'learning' },
      { word: 'ラ', state: 'ignored' },
    ]);
    expect(parseList(JSON.stringify({ words: [{ dictForm: 'Haus', status: 'KNOWN' }, { dictForm: 'Baum', status: 'UNKNOWN' }] }), { format: 'migaku' }).entries).toEqual([{ word: 'Haus', state: 'known' }]);
    expect(parseList(JSON.stringify({ 'Haus': 2, 'Baum': 1 }), { format: 'migaku' }).entries.map((e) => e.state)).toEqual(['known', 'learning']);
  });

  it('reads LingQ exports, numbered from 1 or from 0', () => {
    expect(parseList('term,hint,status\nHaus,house,4\nBaum,tree,2\n', { name: 'lingq.csv' }).entries).toEqual([
      { word: 'Haus', state: 'known' },
      { word: 'Baum', state: 'learning' },
    ]);
    expect(parseList('term,status\nHaus,3\nBaum,0\n', { format: 'lingq' }).entries.map((e) => e.state)).toEqual(['known', 'learning']);
  });

  it('says clearly when a JSON file is broken', () => {
    expect(() => parseList('{ not json', { format: 'jpdb' })).toThrow(/not valid JSON/);
  });
});

describe('words into knowledge', () => {
  beforeAll(async () => {
    await initEngine(await readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
  });
  beforeEach(() => {
    closeMain();
    globalThis.indexedDB = new IDBFactory();
  });

  const token = (text: string, extra: Partial<Token> = {}): Token => ({ text, start: 0, end: text.length, isWord: true, itemKey: `${text}|k`, ...extra });

  it('finds the key of a single word, and none for a phrase', () => {
    expect(keyFromTokens([token('Haus')])).toBe('Haus|k');
    expect(keyFromTokens([token('zu'), { text: ' ', start: 2, end: 3, isWord: false }, token('Hause')])).toBeUndefined();
    expect(keyFromTokens([token('今日', { reading: 'きょう' }), token('は', { reading: 'は' })], 'キョウ')).toBe('今日|k');
  });

  it('drops German articles before analysing, and analyses in batches', async () => {
    const seen: string[][] = [];
    const analyze: Analyzer = async (_lang, lines) => {
      seen.push(lines);
      return lines.map((l) => [token(l)]);
    };
    const keys = await resolveKeys('de', [{ word: 'der Hund' }, { word: 'Haus' }, { word: 'Haus' }], analyze);
    expect(seen).toEqual([['Hund', 'Haus']]);
    expect([...keys.values()]).toEqual(['Hund|k', 'Haus|k']);
  });

  it('records states as events, never lowering what the learner has', async () => {
    await recordEvents('de', ['Hund|k'], { type: 'mark', at: 1, state: 'known' });
    const outcome = await applyStates('de', new Map([['Hund|k', 'learning'], ['Haus|k', 'known'], ['Baum|k', 'learning'], ['ja|k', 'ignored']] as const), 'import:text', 10);
    expect(outcome).toEqual({ changed: { known: 1, learning: 1, ignored: 1 }, unchanged: 1 });
    const records = await knowledgeFor('de', ['Hund|k', 'Haus|k', 'Baum|k', 'ja|k']);
    expect(Object.fromEntries([...records].map(([k, r]) => [k, r.state]))).toEqual({ 'Hund|k': 'known', 'Haus|k': 'known', 'Baum|k': 'lookedUp', 'ja|k': 'ignored' });
    const db = await main();
    const log = await result(db.transaction('events').objectStore('events').getAll() as IDBRequest<{ key: string; source?: string }[]>);
    expect(log.filter((e) => e.source === 'import:text').map((e) => e.key).sort()).toEqual(['Baum|k', 'Haus|k', 'ja|k']);
  });
});
