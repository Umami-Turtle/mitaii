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

describe('mining and the inbox', () => {
  it('keeps the entry and its sense on the card, and flags a doubtful meaning', async () => {
    const { card, outcome } = await reviews.mine(request());
    expect(outcome).toBe('created');
    expect(card.entry?.senses).toEqual(['bank (money)', 'bench; seat']);
    expect(card).toMatchObject({ entryId: 7, sense: 0, common: true, flags: ['sense'] });

    const inbox = await reviews.inbox('de');
    expect(inbox.map((c) => c.id)).toEqual([card.id]);

    const picked = (await reviews.setCardSense(card.id, 1)).card;
    expect(picked).toMatchObject({ sense: 1, gloss: 'bench; seat', senseConfirmed: true });
    expect(picked.flags).toBeUndefined();
    expect(await reviews.inbox('de')).toEqual([]);
    await expect(reviews.setCardSense(card.id, 5)).rejects.toThrow(/not in the dictionary/);
  });

  it('saves the meaning chosen while mining', async () => {
    const { card } = await reviews.mine(request({ sense: 1 }));
    expect(card).toMatchObject({ sense: 1, gloss: 'bench; seat', senseConfirmed: true });
    expect(card.flags).toBeUndefined();
  });

  it('flags a second card for the same word, and lets the learner dismiss it', async () => {
    await reviews.mine(request({ sense: 1 }));
    const { card } = await reviews.mine(request({ itemKey: 'bank|other', sense: 1, scene: { ...request().scene, sentence: 'Die Bank ist zu.' } }));
    expect(card.flags).toEqual(['duplicate']);
    const { card: fine } = await reviews.dismissFlags(card.id, ['duplicate']);
    expect(fine.flags).toBeUndefined();
    expect(fine.dismissed).toEqual(['duplicate']);
    expect((await reviews.inbox('de')).map((c) => c.id)).not.toContain(card.id);
  });
});

describe('looking after cards', () => {
  it('edits the meaning, notes and sentence in place, keeping the marked word', async () => {
    const { card } = await reviews.mine(request());
    const sceneId = card.scenes[0]!.id;
    const { card: edited } = await reviews.editCard(card.id, { gloss: 'park bench', notes: 'not the money one', sceneId, sentence: 'Wir sitzen auf der Bank.' });
    expect(edited).toMatchObject({ gloss: 'park bench', notes: 'not the money one', senseConfirmed: true });
    expect(edited.scenes[0]).toMatchObject({ sentence: 'Wir sitzen auf der Bank.', marks: [[19, 23]] });
    expect(edited.flags).toBeUndefined();
    expect((await reviews.editCard(card.id, { notes: '  ' })).card.notes).toBeUndefined();
  });

  it('buries a card until tomorrow, lists held cards, and brings them back', async () => {
    const now = Date.now();
    await db.putCards([reviewCard('a', now - 1000), reviewCard('b', now - 2000)]);
    expect((await reviews.reviewPlan('de')).ids.sort()).toEqual(['a', 'b']);

    await reviews.buryCard('a');
    await reviews.suspendCard('b', true);
    expect((await reviews.reviewPlan('de')).ids).toEqual([]);
    expect((await reviews.heldCards('de')).map((c) => c.id).sort()).toEqual(['a', 'b']);

    await reviews.restoreCard('a');
    const { card: b } = await reviews.restoreCard('b');
    expect(b.status).toBe('review');
    expect((await reviews.reviewPlan('de')).ids.sort()).toEqual(['a', 'b']);
    expect(await reviews.heldCards('de')).toEqual([]);
  });

  it('records how long an answer took', async () => {
    await db.putCards([reviewCard('a', Date.now() - 1000)]);
    await reviews.answer('a', 'good', 7_300);
    const [logged] = await db.answersSince('de', 0);
    expect(logged).toMatchObject({ cardId: 'a', rating: 'good', ms: 7_300 });
  });
});

describe('planning a day', () => {
  it('spreads a backlog over days within the daily time, most at risk first', async () => {
    storage.set('reviewSettings', { minutesPerDay: 2 }); // 12 reviews at the default 10 s
    const now = Date.now();
    const backlog = Array.from({ length: 40 }, (_, i) => reviewCard(`o${i}`, now - (i + 2) * DAY, 3));
    await db.putCards(backlog);
    const plan = await reviews.reviewPlan('de');
    expect(plan.due).toBe(12);
    expect(plan.heldBack).toBe(28);
    expect(plan.catchUpDays).toBeGreaterThanOrEqual(3);
    expect(plan.ids[0]).toBe('o39'); // the longest overdue is the most at risk
    expect(plan.fresh).toBe(0);

    const more = await reviews.reviewPlan('de', { reviews: 10 });
    expect(more.due).toBe(22);
    expect(more.heldBack).toBe(18);
  });

  it('introduces new cards by value within the daily limit', async () => {
    storage.set('reviewSettings', { minutesPerDay: 0, maxNewPerDay: 2 });
    await reviews.mine(request({ itemKey: 'a', headword: 'Apfel', entryId: undefined, gloss: 'apple', ...ownLine('Apfel') }));
    await reviews.mine(request({ itemKey: 'b', headword: 'Birne', entryId: undefined, gloss: 'pear', ...ownLine('Birne') }));
    await reviews.mine(request({ itemKey: 'c', headword: 'Kirsche', entryId: undefined, gloss: 'cherry', ...ownLine('Kirsche') }));
    // The learner keeps meeting "Kirsche".
    const d = await main();
    const tx = d.transaction('knowledge', 'readwrite');
    tx.objectStore('knowledge').put({ lang: 'de', key: 'c', state: 'learning', confirmed: false, exposures: 30, glances: 0, lookups: 0, lapses: 0, firstSeen: 0, lastSeen: 0, updated: 0 });
    await new Promise((resolve) => (tx.oncomplete = resolve));

    const plan = await reviews.reviewPlan('de');
    expect(plan.fresh).toBe(2);
    expect(plan.waiting).toBe(1);
    expect(plan.ids[0]).toBe('w:de:c');

    const extra = await reviews.reviewPlan('de', { newCards: 1 });
    expect(extra.fresh).toBe(3);
  });

  it('throttles new cards by the reviews they will bring', async () => {
    for (const k of ['a', 'b', 'c', 'd', 'e']) await reviews.mine(request({ itemKey: k, headword: k, entryId: undefined, ...ownLine(k) }));
    // A new card costs about 28 s today (25 s, and a second try now and then); with the stand-in
    // scheduler, one introduced every day adds about two reviews a day after the first week:
    // 2 × 11 s + 28 s = 50 s a day for each new card a day.
    storage.set('reviewSettings', { minutesPerDay: 1, maxNewPerDay: 20 });
    expect((await reviews.reviewPlan('de')).fresh).toBe(1);
    storage.set('reviewSettings', { minutesPerDay: 3, maxNewPerDay: 20 });
    expect((await reviews.reviewPlan('de')).fresh).toBe(3);
  });
});
