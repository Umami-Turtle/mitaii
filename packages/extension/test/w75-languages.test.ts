// @vitest-environment jsdom
/** W75: the languages of wave 13 (LANG-62), Turkish endings (LANG-10), Hebrew points (LANG-09, LANG-63). */
import { describe, expect, it } from 'vitest';
import type { Entry, Token } from '@mitaii/engine/view';
import { articleFor } from '../lib/lang-details/article.ts';
import { formText, markedInLine, partLabel, plainOffset } from '../lib/lang-details/grammar.ts';
import { grammar as EN } from '../lib/i18n/en/grammar.ts';
import { grammar as DE } from '../lib/i18n/locales/de/grammar.ts';
import { tierHint } from '../lib/onboarding/tiers.ts';
import { appliesTo } from '../lib/per-language.ts';
import { wordWithArticle } from '../lib/anki-connect/mapping.ts';

const token = (text: string, more: Partial<Token> = {}): Token => ({ text, start: 0, end: text.length, isWord: true, ...more });

describe('what form a word is', () => {
  it('names forms of the new languages', () => {
    expect(formText('it', token('andranno', { lemma: 'andare', form: ['fut.3p'] }))).toBe('future (they)');
    expect(formText('pl', token('sprawach', { lemma: 'sprawa', form: ['loc.pl'] }))).toBe('locative plural');
    expect(formText('sv', token('resultatet', { lemma: 'resultat', form: ['sg.def'] }))).toBe('“the” form');
    expect(formText('sv', token('skrivit', { lemma: 'skriva', form: ['supn'] }))).toMatch(/har/);
    expect(formText('el', token('γράφω', { lemma: 'γράφω', form: ['prs.1s'] }))).toBeUndefined();
    expect(formText('uk', token('книжки', { lemma: 'книжка', form: ['gen.sg'] }))).toBe('genitive singular');
    expect(formText('he', token('דודי', { lemma: 'דוד', form: ['poss.1s'] }))).toBe('my');
  });
  it('explains Turkish endings one by one', () => {
    const t = token('evdekiler', { lemma: 'ev', itemKey: 'ev|noun' });
    expect(partLabel('tr', t, { text: 'de', label: 'attached', form: 'tr.in' })).toBe('in, at, on');
    expect(partLabel('tr', t, { text: 'kiler', label: 'attached', form: 'tr.ki+tr.pl' })).toBe('the one that is …, plural');
  });
  it('explains what is attached in Hebrew, Persian and Indonesian', () => {
    expect(partLabel('he', token('ושבבית'), { text: 'ש', label: 'attached', form: 'that' })).toBe('that, which');
    expect(partLabel('fa', token('کتاب‌هایم'), { text: 'هایم', label: 'attached', form: 'fa.pl+fa.1s' })).toMatch(/plural, my/);
    expect(partLabel('id', token('bukunya'), { text: 'nya', label: 'attached', form: 'id.3s' })).toMatch(/his/);
  });
  it('has words for every ending the engine takes off', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const source = (name: string) => readFileSync(resolve(process.cwd(), `../../crates/mitaii-core/src/lang/${name}.rs`), 'utf8');
    const codes = new Set<string>(['tr.command']);
    for (const [, code] of source('tr').matchAll(/^ {4}\([^"]+"[^"]+", "([a-z+]+)", \w+, [\d.]+\),$/gm)) for (const c of code!.split('+')) codes.add(`tr.${c}`);
    const more = source('more');
    for (const lang of ['fa', 'ur', 'id']) {
      const block = more.slice(more.indexOf(`        "${lang}" => (`)).split('\n        "')[0]!.split('        _ =>')[0]!;
      for (const [, code] of block.matchAll(/\("[^"]+", "([^"]+)", [\d.]+\)/g)) for (const c of code!.split('+')) codes.add(`${lang}.${c}`);
    }
    expect(codes.size).toBeGreaterThan(80);
    expect([...codes].filter((c) => !(`grammar.${c}` in EN) || !(`grammar.${c}` in DE))).toEqual([]);
  });
});

describe('articles', () => {
  it('knows the article a noun is learned with', () => {
    expect([['m', 'libro'], ['m', 'amico'], ['m', 'studente'], ['m', 'zio'], ['f', 'casa'], ['f', 'amica']].map(([g, n]) => articleFor('it', g, n!))).toEqual(['il', 'un', 'lo', 'lo', 'la', 'un’']);
    expect([articleFor('pt', 'f', 'casa'), articleFor('nl', 'n', 'huis'), articleFor('nl', 'c', 'tafel'), articleFor('sv', 'n', 'hus'), articleFor('el', 'f', 'μέρα'), articleFor('pl', 'f', 'sprawa')]).toEqual(['a', 'het', 'de', 'ett', 'η', undefined]);
    const card = (lang: string, headword: string, gender: string) => ({ lang, headword, pos: ['noun'], entry: { gender } }) as unknown as Parameters<typeof wordWithArticle>[0];
    expect(wordWithArticle(card('it', 'amica', 'f'))).toBe('un’amica');
    expect(wordWithArticle(card('sv', 'hus', 'n'))).toBe('ett hus');
  });
});

describe('marks on words not known yet', () => {
  it('shows Ukrainian stress and Hebrew points until the word is known', () => {
    const book = token('ספר', { marked: 'סֵפֶר' });
    expect(markedInLine('he', book, 'new', true)).toBe('סֵפֶר');
    expect(markedInLine('he', book, 'known', true)).toBeUndefined();
    expect(markedInLine('uk', token('молоко', { marked: 'молоко́' }), 'seen', true)).toBe('молоко́');
    expect(markedInLine('it', token('parlo', { marked: 'parlo' }), 'new', true)).toBeUndefined();
  });
  it('finds places in the text under the points', () => {
    expect([0, 2, 4].map((i) => plainOffset('סֵפֶר', 'ספר', i))).toEqual([0, 1, 2]);
  });
});

it('says honestly what each language can do', () => {
  for (const lang of ['it', 'pt', 'pl', 'uk', 'tr', 'el', 'he', 'fa', 'vi', 'nl', 'sv', 'hi', 'id', 'yue']) expect(tierHint(lang, 'good')).toBe(`tier.good.${lang}`);
  for (const lang of ['ur', 'lo', 'km', 'my', 'bo']) expect(tierHint(lang, 'basic')).toBe(`tier.basic.${lang}`);
  expect([appliesTo('gender', 'it'), appliesTo('gender', 'tr'), appliesTo('readings', 'he'), appliesTo('readings', 'it')]).toEqual([true, false, true, false]);
});

describe('W75: what the browser check found', () => {
  it('shows Jyutping as it is, never as pinyin', async () => {
    const { readingText } = await import('../lib/overlay/words.ts');
    expect(readingText('gam1 jat6', 'yue', 'pinyin')).toBe('gam1 jat6');
    expect(readingText('jin1 tian1', 'zh', 'pinyin')).toBe('jīn tiān');
  });

  it('leaves out a form it has no name for beside one it has', async () => {
    const { formText } = await import('../lib/lang-details/grammar.ts');
    const token = (form: string[]) => ({ text: 'compraram', start: 0, end: 9, isWord: true, lemma: 'comprar', form });
    expect(formText('pt', token(['pret.3p', '3p']))).toBe('simple past (they)');
    expect(formText('pt', token(['3p']))).toBe('they');
  });
});
