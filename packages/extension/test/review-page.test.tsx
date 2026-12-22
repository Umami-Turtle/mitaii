// @vitest-environment jsdom
import './setup-dom.ts';
import type { CardMemory, Outcome, Rating } from '@mitaii/engine';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../lib/cards.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';
import type { Request, Settings } from '../lib/protocol.ts';
import type { ReviewMessage, SessionPlan } from '../lib/review/messages.ts';
import type { ReviewSettings } from '../lib/review/settings.ts';

const DAY = 86_400_000;
const INTERVALS: Record<Rating, number> = { again: 60_000 / DAY, hard: 0.6, good: 4.8, easy: 54 };

/** A stand-in for the background service, holding cards in memory. */
const backend = {
  cards: new Map<string, Card>(),
  log: [] as { id: string; before: Card; ms?: number }[],
  plan: {} as Partial<SessionPlan>,
  reviewSettings: { retention: 0.9, minutesPerDay: 20, maxNewPerDay: 10, simpleMode: false, dayStartsAt: 4, listening: true, audioCloze: true, typedLangs: [], production: false, dictation: false, guessFirst: false, exposureNudge: false, layout: 'meaning' } as ReviewSettings,
  messages: [] as ModuleMessage[],
};

function card(id: string, sentence: string, marks: [number, number][], over: Partial<Card> = {}): Card {
  const kind = over.kind ?? 'word';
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
    ...over,
  };
}

function memory(stability: number, now: number, reps: number): CardMemory {
  return { stability, difficulty: 5, stabilityFast: stability, lastReview: now, due: now + stability * DAY, reps, lapses: 0 };
}

function plan(): SessionPlan {
  const all = [...backend.cards.values()].filter((c) => c.status !== 'suspended' && !c.buriedUntil);
  const due = all.filter((c) => c.status === 'review' && c.due <= Date.now());
  const fresh = all.filter((c) => c.status === 'new');
  return {
    ids: [...due, ...fresh].map((c) => c.id),
    due: due.length,
    fresh: fresh.length,
    waiting: 0,
    total: backend.cards.size,
    reviewedToday: backend.log.length,
    nextDue: all.find((c) => c.status === 'review')?.due,
    heldBack: 0,
    catchUpDays: 0,
    minutes: 1,
    minutesPerDay: 20,
    spentMinutes: 0,
    secondsPerReview: 10,
    inbox: all.filter((c) => c.flags?.length).length,
    simpleMode: backend.reviewSettings.simpleMode,
    ...backend.plan,
  };
}

async function reply(request: Request): Promise<unknown> {
  switch (request.type) {
    case 'cardView': {
      const c = backend.cards.get(request.id)!;
      const outcomes: Outcome[] = (['again', 'hard', 'good', 'easy'] as Rating[]).map((rating) => ({ rating, intervalDays: INTERVALS[rating], memory: memory(INTERVALS[rating], Date.now(), 1) }));
      return { card: c, outcomes, frames: {} };
    }
    case 'undoAnswer': {
      const { before } = backend.log.pop()!;
      backend.cards.set(before.id, before);
      return { card: before };
    }
    case 'suspendCard': {
      const next = { ...backend.cards.get(request.id)!, status: 'suspended' as const };
      backend.cards.set(next.id, next);
      return { card: next };
    }
    default:
      throw new Error(`unexpected request ${request.type}`);
  }
}

async function module(message: ModuleMessage): Promise<unknown> {
  backend.messages.push(message);
  const m = message as ReviewMessage;
  const update = (id: string, change: (c: Card) => Card) => {
    const next = change(backend.cards.get(id)!);
    backend.cards.set(id, next);
    return { card: next };
  };
  switch (m.type) {
    case 'reviews:queue':
      return plan();
    case 'reviews:answer': {
      const before = backend.cards.get(m.id)!;
      const after = memory(INTERVALS[m.rating], Date.now(), (before.memory?.reps ?? 0) + 1);
      backend.cards.set(m.id, { ...before, status: 'review', due: after.due, memory: after });
      backend.log.push({ id: m.id, before, ms: m.ms });
      return { card: backend.cards.get(m.id), logId: backend.log.length - 1 };
    }
    case 'reviews:bury':
      return update(m.id, (c) => ({ ...c, buriedUntil: Date.now() + DAY }));
    case 'reviews:edit':
      return update(m.id, (c) => ({
        ...c,
        gloss: m.changes.gloss ?? c.gloss,
        notes: m.changes.notes ?? c.notes,
        scenes: c.scenes.map((s) => (s.id === m.changes.sceneId && m.changes.sentence ? { ...s, sentence: m.changes.sentence, marks: [] } : s)),
      }));
    case 'reviews:setSense':
      return update(m.id, (c) => ({ ...c, sense: m.sense, gloss: c.entry!.senses[m.sense], senseConfirmed: true, flags: c.flags?.filter((f) => f !== 'sense') }));
    case 'reviews:inbox':
      return [...backend.cards.values()].filter((c) => c.flags?.length);
    case 'reviews:dismiss':
      return update(m.id, (c) => ({ ...c, flags: undefined, dismissed: m.flags }));
    case 'reviews:held':
      return [...backend.cards.values()].filter((c) => c.status === 'suspended' || c.buriedUntil);
    case 'reviews:restore':
      return update(m.id, (c) => ({ ...c, status: c.memory ? 'review' : 'new', buriedUntil: undefined }));
    default:
      throw new Error(`unexpected module message ${message.type}`);
  }
}

vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../lib/protocol.ts')>()),
  send: (request: Request) => reply(request),
  loadSettings: async () => ({ enabled: true, targetLang: 'de', nativeLang: 'en', showTranslation: true, retention: 0.9, newPerDay: 10 }) as Settings,
}));
vi.mock('../lib/modules/types.ts', () => ({ callModule: (message: ModuleMessage) => module(message) }));
vi.mock('../lib/review/settings.ts', async (original) => ({
  ...(await original<typeof import('../lib/review/settings.ts')>()),
  loadReviewSettings: async () => backend.reviewSettings,
  saveReviewSettings: async (patch: Partial<ReviewSettings>) => (backend.reviewSettings = { ...backend.reviewSettings, ...patch }),
}));

const { Review } = await import('../entrypoints/review/Review.tsx');
const { ReviewSection } = await import('../entrypoints/options/sections/Review.tsx');
const agent = createAgent();

/** Every control must have a name, or neither a screen reader nor an agent can find it. */
function namedControls(): string[] {
  // `more` and `closed` are summary entries (more components, closed tabs), not controls.
  const entries = agent.snapshot().filter((entry) => !entry.offPage && entry.component !== 'more' && entry.component !== 'closed');
  for (const entry of entries) expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy();
  return entries.map((entry) => entry.label!);
}

beforeEach(() => {
  backend.cards = new Map([
    ['w1', card('w1', 'Ich rufe dich an.', [[4, 8], [14, 16]])],
    ['s1', card('s1', 'Bis morgen!', [], { kind: 'sentence' })],
  ]);
  backend.log = [];
  backend.plan = {};
  backend.messages = [];
  backend.reviewSettings = { retention: 0.9, minutesPerDay: 20, maxNewPerDay: 10, simpleMode: false, dayStartsAt: 4, listening: true, audioCloze: true, typedLangs: [], production: false, dictation: false, guessFirst: false, exposureNudge: false, layout: 'meaning' };
});

