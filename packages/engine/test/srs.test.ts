import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { createScheduler, initEngine } from '../src/index';

const NOW = 1_800_000_000_000;

beforeAll(async () => {
  await initEngine(await readFile(new URL('../pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});

describe('scheduler (WebAssembly)', () => {
  it('offers four outcomes with growing intervals for a new card', () => {
    const outcomes = createScheduler().outcomes(undefined, NOW);
    expect(outcomes.map((o) => o.rating)).toEqual(['again', 'hard', 'good', 'easy']);
    const days = outcomes.map((o) => o.intervalDays);
    expect([...days].sort((a, b) => a - b)).toEqual(days);
    expect(outcomes[0]!.memory.due).toBe(NOW + 60_000);
  });

  it('carries a card through successive reviews', () => {
    const scheduler = createScheduler();
    let card = scheduler.review(undefined, 'good', NOW);
    const first = card.due - NOW;
    card = scheduler.review(card, 'good', card.due);
    expect(card.reps).toBe(2);
    expect(card.due - card.lastReview).toBeGreaterThan(first);
    expect(scheduler.retrievability(card, card.due)).toBeCloseTo(0.9, 1);
    expect(scheduler.review(card, 'again', card.due).lapses).toBe(1);
  });

  it('rejects an impossible retention target', () => {
    expect(() => createScheduler(0.3)).toThrow(/retention/);
  });
});

describe('workload simulation (SRS-23)', () => {
  const DAY = 86_400_000;

  it('simulates a month of new cards and their reviews, the same way every time', () => {
    const s = createScheduler();
    const plan = { cards: [], todayStart: NOW, days: 30, newPerDay: 10, seed: 3 };
    const days = s.simulate(plan);
    expect(days).toHaveLength(30);
    expect(days.every((d) => d.fresh === 10)).toBe(true);
    expect(days.slice(-7).reduce((a, d) => a + d.reviews, 0)).toBeGreaterThan(days.slice(0, 7).reduce((a, d) => a + d.reviews, 0));
    expect(s.simulate(plan)).toEqual(days);
  });

  it('reviews existing cards when they fall due, and nothing more with no new cards', () => {
    const s = createScheduler();
    const learnt = s.review(undefined, 'good', NOW - DAY);
    const days = s.simulate({ cards: Array.from({ length: 100 }, () => learnt), todayStart: NOW, days: 10, newPerDay: 0 });
    const dueDay = Math.floor((learnt.due - NOW) / DAY);
    expect(days[dueDay]!.reviews).toBeGreaterThanOrEqual(100);
    expect(days.reduce((a, d) => a + d.fresh, 0)).toBe(0);
  });

  it('takes 5000 cards over 30 days quickly', () => {
    const s = createScheduler();
    const cards = Array.from({ length: 5000 }, (_, i) => s.review(undefined, 'good', NOW - (i % 60) * DAY));
    const started = performance.now();
    const days = s.simulate({ cards, todayStart: NOW, days: 30, newPerDay: 20 });
    const ms = performance.now() - started;
    expect(days.reduce((a, d) => a + d.reviews, 0)).toBeGreaterThan(5000);
    expect(ms).toBeLessThan(2000);
  });
});
