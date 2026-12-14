import { describe, expect, it } from 'vitest';
import {
  bankOf,
  contentLines,
  convertKanji,
  convertKanjiMeta,
  convertTermMeta,
  convertTerms,
  freqValue,
  guessLanguage,
  IMPORT_ERRORS,
  morae,
  parseIndex,
  pitchLevels,
  toHiragana,
} from '../../lib/dictionaries/yomitan.ts';

describe('index.json', () => {
  it('reads the fields mitaii uses', () => {
    const index = parseIndex('﻿' + JSON.stringify({ title: 'JMdict', revision: 'jmdict4', format: 3, sequenced: true, author: 'EDRDG', sourceLanguage: 'ja', frequencyMode: 'rank-based', extra: 1 }));
    expect(index).toMatchObject({ title: 'JMdict', revision: 'jmdict4', format: 3, sequenced: true, author: 'EDRDG', sourceLanguage: 'ja', frequencyMode: 'rank-based' });
  });

  it('accepts `version` for older dictionaries and numeric revisions', () => {
    expect(parseIndex(JSON.stringify({ title: 'Old', revision: 1, version: 1 }))).toMatchObject({ format: 1, revision: '1' });
  });

  it('explains what is wrong in plain words', () => {
    expect(() => parseIndex('{nope')).toThrow(IMPORT_ERRORS.badIndex);
    expect(() => parseIndex(JSON.stringify({ title: 'X', revision: '1', format: 9 }))).toThrow(/format 9/);
    expect(() => parseIndex(JSON.stringify({ revision: '1', format: 3 }))).toThrow(IMPORT_ERRORS.noTitle);
  });
});

describe('bank names', () => {
  it('tells banks apart, inside a folder too, and ignores other files', () => {
    expect(bankOf('term_bank_12.json')).toEqual({ kind: 'term', n: 12 });
    expect(bankOf('dict/term_meta_bank_1.json')).toEqual({ kind: 'termMeta', n: 1 });
    expect(bankOf('kanji_meta_bank_3.json')).toEqual({ kind: 'kanjiMeta', n: 3 });
    expect(bankOf('tag_bank_1.json')).toEqual({ kind: 'tag', n: 1 });
    expect(bankOf('index.json')).toBeUndefined();
    expect(bankOf('images/term_bank_1.png')).toBeUndefined();
  });
});

describe('term rows', () => {
  it('reads format 3 rows, with readings, tags, rules, score and sequence', () => {
    const [row] = convertTerms([['食べる', 'たべる', 'v1 vt', 'v1', 20, ['to eat'], 1358280, 'P ichi']], 3, 'd', 0);
    expect(row).toEqual({ dict: 'd', i: 0, term: '食べる', reading: 'たべる', tags: ['v1', 'vt'], rules: ['v1'], score: 20, glosses: ['to eat'], sequence: 1358280, termTags: ['P', 'ichi'] });
  });

  it('reads format 1 rows, where the glosses are the remaining fields', () => {
    const [row] = convertTerms([['犬', 'いぬ', 'n', '', 0, 'dog', 'snoop']], 1, 'd', 5);
    expect(row).toMatchObject({ i: 5, term: '犬', glosses: ['dog', 'snoop'], termTags: [] });
  });

  it('keeps an empty reading for words written in kana and drops a reading equal to the term', () => {
    const rows = convertTerms([['すし', '', '', '', 0, ['sushi'], 1, ''], ['ラーメン', 'ラーメン', '', '', 0, ['ramen'], 2, '']], 3, 'd', 0);
    expect(rows.map((r) => r.reading)).toEqual(['', '']);
  });

  it('reads "form of" rows and skips rows with nothing to show', () => {
    const rows = convertTerms([['食べた', 'たべた', '', '', 0, [['食べる', ['past']]], 1, ''], ['空', 'から', '', '', 0, [{ type: 'image', path: 'a.png' }], 2, ''], 'junk', [null]], 3, 'd', 0);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ term: '食べた', glosses: [], formOf: { term: '食べる', rules: ['past'] } });
  });

  it('flattens structured content to lines: lists and breaks split, ruby readings and images go', () => {
    const content = [
      { tag: 'div', content: [{ tag: 'span', data: { content: 'pos' }, content: 'noun' }] },
      { tag: 'ul', content: [{ tag: 'li', content: 'dog' }, { tag: 'li', content: ['a ', { tag: 'ruby', content: ['犬', { tag: 'rt', content: 'いぬ' }] }, ' kind'] }] },
      'line one',
      { tag: 'br' },
      'line two',
      { tag: 'img', path: 'x.png' },
      { tag: 'table', content: [{ tag: 'tr', content: [{ tag: 'td', content: 'a' }, { tag: 'td', content: 'b' }] }] },
    ];
    expect(contentLines(content)).toEqual(['noun', 'dog', 'a 犬 kind', 'line one', 'line two', 'a · b']);
    const [row] = convertTerms([['犬', 'いぬ', '', '', 0, [{ type: 'structured-content', content }, { type: 'text', text: ' plain ' }], 1, '']], 3, 'd', 0);
    expect(row!.glosses).toEqual(['noun', 'dog', 'a 犬 kind', 'line one', 'line two', 'a · b', 'plain']);
  });

  it('cuts very long lines', () => {
    const [line] = contentLines('x'.repeat(1000));
    expect(line!.length).toBe(400);
    expect(line!.endsWith('…')).toBe(true);
  });
});