describe('review page', () => {
  it('shows the sentence first and the meaning only after reveal', async () => {
    const user = userEvent.setup();
    render(<Review />);
    expect(await screen.findByText('rufe')).toBeTruthy();
    expect([...document.querySelectorAll('.sentence mark')].map((m) => m.textContent)).toEqual(['rufe', 'an']);
    expect(screen.queryByText('to call')).toBeNull();
    expect(screen.queryByRole('button', { name: /Good/ })).toBeNull();
    expect(screen.getByText(/^2 new cards/)).toBeTruthy();

    await user.keyboard(' ');
    expect(await screen.findByText('to call')).toBeTruthy();
    expect(screen.getByText('I will call you.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Again/ }).textContent).toContain('1 min');
    expect(screen.getByRole('button', { name: /Good/ }).textContent).toContain('4.8 d');
    expect(screen.getByRole('link', { name: /Replay the moment/ }).getAttribute('href')).toBe('https://www.youtube.com/watch?v=v&t=89s');
  });

  it('brings a missed card back, undoes an answer, times answers, and ends with a summary', async () => {
    const user = userEvent.setup();
    render(<Review />);
    await screen.findByText('rufe');

    await user.keyboard(' ');
    await user.keyboard('1'); // again: the word card must return before the session ends
    expect(await screen.findByText('Bis morgen!')).toBeTruthy();
    expect(backend.cards.get('w1')!.status).toBe('review');
    expect(backend.log[0]!.ms).toBeGreaterThanOrEqual(0);

    await user.keyboard('z'); // undo: back on the word card, as new
    expect(await screen.findByText('rufe')).toBeTruthy();
    expect(backend.cards.get('w1')!.status).toBe('new');
    expect(backend.log).toHaveLength(0);

    await user.keyboard(' ');
    await user.keyboard('1');
    await screen.findByText('Bis morgen!');
    await user.keyboard(' ');
    await user.keyboard('3');
    expect(await screen.findByText('rufe')).toBeTruthy(); // the missed card again
    await user.keyboard(' ');
    await user.click(await screen.findByRole('button', { name: /Easy/ }));

    const summary = await screen.findByRole('region', { name: 'Session summary' });
    expect(within(summary).getByText('Done for now')).toBeTruthy();
    expect(within(summary).getByText('67%')).toBeTruthy(); // two of three answers remembered
    expect(within(summary).getByText(/Again 1 · Hard 0 · Good 1 · Easy 1/)).toBeTruthy();
    expect(backend.log).toHaveLength(3);
    expect(screen.getByText('3 answered today')).toBeTruthy();
  });

  it('asks a mature word without its scene, then for the word itself', async () => {
    const user = userEvent.setup();
    const now = Date.now();
    backend.cards = new Map([
      ['m1', card('m1', 'Ich rufe dich an.', [[4, 8], [14, 16]], { status: 'review', due: now - 1000, memory: memory(10, now - 10 * DAY, 4) })],
      ['m2', card('m2', 'Ich rufe dich an.', [[4, 8], [14, 16]], { status: 'review', due: now - 500, memory: memory(40, now - 40 * DAY, 6) })],
    ]);
    render(<Review />);
    // Recall: the word alone.
    expect(await screen.findByText('What does this word mean?')).toBeTruthy();
    expect(document.querySelector('.prompt-word')!.textContent).toBe('anrufen');
    expect(document.querySelector('.sentence')).toBeNull();
    await user.keyboard(' ');
    expect(await screen.findByText('to call')).toBeTruthy();
    expect(document.querySelector('.answer .sentence mark')!.textContent).toBe('rufe');
    await user.keyboard('3');
    // Production: the meaning given, the word blanked.
    expect(await screen.findByText('Which word fills the gap?')).toBeTruthy();
    expect(document.querySelector('.sentence')!.textContent).toBe('Ich ＿＿＿＿ dich ＿＿.');
    expect(screen.getByText('to call')).toBeTruthy();
  });

  it('offers two answers in simple mode', async () => {
    const user = userEvent.setup();
    backend.reviewSettings.simpleMode = true;
    render(<Review />);
    await screen.findByText('rufe');
    await user.keyboard(' ');
    expect(await screen.findByRole('button', { name: /Remembered/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Forgot/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Hard/ })).toBeNull();
    await user.keyboard('2');
    await screen.findByText('Bis morgen!');
    expect(backend.messages.find((m) => m.type === 'reviews:answer')).toMatchObject({ id: 'w1', rating: 'good' });
  });

  it('buries a card until tomorrow', async () => {
    const user = userEvent.setup();
    render(<Review />);
    await screen.findByText('rufe');
    await user.keyboard('b');
    expect(await screen.findByText('Bis morgen!')).toBeTruthy();
    expect(backend.cards.get('w1')!.buriedUntil).toBeGreaterThan(Date.now());
  });

  it('edits a card in place', async () => {
    const user = userEvent.setup();
    render(<Review />);
    await screen.findByText('rufe');
    await user.keyboard(' ');
    await screen.findByText('to call');
    await user.keyboard('e');
    const dialog = await screen.findByRole('dialog', { name: 'Edit card' });
    const meaning = within(dialog).getByRole('textbox', { name: 'Meaning' });
    await user.clear(meaning);
    await user.type(meaning, 'to phone');
    await user.type(within(dialog).getByRole('textbox', { name: 'Notes' }), 'separable verb');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('to phone')).toBeTruthy();
    expect(screen.getByText('separable verb')).toBeTruthy();
    expect(backend.messages.find((m) => m.type === 'reviews:edit')).toMatchObject({ id: 'w1', changes: { gloss: 'to phone', notes: 'separable verb' } });
  });

  it('lets the learner pick another meaning', async () => {
    const user = userEvent.setup();
    backend.cards.set('w1', { ...backend.cards.get('w1')!, entry: { senses: ['to call', 'to ring up'] }, sense: 0 });
    render(<Review />);
    await screen.findByText('rufe');
    await user.keyboard(' ');
    const picker = await screen.findByRole('radiogroup', { name: 'Meaning used here' });
    await user.click(within(picker).getByRole('radio', { name: 'to ring up' }));
    await waitFor(() => expect(backend.cards.get('w1')!.sense).toBe(1));
    expect(document.querySelector('.gloss')!.textContent).toBe('to ring up');
  });

  it('shows how many days catching up takes', async () => {
    backend.plan = { heldBack: 120, catchUpDays: 4 };
    render(<Review />);
    expect(await screen.findByText(/Catching up: about 4 days\. 120 overdue reviews wait/)).toBeTruthy();
  });

  it('lists the keyboard shortcuts', async () => {
    const user = userEvent.setup();
    render(<Review />);
    await screen.findByText('rufe');
    await user.keyboard('?');
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByText('Bury the card until tomorrow')).toBeTruthy();
    expect(within(dialog).getByText('Answer Easy')).toBeTruthy();
  });

  it('explains how to make cards when there are none', async () => {
    backend.cards.clear();
    render(<Review />);
    expect(await screen.findByText('No cards yet')).toBeTruthy();
  });

  it('gives every control a name', async () => {
    const user = userEvent.setup();
    render(<Review />);
    await screen.findByText('rufe');
    await user.keyboard(' ');
    await screen.findByText('to call');
    await act(async () => {});
    const labels = namedControls();
    for (const label of ['Language', 'Undo last answer', 'Edit card', 'More', 'Session progress', 'Views']) {
      expect(labels.some((l) => l.includes(label)), `${label} is missing from ${labels.join(', ')}`).toBe(true);
    }
    // W64: the seldom used actions are in one menu.
    await user.click(screen.getByRole('button', { name: 'More' }));
    for (const label of ['Bury until tomorrow', 'Suspend this card', 'Keyboard shortcuts']) expect(await screen.findByRole('menuitem', { name: new RegExp(label) })).toBeTruthy();
  });
});

