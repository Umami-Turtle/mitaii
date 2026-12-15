import type { Token } from '@mitaii/engine/view';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  accentPhrase,
  japanesePiperPhonemes,
  japaneseWordPhonemes,
  kanaMorae,
  lemmaReading,
  openJtalkToIpa,
  parseAccentList,
  politeAccent,
} from './openjtalk-phonemes.ts';

/** Tokens as the ja pack's analysis gives them: [text, reading, part of speech, lemma]. */
function line(words: [string, string | null, string | null, string | null][]): Token[] {
  let at = 0;
  return words.map(([text, reading, pos, lemma]) => {
    const start = at;
    at += text.length;
    return { text, start, end: at, isWord: reading !== null, ...(reading ? { reading } : {}), ...(pos ? { pos } : {}), ...(lemma ? { lemma } : {}) };
  });
}

const accents = parseAccentList(readFileSync(new URL('./vendor/ja-accent.txt', import.meta.url), 'utf8'));
const joined = (sentences: string[][]) => sentences.map((s) => s.join('')).join(' | ');

describe('kana to OpenJTalk phones', () => {
  it('splits readings into morae, with digraphs, small kana, ん, っ and long vowels', () => {
    expect(kanaMorae('きょう')).toEqual([['ky', 'o'], ['u']]);
    expect(kanaMorae('トーキョー')).toEqual([['t', 'o'], ['o'], ['ky', 'o'], ['o']]);
    expect(kanaMorae('がっこう')).toEqual([['g', 'a'], ['cl'], ['k', 'o'], ['u']]);
    expect(kanaMorae('しんぶん')).toEqual([['sh', 'i'], ['N'], ['b', 'u'], ['N']]);
    expect(kanaMorae('ちゃ ふぁ てぃ じゅ つ')).toEqual([['ch', 'a'], ['f', 'a'], ['t', 'i'], ['j', 'u'], ['ts', 'u']]);
    expect(kanaMorae('ヴァイオリン')).toEqual([['v', 'a'], ['i'], ['o'], ['r', 'i'], ['N']]);
  });

  it('maps phones to Piper’s IPA, one code point each, keeping prosody marks', () => {
    expect(openJtalkToIpa(['ky', 'o', '↓', 'o', 'w', 'a', '#', 'N', 'cl', 'ch', 'i', 'j', 'u', 'ts', 'u', ',', '?'])).toEqual(['k', 'ʲ', 'o', '↓', 'o', 'w', 'a', '#', 'ɴ', 'ʔ', 't', 'ɕ', 'i', 'd', 'ʑ', 'ɯ', 't', 's', 'ɯ', ',', '?']);
  });
});

describe('pitch accent', () => {
  it('marks a phrase as Piper derives it from OpenJTalk: rise after the first mora, fall after the nucleus', () => {
    const ame = kanaMorae('あめが');
    expect(accentPhrase(ame, 1).join(' ')).toBe('a ↓ m e g a'); // 雨が: HLL
    expect(accentPhrase(ame, 0).join(' ')).toBe('a ↑ m e g a'); // 飴が: LHH
    expect(accentPhrase(kanaMorae('はしの'), 2).join(' ')).toBe('h a ↑ sh i ↓ n o'); // 橋の: LHL
    expect(accentPhrase(kanaMorae('はし'), 2).join(' ')).toBe('h a ↑ sh i'); // odaka: the fall is after the phrase
    expect(accentPhrase(kanaMorae('き'), 1).join(' ')).toBe('k i');
  });

  it('gives polite endings their own nucleus', () => {
    expect(politeAccent(kanaMorae('のみます'))).toBe(3);
    expect(politeAccent(kanaMorae('いきました'))).toBe(3);
    expect(politeAccent(kanaMorae('しれません'))).toBe(4);
    expect(politeAccent(kanaMorae('いきませんでした'))).toBe(4);
    expect(politeAccent(kanaMorae('いきましょー'))).toBe(3);
    expect(politeAccent(kanaMorae('たべる'))).toBeUndefined();
    expect(politeAccent(kanaMorae('ます'))).toBeUndefined();
  });

  it('reads the accent list, and finds an inflected word by its dictionary form', () => {
    const list = parseAccentList('# comment\n雨\tあめ\t1\n食べる\tたべる\t2\nbroken line\n');
    expect(list('雨', 'あめ')).toBe(1);
    expect(list('飴', 'あめ')).toBe(0);
    expect(lemmaReading({ text: '飲みます', lemma: '飲む' }, 'のみます')).toBe('のむ');
    expect(lemmaReading({ text: '食べた', lemma: '食べる' }, 'たべた')).toBe('たべる');
    expect(lemmaReading({ text: '猫', lemma: '猫' }, 'ねこ')).toBe('ねこ');
    expect(accents('今日', 'きょう')).toBe(1);
    expect(accents('東京', 'とうきょう')).toBe(0);
  });
});

