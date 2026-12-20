/**
 * W50 (SRS-29): the review day with a controlled clock and time zone, on the real engine. The day
 * starts at 4:00 by default; due cards count by local day; travelling neither loses nor doubles a day.
 */
import { initEngine } from '@mitaii/engine';
import { readFile } from 'node:fs/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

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
const wasm = readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
vi.mock('../lib/languages.ts', () => ({ engineReady: async () => initEngine(await wasm) }));

const { currentDay, dueToday, shownFrom, turnOverBefore, DAY_KEY } = await import('../lib/review/day.ts');

/** A local wall-clock time in a zone `offset` minutes ahead of UTC. */
const local = (offset: number, y: number, m: number, d: number, h: number, min = 0) => Date.UTC(y, m - 1, d, h, min) - offset * 60_000;
const BERLIN = 60;
const TOKYO = 540;
const HONOLULU = -600;
const NEW_YORK = -300;

beforeEach(() => {
  storage.clear();
  storage.set('reviewSettings', { dayStartsAt: 4 });
});

describe('the review day', () => {
  it('starts at 4:00 local time by default: 2:00 still belongs to the day before', async () => {
    const late = await currentDay(local(BERLIN, 2026, 12, 20, 2), BERLIN);
    expect(late.start).toBe(local(BERLIN, 2026, 12, 19, 4));
    expect(late.end).toBe(local(BERLIN, 2026, 12, 20, 4));
    const morning = await currentDay(local(BERLIN, 2026, 12, 20, 5), BERLIN);
    expect(morning.day).toBe(late.day + 1);
    expect(morning.start).toBe(local(BERLIN, 2026, 12, 20, 4));
    expect(storage.get(DAY_KEY)).toEqual(morning);
  });

  it('follows the hour the learner chose', async () => {
    storage.set('reviewSettings', { dayStartsAt: 0 });
    const day = await currentDay(local(BERLIN, 2026, 12, 20, 2), BERLIN);
    expect(day.start).toBe(local(BERLIN, 2026, 12, 20, 0));
  });

  it('flying west (Tokyo to Honolulu) keeps the day: no day is done twice', async () => {
    const tokyo = await currentDay(local(TOKYO, 2026, 12, 20, 20), TOKYO);
    // Eight hours later the learner lands in Honolulu, where it is still the morning of the 20th…
    const landed = await currentDay(tokyo.seen + 8 * HOUR, HONOLULU);
    expect(landed.day).toBe(tokyo.day);
    expect(landed.start).toBe(tokyo.start);
    // …and the next day starts at Honolulu's 4:00 on the 21st, not again on the 20th.
    const next = await currentDay(local(HONOLULU, 2026, 12, 21, 5), HONOLULU);
    expect(next.day).toBe(tokyo.day + 1);
    expect(next.start).toBe(local(HONOLULU, 2026, 12, 21, 4));
  });

  it('flying east (New York to Berlin) loses no day: a new one starts after the last answers', async () => {
    const ny = await currentDay(local(NEW_YORK, 2026, 12, 20, 21), NEW_YORK);
    // Eight hours later it is 9:00 on the 21st in Berlin: a new day, starting no earlier than the last answers.
    const landed = await currentDay(ny.seen + 8 * HOUR, BERLIN);
    expect(landed.day).toBe(ny.day + 1);
    expect(landed.start).toBeGreaterThan(ny.seen);
    expect(landed.start).toBeLessThanOrEqual(ny.seen + 8 * HOUR);
    expect(landed.end).toBe(local(BERLIN, 2026, 12, 22, 4));
  });

  it('a clock set back before the day began is not travel: the day starts afresh around the new time', async () => {
    const now = local(BERLIN, 2026, 12, 21, 10);
    await currentDay(now, BERLIN);
    const back = await currentDay(now - 2 * DAY, BERLIN);
    expect(back.start).toBeLessThanOrEqual(now - 2 * DAY);
    expect(back.end).toBeGreaterThan(now - 2 * DAY);
  });

  it('counts the day forward over several weeks of travel, one day per day', async () => {
    const zones = [BERLIN, TOKYO, HONOLULU, NEW_YORK, 330, -180, 0];
    let now = local(BERLIN, 2026, 12, 1, 12);
    let last = await currentDay(now, BERLIN);
    for (let i = 0; i < 40; i++) {
      now += DAY;
      const day = await currentDay(now, zones[i % zones.length]!);
      expect(day.day).toBeGreaterThanOrEqual(last.day);
      expect(day.day).toBeLessThanOrEqual(last.day + 2);
      expect(day.start).toBeLessThanOrEqual(now);
      expect(day.end).toBeGreaterThan(now);
      last = day;
    }
  });
});

describe('what is due today', () => {
  const day = { start: local(BERLIN, 2026, 12, 20, 4), end: local(BERLIN, 2026, 12, 21, 4) };
  const now = local(BERLIN, 2026, 12, 20, 9);

  it('a card from an earlier day due later today is shown from the morning', () => {
    const card = { due: local(BERLIN, 2026, 12, 20, 22), memory: { lastReview: local(BERLIN, 2026, 12, 15, 9) } };
    expect(dueToday(card, day, now)).toBe(true);
    expect(shownFrom(card, day, BERLIN, 4)).toBe(day.start);
  });

  it('a card answered today waits for its own time, and tomorrow\'s cards wait for tomorrow', () => {
    const missed = { due: now + 10 * 60_000, memory: { lastReview: now - 60_000 } };
    expect(dueToday(missed, day, now)).toBe(false);
    expect(shownFrom(missed, day, BERLIN, 4)).toBe(missed.due);
    const tomorrow = { due: local(BERLIN, 2026, 12, 21, 5), memory: { lastReview: local(BERLIN, 2026, 12, 18, 9) } };
    expect(dueToday(tomorrow, day, now)).toBe(false);
    expect(shownFrom(tomorrow, day, BERLIN, 4)).toBe(local(BERLIN, 2026, 12, 21, 4));
    expect(dueToday({ due: now - 1 }, day, now)).toBe(true);
  });

  it('finds the turn-over before any moment', () => {
    expect(turnOverBefore(local(TOKYO, 2026, 12, 20, 3), TOKYO, 4)).toBe(local(TOKYO, 2026, 12, 19, 4));
    expect(turnOverBefore(local(HONOLULU, 2026, 12, 20, 4), HONOLULU, 4)).toBe(local(HONOLULU, 2026, 12, 20, 4));
  });
});
