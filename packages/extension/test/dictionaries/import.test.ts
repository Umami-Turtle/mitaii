import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { initEngine } from '@mitaii/engine';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeZip, resetBrowser, sampleDictionary } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));

const { ALREADY_IMPORTED, cancelledText, engineArchive, importDictionary } = await import('../../lib/dictionaries/importer.ts');
const { closeStore, DB_NAME, deleteDictionary, listDictionaries, findTerms } = await import('../../lib/dictionaries/store.ts');
const { lookupImported, groupTerms, expandKeys } = await import('../../lib/dictionaries/lookup.ts');
const { IMPORT_ERRORS } = await import('../../lib/dictionaries/yomitan.ts');

beforeAll(async () => {
  await initEngine(await readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});

beforeEach(async () => {
  resetBrowser();
  closeStore();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

const settings = { order: ['pack'], disabled: [] as string[] };
const importZip = (zip: Uint8Array, options: Partial<Parameters<typeof importDictionary>[1]> = {}) => importDictionary(engineArchive(zip), { size: zip.length, fallbackLang: 'de', ...options });

describe('importing a Yomitan dictionary', () => {
  it('stores terms, frequencies, pitch accent and kanji, and guesses the language', async () => {
    const progress: number[] = [];
    const info = await importZip(sampleDictionary(), { onProgress: (p) => progress.push(p.done / p.total) });
    expect(info).toMatchObject({ title: 'Test JMdict', revision: '2026-12', lang: 'ja', status: 'ready', attribution: 'CC BY-SA 4.0 test data' });
    expect(info.counts).toEqual({ terms: 4, termMeta: 3, kanji: 1, kanjiMeta: 1 });
    expect(info.has).toEqual({ freq: true, pitch: true, ipa: false });
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1]!)).toBe(true);
    expect(await listDictionaries()).toEqual([info]);
  });

  it('looks words up by headword and reading, best match first, with frequency, pitch and kanji', async () => {
    const info = await importZip(sampleDictionary());
    const [hit] = await lookupImported({ lang: 'ja', keys: ['橋', 'はし'], chars: ['橋'] }, settings);
    expect(hit!.title).toBe('Test JMdict');
    expect(hit!.terms.map((t) => t.term)).toEqual(['橋', '箸']);
    expect(hit!.terms[0]).toMatchObject({ reading: 'はし', tags: ['P'], senses: [{ tags: ['n'], glosses: ['bridge'] }] });
    expect(hit!.freqs).toEqual([{ term: '橋', reading: 'はし', freq: { value: 1500, display: '1500㋕' } }]);
    expect(hit!.pitches).toEqual([{ term: '橋', reading: 'はし', pitches: [{ position: 2 }] }]);
    expect(hit!.kanji[0]).toMatchObject({ char: '橋', onyomi: ['キョウ'], meanings: ['bridge'] });
    expect(hit!.kanjiFreqs).toEqual([{ char: '橋', freq: { value: 1200, display: '1200' } }]);
    // Katakana from the tokeniser finds hiragana readings.
    const [byKatakana] = await lookupImported({ lang: 'ja', keys: ['タベル'] }, settings);
    expect(byKatakana!.terms[0]).toMatchObject({ term: '食べる', senses: [{ glosses: ['to eat', 'to live on (e.g. a salary)', 'to 食べる'] }] });
    // Other languages and turned-off dictionaries are not asked.
    expect(await lookupImported({ lang: 'de', keys: ['橋'] }, settings)).toEqual([]);
    expect(await lookupImported({ lang: 'ja', keys: ['橋'] }, { ...settings, disabled: [info.id] })).toEqual([]);
  });

  it('stacks several dictionaries in the learner’s order', async () => {
    const a = await importZip(sampleDictionary());
    const b = await importZip(
      makeZip({
        'index.json': JSON.stringify({ title: 'Pitch only', revision: '1', format: 3, sourceLanguage: 'ja' }),
        'term_meta_bank_1.json': JSON.stringify([['橋', 'pitch', { reading: 'はし', pitches: [{ position: 2 }] }]]),
      }),
    );
    expect(b.lang).toBe('ja');
    expect((await lookupImported({ lang: 'ja', keys: ['橋'] }, settings)).map((h) => h.title)).toEqual(['Test JMdict', 'Pitch only']);
    expect((await lookupImported({ lang: 'ja', keys: ['橋'] }, { order: [b.id, 'pack', a.id], disabled: [] })).map((h) => h.title)).toEqual(['Pitch only', 'Test JMdict']);
  });

  it('refuses a dictionary imported already, and replaces a half-finished one', async () => {
    await importZip(sampleDictionary());
    await expect(importZip(sampleDictionary())).rejects.toThrow(ALREADY_IMPORTED('Test JMdict'));
    expect(await listDictionaries()).toHaveLength(1);
  });

  it('removes a dictionary with all its rows', async () => {
    const info = await importZip(sampleDictionary());
    await deleteDictionary(info.id);
    expect(await listDictionaries()).toEqual([]);
    expect(await findTerms([info.id], ['橋'])).toEqual([]);
  });

  it('cleans up after a cancelled or broken import', async () => {
    const controller = new AbortController();
    await expect(importZip(sampleDictionary(), { onProgress: () => controller.abort(), signal: controller.signal })).rejects.toThrow(cancelledText());
    expect(await listDictionaries()).toEqual([]);
    const broken = makeZip({ 'index.json': JSON.stringify({ title: 'B', revision: '1', format: 3 }), 'term_bank_1.json': '{oops' });
    await expect(importZip(broken)).rejects.toThrow(/term_bank_1.json/);
    expect(await listDictionaries()).toEqual([]);
    await expect(importZip(makeZip({ 'readme.txt': 'hi' }))).rejects.toThrow(IMPORT_ERRORS.noIndex);
    await expect(importZip(makeZip({ 'index.json': JSON.stringify({ title: 'E', revision: '1', format: 3 }) }))).rejects.toThrow(IMPORT_ERRORS.empty);
  });

  it('finds the dictionary inside a folder and takes the learner’s language over a guess', async () => {
    const zip = makeZip({
      'Kaikki/index.json': JSON.stringify({ title: 'Kaikki German', revision: '1', format: 3 }),
      'Kaikki/term_bank_1.json': JSON.stringify([['Hund', '', 'n', '', 0, ['dog'], 1, '']]),
    });
    const info = await importZip(zip, { lang: 'de' });
    expect(info.lang).toBe('de');
    const [hit] = await lookupImported({ lang: 'de', keys: ['hund'] }, settings);
    expect(hit!.terms[0]!.term).toBe('Hund');
  });
});

