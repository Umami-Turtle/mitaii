// @vitest-environment jsdom
/** W64: guessing a word's meaning first in Study mode (DICT-13), and starter words with a borrowed rank (SRS-28). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Guess } from '../lib/review/guess.ts';
import type { RankedWord } from '../lib/onboarding/wordlist.ts';

vi.mock('wxt/browser', () => ({
  browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {}, removeListener: () => {} } }, runtime: { getURL: (p: string) => p, onMessage: { addListener: () => {} } }, i18n: { getUILanguage: () => 'en-US' } },
}));
vi.mock('../lib/modules/types.ts', () => ({ callModule: async () => null }));
const LEMMA: Record<string, [string, number]> = { des: ['der', 1], habe: ['haben', 2], frage: ['fragen', 3], leben: ['leben', 4] };
vi.mock('../lib/languages.ts', () => ({
  engineReady: async () => {},
  analyzeLines: async (_: string, lines: string[]) => lines.map((l) => [{ text: l, start: 0, end: l.length, isWord: true, lemma: LEMMA[l]?.[0] ?? l, ...(LEMMA[l] && { entryIds: [LEMMA[l]![1]] }) }]),
  entriesById: async (_: string, ids: number[]) => ids.map((id) => ({ id, freq: { 1: 1, 2: 20, 3: 250, 4: 90 }[id] })),
}));

const { GUESS_WAIT_MS, StudyGuess } = await import('../lib/overlay/guess.ts');
const { WordPopup } = await import('../lib/word-popup.ts');
const { DEFAULT_WATCHING, normalizeWatching } = await import('../lib/watching.ts');
const { borrowedRanks } = await import('../lib/onboarding/starter.ts');

const GUESS: Guess = { options: ['garden', 'window', 'street', 'bread'], answer: 1 };
const word = (key: string) => ({ lang: 'de', key, headword: key, gloss: 'window' });
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setUp(answer: Promise<Guess | null> = Promise.resolve(GUESS)) {
  const ask = vi.fn(() => answer);
  const redraw = vi.fn();
  return { ask, redraw, guess: new StudyGuess(ask, redraw) };
}

describe('guess first in Study mode (DICT-13)', () => {
  it('is off unless chosen', () => {
    expect(DEFAULT_WATCHING.guessFirst).toBe(false);
    expect(normalizeWatching({ mode: 'study' }).guessFirst).toBe(false);
    const { ask, guess } = setUp();
    expect(guess.view(false, 'new', false, word('Fenster'))).toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks for a word not known yet, takes 1 to 4, and says how it went', async () => {
    const { redraw, guess } = setUp();
    expect(guess.view(true, 'new', false, word('Fenster'))).toEqual({});
    expect(guess.choose(1)).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(guess.view(true, 'new', false, word('Fenster'))).toEqual({ options: GUESS.options });
    expect(guess.asking).toBe(true);
    expect(guess.choose(5)).toBe(false);
    expect(guess.choose(2)).toBe(true);
    expect(guess.asking).toBe(false);
    expect(guess.view(true, 'new', false, word('Fenster'))).toEqual({ options: GUESS.options, picked: 1, right: true });
    expect(guess.choose(1)).toBe(false);
  });

  it('asks once per word, and never for known, ignored or learning words', async () => {
    const { ask, guess } = setUp();
    guess.view(true, 'new', false, word('Fenster'));
    await vi.advanceTimersByTimeAsync(0);
    guess.close();
    expect(guess.view(true, 'lookedUp', false, word('Fenster'))).toBeUndefined();
    for (const state of ['known', 'ignored', 'learning'] as const) expect(guess.view(true, state, false, word(state))).toBeUndefined();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('opening the full entry shows the answer, and going back does not ask again', async () => {
    const { guess } = setUp();
    guess.view(true, 'new', false, word('Fenster'));
    await vi.advanceTimersByTimeAsync(0);
    expect(guess.view(true, 'new', true, word('Fenster'))).toBeUndefined();
    expect(guess.asking).toBe(false);
    expect(guess.view(true, 'new', false, word('Fenster'))).toBeUndefined();
  });

  it('shows the meaning when the choices are late or there are none', async () => {
    const slow = setUp(new Promise(() => {}));
    expect(slow.guess.view(true, 'new', false, word('Fenster'))).toEqual({});
    await vi.advanceTimersByTimeAsync(GUESS_WAIT_MS);
    expect(slow.redraw).toHaveBeenCalledTimes(1);
    expect(slow.guess.view(true, 'new', false, word('Fenster'))).toBeUndefined();
    const none = setUp(Promise.resolve(null));
    none.guess.view(true, 'new', false, word('Fenster'));
    await vi.advanceTimersByTimeAsync(0);
    expect(none.guess.view(true, 'new', false, word('Fenster'))).toBeUndefined();
  });

  it('an answer for a word left behind changes nothing', async () => {
    const { redraw, guess } = setUp();
    guess.view(true, 'new', false, word('Fenster'));
    guess.close();
    await vi.advanceTimersByTimeAsync(GUESS_WAIT_MS);
    expect(redraw).not.toHaveBeenCalled();
    expect(guess.asking).toBe(false);
  });

  it('the popup shows the choices instead of the meaning, then the meaning with the verdict', () => {
    document.body.innerHTML = '<div id="bounds"><span id="w">Fenster</span></div>';
    const popup = new WordPopup('de', document.getElementById('bounds')!);
    const token = { text: 'Fenster', start: 0, end: 7, isWord: true, itemKey: 'Fenster|noun', lemma: 'Fenster', gloss: 'window', pos: 'noun' } as never;
    const at = document.getElementById('w')!;
    popup.show({ token, state: 'new', pinned: false, guess: { options: GUESS.options } }, at);
    expect([...popup.el.querySelectorAll('.guess-list li')].map((l) => l.textContent)).toEqual(['1garden', '2window', '3street', '4bread']);
    expect(popup.el.querySelector('.gloss')).toBeNull();
    popup.show({ token, state: 'new', pinned: false, guess: { options: GUESS.options, picked: 0, right: false } }, at);
    expect(popup.el.querySelector('.guess-list')).toBeNull();
    expect(popup.el.querySelector('.guess-verdict')!.textContent).toBe('Not “garden”.');
    expect(popup.el.querySelector('.gloss')!.textContent).toBe('window');
  });
});

describe('starter words with a borrowed rank (SRS-28)', () => {
  const noun = (headword: string): RankedWord => ({ id: 9, headword, pos: ['noun'], rank: 5, common: true, key: `${headword}|noun` });
  it('leaves out nouns that are only spelled like a form of a very common word', async () => {
    const words = ['Des', 'Habe', 'Frage', 'Leben', 'Garten'].map(noun);
    expect([...(await borrowedRanks('de', words))]).toEqual(['Des|noun', 'Habe|noun']);
    expect((await borrowedRanks('es', words)).size).toBe(0);
  });
});
