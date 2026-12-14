import { beforeAll, describe, expect, it } from 'vitest';
import { loadLanguage, shortGloss, type Language, type Token } from '../src/index';
import { hasPack, openLanguage, startEngine } from './helpers';

beforeAll(startEngine);

const words = (tokens: Token[]) => tokens.filter((t) => t.isWord);
const word = (tokens: Token[], text: string) => tokens.find((t) => t.text === text)!;

it('rejects bytes that are not a dictionary pack', () => {
  expect(() => loadLanguage(new Uint8Array([1, 2, 3]))).toThrow(/not a mitaii dictionary pack/);
});

describe.skipIf(!hasPack('de'))('German', () => {
  let de: Language;
  beforeAll(async () => {
    de = await openLanguage('de');
  });

  it('describes the pack', () => {
    expect(de.lang).toBe('de');
    expect(de.analyzer).toBe('de');
    expect(de.manifest).toMatchObject({ lang: 'de', glossLang: 'en', entries: 'dictionary.pack' });
    expect(de.manifest.entryCount).toBeGreaterThan(50_000);
  });

  it('analyses lines into tokens that cover the text', () => {
    const line = 'Er rührte den „Kaffee“ mit dem Löffel um.';
    const [tokens] = de.analyze([line]);
    expect(tokens!.map((t) => t.text).join('')).toBe(line);
    for (const t of tokens!) expect(line.slice(t.start, t.end)).toBe(t.text);
    expect(word(tokens!, 'rührte')).toMatchObject({ lemma: 'rühren', pos: 'verb', itemKey: 'rühren|verb' });
    expect(word(tokens!, 'dem')).toMatchObject({ lemma: 'der', pos: 'article' });
    expect(word(tokens!, 'Löffel').gloss).toBe('spoon');
    expect(word(tokens!, '„').isWord).toBe(false);
  });

  it('accepts lines with quotes, backslashes, line breaks and characters outside the basic plane', () => {
    const lines = ['"Ja", sagte er.\\ \n\tNein 😀 doch', '', '„Alles klar!“'];
    const result = de.analyze(lines);
    expect(result.map((tokens) => tokens.map((t) => t.text).join(''))).toEqual(lines);
    // Offsets count UTF-16 units, as JavaScript strings do.
    const doch = word(result[0]!, 'doch');
    expect(lines[0]!.slice(doch.start, doch.end)).toBe('doch');
    expect(result[1]).toEqual([]);
  });

  it('returns entries by id and by written form', () => {
    const [tokens] = de.analyze(['Der Kaffee ist heiß.']);
    const ids = word(tokens!, 'Kaffee').entryIds!;
    const entries = de.entries([...ids, 4_000_000_000]);
    expect(entries.map((e) => e.id)).toEqual(ids);
    expect(entries[0]).toMatchObject({ headword: 'Kaffee', pos: ['noun'], keys: [] });
    expect(entries[0]!.info?.gender).toBe('m');
    expect(shortGloss(entries[0]!)).toBe(word(tokens!, 'Kaffee').gloss);
    expect(shortGloss(entries[0]!, 10).length).toBeLessThanOrEqual(10);

    const found = de.lookup(['Kaffee', 'gibtesnicht', 'Käffchen"\\']);
    expect([...found.keys()]).toEqual(['Kaffee']);
    expect(found.get('Kaffee')!.map((e) => e.id)).toEqual(ids);
    expect([de.has('Kaffee'), de.has('gibtesnicht')]).toEqual([true, false]);
  });
});

describe.skipIf(!hasPack('ja'))('Japanese', () => {
  it('groups conjugated verbs and reads them', async () => {
    const ja = await openLanguage('ja');
    expect(ja.analyzer).toBe('ja');
    const [tokens] = ja.analyze(['野菜を無理やり食べさせられた。']);
    expect(words(tokens!).map((t) => t.text)).toEqual(['野菜', 'を', '無理やり', '食べさせられた']);
    expect(word(tokens!, '食べさせられた')).toMatchObject({
      lemma: '食べる',
      reading: 'たべさせられた',
      itemKey: '食べる|たべる',
      gloss: 'to eat',
      parts: [{ text: '食べ', lemma: '食べる' }, { text: 'させ', label: 'causative' }, { text: 'られ', label: 'passive / potential' }, { text: 'た', label: 'past' }],
    });
    ja.free();
  });

  it('falls back to generic analysis without its tokeniser files', async () => {
    const ja = await openLanguage('ja', false);
    expect(ja.analyzer).toBe('generic');
    expect(ja.analyze(['野菜']).flat().map((t) => t.text).join('')).toBe('野菜');
    ja.free();
  });

  it('reports which tokeniser file is missing', async () => {
    const { readFile } = await import('node:fs/promises');
    const pack = await readFile(new URL('../../extension/public/packs/ja/dictionary.pack', import.meta.url));
    expect(() => loadLanguage(pack, { 'metadata.json': new Uint8Array([1]) })).toThrow(/dict\.trie is missing/);
  });
});

describe.skipIf(!hasPack('zh'))('Chinese', () => {
  it('repairs the segmentation and adds pinyin', async () => {
    const zh = await openLanguage('zh');
    expect(zh.analyzer).toBe('zh');
    const [tokens] = zh.analyze(['我今天不想去上班。']);
    expect(words(tokens!).map((t) => [t.text, t.reading])).toEqual([['我', 'wǒ'], ['今天', 'jīn tiān'], ['不', 'bù'], ['想', 'xiǎng'], ['去', 'qù'], ['上班', 'shàng bān']]);
    expect(word(tokens!, '上班')).toMatchObject({ gloss: 'to go to work', itemKey: '上班', start: 6, end: 8 });
    zh.free();
  });
});

describe('without a dictionary', () => {
  it('still splits words and gives each an item key', async () => {
    const { splitWords } = await import('../src/index');
    const [tokens] = splitWords(['Bonjour, ça va ?']);
    expect(tokens!.filter((t) => t.isWord).map((t) => [t.text, t.itemKey])).toEqual([
      ['Bonjour', 'bonjour'],
      ['ça', 'ça'],
      ['va', 'va'],
    ]);
  });
});

describe.runIf(hasPack('ja'))('Japanese captions with spaces inside sentences', () => {
  it('keeps what is written apart as separate words', async () => {
    const ja = await openLanguage('ja');
    // From a real machine-translated YouTube track; this line once crashed the engine.
    const line = 'ちょっとだけコンピューターを見てみ ましょう 。';
    const [tokens] = ja.analyze([line]);
    expect(tokens!.map((t) => t.text).join('')).toBe(line);
    expect(words(tokens!).some((t) => t.text.includes(' '))).toBe(false);
    for (const t of tokens!) expect(line.slice(t.start, t.end)).toBe(t.text);
  });
});
