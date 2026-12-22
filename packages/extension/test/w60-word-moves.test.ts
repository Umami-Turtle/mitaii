/**
 * W60 (KNOW-15): what the learner knew before words written alike were told apart, on an in-memory database made
 * with the old keys and the real engine: cards go to their own word, nothing is lost, and it happens once.
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import { initEngine, type Entry, type KnowledgeEvent, type KnowledgeRecord } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card, MineRequest } from '../lib/cards.ts';

const wasm = readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
const storage = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => storage.has(k)).map((k) => [k, storage.get(k)])),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) storage.set(k, structuredClone(v));
        },
      },
    },
  },
}));

const entry = (id: number, headword: string, pos: string, senses: string[], info: Entry['info'] = {}): Entry => ({ id, headword, pos: [pos], senses: senses.map((g) => ({ glosses: g.split('; ') })), keys: [], info });
/** What the older dictionary said: one entry for all the meanings of a spelling. */
const OLD = [entry(1, 'Bank', 'noun', ['bench', 'bank; financial institution']), entry(2, 'See', 'noun', ['lake', 'sea']), entry(3, 'Leiter', 'noun', ['leader', 'ladder'])];
/** The new one, with a word for each. */
const NEW: [Entry, string][] = [
  [entry(1, 'Bank', 'noun', ['bank; financial institution'], { gender: 'f', plural: 'Banken' }), 'Bank|noun'],
  [entry(90, 'Bank', 'noun', ['bench (which people sit on)', 'reef'], { gender: 'f', plural: 'Bänke' }), 'Bank|noun|f:Bänke'],
  [entry(2, 'See', 'noun', ['lake'], { gender: 'm' }), 'See|noun'],
  [entry(91, 'See', 'noun', ['sea'], { gender: 'f' }), 'See|noun|f'],
  [entry(3, 'Leiter', 'noun', ['leader'], { gender: 'm' }), 'Leiter|noun'],
  [entry(92, 'Leiter', 'noun', ['ladder'], { gender: 'f' }), 'Leiter|noun|f'],
  [entry(93, 'Lehrer', 'noun', ['teacher'], { gender: 'm' }), 'Lehrer|noun'],
  [entry(94, 'Fahrer', 'noun', ['driver'], { gender: 'm' }), 'Fahrer|noun'],
];
let entriesNow: Entry[] = OLD;
vi.mock('../lib/languages.ts', () => ({
  engineReady: async () => initEngine(await wasm),
  entriesById: async (_: string, ids: number[]) => entriesNow.filter((e) => ids.includes(e.id)),
  entryForWord: async (_: string, id: number) => entriesNow.find((e) => e.id === id), // W75
  analyzeLines: async () => [],
}));

const { closeMain, done, main, recordEvents } = await import('../lib/db.ts');
const { rebuildKnowledge } = await import('../lib/knowledge-rebuild.ts');
const { formerWord, moveWords, moveWordsOnce, WORD_MOVES_KEY } = await import('../lib/knowledge/homographs.ts');
const { cardsById, getCard, movedCardIds } = await import('../lib/cards-db.ts');
const reviews = await import('../lib/reviews.ts');

const T0 = Date.UTC(2026, 5, 1, 9);
const MIN = 60_000;
const DAY = 1440 * MIN;

/** The line that tells which word is meant; the other lines do not. */
const LADDER = 'Er fällt von der Leiter.';
const dictionary = {
  lookup: async (words: string[]) => new Map(words.map((w) => [w, NEW.map(([e]) => e).filter((e) => e.headword === w)] as const).filter(([, e]) => e.length)),
  itemKeys: async (ids: number[]) => ids.map((id) => NEW.find(([e]) => e.id === id)![1]),
  shown: async (ids: number[]) => NEW.map(([e]) => e).filter((e) => ids.includes(e.id)),
  itemAt: async (sentence: string) => (sentence === LADDER ? 'Leiter|noun|f' : undefined),
};

