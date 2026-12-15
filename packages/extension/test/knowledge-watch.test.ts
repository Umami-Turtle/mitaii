/**
 * W35: when a line counts as met (KNOW-09), and what a video session's summary holds (DISC-04).
 * Pure parts only; the overlay's use of them is in overlay-know.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { exposureCounts, type ExposureConditions } from '../lib/knowledge/exposure.ts';
import { cleanSummary, dayOf } from '../lib/knowledge/history.ts';
import { MIN_WATCH_MS, rankHardLines, SAVE_EVERY_MS, WatchTracker, wordOf, worthKeeping, type WatchSummary } from '../lib/knowledge/watch.ts';

vi.mock('wxt/browser', () => ({ browser: {} }));

const watching: ExposureConditions = { playing: true, visible: true, onScreen: true, masked: false, hidden: false, focused: true, inFrame: false };

describe('passive exposure counts only while watching (KNOW-09)', () => {
  it('needs the video playing, the tab visible, the player on screen and the line readable', () => {
    expect(exposureCounts(watching)).toBe(true);
    for (const off of [{ playing: false }, { visible: false }, { onScreen: false }, { masked: true }, { hidden: true }]) {
      expect(exposureCounts({ ...watching, ...off }), JSON.stringify(off)).toBe(false);
    }
  });

  it('needs the window focused, except inside a frame, which cannot see it', () => {
    expect(exposureCounts({ ...watching, focused: false })).toBe(false);
    expect(exposureCounts({ ...watching, focused: false, inFrame: true })).toBe(true);
  });
});

describe('a video session’s summary (DISC-04)', () => {
  function tracker(at = { now: 1_000_000 }) {
    const saved: WatchSummary[] = [];
    const t = new WatchTracker({ lang: 'de', host: 'example.com', title: () => '  Folge 1  ', save: async (s) => void saved.push(s), now: () => at.now });
    return { t, saved, at };
  }

  it('counts words met for the first time, words now known, cards and time watched', () => {
    const { t } = tracker();
    t.met('gehen|verb', undefined);
    t.met('gehen|verb', 'seen');
    t.met('haus|noun', 'new');
    t.met('ich|pron', 'known');
    t.becameKnown('sehen|verb');
    t.becameKnown('sehen|verb');
    t.minedCard('Haus');
    t.minedCard('gehen');
    t.unmined();
    t.played(400);
    t.played(60_000); // a frozen tab counts as one second
    t.played(-5);
    t.lineSeen(1);
    t.lineSeen(1);
    t.lineSeen(2);
    const s = t.summary();
    expect(s).toMatchObject({ lang: 'de', host: 'example.com', title: 'Folge 1', newWords: ['gehen|verb', 'haus|noun'], newCount: 2, nowKnown: ['sehen|verb'], mined: ['Haus'], watchedMs: 1400, lines: 2 });
    expect(s.id).toMatch(/^[a-z0-9]+-[a-z0-9]+$/);
  });

  it('ranks the hard lines by words looked up (each word once) and replays', () => {
    const { t } = tracker();
    t.lookedUp(3, 'Wie geht es dir?', 3000, 'gehen|verb');
    t.lookedUp(3, 'Wie geht es dir?', 3000, 'gehen|verb');
    t.replayed(7, 'Das ist schwer.', 7000);
    t.lookedUp(9, 'Hallo', 9000, 'hallo|intj');
    t.lookedUp(9, 'Hallo', 9000, 'du|pron');
    expect(t.summary().hardLines).toEqual([
      { text: 'Hallo', atMs: 9000, lookups: 2, replays: 0 },
      { text: 'Wie geht es dir?', atMs: 3000, lookups: 1, replays: 0 },
      { text: 'Das ist schwer.', atMs: 7000, lookups: 0, replays: 1 },
    ]);
    expect(rankHardLines([{ text: 'x', atMs: 0, lookups: 0, replays: 0 }])).toEqual([]);
  });

  it('saves every half minute while something changed, and at once when the session ends', async () => {
    const { t, saved, at } = tracker();
    t.played(1000);
    expect(t.save()).toBeUndefined(); // too soon, and too short to keep
    expect(t.save(true)).toBeUndefined(); // a second of video is not a session
    t.minedCard('Haus');
    await t.save(true);
    expect(saved).toHaveLength(1);
    expect(t.save(true)).toBeUndefined(); // nothing changed
    t.played(500);
    expect(t.save()).toBeUndefined();
    at.now += SAVE_EVERY_MS;
    await t.save();
    expect(saved).toHaveLength(2);
    expect(saved[1]!.id).toBe(saved[0]!.id);
    expect(worthKeeping({ watchedMs: MIN_WATCH_MS, mined: [], hardLines: [], nowKnown: [] })).toBe(true);
  });

  it('keeps a summary unsaved when saving fails, to try again', async () => {
    let fail = true;
    const t = new WatchTracker({ lang: 'de', host: 'h', title: () => '', save: async () => (fail ? Promise.reject(new Error('gone')) : undefined) });
    t.minedCard('x');
    await t.save(true);
    fail = false;
    expect(t.save(true)).toBeDefined();
  });

  it('shows a word without its part of speech', () => {
    expect(wordOf('gehen|verb')).toBe('gehen');
    expect(wordOf('auf jeden fall|expr')).toBe('auf jeden fall');
    expect(wordOf('猫')).toBe('猫');
  });

  it('checks and trims what a content script sends', () => {
    expect(cleanSummary(null)).toBeUndefined();
    expect(cleanSummary({ id: 'a', lang: 'de' })).toBeUndefined();
    const s = cleanSummary({ id: 'a', lang: 'de', startedAt: 5, endedAt: 1, watchedMs: -3, title: 7, newWords: ['x', 3], hardLines: [{ text: 'l', atMs: 1, lookups: 2, replays: 'x' }, null], extra: true })!;
    expect(s).toEqual({ id: 'a', lang: 'de', title: '', host: '', startedAt: 5, endedAt: 5, watchedMs: 0, lines: 0, newWords: ['x'], newCount: 0, nowKnown: [], mined: [], hardLines: [{ text: 'l', atMs: 1, lookups: 2, replays: 0 }] });
    expect(dayOf(new Date(2026, 11, 5, 23, 59).getTime())).toBe('2026-12-05');
  });
});
