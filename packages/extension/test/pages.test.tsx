// @vitest-environment jsdom
import './setup-dom.ts';
import type { CardMemory, Outcome, Rating } from '@mitaii/engine';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../lib/cards.ts';
import type { Request, Settings } from '../lib/protocol.ts';

const DAY = 86_400_000;
const INTERVALS: Record<Rating, number> = { again: 60_000 / DAY, hard: 0.6, good: 4.8, easy: 54 };

/** A stand-in for the background service, holding cards in memory. */
const backend = {
  cards: new Map<string, Card>(),
  log: [] as { id: string; before: Card }[],
  settings: { enabled: true, targetLang: 'de', nativeLang: 'en', showTranslation: true, retention: 0.9, newPerDay: 10 } as Settings,
  saved: [] as Partial<Settings>[],
  opened: 0,
};

function card(id: string, sentence: string, marks: [number, number][], kind: Card['kind'] = 'word'): Card {
  return {
    id,
    lang: 'de',
    kind,
    itemKey: kind === 'word' ? id : undefined,
    headword: kind === 'word' ? 'anrufen' : sentence,
    gloss: kind === 'word' ? 'to call' : undefined,
    scenes: [{ id: `${id}#1`, sentence, marks, translation: 'I will call you.', source: { site: 'youtube', id: 'v', title: 'A video', url: 'https://www.youtube.com/watch?v=v', startMs: 90_000, endMs: 93_000 }, hasFrame: false, at: 1 }],
    created: 1,
    status: 'new',
    due: 1,
  };
}

function memory(rating: Rating, now: number, reps: number): CardMemory {
  return { stability: INTERVALS[rating], difficulty: 5, stabilityFast: INTERVALS[rating], lastReview: now, due: now + INTERVALS[rating] * DAY, reps, lapses: 0 };
}

async function reply(request: Request): Promise<unknown> {
  const now = Date.now();
  const all = [...backend.cards.values()];
  const counts = () => ({ due: 0, fresh: all.filter((c) => c.status === 'new').length, waiting: 0, total: all.length, reviewedToday: backend.log.length, nextDue: all.find((c) => c.status === 'review')?.due });
  switch (request.type) {
    case 'reviewCounts':
      return counts();
    case 'reviewQueue':
      return { ...counts(), ids: all.filter((c) => c.status === 'new').map((c) => c.id) };
    case 'cardView': {
      const c = backend.cards.get(request.id)!;
      const outcomes: Outcome[] = (['again', 'hard', 'good', 'easy'] as Rating[]).map((rating) => ({ rating, intervalDays: INTERVALS[rating], memory: memory(rating, now, 1) }));
      return { card: c, outcomes, frames: {} };
    }
    case 'answer': {
      const before = backend.cards.get(request.id)!;
      const after = memory(request.rating, now, (before.memory?.reps ?? 0) + 1);
      const next: Card = { ...before, status: 'review', due: after.due, memory: after };
      backend.cards.set(next.id, next);
      backend.log.push({ id: next.id, before });
      return { card: next, logId: backend.log.length - 1 };
    }
    case 'undoAnswer': {
      const { before } = backend.log.pop()!;
      backend.cards.set(before.id, before);
      return { card: before };
    }
    case 'packStatus':
      return { state: 'ready' };
    case 'openReviews':
      backend.opened++;
      return null;
    default:
      throw new Error(`unexpected request ${request.type}`);
  }
}

vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../lib/protocol.ts')>()),
  send: (request: Request) => reply(request),
  loadSettings: async () => backend.settings,
  saveSettings: async (patch: Partial<Settings>) => {
    backend.saved.push(patch);
    return (backend.settings = { ...backend.settings, ...patch });
  },
}));

// As when the popup reads the list before the switch is saved: it still has no language in it.
vi.mock('../lib/language-switch.ts', async (original) => ({
  ...(await original<typeof import('../lib/language-switch.ts')>()),
  loadRecent: async () => [],
  switchLanguage: async (to: string, from: string) => [to, from],
}));

const { Popup } = await import('../entrypoints/popup/Popup.tsx');
const { searchActions } = await import('../entrypoints/popup/Palette.tsx');
const agent = createAgent();

/** Every control must have a name, or neither a screen reader nor an agent can find it. */
function namedControls(): string[] {
  const entries = agent.snapshot().filter((entry) => !entry.offPage && entry.component !== 'more');
  for (const entry of entries) expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy();
  return entries.map((entry) => entry.label!);
}