const request = (over: Partial<MineRequest>): MineRequest => {
  const sentence = over.scene?.sentence ?? `Hier steht ${over.headword}.`;
  return { lang: 'de', kind: 'word', headword: '', ...over, scene: { source: { platform: 'file', title: 't', url: 'https://example.org/', startMs: 1000, endMs: 3000 }, sentence, marks: [[sentence.indexOf(over.headword!), sentence.indexOf(over.headword!) + over.headword!.length]], ...over.scene } } as MineRequest;
};
async function all<T>(store: string): Promise<T[]> {
  const tx = (await main()).transaction(store);
  const req = tx.objectStore(store).getAll();
  await done(tx);
  return req.result as T[];
}
type Row = KnowledgeEvent & { lang: string; key: string };
const timeline = async () => (await all<Row>('events')).map((e) => `${e.at} ${e.type}`).sort();

beforeAll(async () => initEngine(await wasm));
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  storage.clear();
  entriesNow = OLD;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  closeMain();
});

/** A database as version 0.2.1 leaves it. */
async function oldDatabase() {
  await recordEvents('de', ['Bank|noun', 'See|noun', 'Leiter|noun', 'Lehrer:in|noun', 'Fahrer', 'gehen|verb'], { type: 'exposure', at: T0 - 3 * DAY });
  await recordEvents('de', ['Bank|noun', 'Lehrer:in|noun'], { type: 'lookup', at: T0 - 2 * DAY });
  await recordEvents('de', ['Fahrer'], { type: 'mark', at: T0 - DAY, state: 'known' });
  const tx = (await main()).transaction('notes', 'readwrite');
  tx.objectStore('notes').put({ lang: 'de', key: 'Lehrer:in|noun', word: 'Lehrer', text: 'my note', tags: [], at: T0 });
  await done(tx);
  const bench = (await reviews.mine(request({ itemKey: 'Bank|noun', headword: 'Bank', entryId: 1, sense: 0, gloss: 'bench' }))).card;
  const lake = (await reviews.mine(request({ itemKey: 'See|noun', headword: 'See', entryId: 2, sense: 0, gloss: 'lake' }))).card;
  // Made without a meaning that tells: only its sentence does.
  const ladder = (await reviews.mine(request({ itemKey: 'Leiter|noun', headword: 'Leiter', gloss: '', scene: { sentence: LADDER } as MineRequest['scene'] }))).card;
  return { bench, lake, ladder };
}

