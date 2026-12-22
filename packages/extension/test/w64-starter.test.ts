/**
 * W64: the starter deck by level (SRS-28) with example sentences (SRS-32), retiring cards (SRS-22) and
 * pattern cards (SRS-27) on an in-memory IndexedDB with the real engine.
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import { initEngine, splitWords, type Entry } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../lib/cards.ts';
import type { RankedWord } from '../lib/onboarding/wordlist.ts';
import type { ExampleFile } from '../lib/review/examples.ts';

const wasm = readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
const storage = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { getURL: (p: string) => `ext://x${p}`, sendMessage: async () => undefined },
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => storage.has(k)).map((k) => [k, structuredClone(storage.get(k))])),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) storage.set(k, structuredClone(v));
        },
      },
    },
  },
}));
vi.mock('../lib/languages.ts', () => ({
  engineReady: async () => initEngine(await wasm),
  // "gab" and "gibt" are forms of "geben"; every other word is its own.
  analyzeLines: async (_lang: string, lines: string[]) =>
    splitWords(lines).map((tokens) => tokens.map((t) => { const lemma = /^gibt|gab$/.test(t.text) ? 'geben' : t.text.toLowerCase(); return t.isWord ? { ...t, lemma, itemKey: `${lemma}|x`, entryIds: [1] } : t; })),
  entriesById: async (_lang: string, ids: number[]): Promise<Entry[]> => ids.map((id) => ({ id, headword: `w${id}`, pos: ['noun'], senses: [{ glosses: [`meaning ${id}`] }], keys: [] })),
  entryForWord: async (_lang: string, id: number): Promise<Entry> => ({ id, headword: `w${id}`, pos: ['noun'], senses: [{ glosses: [`meaning ${id}`] }], keys: [] }), // W75
}));
const pool: RankedWord[] = Array.from({ length: 1200 }, (_, i) => ({ id: i + 1, headword: `w${i + 1}`, pos: ['noun'], rank: i + 1, common: true, key: `w${i + 1}|noun` }));
vi.mock('../lib/onboarding/packs.ts', () => ({ packWords: async (lang: string) => (lang === 'xx' ? undefined : { lang, version: '1', words: pool, testWords: pool, pseudo: [] }) }));
vi.mock('../lib/tts/handler.ts', () => ({ ttsStatus: async () => ({ voices: [] }) }));
const extras = new Map<string, Uint8Array>();
vi.mock('../lib/packs/extras.ts', () => ({ packExtra: async (lang: string, path: string) => extras.get(`${lang}/${path}`) }));

const { closeMain, recordEvents } = await import('../lib/db.ts');
const { cardsOf, getCard, putCards } = await import('../lib/cards-db.ts');
const { audioFor } = await import('../lib/capture/store.ts');
const { starterDeck, starterInfo } = await import('../lib/review/starter.ts');
const { LEVELS } = await import('../lib/onboarding/levels.ts');
const { retireCards, retiredCards, suggestRetiring, unretireCard } = await import('../lib/review/retiring.ts');
const { makePatternCard } = await import('../lib/review/pattern-cards.ts');
const { chooseQuestion } = await import('../lib/review/kinds.ts');

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const DAY = 86_400_000;
vi.setConfig({ testTimeout: 30_000 });

beforeAll(async () => initEngine(await wasm));
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  storage.clear();
  extras.clear();
});
afterEach(() => closeMain());

describe('the level deck (SRS-28)', () => {
  it('offers the language’s levels, and only with a word list', async () => {
    const info = await starterInfo('de');
    expect(info.levels.map((l) => l.name)).toContain('A1');
    expect(info).toMatchObject({ ready: true, voice: false, sizes: [50, 100, 300] });
    expect((await starterInfo('xx')).ready).toBe(false);
    await expect(starterDeck('xx', 50)).rejects.toThrow();
  });
  it('takes words up to the level, most common first, and stops at its end', async () => {
    const size = LEVELS.de!.levels.find((l) => l.name === 'A1')!.words;
    // The learner knows all but the level's last three words.
    await recordEvents('de', pool.slice(0, size - 3).map((w) => w.key), { type: 'mark', at: 1, state: 'known' });
    expect(await starterDeck('de', 50, 'A1')).toEqual({ added: 3, skipped: size - 3 });
    expect((await cardsOf('de')).map((c) => c.headword).sort()).toEqual([`w${size - 2}`, `w${size - 1}`, `w${size}`]);
    // Without a level the next words come in.
    expect((await starterDeck('de', 2)).added).toBe(2);
    expect((await cardsOf('de')).map((c) => c.headword)).toContain(`w${size + 2}`);
  });
  it('keeps the size within reason', async () => {
    expect((await starterDeck('de', 0)).added).toBe(1);
    expect((await starterDeck('de', 100_000)).added).toBe(300);
  });
});

describe('example sentences on starter cards (SRS-32)', () => {
  const file: ExampleFile = {
    format: 1,
    lang: 'de',
    sentences: [[1, 'Das ist w1 hier.', 'anna'], [2, 'Wo ist w1 denn?', 'ben', 1]],
    words: { 'w1|noun': [[0, 8, 10], [1, 7, 9]] },
    translations: { 0: [5, 'This is w1.', 'carl'], 1: [6, 'Where is w1?', 'carl'] },
    audio: { 0: [0, 4, 1200, 'dora', 'CC BY 4.0'] },
  };
  it('a card gets its sentences as scenes that take turns, the authors, and the recording', async () => {
    extras.set('de/examples.json', bytes(file));
    extras.set('de/examples.audio', new Uint8Array([1, 2, 3, 4]));
    expect(await starterDeck('de', 2)).toEqual({ added: 2, skipped: 0, withExample: 1 });
    const cards = await cardsOf('de');
    const w1 = cards.find((c) => c.headword === 'w1')!;
    expect(w1.scenes.map((s) => [s.sentence, s.translation, s.credit?.author, s.hasAudio ?? false])).toEqual([
      ['Das ist w1 hier.', 'This is w1.', 'anna', true],
      ['Wo ist w1 denn?', 'Where is w1?', 'ben', false],
    ]);
    expect(Object.values(await audioFor(w1))).toMatchObject([{ mime: 'audio/ogg; codecs=opus', clipEndMs: 1200 }]);
    expect(chooseQuestion(w1)).toMatchObject({ kind: 'recognize', scene: { sentence: 'Das ist w1 hier.' } });
    // The word without one is as before.
    expect(cards.find((c) => c.headword === 'w2')!.scenes).toMatchObject([{ sentence: 'w2', marks: [[0, 2]] }]);
  });
  it('translations come in the learner’s language where there are some', async () => {
    storage.set('glossLanguage', { lang: 'fr', monolingual: false });
    extras.set('de/examples.json', bytes(file));
    extras.set('de/examples-fr.json', bytes({ format: 1, glossLang: 'fr', translations: { 0: [9, 'C’est w1.', 'eve'] } }));
    await starterDeck('de', 1);
    expect((await cardsOf('de'))[0]!.scenes.map((s) => s.translation)).toEqual(['C’est w1.', 'Where is w1?']);
  });
  it('a damaged file or none leaves the deck as it was before', async () => {
    extras.set('de/examples.json', new TextEncoder().encode('{"format":1,'));
    expect(await starterDeck('de', 1)).toEqual({ added: 1, skipped: 0 });
    expect((await cardsOf('de'))[0]!.scenes).toMatchObject([{ sentence: 'w1' }]);
  });
});

const NOW = Date.UTC(2026, 11, 21, 12);
const old = (word: string, stability: number): Card => ({ id: `w:de:${word}|x`, lang: 'de', kind: 'word', itemKey: `${word}|x`, headword: word, gloss: word, scenes: [{ id: `${word}#1`, sentence: `Das ist ${word}.`, marks: [[8, 8 + word.length]], source: { site: 'youtube', id: 'v', title: 'V', url: '', startMs: 0, endMs: 1 }, hasFrame: false, at: 1 }], created: 1, status: 'review', due: NOW + 90 * DAY, memory: { stability, difficulty: 5, stabilityFast: stability, lastReview: NOW - 60 * DAY, due: NOW + 90 * DAY, reps: 9, lapses: 0 } });

describe('retiring cards (SRS-22)', () => {
  const met = async (word: string, days: number, times: number) => {
    for (let d = days; d >= 1; d--) for (let i = 0; i < times; i++) await recordEvents('de', [`${word}|x`], { type: 'exposure', at: NOW - d * DAY + i * 60_000 });
  };
  it('suggests from the real exposure record, and retires, keeps and brings back in the database', async () => {
    await putCards([old('haus', 260), old('wasser', 220), old('fenster', 200)]);
    await met('haus', 5, 3);
    await met('wasser', 5, 3);
    await met('fenster', 1, 2);
    const list = await suggestRetiring('de', NOW);
    expect(list.map((s) => s.headword)).toEqual(['haus', 'wasser']);
    expect(await retireCards(['w:de:haus|x'], false, NOW)).toEqual({ changed: 1 });
    expect(await retireCards(['w:de:wasser|x'], true, NOW)).toEqual({ changed: 1 });
    expect(await getCard('w:de:haus|x')).toMatchObject({ status: 'suspended', retired: NOW, memory: { stability: 260, reps: 9 } });
    expect(await getCard('w:de:wasser|x')).toMatchObject({ status: 'review', retireIgnored: NOW });
    expect(await suggestRetiring('de', NOW)).toEqual([]);
    expect((await retiredCards('de')).map((c) => c.headword)).toEqual(['haus']);
    const { card } = await unretireCard('w:de:haus|x', NOW + DAY);
    expect(card).toMatchObject({ status: 'review', memory: { stability: 260 } });
    expect(card.retired).toBeUndefined();
    expect(await retiredCards('de')).toEqual([]);
  });
});

describe('pattern cards (SRS-27)', () => {
  const line = (id: string, sentence: string): Card => ({ ...old(id, 10), scenes: [{ ...old(id, 10).scenes[0]!, id: `${id}#1`, sentence, marks: [] }] });
  it('takes the selected span, joins the lines that have the pattern, and joins a card there already', async () => {
    await putCards([line('milch', 'Es gibt heute keine Milch.'), line('abend', 'Es gab am Abend nichts zu essen.'), line('mann', 'Der Mann schläft.')]);
    const first = await makePatternCard({ cardId: 'w:de:milch|x', sceneId: 'milch#1', start: 0, end: 7, gloss: 'there is' }, NOW);
    expect(first.created).toBe(true);
    expect(first.card).toMatchObject({ kind: 'pattern', headword: 'Es gibt', gloss: 'there is' });
    expect(first.card.scenes.map((s) => s.sentence).sort()).toEqual(['Es gab am Abend nichts zu essen.', 'Es gibt heute keine Milch.']);
    const again = await makePatternCard({ cardId: 'w:de:milch|x', sceneId: 'milch#1', start: 0, end: 7 }, NOW);
    expect(again.created).toBe(false);
    expect((await cardsOf('de')).filter((c) => c.kind === 'pattern')).toHaveLength(1);
    await expect(makePatternCard({ cardId: 'gone', sceneId: 'x', start: 0, end: 1 })).rejects.toThrow();
  });
});
