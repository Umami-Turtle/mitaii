/**
 * The adaptive yes/no check (ONB-02): the false-alarm correction, the estimate, and how the test
 * narrows to where answers switch. Simulated learners answer from a known vocabulary, with a
 * seeded random generator, so every run is the same.
 */
import { describe, expect, it } from 'vitest';
import {
  AdaptiveTest,
  BANDS,
  bandOf,
  correctForGuessing,
  coverageOfTop,
  estimate,
  nonIncreasing,
  roundCount,
  seededRandom,
  seedRankFor,
  TOP_WORDS,
  type Answer,
  type TestItem,
  type TestPool,
} from '../../lib/onboarding/vocab-test.ts';

/** A pool like the background's: 12 words per band, ranks spread over the band, 14 pseudo-words. */
function pool(): TestPool {
  const random = seededRandom(5);
  return {
    lang: 'de',
    bands: BANDS.map(([lo, hi], b) =>
      Array.from({ length: 12 }, (_, i) => ({ text: `w${b}-${i}`, rank: Math.round(lo + random() * (hi - lo)) })),
    ),
    pseudo: Array.from({ length: 14 }, (_, i) => `fake${i}`),
  };
}

/** A learner who knows every word up to `level`, says yes to a share of the rest and of pseudo-words. */
function learner(level: number, overclaim = 0, seed = 9) {
  const random = seededRandom(seed);
  return (item: TestItem) => (item.pseudo ? random() < overclaim : item.rank <= level || random() < overclaim);
}

function run(level: number, overclaim = 0, seed = 1): AdaptiveTest {
  const test = new AdaptiveTest(pool(), { seed });
  const says = learner(level, overclaim, seed + 100);
  for (let item = test.next(); item; item = test.next()) test.answer(says(item));
  return test;
}

describe('the correction for guessing', () => {
  it('corrects the hit rate by the false-alarm rate: (h − f) / (1 − f)', () => {
    expect(correctForGuessing(0.8, 0)).toBe(0.8);
    expect(correctForGuessing(0.8, 0.2)).toBeCloseTo(0.75);
    expect(correctForGuessing(0.5, 0.5)).toBe(0);
    expect(correctForGuessing(0.1, 0.3)).toBe(0);
    expect(correctForGuessing(1, 1)).toBe(0);
  });

  it('makes rates non-increasing with rarer bands, weighted by answers', () => {
    expect(nonIncreasing([1, 0.5, 0.75, 0], [1, 1, 1, 1])).toEqual([1, 0.625, 0.625, 0]);
    nonIncreasing([0.2, 0.8], [3, 1]).forEach((v) => expect(v).toBeCloseTo(0.35));
    expect(nonIncreasing([0.9, 0.6, 0.1], [2, 2, 2])).toEqual([0.9, 0.6, 0.1]);
  });
});

