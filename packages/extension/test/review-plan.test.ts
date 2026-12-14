import type { CardMemory } from '@mitaii/engine';
import { describe, expect, it } from 'vitest';
import { blankedRuns, buryUntil, cardStage, dayStart, isAvailable, remark, type Card } from '../lib/cards.ts';
import { bestSense, computeFlags, senseIndex, withFlags } from '../lib/review/flags.ts';
import {
  answerDurations,
  byValue,
  catchUpDays,
  DEFAULT_SECONDS,
  estimateSeconds,
  forecast,
  freshCost,
  newAllowance,
  newCardLoad,
  newCardValue,
  planReviews,
  secondsSpent,
  type Budget,
  type Step,
} from '../lib/review/plan.ts';
import { DEFAULT_REVIEW_SETTINGS, normalize } from '../lib/review/settings.ts';

const DAY = 86_400_000;
const T0 = new Date(2026, 11, 14, 4).getTime(); // a review day's start

function mem(stability: number, due: number): CardMemory {
  return { stability, difficulty: 5, stabilityFast: stability, lastReview: due - stability * DAY, due, reps: 1, lapses: 0 };
}

/** A stand-in for FSRS "good": the interval grows 2.5 times, the first one is 2 days. */
const step: Step = (m, at) => {
  const stability = m ? Math.max(1, m.stability * 2.5) : 2;
  return mem(stability, at + stability * DAY);
};

function card(over: Partial<Card> = {}): Card {
  return {
    id: 'w:de:x',
    lang: 'de',
    kind: 'word',
    itemKey: 'x',
    headword: 'Bank',
    scenes: [{ id: 's1', sentence: 'Ich sitze auf der Bank.', marks: [[18, 22]], translation: 'I am sitting on the bench.', source: { site: 'youtube', id: 'v', title: 't', url: 'u', startMs: 1000, endMs: 3000 }, hasFrame: false, at: 0 }],
    created: 0,
    status: 'new',
    due: 0,
    ...over,
  };
}

describe('answer times', () => {
  it('uses measured times, and gaps between answers only within one sitting', () => {
    const log = [
      { at: 0, first: false },
      { at: 8_000, first: false },
      { at: 10 * 60_000, first: false }, // after a break: unknown
      { at: 10 * 60_000 + 500_000, ms: 6_000, first: true },
    ];
    expect(answerDurations(log)).toEqual([undefined, 8_000, undefined, 6_000]);
  });

  it('starts from the defaults and moves toward what the log shows', () => {
    expect(estimateSeconds([])).toEqual({ ...DEFAULT_SECONDS, freshAgain: 0.3 });
    const quick = Array.from({ length: 200 }, (_, i) => ({ at: i * 4_000, ms: 4_000, first: false }));
    const est = estimateSeconds(quick);
    expect(est.review).toBeGreaterThan(4);
    expect(est.review).toBeLessThan(4.5);
    expect(est.fresh).toBe(DEFAULT_SECONDS.fresh);
  });

  it("adds up today's time", () => {
    const seconds = estimateSeconds([]);
    const log = [
      { at: T0 - 1000, ms: 9_000, first: false },
      { at: T0 + 1000, ms: 12_000, first: false },
      { at: T0 + DAY / 2, first: true }, // unmeasured: counts as a new card's usual time
    ];
    expect(secondsSpent(log, T0, seconds)).toBe(12 + seconds.fresh);
  });
});

describe('forecast', () => {
  it('counts reviews per day and follows each card past its next review', () => {
    const cards = [
      { memory: mem(1, T0 - 3 * DAY), due: T0 - 3 * DAY }, // overdue: today
      { memory: mem(1, T0 + DAY + 1), due: T0 + DAY + 1 }, // tomorrow, then +2.5 d
    ];
    const f = forecast(cards, T0, 7, step);
    expect(f[0]).toBe(1);
    expect(f[1]).toBe(1);
    expect(f).toEqual([1, 1, 0, 1, 1, 0, 0]); // each again 2.5 days after its review at midday
  });

  it('adds up the reviews of a new card a day', () => {
    const load = newCardLoad(T0, 10, step);
    expect(load[0]).toBe(0);
    expect(load[2]).toBe(1); // the first card's review on day 2
    expect(load[9]).toBeGreaterThan(load[4]!);
  });
});

