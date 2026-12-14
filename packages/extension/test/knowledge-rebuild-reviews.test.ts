/**
 * Rebuilding knowledge with the review log (DATA-02): a word looked up, mined and reviewed to
 * maturity through the real review flow gives the same record when rebuilt, and cards that came
 * in without knowledge events (an Anki import, a restore of the cards alone) count the way live
 * reviews do. Runs the real engine and scheduler on an in-memory IndexedDB.
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import { cardHistoryEvents, initEngine, type KnowledgeRecord } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card, MineRequest, ReviewLogEntry } from '../lib/cards.ts';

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
vi.mock('../lib/languages.ts', () => ({
  engineReady: async () => initEngine(await wasm),
  entriesById: async () => [],
}));

const { closeMain, done, knowledgeFor, main, recordEvents } = await import('../lib/db.ts');
const { cardHistories, rebuildKnowledge } = await import('../lib/knowledge-rebuild.ts');
const reviews = await import('../lib/reviews.ts');

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 5, 1, 9);
const KEY = 'bank|noun';

beforeAll(async () => initEngine(await wasm));
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  storage.clear();
  // Only the clock is faked: fake-indexeddb needs real timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  closeMain();
});

const request: MineRequest = {
  lang: 'de',
  kind: 'word',
  itemKey: KEY,
  headword: 'Bank',
  gloss: 'bank',
  scene: { sentence: 'Ich sitze auf der Bank.', marks: [[18, 22]], source: { site: 'youtube', id: 'v', title: 'A video', url: 'https://www.youtube.com/watch?v=v', startMs: 1000, endMs: 3000 } },
};

async function all<T>(store: string): Promise<T[]> {
  const db = await main();
  const tx = db.transaction(store);
  const req = tx.objectStore(store).getAll();
  await done(tx);
  return req.result as T[];
}

async function clear(...stores: string[]): Promise<void> {
  const db = await main();
  const tx = db.transaction(stores, 'readwrite');
  for (const s of stores) tx.objectStore(s).clear();
  await done(tx);
}

const record = async (key = KEY) => (await knowledgeFor('de', [key])).get(key);

/** Lookups while watching, then the word mined and reviewed "good" whenever it is due, until it matures. */
async function learn(): Promise<{ card: Card; answers: number }> {
  await recordEvents('de', [KEY], { type: 'exposure', at: T0 });
  await recordEvents('de', [KEY], { type: 'lookup', at: T0 + 1000 });
  await recordEvents('de', [KEY], { type: 'exposure', at: T0 + DAY });
  await recordEvents('de', [KEY], { type: 'glance', at: T0 + DAY + 1000 });
  vi.setSystemTime(T0 + DAY + 2000);
  const { card } = await reviews.mine(request);
  let current = card;
  let answers = 0;
  for (; answers < 20 && (await record())?.state !== 'known'; answers++) {
    vi.setSystemTime(Math.max(Date.now() + 60_000, current.due));
    // One "again" early on, so the history has a lapse in it.
    current = (await reviews.answer(current.id, answers === 1 ? 'again' : 'good')).card;
  }
  return { card: current, answers };
}

