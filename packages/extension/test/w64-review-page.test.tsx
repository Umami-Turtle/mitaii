// @vitest-environment jsdom
/**
 * W64: the review page asking for the word from its translation (SRS-07), a whole line (SRS-33), a
 * meaning among four (DICT-13), making a pattern card (SRS-27), offering cards to retire (SRS-22) and
 * crediting an example sentence (SRS-32), with a stand-in backend.
 */
import './setup-dom.ts';
import type { CardMemory, Rating } from '@mitaii/engine';
import { configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card, Scene } from '../lib/cards.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';
import type { Request, Settings } from '../lib/protocol.ts';
import type { KindOptions } from '../lib/review/kinds.ts';

// A busy machine takes its time.
configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

const DAY = 86_400_000;
const backend = { cards: [] as Card[], kinds: {} as Partial<KindOptions>, messages: [] as ModuleMessage[], guess: null as unknown, retire: 0, makeCreated: true };

const memory = (stability: number, reps: number): CardMemory => ({ stability, difficulty: 5, stabilityFast: stability, lastReview: 1, due: 1, reps, lapses: 0 });
const LINE = 'Es gibt heute keine Milch.';
const scene = (over: Partial<Scene> = {}): Scene => ({ id: 'm#1', sentence: LINE, marks: [[20, 25]], translation: 'There is no milk today.', source: { site: 'youtube', id: 'v', title: 'A video', url: 'https://www.youtube.com/watch?v=v', startMs: 0, endMs: 1 }, hasFrame: false, at: 1, ...over });
const milk = (over: Partial<Card> = {}): Card => ({ id: 'm', lang: 'de', kind: 'word', itemKey: 'milch|noun', headword: 'Milch', pos: 'noun', gloss: 'milk', entry: { senses: ['milk'], gender: 'f' }, scenes: [scene()], created: 1, status: 'review', due: 1, memory: memory(3, 0), ...over });

async function module(message: ModuleMessage): Promise<unknown> {
  backend.messages.push(message);
  const m = message as ModuleMessage & Record<string, never>;
  switch (m.type) {
    case 'reviews:queue': {
      const ids = backend.cards.filter((c) => c.due <= Date.now()).map((c) => c.id);
      const kinds: KindOptions = { listening: false, audioCloze: false, production: false, typed: false, ...backend.kinds };
      return { ids, due: ids.length, fresh: 0, waiting: 0, total: backend.cards.length, reviewedToday: 0, heldBack: 0, catchUpDays: 0, minutes: 1, minutesPerDay: 20, spentMinutes: 0, secondsPerReview: 10, inbox: 0, simpleMode: false, kinds };
    }
    case 'reviews:answer': {
      const i = backend.cards.findIndex((c) => c.id === m.id);
      backend.cards[i] = { ...backend.cards[i]!, due: Date.now() + DAY };
      return { card: backend.cards[i], logId: 1 };
    }
    case 'reviews:guess':
      return backend.guess;
    case 'reviews:retireSuggestions':
      return Array.from({ length: backend.retire }, (_, id) => ({ id }));
    case 'reviews:makePattern': {
      const request = m.request as unknown as { start: number; end: number };
      return { created: backend.makeCreated, card: { ...milk(), kind: 'pattern', headword: LINE.slice(request.start, request.end), scenes: [scene(), scene({ id: 'other' })] } };
    }
    case 'reviews:fitInput':
      return { wants: false };
    case 'library:drillResult':
    case 'tts:speak':
      return null;
    default:
      throw new Error(`unexpected module message ${message.type}`);
  }
}

vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../lib/protocol.ts')>()),
  send: async (request: Request) => {
    if (request.type === 'cardView') return { card: backend.cards.find((c) => c.id === request.id), outcomes: (['again', 'hard', 'good', 'easy'] as Rating[]).map((rating, i) => ({ rating, intervalDays: i + 1, memory: memory(1, 1) })), frames: {} };
    if (request.type === 'analyze') return { lines: request.lines.map((line) => [...line.matchAll(/\p{L}+/gu)].map((w) => ({ text: w[0], start: w.index, end: w.index! + w[0].length, isWord: true, itemKey: `${w[0].toLowerCase()}|x` }))), states: {} };
    throw new Error(`unexpected request ${request.type}`);
  },
  loadSettings: async () => ({ targetLang: 'de' }) as Settings,
}));
vi.mock('wxt/browser', () => ({ browser: { runtime: { getURL: (p: string) => `ext://x${p}`, sendMessage: async () => undefined, onMessage: { addListener() {}, removeListener() {} } }, storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } } } }));
vi.mock('../lib/modules/types.ts', () => ({ callModule: (message: ModuleMessage) => module(message) }));