describe('new cards in the daily time', () => {
  const seconds = { review: 10, fresh: 30, freshAgain: 0 };
  const base: Budget = { dailySeconds: 20 * 60, spentToday: 0, reviewsToday: 0, seconds, maxNew: 50, introducedToday: 0, forecast: new Array(14).fill(0), perNew: new Array(14).fill(0) };

  it('fills what today leaves, up to the cap', () => {
    expect(newAllowance(base)).toBe(40); // 1200 s / 30 s
    expect(newAllowance({ ...base, maxNew: 10 })).toBe(10);
    expect(newAllowance({ ...base, reviewsToday: 90 })).toBe(10); // 1200 - 900 = 300 s
    expect(newAllowance({ ...base, spentToday: 1200 })).toBe(0);
    expect(newAllowance({ ...base, maxNew: 10, introducedToday: 8 })).toBe(2);
  });

  it('holds new cards back when the coming days are already full', () => {
    const busy = new Array(14).fill(110); // 1100 s of reviews a day
    expect(newAllowance({ ...base, forecast: busy, perNew: new Array(14).fill(0) })).toBe(3);
    // Each new card a day adds 2 reviews a day later on: (1200 - 1100) / (20 + 30) = 2.
    expect(newAllowance({ ...base, forecast: busy, perNew: new Array(14).fill(2) })).toBe(2);
  });

  it('has no time limit when the learner set none', () => {
    expect(newAllowance({ ...base, dailySeconds: Infinity, maxNew: 15, introducedToday: 5 })).toBe(10);
  });

  it('counts a likely second try in a new card\'s cost', () => {
    expect(freshCost({ review: 10, fresh: 30, freshAgain: 0.5 })).toBe(35);
  });
});

describe('backlog', () => {
  const due = (id: string, dueAt: number, r: number) => ({ id, due: dueAt, retrievability: r });

  it('shows everything that fits, most at risk first', () => {
    const plan = planReviews([due('a', T0 + 1, 0.8), due('b', T0 - DAY, 0.5)], T0, 600, 10);
    expect(plan.shown.map((c) => c.id)).toEqual(['b', 'a']);
    expect(plan.heldBack).toBe(0);
  });

  it('spreads overdue cards over days, keeping the most at risk and everything due today', () => {
    const overdue = Array.from({ length: 300 }, (_, i) => due(`o${i}`, T0 - (i + 1) * 3_600_000, 0.3 + i / 1000));
    const today = [due('t1', T0 + 10, 0.85), due('t2', T0 + 20, 0.86)];
    const plan = planReviews([...today, ...overdue], T0, 600, 10); // 60 reviews of time
    expect(plan.shown).toHaveLength(60);
    expect(plan.shown.map((c) => c.id)).toContain('t1');
    expect(plan.shown.map((c) => c.id)).toContain('o0'); // lowest recall chance
    expect(plan.shown.map((c) => c.id)).not.toContain('o299');
    expect(plan.heldBack).toBe(242);
    expect(planReviews([...today, ...overdue], T0, 600, 10, 20).shown).toHaveLength(80);
  });

  it('says how many days catching up takes', () => {
    expect(catchUpDays(0, 100, [])).toBe(0);
    expect(catchUpDays(100, 120, [70, 70, 70])).toBe(3); // 50 spare a day, today counts as one
    expect(catchUpDays(100, 120, [120, 120])).toBe(Infinity);
    expect(catchUpDays(500, 120, [70, 70])).toBe(11);
  });
});

describe('new card value', () => {
  it('puts words met often, mined twice or common before others, flagged ones last', () => {
    const plain = card({ id: 'plain', itemKey: 'plain', created: 1 });
    const seen = card({ id: 'seen', itemKey: 'seen', created: 5 });
    const twice = card({ id: 'twice', itemKey: 'twice', created: 4, scenes: [...plain.scenes, { ...plain.scenes[0]!, id: 's2' }] });
    const common = card({ id: 'common', itemKey: 'common', created: 3, common: true });
    const flagged = card({ id: 'flagged', itemKey: 'flagged', created: 0, flags: ['timing'] });
    const order = byValue([plain, flagged, twice, common, seen], new Map([['seen', 15]])).map((c) => c.id);
    expect(order).toEqual(['seen', 'common', 'twice', 'plain', 'flagged']);
    expect(newCardValue(card({ rank: 500 }))).toBeGreaterThan(newCardValue(card({ rank: 50_000 })));
  });
});

describe('card stages', () => {
  it('moves a word from recognising to recalling to producing as it matures', () => {
    expect(cardStage(card())).toBe('recognize');
    expect(cardStage(card({ memory: mem(3, 0) }))).toBe('recognize');
    expect(cardStage(card({ memory: mem(10, 0) }))).toBe('recall');
    expect(cardStage(card({ memory: mem(30, 0) }))).toBe('produce');
    expect(cardStage(card({ kind: 'sentence', memory: mem(30, 0) }))).toBe('sentence');
  });

  it('asks for the reading of a mature Japanese word, and recall where nothing can be blanked', () => {
    expect(cardStage(card({ lang: 'ja', headword: '銀行', reading: 'ぎんこう', memory: mem(30, 0) }))).toBe('reading');
    expect(cardStage(card({ lang: 'ja', headword: 'ここ', reading: 'ここ', memory: mem(30, 0) }))).toBe('produce');
    const unmarked = card({ memory: mem(30, 0) });
    unmarked.scenes = [{ ...unmarked.scenes[0]!, marks: [] }];
    expect(cardStage(unmarked)).toBe('recall');
  });

  it('blanks the marked word', () => {
    expect(blankedRuns('Ich rufe dich an.', [[4, 8], [14, 16]]).map((r) => r.text).join('')).toBe('Ich ＿＿＿＿ dich ＿＿.');
  });
});

