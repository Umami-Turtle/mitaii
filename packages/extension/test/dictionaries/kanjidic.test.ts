// @vitest-environment jsdom
/**
 * KANJIDIC2 in the Japanese pack (DICT-04): the facts read from a kanji entry, the learner's language,
 * the character breakdown preferring KANJIDIC, and the real pack and engine when they are built.
 * Also the real engine's side of LANG-23 (noun gender on tokens) and MINE-10 (ASS speakers).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { initEngine, loadLanguage, parseSubtitles, type Language } from '@mitaii/engine';
import type { Entry } from '@mitaii/engine/view';
import { beforeAll, describe, expect, it } from 'vitest';
import { inLanguage, isKanjiEntry, KANJI_KEY_PREFIX, kanjidicEntries, kanjiFacts, kanjiKey } from '../../lib/dictionaries/kanjidic.ts';
import { charactersBody, kanjiFactsLine } from '../../lib/dictionaries/render.ts';
import type { KanjiRow } from '../../lib/dictionaries/types.ts';

/** 語 as the pack stores it (crates/mitaii-pack/src/kanjidic.rs). */
const go: Entry = {
  id: 219_500,
  headword: '語',
  pos: ['kanji'],
  senses: [{ glosses: ['word', 'speech', 'language'] }],
  keys: [],
  info: { on: ['ゴ'], kun: ['かた.る', 'かた.らう'], strokes: '14', grade: '2', jlpt: '4', frequency: '301', 'meanings-fr': ['langage', 'mot'], 'meanings-pt': ['palavra'] },
};
const goWord: Entry = { id: 12, headword: '語', reading: 'ご', pos: ['noun', 'suffix'], senses: [{ glosses: ['language', 'word'] }], keys: [] };
const imported: KanjiRow = { dict: 'y1', i: 0, char: '語', onyomi: ['ギョ'], kunyomi: [], tags: [], meanings: ['from an imported dictionary'], stats: {} };

describe('KANJIDIC entries', () => {
  it('are keyed so no text finds them, and told apart from words', () => {
    expect(kanjiKey('語')).toBe('\u0001kanji:語');
    expect(KANJI_KEY_PREFIX.charCodeAt(0)).toBe(1);
    expect(isKanjiEntry(go)).toBe(true);
    expect(isKanjiEntry(goWord)).toBe(false);
    expect(isKanjiEntry(undefined)).toBe(false);
  });

  it('give readings, meanings and numbers', () => {
    expect(kanjiFacts(go)).toEqual({ on: ['ゴ'], kun: ['かた.る', 'かた.らう'], meanings: ['word', 'speech', 'language'], strokes: 14, grade: 2, jlpt: 4, frequency: 301 });
    expect(kanjiFacts(go, 'fr').meanings).toEqual(['langage', 'mot']);
    // No Spanish meaning for this one: English.
    expect(kanjiFacts(go, 'es').meanings).toEqual(['word', 'speech', 'language']);
    expect(kanjiFacts({ ...go, info: { on: 'コウ' }, senses: [] })).toEqual({ on: ['コウ'], kun: [], meanings: [] });
  });

  it('come in the learner’s language where KANJIDIC has it', () => {
    expect(inLanguage(go, 'pt')).toMatchObject({ senses: [{ glosses: ['palavra'] }], glossLang: 'pt' });
    expect(inLanguage(go, 'de')).toBe(go);
    expect(inLanguage(go, 'en')).toBe(go);
  });

  it('are asked for by their keys, for Japanese only', async () => {
    const asked: string[][] = [];
    const lookup = async (_lang: string, keys: string[]) => {
      asked.push(keys);
      return new Map([[kanjiKey('語'), [go]]]);
    };
    expect(await kanjidicEntries('ja', ['語', '本'], lookup, 'fr')).toEqual({ 語: { ...go, senses: [{ glosses: ['langage', 'mot'] }], glossLang: 'fr' } });
    expect(asked).toEqual([[kanjiKey('語'), kanjiKey('本')]]);
    expect(await kanjidicEntries('zh', ['语'], lookup, 'en')).toEqual({});
  });
});

