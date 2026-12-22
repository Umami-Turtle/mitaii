/**
 * Seeding knowledge from the vocabulary check (KNOW-24), the starter deck (SRS-28) and the
 * per-video estimate (DISC-01), on an in-memory IndexedDB with the real engine.
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import { initEngine, splitWords, type Entry, type KnowledgeRecord } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RankedWord } from '../../lib/onboarding/wordlist.ts';

const wasm = readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
const storage = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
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
vi.mock('../../lib/languages.ts', () => ({
  engineReady: async () => initEngine(await wasm),
  // Every word is its own item key; capitalised words stand in for names.
  analyzeLines: async (_lang: string, lines: string[]) =>
    splitWords(lines).map((tokens) => tokens.map((t) => (t.isWord ? { ...t, itemKey: t.text.toLowerCase(), entryIds: /^[A-Z]/.test(t.text) ? undefined : [1] } : t))),
  entriesById: async (_lang: string, ids: number[]): Promise<Entry[]> => ids.map((id) => ({ id, headword: `w${id}`, pos: ['noun'], senses: [{ glosses: [`meaning ${id}`] }], keys: [] })),
  entryForWord: async (_lang: string, id: number): Promise<Entry> => ({ id, headword: `w${id}`, pos: ['noun'], senses: [{ glosses: [`meaning ${id}`] }], keys: [] }), // W75
}));

const { closeMain, done, knowledgeFor, main, recordEvents } = await import('../../lib/db.ts');
const { seedKnowledge, unseedAbove, VOCAB_CHECK_TEXT, SEED_EVENT, SEED_SOURCE } = await import('../../lib/onboarding/seed.ts');
const { explain, undo } = await import('../../lib/knowledge/handler.ts');
const { addStarterDeck, STARTER_TITLE } = await import('../../lib/onboarding/starter.ts');
const { cardsOf } = await import('../../lib/cards-db.ts');
const { recordsAt, videoComprehension, trackHash } = await import('../../lib/onboarding/comprehension.ts');

const T0 = Date.UTC(2026, 11, 1);

function words(n: number): RankedWord[] {
  return Array.from({ length: n }, (_, i) => ({ id: i + 1, headword: `w${i + 1}`, pos: ['noun'], rank: i + 1, common: true, key: `w${i + 1}|noun` }));
}

async function events(): Promise<{ key: string; type: string; source?: string; at: number }[]> {
  const db = await main();
  const tx = db.transaction('events');
  const req = tx.objectStore('events').getAll();
  await done(tx);
  return req.result;
}

beforeAll(async () => initEngine(await wasm));
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  storage.clear();
});
afterEach(() => closeMain());

describe('seeding from the vocabulary check', () => {
  it('takes words up to the level as known (assumed), each with a vocabulary-check event', async () => {
    const result = await seedKnowledge('de', words(50), 30, () => 0.9, T0);
    expect(result).toEqual({ seeded: 30, kept: 0, at: T0 });
    const records = await knowledgeFor('de', ['w1|noun', 'w30|noun', 'w31|noun']);
    expect(records.get('w1|noun')).toMatchObject({ state: 'known', confirmed: false, pKnown: 0.9, change: { cause: 'assumedKnown', at: T0, from: 'new' } });
    expect(records.has('w30|noun')).toBe(true);
    expect(records.has('w31|noun')).toBe(false);
    const log = await events();
    expect(log).toHaveLength(30);
    expect(log[0]).toMatchObject({ type: SEED_EVENT, source: SEED_SOURCE, at: T0 });
  });

  it('leaves words with real evidence alone, and seeds words only seen', async () => {
    await recordEvents('de', ['w1|noun'], { type: 'lookup', at: T0 - 10 });
    await recordEvents('de', ['w2|noun'], { type: 'mark', at: T0 - 10, state: 'ignored' });
    await recordEvents('de', ['w3|noun'], { type: 'exposure', at: T0 - 10 });
    const result = await seedKnowledge('de', words(5), 5, () => 1, T0);
    expect(result).toMatchObject({ seeded: 3, kept: 2 });
    const records = await knowledgeFor('de', ['w1|noun', 'w2|noun', 'w3|noun']);
    expect(records.get('w1|noun')!.state).toBe('lookedUp');
    expect(records.get('w2|noun')!.state).toBe('ignored');
    expect(records.get('w3|noun')).toMatchObject({ state: 'known', confirmed: false, exposures: 1, change: { from: 'seen' } });
  });

  it('stays revisable: a lookup drops the assumption, and undo takes it back', async () => {
    await seedKnowledge('de', words(3), 3, () => 1, T0);
    // Hovering a seeded word leaves it known; opening its full entry drops the assumption.
    const [glanced] = await recordEvents('de', ['w1|noun'], { type: 'glance', at: T0 + 1000 });
    expect(glanced).toMatchObject({ state: 'known', confirmed: false, glances: 1 });
    const [looked] = await recordEvents('de', ['w1|noun'], { type: 'lookup', at: T0 + 2000 });
    expect(looked).toMatchObject({ state: 'lookedUp', lapses: 0 });

    const explanation = await explain('de', 'w2|noun');
    expect(explanation.text).toBe(VOCAB_CHECK_TEXT);
    expect(explanation.undoOf).toBe(T0);
    const undone = await undo('de', 'w2|noun', explanation.undoOf!);
    expect(undone.record.state).toBe('new');
    // Others keep their assumption.
    expect((await knowledgeFor('de', ['w3|noun'])).get('w3|noun')!.state).toBe('known');
  });

  it('survives a full rebuild of the knowledge records from the log', async () => {
    await recordEvents('de', ['w2|noun'], { type: 'exposure', at: T0 - 10 });
    await seedKnowledge('de', words(3), 3, () => 1, T0);
    const { rebuildKnowledge } = await import('../../lib/knowledge-rebuild.ts');
    await rebuildKnowledge();
    const records = await knowledgeFor('de', ['w1|noun', 'w2|noun']);
    expect(records.get('w1|noun')).toMatchObject({ state: 'known', confirmed: false, change: { cause: 'assumedKnown', at: T0, from: 'new' } });
    expect(records.get('w2|noun')).toMatchObject({ state: 'known', exposures: 1, change: { from: 'seen' } });
  });

  it('takes earlier seeding back above a lower new level', async () => {
    await seedKnowledge('de', words(40), 40, () => 1, T0);
    await recordEvents('de', ['w35|noun'], { type: 'mark', at: T0 + 5, state: 'known' });
    const count = await unseedAbove('de', words(40), 20, [T0], T0 + 10);
    expect(count).toBe(19); // 21..40, but w35 was marked known by hand
    const records = await knowledgeFor('de', ['w20|noun', 'w21|noun', 'w35|noun']);
    expect(records.get('w20|noun')!.state).toBe('known');
    expect(records.get('w21|noun')!.state).toBe('new');
    expect(records.get('w35|noun')).toMatchObject({ state: 'known', confirmed: true });
  });

  it('seeds thousands of words in one go, quickly', async () => {
    const started = performance.now();
    const result = await seedKnowledge('de', words(8000), 8000, () => 1, T0);
    const ms = performance.now() - started;
    expect(result.seeded).toBe(8000);
    // fake-indexeddb is far slower than a browser's; this guards against one transaction per word.
    expect(ms).toBeLessThan(15_000);
  }, 30_000);
});

describe('the starter deck', () => {
  it('adds the most common words the learner does not know as cards from "Starter deck"', async () => {
    await recordEvents('de', ['w2|noun'], { type: 'mark', at: T0, state: 'known' });
    const result = await addStarterDeck('de', words(10), 5);
    expect(result).toEqual({ added: 5, skipped: 1 });
    const cards = await cardsOf('de');
    expect(cards.map((c) => c.headword).sort()).toEqual(['w1', 'w3', 'w4', 'w5', 'w6']);
    const card = cards.find((c) => c.headword === 'w1')!;
    expect(card).toMatchObject({ kind: 'word', itemKey: 'w1|noun', entryId: 1, gloss: 'meaning 1', status: 'new' });
    expect(card.scenes[0]).toMatchObject({ sentence: 'w1', marks: [[0, 2]], hasFrame: false, source: { title: STARTER_TITLE, site: 'web' } });
    expect((await knowledgeFor('de', ['w1|noun'])).get('w1|noun')!.state).toBe('learning');

    // Again: words with cards are skipped, and the next ones come in.
    const again = await addStarterDeck('de', words(10), 2);
    expect(again.added).toBe(2);
    expect((await cardsOf('de')).length).toBe(7);
  });
});

describe('the estimate for a video', () => {
  const lines = ['ich sehe das haus', 'das haus ist groß', 'dann sieht Anna das'];

  it('counts known words now, and as they were when watching started', async () => {
    await recordEvents('de', ['ich', 'das'], { type: 'mark', at: T0, state: 'known' });
    await recordEvents('de', ['haus'], { type: 'mark', at: T0 + 60_000, state: 'known' });
    const result = await videoComprehension('de', lines, T0 + 30_000);
    // 11 words: Anna, capitalised mid-line and not in the dictionary, is taken for a name (KNOW-18).
    expect(result.now).toMatchObject({ known: 6, total: 11, excluded: 1 });
    expect(result.before).toMatchObject({ known: 4, total: 11 });
  });

  it('sees a record changed after the start in its earlier state', () => {
    const r = { lang: 'de', key: 'x', state: 'known', confirmed: true, change: { cause: 'mark', at: 50, from: 'lookedUp' } } as KnowledgeRecord;
    expect(recordsAt(new Map([['x', r]]), 10).get('x')!.state).toBe('lookedUp');
    expect(recordsAt(new Map([['x', r]]), 60).get('x')!.state).toBe('known');
  });

  it('tells tracks apart', () => {
    expect(trackHash('de', lines)).toBe(trackHash('de', [...lines]));
    expect(trackHash('de', lines)).not.toBe(trackHash('de', [...lines, 'mehr']));
    expect(trackHash('de', lines)).not.toBe(trackHash('ja', lines));
  });
});
