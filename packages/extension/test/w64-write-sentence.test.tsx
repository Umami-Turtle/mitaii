// @vitest-environment jsdom
/** W64 (OUT-01): writing a sentence after a session, with AI help on and off. */
import './setup-dom.ts';
import { configure, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasWord, practisedWord, sentenceWords, type PractisedWord } from '../lib/review/sentence.ts';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

const backend = { enabled: true, answer: {} as object, asked: [] as { type: string; sentence?: string }[], sent: [] as { type: string; keys?: string[] }[], keys: [] as string[] };
vi.mock('../lib/ai/client.ts', () => ({
  callAi: async (m: { type: string }) => {
    backend.asked.push(m);
    return m.type === 'ai:status' ? { enabled: backend.enabled } : backend.answer;
  },
}));
vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<object>()),
  send: async (m: { type: string; keys?: string[] }) => {
    backend.sent.push(m);
    return m.type === 'analyze' ? { lines: [backend.keys.map((itemKey) => ({ text: itemKey, start: 0, end: 1, isWord: true, itemKey }))] } : {};
  },
}));
const { WriteSentence } = await import('../entrypoints/review/WriteSentence.tsx');

const word = (headword: string, rating: PractisedWord['rating'] = 'good'): PractisedWord => ({ lang: 'de', key: `${headword.toLowerCase()}|noun`, headword, gloss: 'x', rating });
const write = async (sentence: string) => {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /Write a sentence/ }));
  await user.type(await screen.findByRole('textbox'), sentence);
  await user.click(await screen.findByRole('button', { name: /^Check/ }));
  return user;
};
const exposures = () => backend.sent.filter((m) => m.type === 'exposures');

beforeEach(() => Object.assign(backend, { enabled: true, answer: {}, asked: [], sent: [], keys: [] }));

describe('the words offered', () => {
  it('are remembered word cards, shaky ones first, at most three', () => {
    const words = [word('A', 'easy'), word('B', 'again'), word('C'), word('D', 'hard'), word('E')];
    expect(sentenceWords(words).map((w) => w.headword)).toEqual(['D', 'E', 'C']);
    expect(practisedWord({ kind: 'pattern', lang: 'de', itemKey: 'k', headword: 'h' } as never, 'good')).toBeUndefined();
    expect(hasWord([{ text: 'Milch', start: 0, end: 5, isWord: true, itemKey: 'milch|noun' }], 'milch|noun')).toBe(true);
  });
});

describe('writing a sentence', () => {
  it('asks nothing until opened, and shows nothing without words', () => {
    const { container } = render(<WriteSentence words={[]} />);
    expect(container.textContent).toBe('');
    render(<WriteSentence words={[word('Milch')]} />);
    expect(backend.asked).toEqual([]);
  });

  it('shows the correction as AI and counts a word used well once', async () => {
    backend.answer = { state: 'ok', correct: false, wordRight: true, corrected: 'Ich trinke die Milch.', note: 'Milch is feminine.' };
    render(<WriteSentence words={[word('Milch'), word('Brot')]} />);
    const user = await write('Ich trinke der Milch.');
    expect((await screen.findByText('Ich trinke die Milch.')).getAttribute('lang')).toBe('de');
    screen.getByText('AI');
    expect(exposures()).toEqual([{ type: 'exposures', lang: 'de', keys: ['milch|noun'] }]);
    await user.type(screen.getByRole('textbox'), ' Ja.');
    expect(screen.queryByText('Milch is feminine.')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Check/ }));
    await screen.findByText('Milch is feminine.');
    expect(exposures()).toHaveLength(1);
  });

  it('counts nothing when the word was used wrongly, or the limit stopped the question', async () => {
    backend.answer = { state: 'ok', correct: false, wordRight: false, corrected: 'Das Brot ist alt.', note: '' };
    const { unmount } = render(<WriteSentence words={[word('Brot')]} />);
    await write('Das Brot trinkt.');
    await screen.findByText('Das Brot ist alt.');
    unmount();
    backend.answer = { state: 'limit', which: 'day' };
    render(<WriteSentence words={[word('Brot')]} />);
    await write('Das Brot ist alt.');
    await screen.findByText(/Today’s AI request limit/);
    expect(exposures()).toEqual([]);
  });

  it('without AI help says only whether the word is there, and counts nothing', async () => {
    backend.enabled = false;
    backend.keys = ['brot|noun'];
    render(<WriteSentence words={[word('Brot')]} />);
    await write('Das Brot ist alt.');
    await screen.findByText(/The word is in it/);
    await waitFor(() => expect(backend.asked.map((m) => m.type)).toEqual(['ai:status']));
    expect(exposures()).toEqual([]);
  });
});
