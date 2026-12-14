import type { Token } from '@mitaii/engine/view';
import { describe, expect, it } from 'vitest';
import { KOKORO_VOCAB } from './kokoro-vocab.ts';
import {
  chinesePhonemes,
  espeakPhonemes,
  espeakSentence,
  japanesePhonemes,
  kanaToKokoro,
  kokoroChunks,
  kokoroIds,
  numberedPinyin,
  piperIds,
  pinyinGroup,
  pinyinIds,
  sentences,
  spokenReading,
  surfaceReading,
} from './phonemes.ts';

let at = 0;
const word = (text: string, reading?: string, extra: Partial<Token> = {}): Token => {
  const start = at;
  at += text.length;
  return { text, start, end: at, isWord: true, ...(reading ? { reading } : {}), ...extra };
};
const punct = (text: string): Token => {
  const start = at;
  at += text.length;
  return { text, start, end: at, isWord: false };
};

describe('sentences', () => {
  it('splits into sentences and clauses, keeping the punctuation that ends each', () => {
    expect(sentences('Hallo, wie geht es dir? Gut.')).toEqual([
      [
        { clause: 'Hallo', end: ',', final: false },
        { clause: 'wie geht es dir', end: '?', final: true },
      ],
      [{ clause: 'Gut', end: '.', final: true }],
    ]);
    expect(sentences('Hund')).toEqual([[{ clause: 'Hund', end: '', final: false }]]);
    expect(sentences('你好。我们走吧！')).toHaveLength(2);
  });
});

describe('German phonemes for Piper', () => {
  // The Piper config of de_DE-thorsten-medium.
  const map: Record<string, number[]> = { _: [0], '^': [1], $: [2], ' ': [3], ',': [8], '?': [13], a: [14], c: [16], h: [20], i: [21], n: [26], 'ɪ': [74], '̧': [140], aʊ: [162], f: [19], r: [30], ˈ: [120] };

  it('drops eSpeak’s separators and language flags, decomposes ç and merges diphthongs', () => {
    const phonemes = espeakPhonemes('_ɪ_ç (en)f_r_ˈaʊ(de)', [['a', 'ʊ'], ['a', 'ɪ']]);
    expect(phonemes).toEqual(['ɪ', 'c', '̧', ' ', 'f', 'r', 'ˈ', 'aʊ']);
    expect(piperIds(phonemes, map)).toEqual([1, 0, 74, 0, 16, 0, 140, 0, 3, 0, 19, 0, 30, 0, 120, 0, 162, 0, 2]);
  });

  it('joins clauses with their punctuation as Piper does', () => {
    const out = espeakSentence([
      { phonemes: ['h', 'a'], end: ',', final: false },
      { phonemes: ['n', 'a'], end: '?', final: true },
    ]);
    expect(out).toEqual(['h', 'a', ',', ' ', 'n', 'a', '?']);
  });

  it('skips phonemes the voice does not know', () => {
    expect(piperIds(['a', '☃', 'n'], map)).toEqual([1, 0, 14, 0, 26, 0, 2]);
  });
});