describe('the estimate', () => {
  it('counts words known among the 10,000 most common from the bands', () => {
    // Everything known up to rank 2,000, nothing after; no false alarms.
    const answers: Answer[] = BANDS.flatMap(([lo], band) =>
      Array.from({ length: 4 }, () => ({ text: 'x', pseudo: false as const, band, rank: lo, yes: lo <= 2000 })),
    );
    answers.push(...Array.from({ length: 10 }, (_, i) => ({ text: `p${i}`, pseudo: true as const, yes: false })));
    const e = estimate(answers);
    expect(e.known).toBe(2000);
    expect(e.rounded).toBe(2000);
    expect(e.falseAlarms).toBe(0);
    expect(e.reliable).toBe(true);
    expect(e.seedRank).toBeGreaterThan(1000);
    expect(e.seedRank).toBeLessThanOrEqual(2500);
    expect(e.coverage).toBeCloseTo(coverageOfTop(2000), 5);
  });

  it('takes false alarms off: an over-claimer is not credited with the words they guessed', () => {
    const answers: Answer[] = BANDS.map((_, band) => ({ text: 'x', pseudo: false as const, band, rank: BANDS[band]![0], yes: true }));
    const honest = estimate(answers);
    const withAlarms = estimate([...answers, ...Array.from({ length: 10 }, (_, i) => ({ text: `p${i}`, pseudo: true as const, yes: i < 5 }))]);
    expect(honest.known).toBe(TOP_WORDS);
    expect(withAlarms.falseAlarms).toBe(0.5);
    expect(withAlarms.known).toBe(TOP_WORDS); // all yes: (1 − 0.5) / (1 − 0.5) = 1
    expect(withAlarms.reliable).toBe(false);
  });

  it('fills bands without answers from their neighbours', () => {
    const e = estimate([
      { text: 'a', pseudo: false, band: 0, rank: 1, yes: true },
      { text: 'b', pseudo: false, band: 8, rank: 9000, yes: false },
    ]);
    expect(e.bands[0]).toBe(1);
    expect(e.bands[8]).toBe(0);
    expect(e.bands[4]).toBe(0.5);
  });

  it('seeds up to where the share known falls below the threshold', () => {
    expect(seedRankFor([1, 1, 1, 1, 1, 1, 1, 1, 1])).toBe(TOP_WORDS);
    expect(seedRankFor([0.5, 0.2, 0, 0, 0, 0, 0, 0, 0])).toBe(0);
    const r = seedRankFor([1, 1, 0.9, 0.7, 0.2, 0, 0, 0, 0]);
    expect(r).toBeGreaterThan(1500);
    expect(r).toBeLessThan(2500);
  });

  it('rounds counts the way people say them, and coverage grows with words known', () => {
    expect([37, 420, 1234, 9876].map(roundCount)).toEqual([40, 400, 1200, 9900]);
    const points = [0, 100, 1000, 3000, 7000, 10000].map(coverageOfTop);
    expect(points).toEqual([...points].sort((a, b) => a - b));
    expect(coverageOfTop(3000)).toBeCloseTo(0.95);
  });
});

describe('the adaptive check', () => {
  it('asks 50 items, 10 of them pseudo-words, never two of the same', () => {
    const test = run(3000);
    expect(test.done).toBe(true);
    expect(test.answered).toHaveLength(50);
    expect(test.answered.filter((a) => a.pseudo)).toHaveLength(10);
    expect(new Set(test.answered.map((a) => a.text)).size).toBe(50);
    expect(test.answered[0]!.pseudo).toBe(false);
  });

  it('gives the same items for the same seed and answers', () => {
    const a = run(3000, 0.1, 7).answered.map((x) => x.text);
    const b = run(3000, 0.1, 7).answered.map((x) => x.text);
    const c = run(3000, 0.1, 8).answered.map((x) => x.text);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it.each([500, 2000, 4500, 8000])('estimates a learner who knows the %i most common words', (level) => {
    const e = run(level).estimate();
    expect(e.falseAlarms).toBe(0);
    expect(Math.abs(e.known - level), `estimated ${e.known}`).toBeLessThan(1000);
  });

  it('corrects an over-claimer towards the truth', () => {
    const level = 3000;
    const raw = run(level, 0.3, 3);
    const e = raw.estimate();
    const yesRate = raw.answered.filter((a) => !a.pseudo && a.yes).length / raw.answered.filter((a) => !a.pseudo).length;
    // Uncorrected, the yes-rate alone would credit far more words than the learner knows.
    expect(yesRate * TOP_WORDS).toBeGreaterThan(level + 1500);
    expect(Math.abs(e.known - level), `estimated ${e.known}`).toBeLessThan(1300);
    expect(e.falseAlarms).toBeGreaterThan(0);
  });

  it('narrows towards the band where answers switch from yes to no', () => {
    const test = run(4500, 0, 11);
    const second = test.answered.filter((a) => !a.pseudo).slice(18) as Extract<Answer, { pseudo: false }>[];
    const near = second.filter((a) => Math.abs(a.band - bandOf(4500)) <= 1).length;
    expect(near / second.length).toBeGreaterThan(0.6);
  });

  it('finishes early when the pool runs out of words', () => {
    const small: TestPool = { lang: 'de', bands: BANDS.map((_, b) => (b < 2 ? [{ text: `w${b}`, rank: BANDS[b]![0] }] : [])), pseudo: ['fake'] };
    const test = new AdaptiveTest(small, { seed: 1 });
    let n = 0;
    for (let item = test.next(); item; item = test.next()) {
      test.answer(true);
      n++;
    }
    expect(n).toBe(3);
    expect(test.done).toBe(true);
  });
});
