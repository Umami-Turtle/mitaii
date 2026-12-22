/** W58 (AI-10): cards remember the AI's meaning, and changing it is counted (copied set-up from reviews-db.test.ts). */
import 'fake-indexeddb/auto';
import type { CardMemory, Entry, Rating } from '@mitaii/engine';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card, MineRequest } from '../lib/cards.ts';

const DAY = 86_400_000;

/** browser.storage.local, in memory. */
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

/** A stand-in for FSRS: "again" brings a card back in a minute, "good" multiplies its interval by 2.5. */
function review(m: CardMemory | undefined, rating: Rating, now: number): CardMemory {
  const stability = rating === 'again' ? 60_000 / DAY : m ? m.stability * (rating === 'easy' ? 4 : rating === 'hard' ? 1.2 : 2.5) : rating === 'easy' ? 8 : 2;
  return { stability, difficulty: 5, stabilityFast: stability, lastReview: now, due: now + stability * DAY, reps: (m?.reps ?? 0) + 1, lapses: (m?.lapses ?? 0) + (rating === 'again' ? 1 : 0) };
}
vi.mock('@mitaii/engine', async () => ({
  ...(await import('@mitaii/engine/view')),
  createScheduler: () => ({
    review,
    outcomes: (m: CardMemory | undefined, now: number) => (['again', 'hard', 'good', 'easy'] as Rating[]).map((rating) => ({ rating, memory: review(m, rating, now), intervalDays: review(m, rating, now).stability })),
    retrievability: (m: CardMemory, now: number) => Math.exp(-(now - m.lastReview) / DAY / m.stability),
  }),
  emptyRecord: (lang: string, key: string, at: number) => ({ lang, key, state: 'new', confirmed: false, exposures: 0, glances: 0, lookups: 0, lapses: 0, firstSeen: at, lastSeen: at, updated: at }),
  applyEvent: (record: object, event: { at: number }) => ({ ...record, state: 'learning', updated: event.at }),
  eventNeedsHistory: (_record: object | undefined, event: { type: string }) => event.type === 'undo' || event.type === 'cardRemoved',
}));

const ENTRY: Entry = { id: 7, headword: 'Bank', pos: ['noun'], senses: [{ glosses: ['bank (money)'] }, { glosses: ['bench', 'seat'] }], keys: [], common: true, info: { gender: 'f' } };
vi.mock('../lib/languages.ts', () => ({
  engineReady: async () => undefined,
  entriesById: async (_lang: string, ids: number[]) => (ids.includes(7) ? [ENTRY] : []),
  entryForWord: async (_lang: string, id: number) => (id === 7 ? ENTRY : undefined), // W75
}));

const reviews = await import('../lib/reviews.ts');
const db = await import('../lib/cards-db.ts');
const { main } = await import('../lib/db.ts');

function request(over: Partial<MineRequest> = {}): MineRequest {
  return {
    lang: 'de',
    kind: 'word',
    itemKey: 'bank|noun',
    headword: 'Bank',
    gloss: 'bank (money)',
    entryId: 7,
    scene: { sentence: 'Ich sitze auf der Bank.', marks: [[18, 22]], translation: 'I am sitting on the bench.', source: { site: 'youtube', id: 'v', title: 'A video', url: 'https://www.youtube.com/watch?v=v', startMs: 1000, endMs: 3000 } },
    ...over,
  };
}

/** A scene of its own, so sibling control (SRS-21) does not hold cards mined from one line. */
function ownLine(word: string): Pick<MineRequest, 'scene'> {
  const scene = request().scene;
  return { scene: { ...scene, sentence: `${word} ist hier.`, marks: [[0, word.length]] } };
}

function reviewCard(id: string, due: number, stability = 5): Card {
  return {
    id,
    lang: 'de',
    kind: 'word',
    itemKey: id,
    headword: id,
    gloss: 'x',
    scenes: [{ id: `${id}#1`, sentence: `${id} hier.`, marks: [[0, id.length]], source: { site: 'youtube', id: 'v', title: 't', url: 'u', startMs: 0, endMs: 2000 }, hasFrame: false, at: 0 }],
    created: 0,
    status: 'review',
    due,
    memory: { stability, difficulty: 5, stabilityFast: stability, lastReview: due - stability * DAY, due, reps: 3, lapses: 0 },
    introduced: 0,
  };
}

beforeEach(async () => {
  storage.clear();
  const d = await main();
  const tx = d.transaction(['cards', 'media', 'reviews', 'knowledge', 'events'], 'readwrite');
  for (const name of ['cards', 'media', 'reviews', 'knowledge', 'events']) tx.objectStore(name).clear();
  await new Promise((resolve) => (tx.oncomplete = resolve));
});

const { loadAccuracy } = await import('../lib/ai/accuracy.ts');
const AI = { entryId: 7, sense: 1, provider: 'anthropic' as const, model: 'claude-haiku-5-5' };

describe('how often the AI’s meaning is changed (AI-10)', () => {
  it('keeps the AI’s pick on a new card and counts it once; a later mining of the word adds nothing', async () => {
    const { card } = await reviews.mine(request({ sense: 1, aiPick: AI }));
    expect(card.aiPick).toEqual(AI);
    await reviews.mine(request({ sense: 1, aiPick: AI, ...ownLine('Bank') }));
    expect(await loadAccuracy()).toMatchObject([{ lang: 'de', model: 'claude-haiku-5-5', cards: 1, changed: 0 }]);
  });

  it('counts a meaning picked with the meaning key before saving', async () => {
    const { card } = await reviews.mine(request({ sense: 0, aiPick: AI }));
    expect(card.aiPick).toEqual({ ...AI, changed: 'key' });
    expect(await loadAccuracy()).toMatchObject([{ cards: 1, changed: 1, ways: { key: 1, picker: 0, edit: 0 } }]);
  });

  it('counts the review page’s picker and the meaning key after saving, once per card', async () => {
    const { card } = await reviews.mine(request({ sense: 1, aiPick: AI }));
    // Picking the AI's own meaning is no change.
    await reviews.setCardSense(card.id, 1);
    expect(await loadAccuracy()).toMatchObject([{ changed: 0 }]);
    const picked = (await reviews.setCardSense(card.id, 0)).card;
    expect(picked.aiPick?.changed).toBe('picker');
    await reviews.setCardSense(card.id, 1, 'key');
    expect(await loadAccuracy()).toMatchObject([{ cards: 1, changed: 1, ways: { key: 0, picker: 1, edit: 0 } }]);
  });

  it('counts editing the card’s meaning', async () => {
    const { card } = await reviews.mine(request({ sense: 1, aiPick: AI }));
    await reviews.editCard(card.id, { notes: 'only a note' });
    expect(await loadAccuracy()).toMatchObject([{ changed: 0 }]);
    const edited = (await reviews.editCard(card.id, { gloss: 'park bench' })).card;
    expect(edited.aiPick?.changed).toBe('edit');
    await new Promise((r) => setTimeout(r, 0));
    expect(await loadAccuracy()).toMatchObject([{ cards: 1, changed: 1, ways: { edit: 1 } }]);
  });

  it('makes nothing of a card made without AI help', async () => {
    const { card } = await reviews.mine(request({ sense: 0 }));
    expect(card.aiPick).toBeUndefined();
    await reviews.setCardSense(card.id, 1);
    expect(await loadAccuracy()).toEqual([]);
  });
});