describe('bury and edit helpers', () => {
  it('buries until the next review day', () => {
    const now = new Date(2026, 11, 14, 22).getTime();
    expect(buryUntil(now)).toBe(dayStart(now) + DAY);
    expect(isAvailable({ status: 'review', buriedUntil: buryUntil(now) }, now)).toBe(false);
    expect(isAvailable({ status: 'review', buriedUntil: buryUntil(now) }, buryUntil(now) + 1)).toBe(true);
    expect(isAvailable({ status: 'suspended' }, now)).toBe(false);
  });

  it('finds the marked word again in an edited sentence', () => {
    expect(remark('Ich rufe dich an.', [[4, 8], [14, 16]], 'Morgen rufe ich dich an.')).toEqual([[7, 11], [21, 23]]);
    expect(remark('Ich rufe dich an.', [[4, 8]], 'Ich telefoniere.')).toEqual([]);
  });
});

describe('inbox flags', () => {
  const entry = { senses: ['bank (money)', 'bench; seat'] };

  it('doubts a meaning the translation does not support when another one fits', () => {
    expect(bestSense(entry.senses, ['I am sitting on the bench.'])).toBe(1);
    expect(computeFlags(card({ gloss: 'bank (money)', entry }))).toEqual(['sense']);
    expect(computeFlags(card({ gloss: 'bench; seat', entry, sense: 1 }))).toEqual([]);
    expect(computeFlags(card({ gloss: 'bank (money)', entry, senseConfirmed: true }))).toEqual([]);
    // No translation: nothing to go on, so no doubt.
    const quiet = card({ gloss: 'bank (money)', entry });
    quiet.scenes = [{ ...quiet.scenes[0]!, translation: undefined }];
    expect(computeFlags(quiet)).toEqual([]);
  });

  it('finds the sense a card uses from its gloss', () => {
    expect(senseIndex({ gloss: 'bench; seat', entry })).toBe(1);
    expect(senseIndex({ gloss: 'something else', entry })).toBe(0);
    expect(senseIndex({ gloss: 'x', entry, sense: 1 })).toBe(1);
  });

  it('flags a possible duplicate, odd timing and missing audio, and forgets dismissed flags', () => {
    const c = card({ gloss: 'bench; seat', entry, sense: 1 });
    c.scenes = [{ ...c.scenes[0]!, source: { ...c.scenes[0]!.source, startMs: 5000, endMs: 4000 }, hasAudio: false }];
    const other = { id: 'w:de:other', kind: 'word' as const, lang: 'de', headword: 'bank' };
    expect(computeFlags(c, [other])).toEqual(['duplicate', 'timing', 'audio']);
    expect(computeFlags({ ...c, dismissed: ['duplicate', 'audio'] }, [other])).toEqual(['timing']);
    expect(computeFlags(c, [{ ...other, lang: 'ja' }])).toEqual(['timing', 'audio']);
  });

  it('keeps the same object when nothing changed', () => {
    const c = card({ gloss: 'bench; seat', entry, sense: 1 });
    expect(withFlags(c)).toBe(c);
    const flagged = withFlags(card({ gloss: 'bank (money)', entry }));
    expect(flagged.flags).toEqual(['sense']);
    expect('flags' in withFlags({ ...flagged, senseConfirmed: true })).toBe(false);
  });
});

describe('review settings', () => {
  it('fills gaps with defaults, keeps values in range, and starts from the older shared settings', () => {
    expect(normalize(undefined)).toEqual(DEFAULT_REVIEW_SETTINGS);
    expect(normalize({ retention: 2, minutesPerDay: -5, maxNewPerDay: 12.4 })).toEqual({ ...DEFAULT_REVIEW_SETTINGS, retention: 0.97, minutesPerDay: 0, maxNewPerDay: 12 });
    expect(normalize(undefined, { retention: 0.85, maxNewPerDay: 20 })).toEqual({ ...DEFAULT_REVIEW_SETTINGS, retention: 0.85, maxNewPerDay: 20 });
    expect(normalize({ retention: 0.8 }, { retention: 0.85, maxNewPerDay: undefined })).toEqual({ ...DEFAULT_REVIEW_SETTINGS, retention: 0.8 });
  });
});