const { Review } = await import('../entrypoints/review/Review.tsx');
const sent = (type: string) => backend.messages.filter((m) => m.type === type) as (ModuleMessage & Record<string, unknown>)[];

beforeEach(() => {
  Object.assign(backend, { cards: [milk()], kinds: {}, messages: [], guess: null, retire: 0, makeCreated: true });
});

describe('production (SRS-07)', () => {
  it('asks from the translation, without a word of the line before the answer', async () => {
    const user = userEvent.setup();
    backend.cards = [milk({ memory: memory(30, 1) })];
    backend.kinds = { production: true, typed: true };
    render(<Review />);
    expect(await screen.findByText('There is no milk today.')).toBeTruthy();
    expect(document.querySelector('article.card')!.getAttribute('data-stage')).toBe('production');
    expect(document.querySelector('.sentence')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Type the word' }), 'die milch{Enter}');
    expect(document.querySelector('.typed-feedback')!.getAttribute('data-verdict')).toBe('right');
    expect(document.querySelector('.sentence')!.textContent).toBe(LINE);
  });
});

describe('dictation (SRS-33)', () => {
  beforeEach(() => {
    // Read by the downloaded voice, as a book's line is.
    backend.cards = [milk({ memory: memory(15, 1), scenes: [scene({ source: { ...scene().source, site: 'reader' } })] })];
    backend.kinds = { dictation: true, voice: true };
  });
  it('takes the line typed, marks each word and suggests the answer from the card’s word', async () => {
    const user = userEvent.setup();
    render(<Review />);
    const field = await screen.findByRole('textbox', { name: 'What you hear' });
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(document.querySelector('article.card')!.textContent).not.toContain('Milch');
    await user.type(field, 'es gibt keine milch');
    await waitFor(() => expect(screen.getByRole('button', { name: /Check/ }).getAttribute('aria-disabled')).not.toBe('true'));
    await user.keyboard('{Enter}');
    expect([...document.querySelectorAll('.drill-word')].map((w) => w.getAttribute('data-verdict'))).toEqual(['right', 'right', 'missed', 'right', 'right']);
    expect(screen.getByRole('button', { name: /Good/ }).getAttribute('data-proposed')).toBe('true');
    // Nothing is counted before the answer; then the other words are, and the card's own is not.
    expect(sent('library:drillResult')).toHaveLength(0);
    await user.keyboard(' ');
    await waitFor(() => expect(sent('library:drillResult')).toHaveLength(1));
    expect(sent('library:drillResult')[0]).toMatchObject({ lang: 'de', missed: ['heute|x'] });
    expect(sent('reviews:answer')[0]).toMatchObject({ rating: 'good' });
  });
  it('suggests “again” when the word itself was missed', async () => {
    const user = userEvent.setup();
    render(<Review />);
    await user.type(await screen.findByRole('textbox', { name: 'What you hear' }), 'es gibt heute keine');
    await waitFor(() => expect(screen.getByRole('button', { name: /Check/ }).getAttribute('aria-disabled')).not.toBe('true'));
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: /Again/ }).getAttribute('data-proposed')).toBe('true');
  });
});