describe('inbox', () => {
  it('lists flagged cards and fixes or dismisses them', async () => {
    const user = userEvent.setup();
    backend.cards.set('w1', { ...backend.cards.get('w1')!, entry: { senses: ['to call', 'to ring up'] }, sense: 0, flags: ['sense', 'timing'] });
    render(<Review />);
    await screen.findByText('rufe');
    const tab = screen.getByRole('tab', { name: /Inbox/ });
    expect(tab.textContent).toContain('1');
    await user.click(tab);

    const item = await screen.findByRole('article', { name: 'anrufen' });
    expect(within(item).getByText('Check the meaning.')).toBeTruthy();
    expect(within(item).getByText('Timing looks off.')).toBeTruthy();
    await user.click(within(item).getByRole('radio', { name: 'to ring up' }));
    await waitFor(() => expect(within(item).queryByText('Check the meaning.')).toBeNull());
    expect(backend.cards.get('w1')).toMatchObject({ sense: 1, flags: ['timing'] });

    await user.click(within(item).getByRole('button', { name: 'anrufen looks fine' }));
    expect(await screen.findByText('Nothing to check')).toBeTruthy();
    expect(backend.cards.get('w1')!.dismissed).toEqual(['timing']);
    expect(tab.textContent).not.toContain('1');
  });
});

describe('review settings', () => {
  it('saves the daily time, new cards, retention and simple mode', async () => {
    const user = userEvent.setup();
    render(<ReviewSection />);
    const minutes = await screen.findByRole('textbox', { name: 'Daily time' });
    await user.clear(minutes);
    await user.type(minutes, '30{Enter}');
    await waitFor(() => expect(backend.reviewSettings.minutesPerDay).toBe(30));

    await user.click(screen.getByRole('button', { name: 'More: New cards a day' }));
    await waitFor(() => expect(backend.reviewSettings.maxNewPerDay).toBe(11));

    const retention = screen.getByRole('textbox', { name: 'Target retention' });
    expect((retention as HTMLInputElement).value).toBe('90%');
    await user.clear(retention);
    await user.type(retention, '85%{Enter}');
    await waitFor(() => expect(backend.reviewSettings.retention).toBeCloseTo(0.85));

    await user.click(screen.getByRole('switch', { name: 'Two answer buttons' }));
    await waitFor(() => expect(backend.reviewSettings.simpleMode).toBe(true));
  });

  it('brings back a suspended card', async () => {
    const user = userEvent.setup();
    backend.cards.set('w1', { ...backend.cards.get('w1')!, status: 'suspended' });
    render(<ReviewSection />);
    await user.click(await screen.findByRole('button', { name: 'Bring back anrufen' }));
    await waitFor(() => expect(backend.cards.get('w1')!.status).toBe('new'));
    expect(await screen.findByText('No cards are set aside.')).toBeTruthy();
  });

  it('gives every control a name', async () => {
    render(<ReviewSection />);
    await screen.findByText('Cards set aside');
    await act(async () => {});
    const labels = namedControls();
    for (const label of ['Daily time', 'New cards a day', 'Target retention', 'Two answer buttons', 'Language of the cards']) expect(labels.some((l) => l.includes(label)), `${label} missing from ${labels.join(', ')}`).toBe(true);
  });
});