describe('Chinese pinyin for Piper', () => {
  it('reads tone marks, numbers and CC-CEDICT spellings', () => {
    expect(numberedPinyin('bù hǎo yì si')).toEqual(['bu4', 'hao3', 'yi4', 'si5']);
    expect(numberedPinyin('Běi jīng')).toEqual(['bei3', 'jing1']);
    expect(numberedPinyin('lu:4 nǚ hai2')).toEqual(['lv4', 'nv3', 'hai2']);
    expect(numberedPinyin('yi1 dian3 r5')).toEqual(['yi1', 'dian3', 'er5']);
  });

  it('splits syllables into initial, final and tone, with Ø for none', () => {
    expect(pinyinGroup('zhang1')).toEqual(['zh', 'ang', '1']);
    expect(pinyinGroup('ai4')).toEqual(['Ø', 'ai', '4']);
    expect(pinyinGroup('er2')).toEqual(['Ø', 'er', '2']);
    expect(pinyinGroup('yu3')).toEqual(['y', 'u', '3']);
    expect(pinyinGroup('hello')).toBeUndefined();
  });

  it('pads after each syllable and pause, as the chaowen voice was trained', () => {
    const map = { '^': [1], $: [2], _: [0], Ø: [3], n: [10], h: [14], i: [39], ao: [32], '3': [66], '，': [72] };
    expect(pinyinIds(['n', 'i', '3', 'h', 'ao', '3', '，'], map)).toEqual([1, 10, 39, 66, 0, 14, 32, 66, 0, 72, 0, 2]);
  });

  it('turns analysed tokens into phonemes per sentence, punctuation included', () => {
    at = 0;
    const tokens = [word('你好', 'nǐ hǎo'), punct('，'), word('我们', 'wǒ men'), word('走', 'zǒu'), punct('。'), word('谢谢', 'xiè xie')];
    expect(chinesePhonemes(tokens)).toEqual([
      ['n', 'i', '3', 'h', 'ao', '3', '，', 'w', 'o', '3', 'm', 'en', '5', 'z', 'ou', '3', '。'],
      ['x', 'ie', '4', 'x', 'ie', '5'],
    ]);
  });
});

describe('Japanese phonemes for Kokoro', () => {
  it('maps kana as misaki’s cutlet table does', () => {
    expect(kanaToKokoro('きょう')).toBe('kʲoɯ');
    expect(kanaToKokoro('がっこう')).toBe('ɡaʔkoɯ');
    expect(kanaToKokoro('しんぶん')).toBe('ɕimbɯɴ');
    expect(kanaToKokoro('てんき')).toBe('teŋkʲi');
    expect(kanaToKokoro('コーヒー')).toBe('koːçiː');
    expect(kanaToKokoro('ちゃ')).toBe('ʨa');
    expect(kanaToKokoro('ふぁ')).toBe('ɸa');
  });

  it('writes long vowels as they are said, but keeps a verb’s final う', () => {
    expect(spokenReading('とうきょう')).toBe('とーきょー');
    expect(spokenReading('せんせい')).toBe('せんせー');
    expect(spokenReading('くうき')).toBe('くーき');
    expect(spokenReading('おもう', true)).toBe('おもう');
    expect(spokenReading('かう', true)).toBe('かう');
  });

  it('gives inflected words their own ending', () => {
    expect(surfaceReading({ text: '食べた', lemma: '食べる', reading: 'たべる' })).toBe('たべた');
    expect(surfaceReading({ text: '行きます', lemma: '行く', reading: 'いく' })).toBe('いきます');
    expect(surfaceReading({ text: '天気', lemma: '天気', reading: 'てんき' })).toBe('てんき');
    expect(surfaceReading({ text: 'ネコ' })).toBe('ねこ');
    expect(surfaceReading({ text: '猫' })).toBeUndefined();
  });

  it('says particles as particles and splits sentences', () => {
    at = 0;
    const tokens = [
      word('今日', 'きょう'),
      word('は', 'は', { pos: 'particle' }),
      word('いい'),
      word('天気', 'てんき'),
      word('です'),
      word('ね'),
      punct('。'),
      word('猫'),
      word('が', 'が', { pos: 'particle' }),
      word('好き', 'すき'),
      punct('！'),
    ];
    expect(japanesePhonemes(tokens)).toEqual(['kʲoː βa ii teŋkʲi desɨ ne.', 'ɡa sɨkʲi!']);
  });

  it('turns phonemes into Kokoro ids with a 0 at each end, within the model’s length', () => {
    const ids = kokoroIds('ne.', KOKORO_VOCAB);
    expect(ids[0]).toBe(0);
    expect(ids.at(-1)).toBe(0);
    expect(ids).toHaveLength(5);
    expect(kokoroIds('ne☃', KOKORO_VOCAB)).toHaveLength(4);
    const long = Array.from({ length: 200 }, () => 'kʲoː').join(' ');
    const chunks = kokoroChunks(long);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => [...c].length <= 400)).toBe(true);
    expect(chunks.join(' ')).toBe(long);
  });
});