describe('guess first (DICT-13)', () => {
  beforeEach(() => {
    backend.kinds = { guess: true };
    backend.guess = { options: ['window', 'milk', 'street', 'cat'], answer: 1 };
  });
  it('a key picks a meaning, the answer follows, and the suggested answer fits the guess', async () => {
    const user = userEvent.setup();
    render(<Review />);
    const group = await screen.findByRole('group', { name: 'Which meaning fits?' });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['1window', '2milk', '3street', '4cat']);
    await user.keyboard('3');
    expect(screen.getByText('You chose “street”.', { exact: false })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Again/ }).getAttribute('data-proposed')).toBe('true');
    // The same keys answer now.
    await user.keyboard('2');
    await waitFor(() => expect(sent('reviews:answer')[0]).toMatchObject({ rating: 'hard' }));
  });
  it('Space skips the guess', async () => {
    const user = userEvent.setup();
    render(<Review />);
    await screen.findByRole('group', { name: 'Which meaning fits?' });
    await user.keyboard(' ');
    expect(document.querySelector('.answer')).toBeTruthy();
    expect(document.querySelector('.guess-result')).toBeNull();
    expect(document.querySelector('[data-proposed]')).toBeNull();
  });
  it('is not asked when the setting is off, or for a card that asks for the word', async () => {
    backend.kinds = {};
    const { unmount } = render(<Review />);
    await screen.findByRole('button', { name: /Show answer/ });
    expect(sent('reviews:guess')).toHaveLength(0);
    unmount();
    backend.kinds = { guess: true };
    backend.cards = [milk({ memory: memory(30, 0) })];
    render(<Review />);
    await screen.findByRole('button', { name: /Show answer/ });
    expect(document.querySelector('article.card')!.getAttribute('data-stage')).toBe('produce');
    expect(sent('reviews:guess')).toHaveLength(0);
  });
});

describe('pattern cards (SRS-27)', () => {
  const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
    render(<Review />);
    await screen.findByRole('button', { name: /Show answer/ });
    await user.keyboard(' ');
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Make a pattern card' }));
    return screen.findByRole('dialog', { name: 'Grammar pattern' });
  };
  it('refuses text that is not in the line, then makes the card and says how many lines it has', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const field = within(dialog).getByRole('textbox', { name: 'Pattern' });
    await user.type(field, 'es war');
    await user.click(within(dialog).getByRole('button', { name: 'Make a pattern card' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('That text is not in the line.');
    expect(sent('reviews:makePattern')).toHaveLength(0);
    await user.clear(field);
    await user.type(field, 'Es gibt');
    await user.type(within(dialog).getByRole('textbox', { name: 'What it means (optional)' }), 'there is');
    await user.click(within(dialog).getByRole('button', { name: 'Make a pattern card' }));
    expect(await screen.findByText('Pattern card “Es gibt” made, with 2 lines.')).toBeTruthy();
    expect(sent('reviews:makePattern')[0]!.request).toEqual({ cardId: 'm', sceneId: 'm#1', start: 0, end: 7, gloss: 'there is' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('says so when the line joined a pattern card there already', async () => {
    backend.makeCreated = false;
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByRole('textbox', { name: 'Pattern' }), 'Es gibt{Enter}');
    expect(await screen.findByText('The line joined the pattern card “Es gibt” (2 lines).')).toBeTruthy();
  });
});

describe('after the session, and credits', () => {
  it('offers cards that look known for good, only once the cards are done (SRS-22)', async () => {
    backend.retire = 2;
    const user = userEvent.setup();
    render(<Review />);
    await screen.findByRole('button', { name: /Show answer/ });
    expect(document.querySelector('.retire-note')).toBeNull();
    await user.keyboard(' ');
    await user.keyboard(' ');
    expect(await screen.findByText(/^2 cards look known for good/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Write in your journal' }).getAttribute('href')).toBe('/write.html'); // W72 (OUT-02)
  });
  it('names the authors of an example sentence, with their pages and licences (SRS-32)', async () => {
    backend.cards = [milk({ scenes: [scene({ source: { site: 'web', id: 'starter:de', title: 'Starter deck', url: '', startMs: 0, endMs: 0 }, credit: { source: 'Tatoeba', author: 'anna', url: 'https://tatoeba.org/sentences/show/11', license: 'CC BY 2.0 FR', translator: 'carl', speaker: 'dora', speakerLicense: 'CC BY 4.0' } })] })];
    const user = userEvent.setup();
    render(<Review />);
    await screen.findByRole('button', { name: /Show answer/ });
    expect(document.querySelector('.scene-credit')).toBeNull();
    await user.keyboard(' ');
    const line = document.querySelector('.scene-credit')!;
    expect(line.textContent).toBe('Sentence by anna, Tatoeba (CC BY 2.0 FR) · translated by carl · read by dora (CC BY 4.0)');
    expect([...line.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['https://tatoeba.org/sentences/show/11', 'https://creativecommons.org/licenses/by/2.0/fr/', 'https://creativecommons.org/licenses/by/4.0/']);
  });
});
