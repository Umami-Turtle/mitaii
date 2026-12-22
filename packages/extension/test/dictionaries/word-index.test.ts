/** W65 (DICT-18, DICT-32): meanings and `*…` patterns in imported dictionaries. */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { initEngine } from '@mitaii/engine';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeZip, resetBrowser, sampleDictionary } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));

const { engineArchive, importDictionary } = await import('../../lib/dictionaries/importer.ts');
const { closeStore, DB_NAME, deleteDictionary, openStore, wordIndexRecord, listDictionaries } = await import('../../lib/dictionaries/store.ts');
const { forgetIndexes, searchImported } = await import('../../lib/dictionaries/search.ts');
const { fold, meaningWords, plainness, WordIndex, WordIndexBuilder } = await import('../../lib/dictionaries/word-index.ts');

beforeAll(async () => {
  await initEngine(await readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});
beforeEach(async () => {
  resetBrowser();
  closeStore();
  forgetIndexes();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

const settings = { order: ['pack'], disabled: [] as string[] };
const importZip = (zip: Uint8Array) => importDictionary(engineArchive(zip), { size: zip.length, fallbackLang: 'ja' });

describe('the words of the meanings', () => {
  it('folds case, accents and ß, and keeps Japanese and Hangul as they are', () => {
    expect(fold('Straße Café ÜBER')).toBe('strasse cafe uber');
    expect(fold('がっこう 학교')).toBe('がっこう 학교');
    expect(meaningWords('to eat (a meal)')).toEqual(['eat', 'meal']);
    expect(meaningWords('to be')).toEqual(['to', 'be']);
  });

  it('answers as a search of every row would', async () => {
    const nouns = ['dog', 'house', 'boat', 'light', 'lighthouse', 'water', 'night'];
    const rows = Array.from({ length: 900 }, (_, i) => ({ i, term: `w${i}`, reading: i % 3 ? '' : `r${i}`, glosses: [`${nouns[i % 7]} ${nouns[(i * 5) % 6]}`, ...(i % 4 ? [] : [`to ${nouns[(i * 3) % 7]}`])] }));
    const builder = new WordIndexBuilder();
    for (let at = 0; at < rows.length; at += 200) builder.add(rows.slice(at, at + 200));
    const index = new WordIndex(await builder.finish('d'));
    for (const query of ['dog', 'light', 'house boat', 'lighth', 'water ni']) {
      const words = query.split(' ');
      const want = rows.filter((r) => words.every((w, i) => meaningWords(r.glosses.join(' ')).some((g) => (i === words.length - 1 ? g.startsWith(w) : g === w)))).map((r) => r.i);
      expect([...index.meaning(query, 9999)].sort((a, b) => a - b), query).toEqual(want);
    }
    expect(index.meaning('dog', 1).every((i) => rows[i]!.glosses.some((g) => g === 'to dog')), 'a meaning that is only the word comes first').toBe(true);
    for (const pattern of ['*9', '*89', '?8?', '*5*']) {
      const re = new RegExp(`^${pattern.replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
      expect(index.matching(pattern, 9999), pattern).toEqual(rows.filter((r) => re.test(r.term) || re.test(r.reading)).map((r) => r.i));
    }
    expect(index.matching('*nothing', 9)).toEqual([]);
  });

  it('puts a meaning that is just the word before one that has it', () => {
    expect(plainness(['dog'], 'dog')).toBe(0);
    expect(plainness(['dog (Canis familiaris); hound'], 'hound')).toBe(1);
    expect(plainness(['dog house'], 'dog')).toBe(2);
    expect(plainness(['stray dog'], 'dog')).toBe(3);
    expect(plainness(['to eat'], 'eat')).toBe(0);
  });
});

describe('searching imported dictionaries', () => {
  it('finds words by meaning, the plainest first, and patterns that start with a wildcard', async () => {
    await importZip(sampleDictionary());
    expect((await searchImported('ja', 'bridge', settings))[0]).toMatchObject({ terms: [], meanings: [{ term: '橋' }] });
    expect((await searchImported('ja', 'to eat', settings))[0]!.meanings![0]!.term).toBe('食べる');
    expect((await searchImported('ja', '*べる', settings))[0]!.terms.map((t) => t.term)).toEqual(['食べる']);
    expect((await searchImported('ja', '?し', settings))[0]!.terms.map((t) => t.term)).toEqual(['橋', '箸']);
    expect(await searchImported('ja', '*無い', settings)).toEqual([]);
    expect(await searchImported('ja', 'helicopter', settings)).toEqual([]);
  });

  it('makes the index of a dictionary imported before there was one, and removes it with the dictionary', async () => {
    const info = await importZip(makeZip({ 'index.json': JSON.stringify({ title: 'Old', revision: '1', format: 3, sourceLanguage: 'ja' }), 'term_bank_1.json': JSON.stringify([['灯台', 'とうだい', '', '', 0, ['lighthouse'], 1, '']]) }));
    const db = await openStore();
    const stored = () => new Promise<number>((resolve) => (db.transaction('wordIndex').objectStore('wordIndex').count().onsuccess = (e) => resolve((e.target as IDBRequest<number>).result)));
    await new Promise<void>((resolve) => {
      const tx = db.transaction('wordIndex', 'readwrite');
      tx.objectStore('wordIndex').clear();
      tx.oncomplete = () => resolve();
    });
    expect((await searchImported('ja', 'lighthouse', settings))[0]!.meanings![0]!.term).toBe('灯台');
    expect(await stored()).toBe(1);
    expect((await wordIndexRecord((await listDictionaries())[0]!)).rows).toBe(1);
    await deleteDictionary(info.id);
    expect(await stored()).toBe(0);
  });
});
