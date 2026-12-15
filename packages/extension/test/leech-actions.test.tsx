// @vitest-environment jsdom
/** SRS-13: the choices offered for a card the learner keeps forgetting. */
import './setup-dom.ts';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../lib/cards.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';

vi.mock('wxt/browser', () => ({ browser: { i18n: { getUILanguage: () => 'en-US' }, storage: { local: { get: async () => ({}) }, onChanged: { addListener: vi.fn(), removeListener: vi.fn() } } } }));

const calls: ModuleMessage[] = [];
vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (message: ModuleMessage) => {
    calls.push(message);
    const next: Partial<Card> = { ...card, leech: { at: 1, lapses: 7, handled: message.action as never } };
    if (message.action === 'park') Object.assign(next, { status: 'suspended', parkedUntil: Date.UTC(2027, 0, 14) });
    if (message.action === 'scene') next.wantsScene = true;
    if (message.action === 'mnemonic') next.mnemonic = message.mnemonic as string;
    return { card: next };
  },
}));

const { LeechActions } = await import('../entrypoints/review/LeechActions.tsx');

const card: Card = {
  id: 'w:de:bank',
  lang: 'de',
  kind: 'word',
  itemKey: 'bank',
  headword: 'Bank',
  gloss: 'bench',
  scenes: [{ id: 's1', sentence: 'Auf der Bank.', marks: [[8, 12]], source: { site: 'youtube', id: 'v', title: 't', url: 'u', startMs: 0, endMs: 1 }, hasFrame: false, at: 0 }],
  created: 0,
  status: 'review',
  due: 0,
  memory: { stability: 0.01, difficulty: 8, stabilityFast: 0.01, lastReview: 0, due: 0, reps: 12, lapses: 7 },
  leech: { at: 1, lapses: 7 },
};

afterEach(() => {
  cleanup();
  calls.length = 0;
});

describe('leech choices', () => {
  it('says why, and parks the card with the date it comes back', async () => {
    const user = userEvent.setup();
    const changed = vi.fn();
    render(<LeechActions card={card} onChanged={changed} heading />);
    expect(screen.getByRole('heading', { name: 'This card keeps slipping away' })).toBeTruthy();
    expect(screen.getByText(/forgotten it 7 times/)).toBeTruthy();
    // One scene only: the next one saved comes first.
    expect(screen.getByRole('button', { name: 'Show the next scene I save' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Park it for a month' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Parked until .*2027/));
    expect(calls).toEqual([{ type: 'reviews:leech', id: card.id, action: 'park' }]);
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ status: 'suspended' }));
  });

  it('saves a memory aid typed in the form', async () => {
    const user = userEvent.setup();
    render(<LeechActions card={card} onChanged={() => {}} />);
    const open = screen.getByRole('button', { name: 'Write a memory aid' });
    expect(open.getAttribute('aria-expanded')).toBe('false');
    await user.click(open);
    await user.type(screen.getByRole('textbox', { name: 'Memory aid for Bank' }), 'A bench in a bank');
    await user.click(screen.getByRole('button', { name: 'Save the memory aid' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Memory aid saved. It shows with the answer.'));
    expect(calls[0]).toMatchObject({ action: 'mnemonic', mnemonic: 'A bench in a bank' });
  });
});