describe('KNOW-15: the first start with a dictionary that tells words written alike apart', () => {
  it('gives each card its own word and loses nothing', async () => {
    const { bench, lake, ladder } = await oldDatabase();
    const before = await timeline();
    const cardsBefore = await all<Card>('cards');
    entriesNow = NEW.map(([e]) => e);

    expect(await moveWordsOnce('de', '2', dictionary)).toEqual({ cards: 2, items: 2 });

    expect((await getCard(bench.id))).toMatchObject({ itemKey: 'Bank|noun|f:Bänke', entryId: 90 });
    expect((await getCard(lake.id))).toMatchObject({ itemKey: 'See|noun' });
    expect((await getCard(ladder.id))).toMatchObject({ itemKey: 'Leiter|noun|f', entryId: 92 });
    // Every event is still there, at its time; no card was lost and what was learned on it stayed.
    expect(await timeline()).toEqual(before);
    const cards = await all<Card>('cards');
    expect(cards.map((c) => [c.id, c.due, c.status, c.scenes.length])).toEqual(cardsBefore.map((c) => [c.id, c.due, c.status, c.scenes.length]));

    const records = new Map((await all<KnowledgeRecord>('knowledge')).map((r) => [r.key, r]));
    expect([...records.keys()].sort()).toEqual(['Bank|noun', 'Bank|noun|f:Bänke', 'Fahrer|noun', 'Lehrer|noun', 'Leiter|noun', 'Leiter|noun|f', 'See|noun', 'gehen|verb']);
    expect(records.get('Bank|noun')?.state).toBe('lookedUp');
    expect(records.get('Bank|noun|f:Bänke')?.state).toBe('learning');
    expect(records.get('Fahrer|noun')?.state).toBe('known');
    expect(records.get('Lehrer|noun')).toMatchObject({ state: 'lookedUp', exposures: 1, lookups: 1 });
    expect(await all('notes')).toMatchObject([{ key: 'Lehrer|noun', text: 'my note' }]);
    // The records are what their events say.
    expect((await rebuildKnowledge({ dryRun: true })).changed).toBe(0);
  });

  it('runs once for a dictionary version, and a second run finds nothing to move', async () => {
    await oldDatabase();
    entriesNow = NEW.map(([e]) => e);
    await moveWordsOnce('de', '2', dictionary);
    expect(storage.get(WORD_MOVES_KEY)).toEqual({ de: '2' });
    const cards = await all('cards');
    const events = await all('events');
    expect(await moveWordsOnce('de', '2', dictionary)).toBeUndefined();
    expect(await moveWordsOnce('ja', '2', dictionary)).toBeUndefined();
    expect(await moveWords('de', dictionary)).toEqual({ cards: 0, items: 0 });
    expect(await all('cards')).toEqual(cards);
    expect(await all('events')).toEqual(events);
  });

  it('is tried again when it stopped halfway', async () => {
    await oldDatabase();
    const broken = { ...dictionary, shown: async () => Promise.reject(new Error('stopped')) };
    await expect(moveWordsOnce('de', '2', broken)).rejects.toThrow('stopped');
    expect(storage.has(WORD_MOVES_KEY)).toBe(false);
    expect(await moveWordsOnce('de', '2', dictionary)).toEqual({ cards: 2, items: 2 });
  });

  it('keeps one card for each word afterwards', async () => {
    const { bench } = await oldDatabase();
    entriesNow = NEW.map(([e]) => e);
    await moveWords('de', dictionary);
    // The bench met again adds to its card; the bank gets a card of its own.
    const again = await reviews.mine(request({ itemKey: 'Bank|noun|f:Bänke', headword: 'Bank', entryId: 90, sense: 0, gloss: 'bench', scene: { sentence: 'Die Bank im Park.' } as MineRequest['scene'] }));
    expect(again.card.id).toBe(bench.id);
    expect(again.card.scenes).toHaveLength(2);
    const bank = await reviews.mine(request({ itemKey: 'Bank|noun', headword: 'Bank', entryId: 1, sense: 0, gloss: 'bank' }));
    expect(bank.card.id).not.toBe(bench.id);
    expect(bank.card.itemKey).toBe('Bank|noun');
    expect((await reviews.mine(request({ itemKey: 'Bank|noun', headword: 'Bank', entryId: 1, sense: 0, gloss: 'bank' }))).card.id).toBe(bank.card.id);
    expect((await all<Card>('cards')).filter((c) => c.headword === 'Bank')).toHaveLength(2);
    // Both are found by the ids a word's card may have.
    const found = await cardsById(['w:de:Bank|noun', 'w:de:Bank|noun|f:Bänke'].flatMap(movedCardIds));
    expect(new Set(found.map((c) => c.itemKey))).toEqual(new Set(['Bank|noun', 'Bank|noun|f:Bänke']));
  });
});

it('knows which old items were words the dictionary lacked', () => {
  expect(formerWord('Lehrer:in|noun')).toBe('Lehrer');
  expect(formerWord('Fahrer')).toBe('Fahrer');
  expect(formerWord('Bank|noun')).toBeUndefined();
  expect(formerWord('Bank|noun|f:Bänke')).toBeUndefined();
  expect(formerWord('90210')).toBeUndefined();
});
