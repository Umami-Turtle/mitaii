/** W74 (DATA-11): the watching history goes into a backup and comes back whole, and a damaged one brings nothing wrong. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: { storage: { local: { get: async (k: string) => (store.has(k) ? { [k]: structuredClone(store.get(k)) } : {}), set: async (o: Record<string, unknown>) => Object.entries(o).forEach(([k, v]) => store.set(k, structuredClone(v))) } } },
}));
const { dumpWatched, loadHistory, restoreWatched, saveSummary } = await import('../lib/knowledge/history.ts');

const at = Date.UTC(2026, 11, 20, 12);
const summary = (id: string, watchedMs: number) => ({ id, lang: 'de', title: 'Folge 1', host: 'example.test', startedAt: at, endedAt: at + watchedMs, watchedMs, lines: 12, newWords: ['laufen'], newCount: 1, nowKnown: [], mined: ['laufen'], hardLines: [{ text: 'Lauf doch!', atMs: 900, lookups: 2, replays: 1 }] });

describe('the watching history in a backup', () => {
  beforeEach(() => store.clear());

  it('comes back as it was, through the text of a file', async () => {
    await saveSummary(summary('a', 60_000));
    await saveSummary(summary('b', 30_000));
    const before = await loadHistory();
    const file = JSON.stringify(await dumpWatched());
    store.clear();
    expect(await restoreWatched(JSON.parse(file))).toBe(2);
    expect(await loadHistory()).toEqual(before);
    expect(Object.values(before.days.de!)).toEqual([90_000]);
  });

  it('has nothing to say when nothing was watched', async () => {
    expect(await dumpWatched()).toBeUndefined();
  });

  it('takes only what is a summary or a day', async () => {
    expect(await restoreWatched({ sessions: [null, 7, { id: 'x' }, summary('a', 1000)], days: { de: { '2026-12-20': 1000, soon: 5, '2026-12-21': 'long' }, ja: null } })).toBe(1);
    expect((await loadHistory()).days).toEqual({ de: { '2026-12-20': 1000 } });
  });

  it('leaves the history alone when the part is missing or no object', async () => {
    await saveSummary(summary('a', 60_000));
    expect(await restoreWatched(undefined)).toBe(0);
    expect(await restoreWatched('nothing')).toBe(0);
    expect((await loadHistory()).sessions).toHaveLength(1);
  });
});