describe('rebuilding knowledge with the review log (DATA-02)', () => {
  it('gives the same record as live reviews, from the log alone or from the cards alone', async () => {
    const { answers } = await learn();
    const live = await record();
    expect(live).toMatchObject({ state: 'known', confirmed: true, card: 'mature', lookups: 1, glances: 1, change: { cause: 'cardMatured' } });
    expect(answers).toBeGreaterThan(2);

    // Live reviews already wrote their events: nothing to add or change.
    expect(await rebuildKnowledge({ dryRun: true })).toMatchObject({ items: 1, changed: 0, fromReviews: 0 });

    // The cards and their answers stand for the same events: drop the card events from the log
    // (as if the cards had been restored on their own) and the rebuild brings the record back.
    const log = await all<{ type: string }>('events');
    await clear('events', 'knowledge');
    const db = await main();
    const tx = db.transaction('events', 'readwrite');
    for (const e of log.filter((e) => e.type !== 'card')) tx.objectStore('events').add(e);
    await done(tx);

    const rebuilt = await rebuildKnowledge();
    expect(rebuilt).toMatchObject({ items: 1, changed: 1, fromReviews: answers + 1 });
    expect(await record()).toEqual(live);
    // The missing events are now in the log, so a second rebuild has nothing to do.
    expect(await rebuildKnowledge({ dryRun: true })).toMatchObject({ changed: 0, fromReviews: 0 });
    const types = (await all<{ type: string; source?: string }>('events')).map((e) => e.source ?? e.type);
    expect(types.filter((t) => t === 'reviews')).toHaveLength(answers + 1);
  });

  it('counts cards that arrived without knowledge events, and a dry run writes nothing', async () => {
    const card: Card = { id: 'w:de:haus|noun', lang: 'de', kind: 'word', itemKey: 'haus|noun', headword: 'Haus', scenes: [], created: T0, status: 'review', due: T0 + 40 * DAY };
    const sentence: Card = { ...card, id: 's:de:1', kind: 'sentence', itemKey: undefined };
    const memory = (stability: number) => ({ stability, difficulty: 5, stabilityFast: stability, lastReview: T0, due: T0 + stability * DAY, reps: 1, lapses: 0 });
    const log: ReviewLogEntry[] = [
      { cardId: card.id, lang: 'de', at: T0 + DAY, rating: 'good', before: { status: 'new', due: T0 }, after: memory(3) },
      { cardId: card.id, lang: 'de', at: T0 + 4 * DAY, rating: 'good', before: { status: 'review', due: T0 + 4 * DAY }, after: memory(25) },
      { cardId: sentence.id, lang: 'de', at: T0 + 2 * DAY, rating: 'good', before: { status: 'new', due: T0 }, after: memory(30) },
    ];
    const db = await main();
    const tx = db.transaction(['cards', 'reviews'], 'readwrite');
    for (const c of [card, sentence]) tx.objectStore('cards').put(c);
    for (const r of log) tx.objectStore('reviews').add(r);
    await done(tx);

    const histories = cardHistories([card, sentence], log);
    expect(histories).toEqual([{ lang: 'de', key: 'haus|noun', created: T0, reviews: [{ at: T0 + DAY, rating: 'good', stability: 3 }, { at: T0 + 4 * DAY, rating: 'good', stability: 25 }] }]);
    expect(cardHistoryEvents([{ type: 'exposure', at: T0 }], histories).map((e) => [e.at - T0, e.mature])).toEqual([
      [0, false],
      [DAY, false],
      [4 * DAY, true],
    ]);
    expect(await rebuildKnowledge({ dryRun: true })).toMatchObject({ items: 1, changed: 1, fromReviews: 3 });
    expect(await record('haus|noun')).toBeUndefined();
    expect(await all('events')).toHaveLength(0);

    expect(await rebuildKnowledge({ lang: 'ja' })).toMatchObject({ items: 0, fromReviews: 0 });
    await rebuildKnowledge({ lang: 'de' });
    const haus = (await record('haus|noun')) as KnowledgeRecord;
    expect(haus).toMatchObject({ state: 'known', confirmed: true, card: 'mature', change: { cause: 'cardMatured', at: T0 + 4 * DAY } });
    // The record now follows its card live: a review that forgets it is applied on top.
    const [after] = await recordEvents('de', ['haus|noun'], { type: 'card', at: T0 + 30 * DAY, mature: false });
    expect(after).toMatchObject({ state: 'learning', change: { cause: 'cardForgotten' } });
    expect(await rebuildKnowledge({ dryRun: true })).toMatchObject({ changed: 0, fromReviews: 0 });
  });
});
