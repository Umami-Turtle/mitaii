/** SRS-31: the due counts on the toolbar icon are kept up to date, and no change is lost. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, unknown>();
const badge: string[] = [];
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => (stored.has(key) ? { [key]: stored.get(key) } : {}),
        set: async (items: Record<string, unknown>) => Object.entries(items).forEach(([k, v]) => stored.set(k, structuredClone(v))),
      },
    },
    action: {
      setBadgeText: async ({ text }: { text: string }) => void badge.push(text),
      setBadgeBackgroundColor: async () => {},
    },
  },
}));
vi.mock('../lib/protocol.ts', () => ({
  LANGUAGES: [{ code: 'de' }, { code: 'ja' }, { code: 'zh' }],
  loadSettings: async () => ({ targetLang: 'de' }),
}));
vi.mock('../lib/cards-db.ts', () => ({ cardCount: async (lang: string) => (lang === 'ja' ? 4 : 0) }));

let due = 5;
let release: (() => void) | undefined;
const counted = vi.fn();
vi.mock('../lib/reviews.ts', () => ({
  reviewCounts: async (lang: string) => {
    counted(lang);
    const now = due; // what the database holds when the count reads it
    // The first count of German waits until the test lets it go.
    if (lang === 'de' && counted.mock.calls.filter(([l]) => l === 'de').length === 1) await new Promise<void>((r) => (release = r));
    return { due: lang === 'de' ? now : 2, fresh: 1 };
  },
}));

const { refreshSoon, refreshDueCounts, loadDueCounts, DUE_KEY } = await import('../lib/review/badge.ts');

afterEach(() => vi.useRealTimers());

describe('due counts (SRS-31)', () => {
  it('counts the learned language and every language with cards, and shows the learned one', async () => {
    release = undefined;
    counted.mockClear();
    const run = refreshDueCounts(1000);
    await vi.waitFor(() => expect(release).toBeDefined());
    release!();
    const counts = await run;
    expect(counts).toEqual({ de: { due: 5, fresh: 1, at: 1000 }, ja: { due: 2, fresh: 1, at: 1000 } });
    expect(await loadDueCounts()).toEqual(counts);
    expect(stored.get(DUE_KEY)).toEqual(counts);
    expect(badge.at(-1)).toBe('6');
  });

  it('counts once more when cards change during a count', async () => {
    vi.useFakeTimers();
    counted.mockClear();
    release = undefined;
    // Counts are taken anew: German waits again on its first count in this test.
    refreshSoon(10);
    await vi.advanceTimersByTimeAsync(10);
    expect(counted).toHaveBeenCalledWith('de');
    // A change while the count waits: it must not be dropped.
    due = 9;
    refreshSoon(10);
    await vi.advanceTimersByTimeAsync(10);
    release!();
    await vi.advanceTimersByTimeAsync(10);
    await vi.waitFor(() => expect(badge.at(-1)).toBe('10'));
    expect(counted.mock.calls.filter(([l]) => l === 'de').length).toBe(2);
  });
});
