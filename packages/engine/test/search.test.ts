/**
 * W45 (DICT-18): the dictionary search through the WebAssembly engine, on the real packs when they
 * are built. Prints how long the index takes to build and each search takes, as measured here (Node's
 * WebAssembly, the same module the extension loads).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { loadLanguage, type Language } from '../src/index';
import { hasPack, openLanguage, startEngine } from './helpers';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

beforeAll(startEngine);

const heads = (lang: Language, query: string, meanings?: Language) => lang.entries(lang.search(query, 20, meanings).hits.map((h) => h.id)).map((e) => e.headword);

function timed<T>(what: string, run: () => T): T {
  const start = performance.now();
  const out = run();
  console.log(`${what}: ${(performance.now() - start).toFixed(1)} ms`);
  return out;
}

describe.skipIf(!hasPack('ja'))('Japanese pack', () => {
  let ja: Language;
  beforeAll(async () => {
    ja = await openLanguage('ja');
    timed('ja: search index built', () => ja.prepareSearch());
  });

  it('finds words by writing, reading, romaji, pattern and meaning, quickly', () => {
    const slowest: number[] = [];
    for (const [query, first] of [
      ['食べる', '食べる'],
      ['たべる', '食べる'],
      ['taberu', '食べる'],
      ['koohii', 'コーヒー'],
      ['食べ*', '食べる'],
      ['dog', '犬'],
      ['eat', '食べる'],
      ['た', 'た'],
    ] as const) {
      const start = performance.now();
      const result = ja.search(query, 50);
      slowest.push(performance.now() - start);
      console.log(`ja "${query}": ${slowest.at(-1)!.toFixed(1)} ms, ${result.total} found`);
      expect(ja.entries([result.hits[0]!.id])[0]!.headword).toBe(first);
    }
    expect(ja.search('taberu', 5).hits[0]).toMatchObject({ how: 'romaji', itemKey: '食べる|たべる', exact: true });
    expect(ja.search('dog', 5).hits[0]).toMatchObject({ how: 'meaning', sense: 0 });
    expect(ja.search('食*', 5).wildcard).toBe(true);
    // Typed queries stay under 100 ms (a leading `*` reads the whole index and is timed apart).
    expect(Math.max(...slowest)).toBeLessThan(100);
    timed('ja "*犬" (leading wildcard)', () => ja.search('*犬', 50));
  });

  const germanGlosses = fileURLToPath(new URL('../../extension/public/packs/ja/glosses-de.pack', import.meta.url));
  it.skipIf(!existsSync(germanGlosses))('finds meanings in the learner’s language from its gloss file', async () => {
    const de = loadLanguage(await readFile(germanGlosses));
    timed('ja: German meanings indexed', () => ja.prepareSearch(de));
    expect(timed('ja "Hund" in German meanings', () => heads(ja, 'Hund', de))[0]).toBe('犬');
  });
});

describe.skipIf(!hasPack('zh'))('Chinese pack', () => {
  it('finds words by pinyin with or without tones', async () => {
    const zh = await openLanguage('zh');
    timed('zh: search index built', () => zh.prepareSearch());
    for (const q of ['nihao', 'ni3hao3', 'nǐ hǎo']) expect(timed(`zh "${q}"`, () => heads(zh, q))[0]).toBe('你好');
    expect(heads(zh, 'horse')[0]).toBe('马');
  });
});

describe.skipIf(!hasPack('de'))('German pack', () => {
  it('finds words in any case, inflected, by pattern and by meaning', async () => {
    const de = await openLanguage('de');
    timed('de: search index built', () => de.prepareSearch());
    expect(timed('de "hund"', () => heads(de, 'hund'))[0]).toBe('Hund');
    expect(heads(de, 'Hunde')[0]).toBe('Hund');
    expect(heads(de, 'h?nd')).toContain('Hand');
    expect(heads(de, 'dog')[0]).toBe('Hund');
  });
});
