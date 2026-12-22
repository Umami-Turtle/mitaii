/** W64: dictation as a review question (SRS-33), guess first (DICT-13) and example sentences (SRS-32), pure parts. */
import type { Token } from '@mitaii/engine';
import { describe, expect, it } from 'vitest';
import type { Card, Scene } from '../lib/cards.ts';
import { askedByEar } from '../lib/knowledge/listening.ts';
import { compareDictation } from '../lib/library/dictation.ts';
import { seededRandom } from '../lib/onboarding/vocab-test.ts';
import { dictationRating, heardAndMissed } from '../lib/review/dictation.ts';
import { licenceUrl, readExamples, type ExampleFile } from '../lib/review/examples.ts';
import { gist, guessCandidates, guessSeed, makeGuess, shortMeaning, type GuessWord } from '../lib/review/guess.ts';
import { chooseQuestion, DEFAULT_KIND_OPTIONS, dictatable, sourceGroup, type KindOptions, type ReviewKind } from '../lib/review/kinds.ts';
import { DEFAULT_REVIEW_SETTINGS, normalize } from '../lib/review/settings.ts';

const LINE = 'Der Hund schläft heute im Garten.';
const tokens = (line: string): Token[] => [...line.matchAll(/\p{L}+/gu)].map((m) => ({ text: m[0], start: m.index!, end: m.index! + m[0].length, isWord: true, itemKey: m[0].toLowerCase() }));
const scene = (over: Partial<Scene> = {}): Scene => ({ id: 's1', sentence: LINE, marks: [[27, 33]], source: { site: 'youtube', id: 'v', title: 'V', url: '', startMs: 0, endMs: 1 }, hasFrame: false, hasAudio: true, at: 1, ...over });
const card = (stability: number, reps: number, over: Partial<Card> = {}): Card => ({ id: 'c', lang: 'de', kind: 'word', itemKey: 'garten', headword: 'Garten', gloss: 'garden', scenes: [scene()], created: 1, status: 'review', due: 1, memory: { stability, difficulty: 5, stabilityFast: stability, lastReview: 1, due: 2, reps, lapses: 0 }, ...over });
const ON: KindOptions = { ...DEFAULT_KIND_OPTIONS, dictation: true };
const kinds = (c: (reps: number) => Card, options = ON): Set<ReviewKind> => new Set(Array.from({ length: 12 }, (_, i) => chooseQuestion(c(i), options).kind));

