/**
 * Reviews at scale against a real (fake) database: bulk actions and delete with undo (SRS-25),
 * leeches through answers (SRS-13), sibling control in the day's plan (SRS-21) and the workload
 * forecast (SRS-23).
 */
import 'fake-indexeddb/auto';
import type { CardMemory, Rating } from '@mitaii/engine';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card, MineRequest } from '../lib/cards.ts';

const DAY = 86_400_000;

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

/** The stand-in FSRS of the review tests: "again" brings a card back in a minute, "good" multiplies by 2.5. */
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
  // `card` set: the record counts as one of the evidence model, so it is not rebuilt from history.
  applyEvent: (record: object, event: { at: number }) => ({ ...record, state: 'learning', updated: event.at, card: 1 }),
  eventNeedsHistory: (_record: object | undefined, event: { type: string }) => event.type === 'undo' || event.type === 'cardRemoved',
  replayEvents: (lang: string, key: string, events: { type: string; at: number }[]) => ({ lang, key, state: events.at(-1)!.type === 'cardRemoved' ? 'new' : 'learning', confirmed: false, exposures: 0, glances: 0, lookups: 0, lapses: 0, firstSeen: 0, lastSeen: 0, updated: events.at(-1)!.at, card: 1 }),
}));
vi.mock('../lib/languages.ts', () => ({ engineReady: async () => undefined, entriesById: async () => [] }));

const reviews = await import('../lib/reviews.ts');
const db = await import('../lib/cards-db.ts');
const { main } = await import('../lib/db.ts');
const { browseCards, bulk, undoDelete } = await import('../lib/review/manage.ts');
const { onCardsChanged } = await import('../lib/review/changes.ts');
const { reviewsHandler } = await import('../lib/review/handler.ts');
const { frameDataUrl } = await import('../lib/frames.ts');
const { LEECH_LAPSES } = await import('../lib/review/leech.ts');
const { WORKLOAD_DAYS } = await import('../lib/review/workload.ts');

const FRAME = `data:image/jpeg;base64,${Buffer.from(Uint8Array.from({ length: 400 }, (_, i) => (i * 13) & 0xff)).toString('base64')}`;

function request(word: string, over: Partial<MineRequest> = {}): MineRequest {
  return {
    lang: 'de',
    kind: 'word',
    itemKey: word.toLowerCase(),
    headword: word,
    gloss: `${word} (gloss)`,
    scene: { sentence: `${word} ist hier.`, marks: [[0, word.length]], source: { site: 'youtube', id: 'v', title: 'Ein Video', url: 'https://www.youtube.com/watch?v=v', startMs: 1000, endMs: 3000 } },
    ...over,
  };
}

function reviewCard(id: string, due: number, over: Partial<Card> = {}): Card {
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
    memory: { stability: 5, difficulty: 5, stabilityFast: 5, lastReview: due - 5 * DAY, due, reps: 3, lapses: 0 },
    introduced: 0,
    ...over,
  };
}

async function count(store: string): Promise<number> {
  const d = await main();
  const req = d.transaction(store).objectStore(store).count();
  return new Promise((resolve) => (req.onsuccess = () => resolve(req.result)));
}

beforeEach(async () => {
  storage.clear();
  const d = await main();
  const tx = d.transaction(['cards', 'media', 'reviews', 'knowledge', 'events'], 'readwrite');
  for (const name of ['cards', 'media', 'reviews', 'knowledge', 'events']) tx.objectStore(name).clear();
  await new Promise((resolve) => (tx.oncomplete = resolve));
});

