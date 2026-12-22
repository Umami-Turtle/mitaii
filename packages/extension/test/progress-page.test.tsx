// @vitest-environment jsdom
/**
 * The progress page (W35): the weekly sweep answered one key per word (KNOW-11), totals and the
 * last weeks (DISC-10), recent sessions with the one named in the address open (DISC-04), the
 * toolbar popup's link, and the page in German.
 */
import './setup-dom.ts';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModuleMessage } from '../lib/modules/types.ts';
import type { Progress, Sweep } from '../lib/knowledge/progress.ts';
import type { WatchSummary } from '../lib/knowledge/watch.ts';

const calls: ModuleMessage[] = [];
const tabs: string[] = [];
const store = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: { get: async (k: string) => (store.has(k) ? { [k]: store.get(k) } : {}), set: async () => {} },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}`, onMessage: { addListener: () => {} } },
    tabs: { create: async ({ url }: { url: string }) => void tabs.push(url) },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));
vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../lib/protocol.ts')>()),
  loadSettings: async () => ({ targetLang: 'de' }),
}));

const DAY = 86_400_000;
const NOW = Date.now();
const sweep = (): Sweep => ({
  words: [
    { lang: 'de', key: 'gehen|verb', word: 'gehen', gloss: 'to go', reason: 'seenOften', streak: 9, streakSessions: 4, exposures: 9, sessions: 4, since: NOW - DAY, idleDays: 0, pNow: 0.8 },
    { lang: 'de', key: 'haus|noun', word: 'Haus', reason: 'fading', streak: 0, streakSessions: 0, exposures: 0, sessions: 0, since: NOW - 200 * DAY, idleDays: 200, pNow: 0.6 },
    { lang: 'de', key: 'baum|noun', word: 'Baum', reason: 'seenOften', streak: 8, streakSessions: 3, exposures: 8, sessions: 3, since: NOW - 2 * DAY, idleDays: 1, pNow: 0.8 },
  ],
  total: 5,
  due: true,
});
const session = (id: string, title: string): WatchSummary => ({
  id,
  lang: 'de',
  title,
  host: 'example.com',
  startedAt: NOW - DAY,
  endedAt: NOW - DAY + 30 * 60_000,
  watchedMs: 25 * 60_000,
  lines: 300,
  newWords: ['gehen|verb', 'haus|noun'],
  newCount: 14,
  nowKnown: ['sehen|verb'],
  mined: ['Haus'],
  hardLines: [{ text: 'Wie geht es dir?', atMs: 3000, lookups: 2, replays: 1 }],
});
const progress = (): Progress => ({
  lang: 'de',
  now: NOW,
  known: 1234,
  confirmed: 200,
  seenOften: 3,
  fading: 2,
  watchedMs: 125 * 60_000,
  weeks: Array.from({ length: 12 }, (_, i) => ({ start: NOW - (11 - i) * 7 * DAY, known: 1000 + i * 20, watchedMs: i * 600_000 })),
  sessions: [session('s1', 'Folge 2'), session('s2', '')],
  sweep: { total: 5, due: true },
});

vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (message: ModuleMessage) => {
    calls.push(message);
    switch (message.type) {
      case 'knowledge:sweep':
        return sweep();
      case 'knowledge:sweepCount':
        return { total: 5, due: true };
      case 'knowledge:progress':
        return progress();
      case 'knowledge:sweepAnswer':
        return { state: 'known' };
      default:
        return null;
    }
  },
}));

const i18n = await import('../lib/i18n/index.ts');
const { ProgressPage } = await import('../entrypoints/progress/ProgressPage.tsx');
const { Suggestion } = await import('../entrypoints/popup/Notices.tsx');
await i18n.ensureI18n();

beforeEach(() => {
  calls.length = 0;
  tabs.length = 0;
  location.hash = '';
});
afterAll(() => i18n.setLocale('en'));

describe('the progress page', () => {
  it('goes through the sweep with one key per word, then says when the next one is', async () => {
    const user = userEvent.setup();
    render(<ProgressPage />);
    expect(await screen.findByText('gehen')).toBeTruthy();
    expect(screen.getByText('to go')).toBeTruthy();
    expect(screen.getByText('Seen 9 times in 4 sessions, never looked up.')).toBeTruthy();
    expect(screen.getByText('These 3 words look known to you. Go through them, one key each.')).toBeTruthy();
    await user.keyboard('k');
    expect(await screen.findByText('Haus')).toBeTruthy();
    expect(screen.getByText('Taken as known, but you have not met it for about 6 months.')).toBeTruthy();
    expect(screen.getByText('“gehen” is known.')).toBeTruthy();
    await user.keyboard('n');
    expect(await screen.findByText('Baum')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText(/All checked\. The next check is in a week\./)).toBeTruthy();
    expect(screen.getByText(/2 more words wait for the next check\./)).toBeTruthy();
    const answers = calls.filter((c) => c.type === 'knowledge:sweepAnswer').map((c) => [c.key, c.known]);
    expect(answers).toEqual([
      ['gehen|verb', true],
      ['haus|noun', false],
    ]);
    expect(calls.some((c) => c.type === 'knowledge:sweepDone')).toBe(true);
  });

  it('shows totals, the last weeks and recent sessions, the first one open', async () => {
    render(<ProgressPage />);
    expect(await screen.findByText('1,234 words known')).toBeTruthy();
    expect(screen.getByText('200 of them confirmed by you')).toBeTruthy();
    expect(screen.getByText('2 not met for months, so they may be fading')).toBeTruthy();
    expect(screen.getByText('Time watched: 2 h 5 min')).toBeTruthy();
    const chart = screen.getByRole('region', { name: 'The last 12 weeks' });
    expect(within(chart).getAllByRole('listitem')).toHaveLength(24);
    const sessions = screen.getByRole('region', { name: 'Recent sessions' });
    expect(within(sessions).getByText('Folge 2')).toBeTruthy();
    expect(within(sessions).getByText('A video on example.com')).toBeTruthy();
    expect(within(sessions).getByText('New words: gehen and haus')).toBeTruthy();
    expect(within(sessions).getByText('Wie geht es dir?')).toBeTruthy();
    expect(within(sessions).getByText('2 words looked up, replayed once')).toBeTruthy();
  });

  it('opens the session named in the address', async () => {
    location.hash = '#session-s2';
    render(<ProgressPage />);
    const second = await screen.findByText('A video on example.com');
    expect(second.closest('button')!.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Folge 2').closest('button')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('is linked from the toolbar popup, which says when the sweep is due', async () => {
    store.set('onboarding', { results: { de: { at: 1, known: 3000 } } });
    render(<Suggestion lang="de" />);
    expect(await screen.findByText('5 words look known')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Check' }));
    await waitFor(() => expect(tabs).toEqual(['chrome-extension://test/progress.html']));
  });

  it('draws in German', async () => {
    await act(() => i18n.setLocale('de'));
    render(<ProgressPage />);
    expect(await screen.findByText('Wörter, die bekannt wirken')).toBeTruthy();
    expect(await screen.findByText('1.234 Wörter bekannt')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Kenne ich' })).toBeTruthy();
    await act(() => i18n.setLocale('en'));
  });
});

describe('the sweep’s reason (W35)', () => {
  it('rests on the whole history once a quick look restarted the quiet count', async () => {
    const { sweepReason } = await import('../entrypoints/progress/SweepSection.tsx');
    const base = { reason: 'seenOften' as const, streak: 9, streakSessions: 3, exposures: 9, sessions: 3, idleDays: 0 };
    expect(sweepReason(base)).toBe('Seen 9 times in 3 sessions, never looked up.');
    expect(sweepReason({ ...base, streak: 0, streakSessions: 0, exposures: 12, sessions: 4 })).toBe('Taken as known from watching: seen 12 times in 4 sessions.');
    expect(sweepReason({ ...base, reason: 'fading', idleDays: 200 })).toBe('Taken as known, but you have not met it for about 6 months.');
  });
});

describe('time watched (W35)', () => {
  it('says less than a minute rather than 0 minutes', async () => {
    const { formatWatched } = await import('../entrypoints/progress/ProgressPage.tsx');
    expect(formatWatched(0)).toBe('0 minutes');
    expect(formatWatched(20_000)).toBe('less than a minute');
    expect(formatWatched(90 * 60_000)).toBe('1 h 30 min');
  });
});
