// @vitest-environment jsdom
/**
 * SUB-18 (W44): the bookmarked lines on the cards page: listed with their speaker, translation and
 * moment, a card made from one word of a line (the line as its scene), removed; every control named.
 */
import './setup-dom.ts';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LineBookmark } from '../lib/bookmarks.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';

vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) }, onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
    runtime: { sendMessage: vi.fn(async () => undefined), getURL: (p: string) => `chrome-extension://test${p}`, onMessage: { addListener: vi.fn(), removeListener: vi.fn() } },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));

let list: LineBookmark[] = [];
const calls: ModuleMessage[] = [];
const sent: { type: string; [k: string]: unknown }[] = [];

vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (message: ModuleMessage) => {
    calls.push(message);
    if (message.type === 'overlay:bookmarks') return structuredClone(list);
    if (message.type === 'overlay:unbookmark') {
      list = list.filter((b) => b.id !== message.id);
      return true;
    }
    throw new Error(`unexpected ${message.type}`);
  },
}));

const word = (text: string, start: number, itemKey: string) => ({ text, start, end: start + text.length, isWord: true, itemKey, lemma: text, pos: 'noun', state: 'unknown', gloss: 'home', entryIds: [7] });

vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../lib/protocol.ts')>()),
  send: async (request: { type: string; [k: string]: unknown }) => {
    sent.push(request);
    if (request.type === 'analyze') return { lines: [[word('Ich', 0, 'ich|pron'), { text: ' ', start: 3, end: 4, isWord: false }, word('Hause', 4, 'hause|noun')]] };
    if (request.type === 'mine') return { outcome: 'created' };
    return null;
  },
}));

const { BookmarksView, momentUrl } = await import('../entrypoints/cards/Bookmarks.tsx');

const source = { site: 'youtube' as const, id: 'abc', url: 'https://www.youtube.com/watch?v=abc', title: 'Kochen', startMs: 61_500, endMs: 63_000 };

beforeEach(() => {
  calls.length = 0;
  sent.length = 0;
  list = [
    { id: 'b1', lang: 'de', text: 'Ich Hause', translation: 'I home', speaker: 'Maria', source, at: 1 },
    { id: 'b2', lang: 'de', text: 'Zweite Zeile', source: { ...source, startMs: 90_000 }, at: 2 },
  ];
});
afterEach(cleanup);

describe('bookmarked lines (SUB-18)', () => {
  it('opens a moment a second before the line', () => {
    expect(momentUrl(source)).toBe('https://www.youtube.com/watch?v=abc&t=60s');
  });

  it('lists the lines with speaker, translation and moment', async () => {
    render(<BookmarksView lang="de" />);
    const line = await screen.findByText('Ich Hause', { exact: false });
    expect(line.getAttribute('lang')).toBe('de');
    expect(line.textContent).toBe('Maria: Ich Hause');
    expect(screen.getByText('I home')).toBeTruthy();
    expect(screen.getByText('Kochen, at 1:01')).toBeTruthy();
    expect(screen.getByText(/2 lines/)).toBeTruthy();
    const open = screen.getByRole('link', { name: 'Open the moment of “Ich Hause”' });
    expect(open.getAttribute('href')).toBe('https://www.youtube.com/watch?v=abc&t=60s');
    expect(calls[0]).toMatchObject({ type: 'overlay:bookmarks', lang: 'de' });
  });

  it('makes a card from a word of the line, with the line as its scene', async () => {
    const user = userEvent.setup();
    render(<BookmarksView lang="de" />);
    const make = await screen.findByRole('button', { name: 'Make a card from a word of “Ich Hause”' });
    expect(make.getAttribute('aria-expanded')).toBe('false');
    await user.click(make);
    const group = await screen.findByRole('group', { name: 'Pick a word:' });
    expect(make.getAttribute('aria-expanded')).toBe('true');
    await user.click(within(group).getByRole('button', { name: 'Save a card for “Hause”' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Card saved: Hause'));
    const mine = sent.find((r) => r.type === 'mine') as unknown as { card: Record<string, unknown> & { scene: Record<string, unknown> } };
    expect(mine.card).toMatchObject({ lang: 'de', kind: 'word', itemKey: 'hause|noun', headword: 'Hause' });
    expect(mine.card.scene).toMatchObject({ sentence: 'Ich Hause', marks: [[4, 9]], translation: 'I home', source });
  });

  it('removes a line', async () => {
    const user = userEvent.setup();
    render(<BookmarksView lang="de" />);
    await user.click(await screen.findByRole('button', { name: 'Remove the bookmark “Zweite Zeile”' }));
    await waitFor(() => expect(screen.queryByText('Zweite Zeile')).toBeNull());
    expect(calls.at(-1)).toMatchObject({ type: 'overlay:unbookmark', lang: 'de', id: 'b2' });
    expect(list.map((b) => b.id)).toEqual(['b1']);
  });

  it('says how to bookmark when there is nothing yet', async () => {
    list = [];
    render(<BookmarksView lang="de" />);
    const empty = await screen.findByText(/No bookmarked lines yet/);
    expect(empty.querySelector('kbd')?.textContent).toBe('B');
  });
});
