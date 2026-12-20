/** W50: the review day (SRS-29) and the optimiser module (SRS-02) through their WebAssembly bindings. */
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { createScheduler, initEngine, reviewDay, type Rating } from '../src/index';
import { initOptimiser, minReviews, optimiseParameters, type ReviewHistory } from '../src/optimise';

const START = Date.UTC(2026, 11, 20, 8);
const DAY = 86_400_000;

beforeAll(async () => {
  await initEngine(await readFile(new URL('../pkg/mitaii_wasm_bg.wasm', import.meta.url)));
  await initOptimiser(await readFile(new URL('../pkg/optimise/mitaii_optimise_bg.wasm', import.meta.url)));
});

describe('review day', () => {
  it('turns over at the chosen hour and never goes back when flying west', () => {
    const tokyo = reviewDay(Date.UTC(2026, 11, 21, 0), 9 * 60, 4); // 09:00 on the 21st in Tokyo
    expect(tokyo.start).toBe(Date.UTC(2026, 11, 20, 19)); // 04:00 Tokyo
    expect(tokyo.end - tokyo.start).toBe(DAY);
    const honolulu = reviewDay(Date.UTC(2026, 11, 21, 4), -10 * 60, 4, tokyo); // 18:00 on the 20th there
    expect(honolulu.day).toBe(tokyo.day);
    expect(honolulu.start).toBe(tokyo.start);
    expect(honolulu.end).toBe(Date.UTC(2026, 11, 22, 14)); // 04:00 on the 22nd in Honolulu
  });
});

describe('optimiser module', () => {
  it('fits parameters to a forgetful learner and keeps the defaults with too few reviews', () => {
    const s = createScheduler();
    let seed = 7;
    const random = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
    const histories: ReviewHistory[] = [];
    for (let c = 0; c < 150; c++) {
      let at = START + c * 3_600_000;
      let memory = s.review(undefined, 'good', at);
      const reviews: { at: number; rating: Rating }[] = [{ at, rating: 'good' }];
      for (let r = 0; r < 6; r++) {
        at = memory.due;
        const days = (at - memory.lastReview) / DAY;
        const rating: Rating = random() < 0.9 ** (days / (memory.stability / 4)) ? 'good' : 'again';
        reviews.push({ at, rating });
        memory = s.review(memory, rating, at);
      }
      histories.push({ reviews });
    }
    expect(minReviews()).toBe(400);
    const few = optimiseParameters(histories.slice(0, 10));
    expect(few.enough).toBe(false);
    expect(few.parameters).toHaveLength(34);
    const fitted = optimiseParameters(histories);
    expect(fitted.enough).toBe(true);
    expect(fitted.better).toBe(true);
    expect(fitted.after!.logLoss).toBeLessThan(fitted.before!.logLoss);
    // The learner's own scheduler plans sooner reviews than the defaults.
    const own = createScheduler(0.9, fitted.parameters);
    const card = s.review(undefined, 'good', START);
    expect(own.outcomes(card, card.due)[2]!.intervalDays).toBeLessThan(s.outcomes(card, card.due)[2]!.intervalDays);
  });
});