describe('term metadata', () => {
  it('reads every frequency shape', () => {
    expect(freqValue(12)).toEqual({ value: 12, display: '12' });
    expect(freqValue('1,234')).toEqual({ value: 1234, display: '1,234' });
    expect(freqValue({ value: 5, displayValue: '5★' })).toEqual({ value: 5, display: '5★' });
    expect(freqValue({ value: 'x' })).toBeUndefined();
    const rows = convertTermMeta(
      [
        ['橋', 'freq', { reading: 'はし', frequency: { value: 1500, displayValue: '1500㋕' } }],
        ['橋', 'freq', 1500],
      ],
      'd',
      0,
    );
    expect(rows).toEqual([
      { dict: 'd', i: 0, term: '橋', mode: 'freq', reading: 'はし', freq: { value: 1500, display: '1500㋕' } },
      { dict: 'd', i: 1, term: '橋', mode: 'freq', freq: { value: 1500, display: '1500' } },
    ]);
  });

  it('reads pitch accent with nasal and devoiced morae, and IPA', () => {
    const rows = convertTermMeta(
      [
        ['好き', 'pitch', { reading: 'すき', pitches: [{ position: 2, devoice: 1, tags: ['adj'] }, { position: 'LHL', nasal: [2] }, { nope: 1 }] }],
        ['Hund', 'ipa', { reading: 'Hund', transcriptions: [{ ipa: '/hʊnt/', tags: ['de-DE'] }, { bad: 1 }] }],
        ['x', 'pitch', { pitches: [] }],
      ],
      'd',
      0,
    );
    expect(rows).toEqual([
      { dict: 'd', i: 0, term: '好き', mode: 'pitch', reading: 'すき', pitches: [{ position: 2, devoice: [1], tags: ['adj'] }, { position: 'LHL', nasal: [2] }] },
      { dict: 'd', i: 1, term: 'Hund', mode: 'ipa', reading: 'Hund', ipa: [{ ipa: '/hʊnt/', tags: ['de-DE'] }] },
    ]);
  });
});

describe('kanji rows', () => {
  it('reads formats 1 and 3', () => {
    expect(convertKanji([['橋', 'キョウ', 'はし', 'jouyou', ['bridge'], { strokes: 16 }]], 3, 'd', 0)[0]).toEqual({
      dict: 'd',
      i: 0,
      char: '橋',
      onyomi: ['キョウ'],
      kunyomi: ['はし'],
      tags: ['jouyou'],
      meanings: ['bridge'],
      stats: { strokes: '16' },
    });
    expect(convertKanji([['犬', 'ケン', 'いぬ いぬ-', '', 'dog', 'hound']], 1, 'd', 0)[0]).toMatchObject({ kunyomi: ['いぬ', 'いぬ-'], meanings: ['dog', 'hound'], stats: {} });
    expect(convertKanjiMeta([['橋', 'freq', 1200], ['x', 'other', 1]], 'd', 0)).toEqual([{ dict: 'd', i: 0, char: '橋', mode: 'freq', freq: { value: 1200, display: '1200' } }]);
  });
});

describe('language and pitch helpers', () => {
  it('guesses Japanese, Chinese and Korean from the words; leaves Latin script to the learner', () => {
    expect(guessLanguage(['食べる', '犬', 'すし', '橋'])).toBe('ja');
    expect(guessLanguage(['中国', '你好', '狗'])).toBe('zh');
    expect(guessLanguage(['사랑', '개'])).toBe('ko');
    expect(guessLanguage(['Hund', 'Katze'])).toBeUndefined();
  });

  it('splits morae and draws Tokyo pitch patterns', () => {
    expect(morae('きょうと')).toEqual(['きょ', 'う', 'と']);
    expect(morae('しゅっぱつ')).toEqual(['しゅ', 'っ', 'ぱ', 'つ']);
    expect(pitchLevels(3, 0)).toEqual([false, true, true, true]); // heiban: particle stays high
    expect(pitchLevels(3, 1)).toEqual([true, false, false, false]); // atamadaka
    expect(pitchLevels(3, 2)).toEqual([false, true, false, false]); // nakadaka
    expect(pitchLevels(2, 2)).toEqual([false, true, false]); // odaka: the particle drops
    expect(pitchLevels(3, 'LHHL')).toEqual([false, true, true, false]);
    expect(toHiragana('タベル・ヴ')).toBe('たべる・ゔ');
  });
});