describe('dictation as a question (SRS-33)', () => {
  it('is opt-in, for stable cards with a line to hear', () => {
    expect(DEFAULT_REVIEW_SETTINGS.dictation).toBe(false);
    expect(normalize({ dictation: true }).dictation).toBe(true);
    expect(normalize({ dictation: 'yes' as unknown as boolean }).dictation).toBe(false);
    expect(kinds((r) => card(15, r))).toContain('dictation');
    expect(kinds((r) => card(15, r), DEFAULT_KIND_OPTIONS)).not.toContain('dictation');
    expect(kinds((r) => card(13, r))).not.toContain('dictation');
    expect(kinds((r) => card(15, r, { scenes: [scene({ hasAudio: false })] }))).not.toContain('dictation');
    // Sentence cards too; pattern cards are asked as patterns.
    expect(kinds((r) => card(15, r, { kind: 'sentence' }))).toContain('dictation');
    expect(kinds((r) => card(15, r, { kind: 'pattern' }))).toEqual(new Set(['pattern']));
  });

  it('takes lines short enough to hold in the head, and never the word alone', () => {
    expect(dictatable({ sentence: LINE }, { lang: 'de', headword: 'Garten' })).toBe(true);
    expect(dictatable({ sentence: 'Garten' }, { lang: 'de', headword: 'Garten' })).toBe(false);
    expect(dictatable({ sentence: Array(13).fill('so').join(' ') }, { lang: 'de', headword: 'Garten' })).toBe(false);
    expect(dictatable({ sentence: '今日は天気がいいですね。' }, { lang: 'ja', headword: '天気' })).toBe(true);
    expect(dictatable({ sentence: '今日は天気がいいですね。'.repeat(3) }, { lang: 'ja', headword: '天気' })).toBe(false);
    const long = scene({ id: 'long', sentence: Array(20).fill('so').join(' '), at: 0 });
    for (let r = 0; r < 12; r++) {
      const q = chooseQuestion(card(15, r, { scenes: [long, scene()] }), ON);
      if (q.kind === 'dictation') expect(q.scene.id).toBe('s1');
    }
  });

  it('counts as asked by ear', () => {
    const reps = Array.from({ length: 6 }, (_, i) => i).find((r) => chooseQuestion(card(15, r), ON).kind === 'dictation')!;
    expect(askedByEar(card(15, reps), ON)).toBe(true);
  });

  const rate = (typed: string, over: Partial<Card> = {}) => dictationRating(card(15, 1, over), scene(), compareDictation(typed, LINE, 'de', tokens(LINE)));
  it("suggests the answer from the card's own word", () => {
    expect(rate(LINE)).toBe('good');
    expect(rate('der hund schlaeft heute im garten')).toBe('good');
    // The word is right, one other is missed: still remembered.
    expect(rate('Der Hund schläft im Garten')).toBe('good');
    // The word itself slipped, or was missed.
    expect(rate('Der Hund schläft heute im Gartem')).toBe('hard');
    expect(rate('Der Hund schläft heute im')).toBe('again');
    // Only the word was caught.
    expect(rate('Garten')).toBe('hard');
    expect(rate('')).toBe('again');
  });
  it('follows the whole line for a sentence card', () => {
    expect(rate(LINE, { kind: 'sentence' })).toBe('good');
    expect(rate('Der Hund schläft heute im', { kind: 'sentence' })).toBe('hard');
    expect(rate('Hund', { kind: 'sentence' })).toBe('again');
  });
  it("records the line's other words, each once", () => {
    const result = compareDictation('Der Hund schläft im Garten', LINE, 'de', tokens(LINE));
    expect(heardAndMissed({ itemKey: 'garten' }, result)).toEqual({ caught: ['der', 'hund', 'schläft', 'im'], missed: ['heute'] });
    const twice = compareDictation('Der Hund', 'Der Hund sieht der', 'de', tokens('Der Hund sieht der'));
    expect(heardAndMissed({ itemKey: 'x' }, twice)).toEqual({ caught: ['der', 'hund'], missed: ['sieht'] });
  });
});

describe('guess first (DICT-13)', () => {
  const pool: GuessWord[] = Array.from({ length: 400 }, (_, i) => ({ id: i + 1, headword: `w${i + 1}`, pos: [i % 2 ? 'verb' : 'noun'], rank: (i + 1) * 10, key: `w${i + 1}` }));
  it('takes words of the same kind and about as common', () => {
    const got = guessCandidates({ key: 'w101', headword: 'w101', pos: 'noun', rank: 1010 }, pool, seededRandom(1));
    expect(got).toHaveLength(24);
    expect(got.every((w) => w.pos[0] === 'noun' && w.key !== 'w101')).toBe(true);
    expect(Math.min(...got.map((w) => w.rank))).toBeGreaterThan(400);
    expect(Math.max(...got.map((w) => w.rank))).toBeLessThan(2500);
  });
  it('offers the right meaning among three that share no word with it', () => {
    const g = makeGuess('garden; yard', ['to garden', 'yard sale', 'street', 'road; street', 'cat (animal)', 'window', 'door'], seededRandom(3))!;
    expect(g.options).toHaveLength(4);
    expect(g.options[g.answer]).toBe('garden, yard');
    expect(new Set(g.options)).toEqual(new Set(['garden, yard', 'street', 'cat', 'window']));
  });
  it('asks nothing when fewer than three meanings fit', () => {
    expect(makeGuess('garden', ['garden gate', 'street'], seededRandom(1))).toBeUndefined();
    expect(makeGuess('garden', ['street', 'cat'], seededRandom(1))?.options).toHaveLength(3);
    expect(makeGuess('', ['street', 'cat', 'door'], seededRandom(1))).toBeUndefined();
  });
  it('puts the right one in every place in turn, the same for one word on one day', () => {
    const at = (seed: number) => makeGuess('garden', ['street', 'cat', 'door'], seededRandom(seed))!.answer;
    expect(new Set(Array.from({ length: 40 }, (_, i) => at(guessSeed(`w${i}`, 5))))).toEqual(new Set([0, 1, 2, 3]));
    expect(guessSeed('w', 5)).toBe(guessSeed('w', 5));
    expect(guessSeed('w', 5)).not.toBe(guessSeed('w', 6));
  });
  it('shortens meanings to what a glance takes', () => {
    expect(shortMeaning('to go (on foot); to walk; to leave')).toBe('to go, to walk');
    expect(shortMeaning('a very long explanation of a word that nobody would read in full here')).toHaveLength(48);
    expect(gist('to go to the gardens')).toEqual(new Set(['go', 'garde']));
  });
});

