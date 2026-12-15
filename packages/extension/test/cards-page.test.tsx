// @vitest-environment jsdom
/**
 * The cards page (SRS-25, SRS-23) in a DOM: thousands of cards with only the rows in view drawn,
 * search, selection by keyboard, bulk actions, delete with undo, and the workload chart; every
 * control named.
 */
import './setup-dom.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModuleMessage } from '../lib/modules/types.ts';
import type { Settings } from '../lib/protocol.ts';
import type { CardRow } from '../lib/review/browse.ts';
import type { Workload } from '../lib/review/workload.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 15, 12);

vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) }, onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
    runtime: { sendMessage: vi.fn(async () => undefined), getURL: (p: string) => `chrome-extension://test${p}`, onMessage: { addListener: vi.fn(), removeListener: vi.fn() } },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));

function row(i: number): CardRow {
  const word = `Wort${String(i).padStart(4, '0')}`;
  return {
    id: `w:de:${i}`,
    lang: 'de',
    kind: 'word',
    headword: word,
    gloss: `word ${i}`,
    sentence: `${word} ist hier.`,
    sources: [i % 2 ? 'Kochen' : 'Markt'],
    state: i % 10 === 0 ? 'suspended' : 'young',
    leech: i === 3,
    openLeech: i === 3,
    flags: 0,
    tags: i % 5 === 0 ? ['fünf'] : [],
    due: NOW + (i % 30) * DAY,
    created: i,
    reps: 2,
    lapses: i === 3 ? 7 : 0,
    stability: 3,
    text: `${word.toLowerCase()}\nword ${i}${i % 5 === 0 ? '\n#fünf' : ''}`,
  };
}

let rows: CardRow[] = [];
const calls: ModuleMessage[] = [];
const workload: Workload = {
  days: Array.from({ length: 30 }, (_, i) => ({ day: NOW + i * DAY, reviews: 20 + i, fresh: 5, lapses: 2, minutes: 6 + i / 10 })),
  newPerDay: 5,
  pace: 4.5,
  waiting: 40,
  reviewing: 2000,
  secondsPerReview: 10,
  secondsPerNew: 28,
  minutesPerDay: 8,
  firstWeek: 6.3,
  lastWeek: 8.7,
};

vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (message: ModuleMessage) => {
    calls.push(message);
    switch (message.type) {
      case 'reviews:browse':
        return { rows: structuredClone(rows), now: NOW };
      case 'reviews:bulk': {
        const ids = message.ids as string[];
        if (message.action === 'delete') {
          rows = rows.filter((r) => !ids.includes(r.id));
          return { changed: ids.length, token: 42 };
        }
        if (message.action === 'suspend') rows = rows.map((r) => (ids.includes(r.id) ? { ...r, state: 'suspended' } : r));
        return { changed: ids.length };
      }
      case 'reviews:undoDelete':
        rows = Array.from({ length: 3000 }, (_, i) => row(i));
        return { restored: 2 };
      case 'reviews:workload':
        return { ...workload, newPerDay: (message.newPerDay as number | undefined) ?? workload.newPerDay };
      default:
        return undefined;
    }
  },
}));
vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../lib/protocol.ts')>()),
  send: async () => null,
  loadSettings: async () => ({ enabled: true, targetLang: 'de', nativeLang: 'en' }) as unknown as Settings,
}));

const { Cards } = await import('../entrypoints/cards/Cards.tsx');
const agent = createAgent();

beforeEach(() => {
  rows = Array.from({ length: 3000 }, (_, i) => row(i));
  calls.length = 0;
  history.replaceState(null, '', '/cards.html');
});
afterEach(() => cleanup());

async function settle() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 40)));
}

function named() {
  const entries = agent.snapshot().filter((e) => !e.offPage && e.component !== 'more' && e.component !== 'closed');
  expect(entries.filter((e) => !e.label?.trim()).map((e) => `${e.component} ${e.ref}`)).toEqual([]);
  return entries;
}

describe('the cards page', () => {
  it('draws only the rows in view of three thousand cards, and every control is named', async () => {
    render(<Cards />);
    const list = await screen.findByRole('listbox', { name: 'Cards' });
    await settle();
    const options = within(list).getAllByRole('option');
    expect(options.length).toBeGreaterThan(5);
    expect(options.length).toBeLessThan(60);
    expect(screen.getByText('3,000 of 3,000')).toBeTruthy();
    expect(named().length).toBeGreaterThan(10);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('searches, and the count follows', async () => {
    const user = userEvent.setup();
    render(<Cards />);
    await screen.findByRole('listbox', { name: 'Cards' });
    await user.type(screen.getByRole('searchbox', { name: 'Search cards' }), 'wort001');
    await waitFor(() => expect(screen.getByText('10 of 3,000')).toBeTruthy());
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(10);
    await user.clear(screen.getByRole('searchbox', { name: 'Search cards' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search cards' }), '#fünf');
    await waitFor(() => expect(screen.getByText('600 of 3,000')).toBeTruthy());
  });

  it('selects by keyboard and suspends the selection', async () => {
    const user = userEvent.setup();
    render(<Cards />);
    const list = await screen.findByRole('listbox', { name: 'Cards' });
    await user.type(screen.getByRole('searchbox', { name: 'Search cards' }), 'wort000');
    await waitFor(() => expect(screen.getByText('10 of 3,000')).toBeTruthy());
    list.focus();
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');
    await user.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    await waitFor(() => expect(screen.getByText(/3 selected/)).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/3 cards suspended/));
    const bulk = calls.find((c) => c.type === 'reviews:bulk')!;
    expect(bulk).toMatchObject({ action: 'suspend' });
    expect(bulk.ids).toHaveLength(3);
  });

  it('deletes with the Delete key after asking, and undoes it', async () => {
    const user = userEvent.setup();
    render(<Cards />);
    const list = await screen.findByRole('listbox', { name: 'Cards' });
    await user.click(screen.getByRole('button', { name: 'Select all shown' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search cards' }), 'wort0001');
    await waitFor(() => expect(screen.getByText(/1 of 3,000.*1 selected/)).toBeTruthy());
    list.focus();
    fireEvent.keyDown(list, { key: 'Delete' });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toMatch(/Delete 1 card\?/);
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/1 card deleted/));
    expect(calls.find((c) => c.type === 'reviews:bulk')).toMatchObject({ action: 'delete', ids: ['w:de:1'] });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/brought back/));
    expect(calls.find((c) => c.type === 'reviews:undoDelete')).toMatchObject({ token: 42 });
  });

  it('shows the workload: a bar a day with its numbers, and the budget', async () => {
    const user = userEvent.setup();
    render(<Cards />);
    await screen.findByRole('listbox', { name: 'Cards' });
    await user.click(screen.getByRole('tab', { name: 'Workload' }));
    const chart = await screen.findByRole('list', { name: /minutes/i });
    const bars = within(chart).getAllByRole('listitem');
    expect(bars).toHaveLength(30);
    expect(bars[0]!.getAttribute('aria-label')).toMatch(/20 reviews/);
    expect(location.hash).toBe('#workload');
    expect(screen.getByText(/8\.7/)).toBeTruthy();
    named();
    const spin = screen.getByLabelText('New cards a day', { selector: 'input' });
    await user.clear(spin);
    await user.type(spin, '12');
    fireEvent.blur(spin);
    await waitFor(() => expect(calls.some((c) => c.type === 'reviews:workload' && c.newPerDay === 12)).toBe(true));
  });
});