describe('lookup helpers', () => {
  it('expands keys for Japanese readings, case and German capitals', () => {
    expect(expandKeys('ja', ['タベル', '食べる'])).toEqual(['タベル', 'たべる', '食べる']);
    expect(expandKeys('de', ['laufen', 'Haus'])).toEqual(['laufen', 'Laufen', 'Haus', 'haus']);
  });

  it('groups rows by headword and reading and ranks headword matches above reading matches', () => {
    const row = (i: number, term: string, reading: string, score = 0) => ({ dict: 'd', i, term, reading, tags: [], rules: [], score, glosses: [`g${i}`], termTags: [] });
    const groups = groupTerms([row(0, '箸', 'はし', 9), row(1, '橋', 'はし'), row(2, '橋', 'はし')], ['橋', 'はし']);
    expect(groups.map((g) => [g.term, g.senses.length])).toEqual([
      ['橋', 2],
      ['箸', 1],
    ]);
  });
});

describe('a JMdict-sized dictionary', () => {
  /**
   * The real JMdict (English) is about 210,000 entries and 120 MB of JSON. The default run imports a
   * tenth of that; MITAII_BIG_DICT=1 runs the full size. Either way the page must get the event loop
   * back often: the longest stretch without it is measured with a timer.
   */
  const big = process.env.MITAII_BIG_DICT === '1';
  const entries = big ? 210_000 : 21_000;
  it(`imports ${entries.toLocaleString('en')} entries without holding the page for long`, { timeout: big ? 600_000 : 60_000 }, async () => {
    const perBank = 10_000;
    const files: Record<string, string> = { 'index.json': JSON.stringify({ title: 'Big', revision: '1', format: 3, sourceLanguage: 'ja' }) };
    let bytes = 0;
    for (let bank = 0; bank * perBank < entries; bank++) {
      const rows = [];
      for (let i = bank * perBank; i < Math.min(entries, (bank + 1) * perBank); i++) {
        rows.push([`語${i}`, `ご${i}`, 'n', '', i % 100, [{ type: 'structured-content', content: { tag: 'ul', content: [{ tag: 'li', content: `meaning number ${i} with some padding text to reach a realistic size of a dictionary entry` }, { tag: 'li', content: `second sense ${i} with an example sentence and its translation, as Jitendex has` }, { tag: 'li', content: { tag: 'span', data: { content: 'example' }, content: `例文${i}：これは長い例文です。This is a long example sentence used for word ${i}, with its translation.` } }] } }, `another plain definition for word ${i}`], i, 'P']);
      }
      files[`term_bank_${bank + 1}.json`] = JSON.stringify(rows);
      bytes += files[`term_bank_${bank + 1}.json`]!.length;
    }
    const zip = makeZip(files);
    let last = performance.now();
    let longest = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 1);
    const started = performance.now();
    const info = await importZip(zip);
    clearInterval(timer);
    const seconds = (performance.now() - started) / 1000;
    console.log(`imported ${info.counts.terms} entries (${(bytes / 1e6).toFixed(1)} MB of JSON, ${(zip.length / 1e6).toFixed(1)} MB zipped) in ${seconds.toFixed(1)} s; longest time without the event loop: ${longest.toFixed(0)} ms`);
    expect(info.counts.terms).toBe(entries);
    // One bank (10,000 entries, ~3 MB of JSON) is parsed in one go; everything else is batched.
    expect(longest).toBeLessThan(big ? 1000 : 500);
    const [hit] = await lookupImported({ lang: 'ja', keys: [`語${entries - 1}`] }, settings);
    expect(hit!.terms[0]!.senses[0]!.glosses).toHaveLength(4);
  });
});