beforeEach(() => {
  backend.cards = new Map([
    ['w1', card('w1', 'Ich rufe dich an.', [[4, 8], [14, 16]])],
    ['s1', card('s1', 'Bis morgen!', [], 'sentence')],
  ]);
  backend.log = [];
  backend.saved = [];
  backend.opened = 0;
  backend.settings = { ...backend.settings, enabled: true, targetLang: 'de' };
});

// The review page's tests are in review-page.test.tsx: it talks to the reviews module as well.

describe('popup', () => {
  it('lets an agent find and change every setting', async () => {
    render(<Popup />);
    expect(await screen.findByText('2 cards to review')).toBeTruthy();
    const labels = namedControls();
    for (const label of ['Subtitles', "I'm learning", 'Translation', 'Review', 'Settings', 'Search words, pages and settings', 'Dictionary', 'More']) expect(labels, `${label} is missing`).toContain(label);

    const result = await agent.act({
      steps: [
        { ref: 'Subtitles', action: 'setChecked', args: [false] },
        { ref: "I'm learning", action: 'setValue', args: ['Japanese'] },
      ],
    });
    expect(result.ok, result.error?.message).toBe(true);
    await waitFor(() => expect(backend.saved).toEqual([{ enabled: false }, { targetLang: 'ja' }]));
  });

  it('opens the review page', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('close', vi.fn());
    render(<Popup />);
    await user.click(await screen.findByRole('button', { name: 'Review' }));
    await waitFor(() => expect(backend.opened).toBe(1));
  });

  it('shows no button for reviews while there are no cards', async () => {
    backend.cards = new Map();
    render(<Popup />);
    await waitFor(() => expect(document.querySelector('.popup[data-loaded]')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Reviews' })).toBeNull();
  });

  it('keeps the pages used less behind More', async () => {
    const user = userEvent.setup();
    render(<Popup />);
    expect(await screen.findByRole('button', { name: 'Dictionary' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Manga' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'More' }));
    for (const name of ['Library', 'Manga', 'Cards', 'Progress']) expect(await screen.findByRole('button', { name })).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Library'));
    await user.click(screen.getByRole('button', { name: 'Less' }));
    expect(screen.queryByRole('button', { name: 'Manga' })).toBeNull();
  });

  it('finds pages, actions, settings and words from one field, by typing anywhere', async () => {
    const user = userEvent.setup();
    render(<Popup />);
    await screen.findByText('2 cards to review');
    await user.keyboard('/');
    const box = screen.getByRole('combobox', { name: 'Search words, pages and settings' });
    expect(document.activeElement).toBe(box);
    expect((box as HTMLInputElement).value).toBe('');
    await user.keyboard('comic');
    expect(await screen.findByRole('option', { name: /^Manga/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Look up “comic”' })).toBeTruthy();
    // The rest makes room for the results.
    expect(screen.queryByText('2 cards to review')?.closest('[hidden]')).toBeTruthy();
    await user.clear(box);
    await user.keyboard('turn subt');
    await user.click(await screen.findByRole('option', { name: 'Turn subtitles off' }));
    await waitFor(() => expect(backend.saved).toEqual([{ enabled: false }]));
    expect((box as HTMLInputElement).value).toBe('');
  });

  it('keeps the language just left among the learner’s own', async () => {
    const user = userEvent.setup();
    render(<Popup />);
    await screen.findByText('2 cards to review');
    await user.keyboard('/learn span');
    await user.click(await screen.findByRole('option', { name: 'Learn Spanish' }));
    await waitFor(() => expect(backend.saved).toEqual([{ targetLang: 'es' }]));
    await user.click(screen.getByRole('combobox', { name: "I'm learning" }));
    const own = await screen.findByRole('group', { name: 'Your languages' });
    expect(within(own).getAllByRole('option').map((x) => x.textContent?.split(' ')[0])).toEqual(['Spanish', 'German']);
  });
});

describe('what the popup’s search finds', () => {
  const actions = [
    { label: 'Turn subtitles off', words: 'pause, stop' },
    { label: 'Subtitles…', words: 'file, load' },
    { label: 'Learn Spanish', words: 'Spanish' },
  ];
  const found = (query: string) => searchActions(actions, query).map((a) => a.label);
  it('needs every word, and puts the closest label first', () => {
    expect(found('subt')).toEqual(['Subtitles…', 'Turn subtitles off']);
    expect(found('subtitles off')).toEqual(['Turn subtitles off']);
    expect(found('load')).toEqual(['Subtitles…']);
    expect(found('span')).toEqual(['Learn Spanish']);
    expect(found('zebra')).toEqual([]);
    expect(found(' ')).toEqual([]);
  });
});