describe('the character breakdown', () => {
  const text = (nodes: Node[]) => nodes.map((n) => (n as HTMLElement).textContent);

  it('prefers KANJIDIC, then an imported kanji dictionary, then the word entry', () => {
    const [withKanjidic] = charactersBody(['語'], 'ja', { 語: [go, goWord] }, [imported]) as HTMLElement[];
    expect(withKanjidic!.querySelector('.on')!.textContent).toBe('ゴ');
    expect(withKanjidic!.querySelector('.on')!.getAttribute('title')).toBe('On reading');
    expect(withKanjidic!.querySelector('.kun')!.textContent).toBe('かた-る、かた-らう');
    expect(withKanjidic!.querySelector('.char-meaning')!.textContent).toBe('word, speech, language');
    expect(withKanjidic!.querySelector('.char-facts')!.textContent).toBe('14 strokes · school year 2 · old JLPT level 4 · no. 301 in newspapers');

    expect(text(charactersBody(['語'], 'ja', { 語: [goWord] }, [imported]))).toEqual(['語ギョfrom an imported dictionary']);
    expect(text(charactersBody(['語'], 'ja', { 語: [goWord] }, []))).toEqual(['語ごlanguage; word']);
  });

  it('says the grade in words and leaves out what KANJIDIC lacks', () => {
    expect(kanjiFactsLine({ on: [], kun: [], meanings: [], strokes: 1 })).toBe('1 stroke');
    expect(kanjiFactsLine({ on: [], kun: [], meanings: [], grade: 8 })).toBe('everyday kanji (secondary school)');
    expect(kanjiFactsLine({ on: [], kun: [], meanings: [], grade: 9, frequency: 2400 })).toBe('used in names · no. 2,400 in newspapers');
    expect(kanjiFactsLine({ on: [], kun: [], meanings: [] })).toBe('');
  });
});

// ------------------------------------------------------------------ the real engine and packs

// Paths, not URLs: under jsdom `import.meta.url` is not a file URL.
const packs = join(import.meta.dirname, '../../public/packs');
const built = (lang: string) => existsSync(join(packs, lang, 'dictionary.pack'));

async function open(lang: string): Promise<Language> {
  const manifest = JSON.parse(await readFile(join(packs, lang, 'dictionary.json'), 'utf8')) as { tokenizer?: { dir: string; files: string[] } };
  const spec = manifest.tokenizer;
  const files = spec ? Object.fromEntries(await Promise.all(spec.files.map(async (f) => [f, new Uint8Array(await readFile(join(packs, lang, spec.dir, f)))] as const))) : undefined;
  return loadLanguage(new Uint8Array(await readFile(join(packs, lang, 'dictionary.pack'))), files);
}

describe('the real engine', () => {
  beforeAll(async () => {
    await initEngine(await readFile(join(import.meta.dirname, '../../../engine/pkg/mitaii_wasm_bg.wasm')));
  });

  it('names the speaker of an ASS line (MINE-10)', () => {
    const ass = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,Anna,0,0,0,,Hallo!\nDialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,Tschüss!\n';
    const cues = parseSubtitles(ass, 'a.ass').cues;
    expect(cues.map((c) => c.speaker)).toEqual(['Anna', undefined]);
  });

  it.skipIf(!built('de'))('gives German nouns their gender, in the plural too (LANG-23)', async () => {
    const de = await open('de');
    const [tokens] = de.analyze(['Der Hund sieht die Katzen und das Haus.']);
    const genders = Object.fromEntries(tokens!.filter((t) => t.isWord).map((t) => [t.text, t.gender]));
    expect(genders).toMatchObject({ Hund: 'm', Katzen: 'f', Haus: 'n', sieht: undefined, und: undefined });
    de.free();
  });

  it.skipIf(!built('ja'))('finds a kanji’s KANJIDIC entry by its key in the Japanese pack (DICT-04)', async () => {
    const ja = await open('ja');
    const found = ja.lookup([kanjiKey('語')]).get(kanjiKey('語'));
    // A pack built before KANJIDIC was added has none.
    if (found) {
      const facts = kanjiFacts(found[0]!);
      expect(facts).toMatchObject({ strokes: 14, grade: 2, jlpt: 4 });
      expect(facts.on).toContain('ゴ');
      expect(facts.meanings).toContain('word');
      // Words never come back as kanji entries.
      expect(ja.lookup(['語']).get('語')!.every((e) => !isKanjiEntry(e))).toBe(true);
    }
    ja.free();
  });
});