describe('example sentences (SRS-32)', () => {
  const file: ExampleFile = {
    format: 1,
    lang: 'de',
    sentences: [
      [11, 'Der Garten ist schön.', 'anna'],
      [12, 'Ruf mich morgen an!', 'ben', 1],
    ],
    words: { 'Garten|noun': [[0, 4, 10]], 'anrufen|verb': [[1, 0, 3, 16, 18]], 'kaputt|adj': [[0, 4, 999], [9, 0, 1]] },
    translations: { 0: [91, 'The garden is beautiful.', 'carl'], 1: [92, 'Call me tomorrow!', 'ben'] },
    audio: { 0: [2, 3, 1500, 'dora', 'CC BY 4.0'] },
  };
  it('gives the sentence with its marks, translation and every author', () => {
    const [e] = readExamples(file)!.of('Garten|noun');
    expect(e).toMatchObject({ sentence: 'Der Garten ist schön.', marks: [[4, 10]], translation: 'The garden is beautiful.', credit: { source: 'Tatoeba', author: 'anna', translator: 'carl', url: 'https://tatoeba.org/sentences/show/11', license: 'CC BY 2.0 FR' } });
    expect(e!.recording).toBeUndefined();
    const [verb] = readExamples(file)!.of('anrufen|verb');
    // The separated prefix is marked too; an author who translated their own sentence is named once.
    expect(verb!.marks).toEqual([[0, 3], [16, 18]]);
    expect(verb!.credit).toEqual({ source: 'Tatoeba', author: 'ben', url: 'https://tatoeba.org/sentences/show/12', license: 'CC0 1.0' });
  });
  it("prefers the learner's language and falls back to English", () => {
    const own = { format: 1, glossLang: 'fr', translations: { 0: [70, 'Le jardin est beau.', 'eve'] as [number, string, string] } };
    const read = readExamples(file, own)!;
    expect(read.of('Garten|noun')[0]).toMatchObject({ translation: 'Le jardin est beau.', credit: { translator: 'eve' } });
    expect(read.of('anrufen|verb')[0]!.translation).toBe('Call me tomorrow!');
  });
  it('cuts the recording out of the audio file and names the speaker', () => {
    const read = readExamples(file, undefined, new Uint8Array([9, 9, 1, 2, 3, 9]))!;
    const [e] = read.of('Garten|noun');
    expect(e!.credit).toMatchObject({ speaker: 'dora', speakerLicense: 'CC BY 4.0' });
    expect(read.clip(e!)).toMatchObject({ data: `data:audio/ogg;base64,${btoa('\x01\x02\x03')}`, clipStartMs: 0, clipEndMs: 1500 });
    // Cut short: the sentence stays, the recording does not.
    const [cut] = readExamples(file, undefined, new Uint8Array(3))!.of('Garten|noun');
    expect(cut!.recording).toBeUndefined();
    expect(cut!.credit.speaker).toBeUndefined();
  });
  it('leaves out what does not fit, unknown words and newer layouts', () => {
    const read = readExamples(file)!;
    expect(read.of('kaputt|adj')).toEqual([]);
    expect(read.of('constructor')).toEqual([]);
    expect(readExamples({ ...file, format: 2 })).toBeUndefined();
  });
  it('knows where each licence is explained; a starter scene is no video', () => {
    for (const l of ['CC BY 2.0 FR', 'CC BY 4.0', 'CC BY-SA 4.0', 'CC0 1.0']) expect(licenceUrl(l)).toMatch(/^https:\/\/creativecommons\.org\//);
    expect(sourceGroup(scene({ source: { ...scene().source, site: 'web', id: 'starter:de' } }))).toBe('other');
  });
});