describe('bulk actions (SRS-25)', () => {
  it('suspends, brings back, tags and untags many cards at once, and says so', async () => {
    const ids = [];
    for (const w of ['Apfel', 'Birne', 'Kirsche']) ids.push((await reviews.mine(request(w))).card.id);
    const changes: string[] = [];
    const stop = onCardsChanged((lang) => changes.push(lang ?? '?'));

    expect(await bulk(ids.slice(0, 2), 'suspend')).toEqual({ changed: 2 });
    expect(await bulk(ids, 'suspend')).toEqual({ changed: 1 });
    let rows = (await browseCards('de')).rows;
    expect(rows.every((r) => r.state === 'suspended')).toBe(true);
    expect(await bulk(ids, 'unsuspend')).toEqual({ changed: 3 });
    rows = (await browseCards('de')).rows;
    expect(rows.every((r) => r.state === 'new')).toBe(true);

    expect(await bulk(ids, 'tag', '  #Obst ')).toEqual({ changed: 3 });
    expect(await bulk(ids, 'tag', 'Obst')).toEqual({ changed: 0 });
    expect((await db.getCard(ids[0]!))!.tags).toEqual(['Obst']);
    expect(await bulk(ids.slice(1), 'untag', 'Obst')).toEqual({ changed: 2 });
    expect((await db.getCard(ids[1]!))!.tags).toBeUndefined();
    await expect(bulk(ids, 'tag', ' ')).rejects.toThrow(/name/);
    expect(changes.length).toBeGreaterThanOrEqual(5);
    expect(new Set(changes)).toEqual(new Set(['de']));
    stop();
  });

  it('puts cards back in the inbox, and dismissing the mark takes them out', async () => {
    const { card } = await reviews.mine(request('Apfel'));
    expect(await reviews.inbox('de')).toEqual([]);
    await bulk([card.id], 'inbox');
    const inbox = await reviews.inbox('de');
    expect(inbox.map((c) => c.id)).toEqual([card.id]);
    expect(inbox[0]!.flags).toContain('marked');
    const { card: done } = await reviews.dismissFlags(card.id, ['marked']);
    expect(done.inboxed).toBeUndefined();
    expect(await reviews.inbox('de')).toEqual([]);
    // Marked again after a dismiss, it comes back.
    await bulk([card.id], 'inbox');
    expect((await reviews.inbox('de')).length).toBe(1);
  });
});

describe('delete with undo (SRS-25)', () => {
  it('deletes cards with their pictures and answers, and brings everything back', async () => {
    const a = (await reviews.mine(request('Apfel', { frame: FRAME }))).card;
    const b = (await reviews.mine(request('Birne'))).card;
    const keep = (await reviews.mine(request('Kirsche'))).card;
    await reviews.answer(a.id, 'good');
    await reviews.answer(b.id, 'again');
    const before = { cards: await count('cards'), media: await count('media'), reviews: await count('reviews') };
    expect(before).toEqual({ cards: 3, media: 1, reviews: 2 });

    const removed = await bulk([a.id, b.id, 'nope'], 'delete');
    expect(removed.changed).toBe(2);
    expect(removed.token).toEqual(expect.any(Number));
    expect({ cards: await count('cards'), media: await count('media'), reviews: await count('reviews') }).toEqual({ cards: 1, media: 0, reviews: 0 });
    expect((await browseCards('de')).rows.map((r) => r.id)).toEqual([keep.id]);

    expect(await undoDelete(removed.token!)).toEqual({ restored: 2 });
    expect({ cards: await count('cards'), media: await count('media'), reviews: await count('reviews') }).toEqual(before);
    const back = (await db.getCard(a.id))!;
    expect(back.memory?.reps).toBe(1);
    const frames = await db.framesFor(back);
    expect(Object.values(frames)).toEqual([FRAME]);
    // The answers are back under their keys: undoing the last answer still works.
    const view = await reviews.cardView(b.id);
    expect(view.card.memory?.lapses).toBe(1);
    // The words' knowledge was taken back, and given back (KNOW-25).
    const d = await main();
    const events = await new Promise<{ type: string }[]>((resolve) => {
      const req = d.transaction('events').objectStore('events').getAll();
      req.onsuccess = () => resolve(req.result);
    });
    expect(events.filter((e) => e.type === 'cardRemoved')).toHaveLength(2);
    // A token is used once.
    await expect(undoDelete(removed.token!)).rejects.toThrow(/no longer/);
  });

  it('goes through the module handler', async () => {
    const { card } = await reviews.mine(request('Apfel'));
    const out = (await reviewsHandler({ type: 'reviews:bulk', ids: [card.id], action: 'delete' }, {} as never)) as { token: number };
    expect(await count('cards')).toBe(0);
    await reviewsHandler({ type: 'reviews:undoDelete', token: out.token }, {} as never);
    expect(await count('cards')).toBe(1);
    const browse = (await reviewsHandler({ type: 'reviews:browse', lang: 'de' }, {} as never)) as { rows: unknown[] };
    expect(browse.rows).toHaveLength(1);
  });

  it('keeps the stored frame a Blob after undo', async () => {
    const { card } = await reviews.mine(request('Apfel', { frame: FRAME }));
    const { token } = await bulk([card.id], 'delete');
    await undoDelete(token!);
    const d = await main();
    const rows = await new Promise<unknown[]>((resolve) => {
      const req = d.transaction('media').objectStore('media').getAll();
      req.onsuccess = () => resolve(req.result);
    });
    expect(rows).toHaveLength(1);
    expect((rows[0] as { frame?: unknown }).frame).toBeInstanceOf(Blob);
    expect(await frameDataUrl(rows[0] as never)).toBe(FRAME);
  });
});

