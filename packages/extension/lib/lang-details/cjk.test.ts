import type { Entry, Token } from '@mitaii/engine/view';
import { describe, expect, it } from 'vitest';
import { splitUsage, importantUsage } from '../dictionaries/usage-tags.ts';
import { cjk } from '../i18n/en/cjk.ts';
import { cjk as cjkDe } from '../i18n/locales/de/cjk.ts';
import { cjkWords } from '../i18n/en/cjkWords.ts';
import { cjkWords as cjkWordsDe } from '../i18n/locales/de/cjkWords.ts';
import { readingAndMeaning } from './characters.ts';
import { keigo, taiwanReading } from './cjk.ts';
import { FULL_GAP_EM, kanaOnly, spacingGap } from './spacing.ts';

const entry = (over: Partial<Entry>): Entry => ({ id: 1, headword: '', pos: ['verb'], senses: [], keys: [], ...over }) as Entry;
const token = (text: string, lemma = text) => ({ text, lemma }) as Token;

describe('keigo (LANG-39)', () => {
  it('names the plain verb beside a respectful or humble one', () => {
    const meshiagaru = entry({ headword: '召し上がる', senses: [{ glosses: ['to eat'], tags: ['v5r', 'vt', 'hon'] }] });
    expect(keigo(token('召し上がって', '召し上がる'), meshiagaru)).toEqual({ kind: 'hon', plain: ['食べる', '飲む'] });
    const ukagau = entry({ headword: '伺う', senses: [{ glosses: ['to ask'], tags: ['hum'] }, { glosses: ['to look for a chance'] }] });
    expect(keigo(token('伺い', '伺う'), ukagau)?.kind).toBe('hum');
  });
  it('finds it by another spelling of the entry', () => {
    const e = entry({ headword: 'いらっしゃる', forms: ['居らっしゃる'], senses: [{ glosses: ['to come'], tags: ['hon'] }] });
    expect(keigo(token('いらっしゃる'), e)?.plain).toContain('来る');
  });
  it('says nothing about the everyday meanings of the same verb', () => {
    const mieru = entry({ headword: '見える', senses: [{ glosses: ['to be seen'], tags: ['v1'] }, { glosses: ['to come'], tags: ['hon'] }] });
    expect(keigo(token('見える'), mieru, 0)).toBeUndefined();
    expect(keigo(token('見える'), mieru, 1)?.plain).toEqual(['来る']);
  });
});

describe('who says it, and where (LANG-14, LANG-39)', () => {
  it('names JMdict’s dialects and speakers', () => {
    expect(splitUsage(['v5r', 'ksb', 'fem', 'male', 'net-sl'])).toEqual({ usage: ['masculine', 'internet', 'kansai'], other: ['v5r', 'fem'] });
  });
  it('names the labels of CC-CEDICT and shows a regional word at once', () => {
    expect(splitUsage(['colloquial', 'taiwan', 'hong-kong']).usage).toEqual(['colloquial', 'taiwan', 'hongKong']);
    expect(importantUsage(['literary', 'taiwan'])).toEqual(['taiwan']);
  });
  it('gives the reading used in Taiwan with tone marks', () => {
    expect(taiwanReading(entry({ info: { twReading: 'jia3 qi2' } }))).toBe('jiǎ qí');
    expect(taiwanReading(entry({}))).toBeUndefined();
  });
});

describe('look-alikes in one line (DICT-23)', () => {
  it('gives one reading of each kind and the first meanings', () => {
    expect(readingAndMeaning({ kanji: { on: ['マツ', 'バツ'], kun: ['すえ', 'うら'], meanings: ['end', 'close', 'tip'] } })).toEqual({ reading: 'マツ、すえ', meaning: 'end, close' });
    expect(readingAndMeaning({ kanji: { on: [], kun: ['かた.る'], meanings: [] }, word: { reading: 'かたる', meanings: ['to talk'] } })).toEqual({ reading: 'かた', meaning: 'to talk' });
  });
});

describe('gaps between words written only in kana (LANG-40)', () => {
  const words = (...texts: string[]) => texts.map((text) => ({ text }));
  const kana = words('むかし', 'むかし', '、', 'おじいさん', 'が', 'いました');
  it('stay when every word is known', () => {
    expect(spacingGap('auto', 'ja', 1, kana)).toBe(FULL_GAP_EM);
    expect(spacingGap('auto', 'ja', 1, words('昔', '、', 'おじいさん', 'が', 'いました'))).toBe(0);
  });
  it('are for whole lines, not for a short answer, and never when turned off', () => {
    expect(kanaOnly('はい、そうだね')).toBe(false);
    expect(spacingGap('off', 'ja', 0, kana)).toBe(0);
    expect(spacingGap('auto', 'zh', 1, kana)).toBe(0);
  });
});

it('translates every string, with the same places in it', () => {
  const places = (x: unknown) => [...JSON.stringify(x).matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
  for (const [en, de] of [[cjk, cjkDe], [cjkWords, cjkWordsDe]] as [Record<string, unknown>, Record<string, unknown>][]) {
    for (const key of Object.keys(en)) expect(places(de[key]), key).toBe(places(en[key]));
  }
});