describe('Japanese lines to Piper phonemes', () => {
  // Expected strings: Piper's own phonemiser (piper1-gpl phonemize_japanese.py with pyopenjtalk-plus) on the same text.
  it('matches OpenJTalk on everyday sentences, accents included', () => {
    expect(joined(japanesePiperPhonemes(line([['今日', 'きょう', 'noun', '今日'], ['は', 'は', 'particle', 'は'], ['良い', 'よい', 'adj', '良い'], ['天気', 'てんき', 'noun', '天気'], ['です', 'です', 'aux', 'です'], ['ね', 'ね', 'particle', 'ね'], ['。', null, null, null]]), accents))).toBe(
      'kʲo↓owa#jo↓i#te↓ɴkidesɯne.',
    );
    expect(
      joined(japanesePiperPhonemes(line([['明日', 'あした', 'noun', '明日'], ['は', 'は', 'particle', 'は'], ['雨', 'あめ', 'noun', '雨'], ['が', 'が', 'particle', 'が'], ['降る', 'ふる', 'verb', '降る'], ['かも', 'かも', 'particle', 'かも'], ['しれません', 'しれる', 'verb', 'しれる'], ['。', null, null, null]]), accents)),
    ).toBe('a↑ɕita↓wa#a↓meɡa#ɸɯ↓ɾɯkamo#ɕi↑ɾemase↓ɴ.');
    expect(joined(japanesePiperPhonemes(line([['私', 'わたし', 'noun', '私'], ['は', 'は', 'particle', 'は'], ['毎朝', 'まいあさ', 'noun', '毎朝'], ['コーヒー', 'こーひー', 'noun', 'コーヒー'], ['を', 'を', 'particle', 'を'], ['飲みます', 'のみます', 'verb', '飲む'], ['。', null, null, null]]), accents))).toBe(
      'wa↑taɕiwa#ma↓iasa#ko↑ohi↓io#no↑mima↓sɯ.',
    );
  });

  it('says everything flat but the polite endings without the accent list', () => {
    expect(joined(japanesePiperPhonemes(line([['今日', 'きょう', 'noun', '今日'], ['は', 'は', 'particle', 'は'], ['良い', 'よい', 'adj', '良い'], ['天気', 'てんき', 'noun', '天気'], ['です', 'です', 'aux', 'です'], ['ね', 'ね', 'particle', 'ね'], ['。', null, null, null]])))).toBe(
      'kʲo↑owa#jo↑i#te↑ɴkidesɯne.',
    );
  });

  it('ends a question with ?, pauses at 、, splits sentences, and leaves out words without a reading', () => {
    const tokens = line([['えっ', 'えっ', 'intj', 'えっ'], ['、', null, null, null], ['そう', 'そう', 'adv', 'そう'], ['です', 'です', 'aux', 'です'], ['か', 'か', 'particle', 'か'], ['？', null, null, null], ['ＡＢＣ', null, null, null], ['猫', 'ねこ', 'noun', '猫'], ['。', null, null, null]]);
    // OpenJTalk says e↓ʔ and so↑odesɯ↓ka?: interjections and question endings are not in the list.
    expect(japanesePiperPhonemes(tokens, accents).map((s) => s.join(''))).toEqual(['e↑ʔ,so↑odesɯka?', 'ne↓ko.']);
  });

  it('reads verbs as they are written, keeping a dictionary form’s final う and lengthening volitional ones', () => {
    expect(joined(japanesePiperPhonemes(line([['会いましょう', 'あいましょう', 'verb', '会う'], ['か', 'か', 'particle', 'か'], ['？', null, null, null]]), accents))).toBe('a↑ima↓ɕooka?');
    expect(joined(japanesePiperPhonemes(line([['思う', 'おもう', 'verb', '思う']]), accents))).toBe('o↑mo↓ɯ.');
  });

  it('says a single reading for the word panel', () => {
    expect(japaneseWordPhonemes('たべる', 2).join('')).toBe('ta↑be↓ɾɯ.');
    expect(japaneseWordPhonemes('トウキョウ').join('')).toBe('to↑okʲoo.');
    expect(japaneseWordPhonemes('')).toEqual([]);
  });
});