describe('leeches through answers (SRS-13)', () => {
  it('flags a card forgotten six times, and parking takes it out of the day', async () => {
    const { card } = await reviews.mine(request('Apfel'));
    let last;
    for (let i = 0; i < LEECH_LAPSES; i++) last = await reviews.answer(card.id, 'again');
    expect(last!.leech).toBe(true);
    expect(last!.card.flags).toContain('leech');
    expect((await reviews.inbox('de')).map((c) => c.id)).toEqual([card.id]);
    expect((await reviews.reviewPlan('de')).leeches).toBe(1);

    const { card: parked } = await reviews.leechAction(card.id, 'park');
    expect(parked.status).toBe('suspended');
    expect(parked.flags ?? []).not.toContain('leech');
    expect((await reviews.reviewPlan('de')).ids).not.toContain(card.id);

    // A month later it is back by itself.
    const now = Date.now();
    vi.useFakeTimers({ now: now + 31 * DAY, toFake: ['Date'] });
    try {
      const plan = await reviews.reviewPlan('de');
      expect(plan.ids).toContain(card.id);
      expect((await db.getCard(card.id))!.parkedUntil).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the memory aid, and another scene once mined', async () => {
    const { card } = await reviews.mine(request('Apfel'));
    const { card: aided } = await reviews.leechAction(card.id, 'mnemonic', 'Apfel – apple');
    expect(aided.mnemonic).toBe('Apfel – apple');
    const { card: waiting } = await reviews.leechAction(card.id, 'scene');
    expect(waiting.wantsScene).toBe(true);
    const { card: more } = await reviews.mine(request('Apfel', { scene: { ...request('Apfel').scene, sentence: 'Ein roter Apfel.' } }));
    expect(more.scenes).toHaveLength(2);
    expect(more.pinnedScene).toBe(more.scenes[1]!.id);
    // Answered once, the rotation goes on.
    const answered = await reviews.answer(card.id, 'good');
    expect(answered.card.pinnedScene).toBeUndefined();
  });
});

describe('sibling control in the day (SRS-21)', () => {
  it('shows one card of a line a day, and counts what was answered today', async () => {
    const now = Date.now();
    const line = (id: string, over: Partial<Card> = {}) => reviewCard(id, now - DAY, { ...over, scenes: [{ ...reviewCard(id, 0).scenes[0]!, sentence: 'Die Bank ist zu.' }] });
    await db.putCards([line('a'), line('b', { due: now - 2 * DAY }), reviewCard('c', now - DAY)]);
    const plan = await reviews.reviewPlan('de');
    expect(plan.ids).toEqual(['b', 'c']);
    expect(plan.siblingsHeld).toBe(1);
    expect(plan.due).toBe(2);
    // After "b" is answered, "a" still waits for tomorrow.
    await reviews.answer('b', 'good');
    const after = await reviews.reviewPlan('de');
    expect(after.ids).toEqual(['c']);
    expect(after.siblingsHeld).toBe(1);
  });
});

describe('workload forecast (SRS-23)', () => {
  it('forecasts a month of reviews and minutes at the chosen pace', async () => {
    const now = Date.now();
    await db.putCards(Array.from({ length: 30 }, (_, i) => reviewCard(`r${i}`, now + (i % 10) * DAY)));
    for (const w of ['Apfel', 'Birne']) await reviews.mine(request(w));
    const plain = await reviews.workload('de');
    expect(plain.days).toHaveLength(WORKLOAD_DAYS);
    expect(plain).toMatchObject({ reviewing: 30, waiting: 2, newPerDay: 0, pace: 0 });
    expect(plain.days.reduce((a, d) => a + d.reviews, 0)).toBeGreaterThanOrEqual(30);
    expect(plain.days.every((d) => d.fresh === 0)).toBe(true);

    const busy = await reviews.workload('de', 10);
    expect(busy.newPerDay).toBe(10);
    expect(busy.days.reduce((a, d) => a + d.fresh, 0)).toBe(10 * WORKLOAD_DAYS);
    expect(busy.lastWeek).toBeGreaterThan(plain.lastWeek);
    expect(busy.days[0]!.minutes).toBeGreaterThan(0);
  });
});
