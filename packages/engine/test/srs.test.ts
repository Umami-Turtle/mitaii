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
