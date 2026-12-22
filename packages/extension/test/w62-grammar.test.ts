// @vitest-environment jsdom
/**
 * W62: Spanish, French, Russian, Korean, Arabic and Thai: what the popup and the line say about a word's form,
 * its pieces, its marks and tones (LANG-09, LANG-10, LANG-63, LANG-68, LANG-69).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Entry, Token } from '@mitaii/engine/view';
import { articleFor } from '../lib/lang-details/article.ts';
import { articleOrGender, formLine, formText, grammarLines, markedHeadword, markedInLine, nounGrammarIn, partLabel, plainOffset, quickGrammar, romanReading, speechLevel } from '../lib/lang-details/grammar.ts';
import { thaiSyllables, toneSpans } from '../lib/lang-details/tones.ts';
import { grammar as EN } from '../lib/i18n/en/grammar.ts';
import { grammar as DE } from '../lib/i18n/locales/de/grammar.ts';
import { isTestWord, type RankedWord } from '../lib/onboarding/wordlist.ts';
import { pseudoWords } from '../lib/onboarding/pseudo.ts';
import { levelsFor } from '../lib/onboarding/levels.ts';
import { tierHint } from '../lib/onboarding/tiers.ts';
import { appliesTo } from '../lib/per-language.ts';
import { normalizeOverlayWords } from '../lib/overlay/settings.ts';
import { wordWithArticle } from '../lib/anki-connect/mapping.ts';

const token = (text: string, more: Partial<Token> = {}): Token => ({ text, start: 0, end: text.length, isWord: true, ...more });
const entry = (headword: string, info: Record<string, string> = {}, more: Partial<Entry> = {}): Entry => ({ id: 1, headword, pos: ['noun'], senses: [], info, ...more }) as unknown as Entry;
const texts = (els: (HTMLElement | null)[]) => els.filter(Boolean).map((e) => e!.textContent);

describe('the form of a word', () => {
  it('names tense, mood and the persons that share it', () => {
    expect(formText('es', token('tuviera', { lemma: 'tener', form: ['impf.sbj.1s', 'impf.sbj.3s'] }))).toBe('past subjunctive (I; he, she, it)');
    expect(formText('es', token('dé', { lemma: 'dar', form: ['imp.ud'] }))).toBe('command (you (polite))');
  });
  it('names case and number, two readings at most', () => {
    expect(formText('ru', token('книги', { lemma: 'книга', form: ['gen.sg', 'nom.pl', 'acc.pl'] }))).toBe('genitive singular · nominative plural');
  });
  it('says nothing for the word as the dictionary lists it, or for languages it does not cover', () => {
    expect(formText('es', token('tener', { lemma: 'tener', form: ['inf'] }))).toBeUndefined();
    expect(formText('ru', token('книга', { lemma: 'книга', form: ['nom.sg'] }))).toBeUndefined();
    expect(formText('de', token('ging', { lemma: 'gehen', form: ['pst.3s'] }))).toBeUndefined();
    expect(formLine('es', token('tener'))).toBeNull();
  });
  it('names an Arabic case only when it is certain', () => {
    const open = ['acc.sg.con', 'nom.sg.con', 'gen.sg.con'];
    const his = token('وكتابه', { lemma: 'كتاب', form: open, itemKey: 'كتاب|noun', parts: [{ text: 'و', form: 'and' }, { text: 'كتاب', itemKey: 'كتاب|noun' }, { text: 'ه', form: 'poss.3sm' }] });
    expect(partLabel('ar', his, his.parts![1]!)).toBeUndefined();
    expect(formText('ar', token('كتابا', { lemma: 'كتاب', form: ['acc.sg'] }))).toBe('accusative');
    expect(formText('ar', token('كتب', { lemma: 'كتاب', form: ['pl', 'pl.pau', 'nom.pl', 'gen.pl'] }))).toBe('plural');
  });
  it('explains Thai particles', () => {
    expect(formLine('th', token('ครับ', { form: ['part.polite.m'] }))?.textContent).toMatch(/polite/i);
  });
});

describe('the pieces of a word', () => {
  it('says what Korean endings do and how politely', () => {
    const t = token('먹었습니다', { lemma: '먹다', form: ['past+formal'], itemKey: '먹다|verb', parts: [] });
    expect(partLabel('ko', t, { text: '었습니다', form: 'past+formal' })).toMatch(/past.*formal/);
    expect(speechLevel(t)).toMatch(/formal/);
  });
  it('says what is attached to an Arabic word', () => {
    const t = token('وكتابه', { lemma: 'كتاب' });
    expect(partLabel('ar', t, { text: 'و', form: 'and' })).toBe('and');
    expect(partLabel('ar', t, { text: 'ه', form: 'poss.3sm' })).toMatch(/his/);
    expect(partLabel('ar', t, { text: 'ه', form: 'obj.3sm' })).toMatch(/him/);
  });
  it('leaves other languages’ labels as they are', () => {
    expect(partLabel('de', token('Haustür'), { text: 'Haus', label: 'house' })).toBe('house');
  });
});

describe('gender and articles', () => {
  it('gives the article a noun is learned with', () => {
    expect(articleFor('de', 'n', 'Haus')).toBe('das');
    expect(articleFor('es', 'f', 'casa')).toBe('la');
    for (const noun of ['agua', 'hambre', 'águila', 'alma', 'hacha', 'arma', 'aula']) expect(articleFor('es', 'f', noun), noun).toBe('el');
    for (const noun of ['amiga', 'abeja', 'ciudad', 'actriz', 'hamaca', 'agencia']) expect(articleFor('es', 'f', noun), noun).toBe('la');
    expect(articleFor('fr', 'f', 'école')).toBe('une');
    expect(articleFor('fr', 'm', 'héros', true)).toBe('le');
    expect(articleFor('fr', 'm', 'homme')).toBe('un');
    expect(articleFor('ru', 'f', 'книга')).toBeUndefined();
    expect(articleOrGender('ru', 'f', 'книга')).toBe('feminine');
  });
  it('no longer gives nouns of other languages a German article', () => {
    expect(nounGrammarIn('ru', entry('книга', { gender: 'f' }))?.article).toBeUndefined();
    expect(nounGrammarIn('es', entry('casa', { gender: 'f', plural: 'casas' }))).toMatchObject({ article: 'la', plural: 'casas' });
    expect(wordWithArticle({ lang: 'es', headword: 'casa', pos: 'noun', entry: { senses: [], gender: 'f' } })).toBe('la casa');
    expect(wordWithArticle({ lang: 'ru', headword: 'книга', pos: 'noun', entry: { senses: [], gender: 'f' } })).toBe('книга');
  });
});

describe('the panel', () => {
  it('shows a Russian verb’s aspect and partner, and its cases', () => {
    const verb = entry('читать', { aspect: 'impf', partner: 'прочитать', governs: 'acc, в+prp' }, { pos: ['verb'] });
    expect(texts(quickGrammar('ru', token('читать'), verb)).join(' ')).toMatch(/↔ прочитать/);
    const rows = texts(grammarLines('ru', token('читать'), verb)).join(' | ');
    expect(rows).toMatch(/прочитать/);
    expect(rows).toMatch(/accusative · в \+ prepositional/);
  });
  it('marks words of the learned language as such', () => {
    expect(texts(grammarLines('ru', token('книга'), entry('книга', { gender: 'f' }))).join()).toMatch(/feminine/);
    expect(texts(grammarLines('es', token('casa'), entry('casa', { gender: 'f' }))).join()).not.toMatch(/feminine/);
    const el = grammarLines('ar', token('كتب'), entry('كتاب', { plural: 'كُتُب', pluralKind: 'broken', root: 'ك ت ب' }));
    for (const w of el.flatMap((e) => [...e.querySelectorAll<HTMLElement>('[lang]')])) expect([w.lang, w.dir]).toEqual(['ar', 'rtl']);
    expect(texts(el).join(' ')).toMatch(/كُتُب/);
  });
  it('shows the headword with its marks and its Latin letters', () => {
    const lock = entry('замок', { roman: 'zamók' }, { forms: ['замо́к'] });
    expect(markedHeadword('ru', lock)).toBe('замо́к');
    expect(markedHeadword('es', entry('casa', {}, { forms: ['casas'] }))).toBeUndefined();
    expect(romanReading('ru', token('замка'), lock)?.textContent).toBe('zamók');
    expect(romanReading('de', token('Haus', { roman: 'x' }), undefined)).toBeNull();
  });
});

describe('marks in the line', () => {
  const lock = token('замок', { marked: 'замо́к' });
  it('fades as the word is learned, and can be switched off', () => {
    expect(markedInLine('ru', lock, 'new', true)).toBe('замо́к');
    expect(markedInLine('ru', lock, 'learning', true)).toBe('замо́к');
    expect(markedInLine('ru', lock, 'known', true)).toBeUndefined();
    expect(markedInLine('ru', lock, 'new', false)).toBeUndefined();
    expect(markedInLine('th', token('สวัสดี', { marked: 'ส·วัส·ดี' }), 'new', true)).toBeUndefined();
    expect(normalizeOverlayWords(undefined).wordMarks).toBe(true);
    expect(normalizeOverlayWords({ wordMarks: false }).wordMarks).toBe(false);
  });
  it('finds the character of the line under a marked word', () => {
    const shown = 'замо́к';
    expect([...shown].map((_, i) => plainOffset(shown, 'замок', i))).toEqual([0, 1, 2, 3, 4, 4]);
    const arabic = 'كِتَاب';
    expect(plainOffset(arabic, 'كتاب', arabic.length - 1)).toBe(3);
  });
});

describe('Thai tones', () => {
  it('colours each syllable, the middle tone not at all', () => {
    const t = token('สวัสดี', { marked: 'ส·วัส·ดี', tones: [3, 3, 5] });
    expect(thaiSyllables(t)).toEqual([{ text: 'ส', tone: 3 }, { text: 'วัส', tone: 3 }, { text: 'ดี', tone: 5 }]);
    expect(toneSpans(t, true)!.map((s) => s.className)).toEqual(['tn tn3', 'tn tn3', 'tn']);
    expect(toneSpans(token('มา', { tones: [5] }), true)!.map((s) => s.textContent)).toEqual(['มา']);
  });
  it('colours nothing when the cuts and the tones do not agree', () => {
    expect(toneSpans(token('สวัสดี', { marked: 'สวัส·ดี', tones: [3, 3, 5] }), true)).toBeUndefined();
    expect(toneSpans(token('สวัสดี'), true)).toBeUndefined();
  });
});

describe('the welcome page', () => {
  const w = (headword: string, pos = 'noun') => ({ id: 1, headword, pos: [pos], rank: 10, common: true, key: headword }) as RankedWord;
  // Scripts without capital letters are their own upper case, which once ruled out every word of theirs.
  it.each([
    ['ko', 'Hangul', ['학교', '먹다', '사랑하다'], ['물', 'TV', '학교 가다', '3월']],
    ['th', 'Thai', ['น้ำ', 'ภาษา', 'ไป'], ['ก', 'SMS', '๑๒']],
    ['ar', 'Arabic', ['كتاب', 'مدرسة', 'قال'], ['في', 'TV', 'كتاب جديد', '١٢٣']],
    ['ru', 'Cyrillic', ['книга', 'что'], ['США', 'на', 'из-за']],
    ['es', 'Latin', ['casa', 'año'], ['ONU', 'ir']],
  ])('takes ordinary %s words (%s) into the vocabulary check', (lang, _script, yes, no) => {
    for (const word of yes) expect(isTestWord(lang, w(word)), word).toBe(true);
    for (const word of no) expect(isTestWord(lang, w(word)), word).toBe(false);
  });
  it('has levels to choose from in all six languages', () => {
    for (const lang of ['es', 'fr', 'ru', 'ko', 'ar', 'th']) expect(levelsFor(lang).length, lang).toBe(6);
  });
  it('never makes up a rude word', () => {
    // Halves that give "cunt" and "cuton" among others.
    const words = Array.from({ length: 24 }, (_, i) => ['cube', 'saunt', 'curé', 'jeunta'][i % 4]!);
    let n = 0;
    const made = pseudoWords('fr', { has: () => false, matchAt: () => 0 }, { random: () => (n = (n * 7 + 0.137) % 1), count: 40, words });
    expect(made.length).toBeGreaterThan(0);
    expect(made.filter((w) => /cunt/.test(w))).toEqual([]);
  });
  it('makes up words from the language’s own', () => {
    const real = ['madera', 'camino', 'ventana', 'pelota', 'cabeza', 'dinero', 'semana', 'zapato', 'cocina', 'camisa', 'tomate', 'paloma', 'moneda', 'salida', 'comida', 'verano', 'bebida', 'cadena', 'figura', 'gusano', 'medida'];
    let n = 0;
    const random = () => (n = (n * 16807 + 11) % 2147483647) / 2147483647;
    const made = pseudoWords('es', { has: (t) => real.includes(t), matchAt: () => 0 }, { random, count: 8, words: real, avoid: new Set(real) });
    expect(made).toHaveLength(8);
    for (const word of made) expect(real).not.toContain(word);
  });
  it('says what Good support means for each language', () => {
    for (const lang of ['es', 'fr', 'ru', 'ko', 'ar', 'th']) expect(tierHint(lang, 'good')).toBe(`tier.good.${lang}`);
    expect(tierHint('it', 'good')).toBe('tier.goodHint');
    expect(tierHint('ko', 'basic')).toBe('tier.basicHint');
  });
});

describe('settings and strings', () => {
  it('offers gender colours and readings where they do something', () => {
    expect(['es', 'fr', 'ru', 'ar'].every((l) => appliesTo('gender', l))).toBe(true);
    expect(['ko', 'th', 'ja'].some((l) => appliesTo('gender', l))).toBe(false);
    expect(['es', 'fr'].some((l) => appliesTo('readings', l))).toBe(false);
  });
  let codes: string[] = [];
  beforeAll(async () => {
    // Every code the engine's language modules can give a piece must have words in both languages.
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const src = await readFile(join(process.cwd(), '../../crates/mitaii-core/src/lang/ko.rs'), 'utf8');
    codes = [...new Set([...src.matchAll(/On::(?:Stem|Eu|Eo), "[^"]*", "([a-z.+]+)"/g)].flatMap((m) => m[1]!.split('+')))];
  });
  it('has words for every Korean ending the engine names', () => {
    expect(codes.length).toBeGreaterThan(20);
    for (const code of codes) expect(partLabel('ko', token('x'), { text: 'x', form: code }), code).toBeTruthy();
  });
  it('says everything in German too', () => {
    expect(Object.keys(DE).sort()).toEqual(Object.keys(EN).sort());
  });
});
