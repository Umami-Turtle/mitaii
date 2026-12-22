// @vitest-environment jsdom
/** W73 (DISC-06, DISC-17): "What next" and the feed picks as the learner sees them, and "Watch or read later". */
import './setup-dom.ts';
import { cleanup, configure, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryEntry } from '../lib/library/catalog.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 8000 });

const calls: ModuleMessage[] = [];
const answers = new Map<string, unknown>();
let named = '';
const notes: unknown[][] = [];
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: { get: async () => ({}), set: async () => {} },
      session: { get: async () => ({ 'sessions:7': [{ frameId: 0, state: { subtitles: true } }] }) },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}`, onMessage: { addListener: () => {} }, sendMessage: async () => ({ ok: true }) },
    tabs: { sendMessage: async () => ({ ok: true, value: { lang: 'de-DE', lines: ['Guten Tag.', 'Bis morgen!'] } }) },
    scripting: { executeScript: async ({ func, args }: { func: { name: string }; args: unknown[] }) => (func.name === 'nameOfLink' ? [{ result: named }] : (notes.push(args), [{}])) },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (message: ModuleMessage) => {
    calls.push(message);
    return answers.get(message.type) ?? null;
  },
}));
vi.mock('../lib/session-registry.ts', () => ({ sessionsKey: (tab: number) => `sessions:${tab}` }));
const saved: { plan: Record<string, unknown>; lines: { text: string }[] }[] = [];
vi.mock('../lib/library/service.ts', () => ({ savePlan: async (plan: Record<string, unknown>, words: { lines: { text: string }[] }) => (saved.push({ plan, lines: words.lines }), plan) }));

const { ensureI18n } = await import('../lib/i18n/index.ts');
await ensureI18n();
const { WhatNext } = await import('../entrypoints/library/WhatNext.tsx');
const { saveForLater } = await import('../lib/library/later-menu.ts');

const NOW = Date.now();
const entry = (id: string, over: Partial<LibraryEntry>): LibraryEntry => ({ id, kind: 'video', lang: 'de', title: id, series: id, seriesTitle: id, timeMs: 60_000, sessions: 1, wordsLearned: 0, cards: 0, lastAt: NOW, ...over }) as LibraryEntry;
const plan = entry('plan:1', { title: 'Der Fremde', planned: '1', timeMs: 0, sessions: 0, open: 'https://example.org/film', url: 'https://example.org/film' });

beforeEach(() => {
  calls.length = saved.length = notes.length = 0;
  answers.clear();
  named = '';
});
afterEach(cleanup);

describe('what next', () => {
  const show = (entries: LibraryEntry[], onChange = vi.fn()) => (render(<WhatNext lang="de" entries={entries} onWords={() => {}} onPrime={() => {}} onChange={onChange} />), onChange);

  it('gives why with each title, and no number where nothing is known', () => {
    show([plan, entry('Halb gesehen', { progress: 0.4, coverage: { total: 1000, known: 960 }, label: 'comfortable', open: 'https://example.org/halb' })]);
    const [first, second] = within(screen.getByRole('region', { name: 'What next' })).getAllByRole('listitem');
    expect(first!.textContent).toMatch(/Halb gesehen.*96\s?%/);
    expect(within(first!).getByRole('link', { name: /Halb gesehen/ }).getAttribute('href')).toBe('https://example.org/halb');
    expect(second!.textContent).toMatch(/Der Fremde/);
    expect(second!.textContent).not.toMatch(/\d\s?%/);
  });

  it('takes a title off the list at once, and Undo puts it back with its words', async () => {
    answers.set('library:dropPlan', { plan: { id: '1', title: 'Der Fremde', lang: 'de' }, words: { lines: [{ text: 'Hallo.' }] } });
    const changed = show([plan]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /not started|to watch|waiting/i }));
    await user.click(await screen.findByRole('button', { name: /More.*Der Fremde/ }));
    await user.click(await screen.findByRole('menuitem', { name: /Remove|Take/ }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(calls.map((c) => c.type)).toEqual(['library:dropPlan', 'library:savePlan']);
    expect(calls[1]).toMatchObject({ plan: { id: '1' }, lines: [{ text: 'Hallo.' }] });
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
  });
});

describe('Watch or read later', () => {
  it('keeps a page under its own name, with the lines of the video playing there', async () => {
    await saveForLater({}, { id: 7, url: 'https://example.org/watch?v=1', title: '(3) Der Fremde - YouTube' });
    expect(saved).toEqual([{ plan: { lang: 'de', title: 'Der Fremde', url: 'https://example.org/watch?v=1' }, lines: [{ text: 'Guten Tag.' }, { text: 'Bis morgen!' }] }]);
    expect(notes).toHaveLength(1);
  });

  it('keeps a link under the name it has on the page, else its site; never the lines of the page it is on', async () => {
    named = 'Folge 2: Der Hafen';
    await saveForLater({ linkUrl: 'https://example.org/2' }, { id: 7, url: 'https://example.org/', title: 'Übersicht' });
    named = '';
    await saveForLater({ linkUrl: 'https://example.org/3' }, { id: 7, url: 'https://example.org/', title: 'Übersicht' });
    expect(saved.map((s) => [s.plan.title, s.lines.length])).toEqual([['Folge 2: Der Hafen', 0], ['example.org', 0]]);
  });
});
