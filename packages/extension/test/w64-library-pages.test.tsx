// @vitest-environment jsdom
/**
 * W64: the library's titles not started yet (DISC-15), lines understood on watching again (DISC-11), the
 * speech rate (LISTEN-07), and the level estimate on the progress page (DISC-16).
 */
import './setup-dom.ts';
import { cleanup, configure, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeRecord } from '@mitaii/engine/view';
import type { LibraryEntry } from '../lib/library/catalog.ts';
import type { SourceIndex } from '../lib/library/corpus.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 8000 });

const calls: ModuleMessage[] = [];
const answers = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {}, removeListener: () => {} } },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}`, onMessage: { addListener: () => {} }, sendMessage: async () => ({ ok: true }) },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (message: ModuleMessage) => {
    calls.push(message);
    return answers.get(message.type) ?? null;
  },
}));

const { ensureI18n } = await import('../lib/i18n/index.ts');
await ensureI18n();
const { buildCatalog, recordLookup } = await import('../lib/library/catalog.ts');
const { Entries } = await import('../entrypoints/library/Entries.tsx');
const { notStarted } = await import('../entrypoints/library/WhatNext.tsx'); // W73
const { LevelLine } = await import('../entrypoints/progress/ProgressPage.tsx');

const DAY = 86_400_000;
beforeEach(() => {
  calls.length = 0;
  answers.clear();
});
afterEach(cleanup);

const entry = (over: Partial<LibraryEntry>): LibraryEntry => ({ id: 'x', kind: 'book', lang: 'de', title: 'Buch', series: 's', seriesTitle: 'Buch', timeMs: 0, wordsLearned: 0, cards: 0, lastAt: DAY, coverage: { total: 100, known: 90 }, label: 'stretch', ...over });

describe('the catalogue', () => {
  const words = ['der', 'hund', 'schläft', 'heute', 'im', 'garten'];
  const index = (id: string, seconds: number, over: Partial<SourceIndex> = {}): SourceIndex => ({
    id, kind: 'episode', lang: 'de', title: id, series: id, seriesTitle: id, at: DAY, fingerprint: `${id}${seconds}`, version: 1, tokens: 180, updated: DAY,
    counts: Object.fromEntries(words.map((w) => [w, 30])),
    places: Object.fromEntries(words.map((w) => [w, Array.from({ length: 30 }, (_, i) => i)])),
    auto: [], heads: {},
    units: Array.from({ length: 30 }, (_, i) => ({ at: i, text: 'Der Hund schläft heute im Garten.', startMs: i * 5000, endMs: i * 5000 + seconds * 1000 })),
    ...over,
  });
  const known = (key: string, at?: number) => ({ lang: 'de', key, state: 'known', confirmed: true, exposures: 1, glances: 0, lookups: 0, lapses: 0, firstSeen: 0, lastSeen: 0, updated: 0, ...(at && { change: { at, from: 'lookedUp', cause: 'mark' } }) }) as KnowledgeRecord;
  const session = (id: string, startedAt: number, video: string) => ({ id, lang: 'de', title: video, host: 'v.example', startedAt, endedAt: startedAt + 1000, watchedMs: 160_000, lines: 30, newWords: [], newCount: 0, nowKnown: [], mined: [], hardLines: [], place: { site: 'web' as const, id: video, url: `https://v.example/${video}`, title: video, atMs: 150_000, durationMs: 150_000 } });
  const build = (records: KnowledgeRecord[], indexes: SourceIndex[], sessions: ReturnType<typeof session>[], docs: unknown[] = []) =>
    buildCatalog({ sessions, episodes: [], docs: docs as never, reading: [], volumes: [], mangaReading: [], indexes, cards: [], lookups: [], log: { days: {}, sources: {}, manual: [] } as never, hidden: new Set(), recordOf: () => recordLookup(records), getURL: (p) => p, mangaSeries: new Map() });

  it('calls a title that is comfortable by its words a stretch when it is spoken fast', () => {
    const others = [1, 2, 3].map((n) => index(`ep:web:o${n}`, 3));
    const [fast] = build(words.map((w) => known(w)), [index('ep:web:fast', 1.5), ...others], [session('s', DAY, 'fast')]);
    expect(fast).toMatchObject({ rate: { perMinute: 240, unit: 'words' }, pace: 'fast', label: 'stretch' });
    const [usual] = build(words.map((w) => known(w)), [index('ep:web:usual', 3), ...others], [session('s', DAY, 'usual')]);
    expect(usual!.label).toBe('comfortable');
    expect(usual!.pace).toBeUndefined();
  });
  it('counts lines understood since the first watching, only when it was watched again', () => {
    const records = words.map((w) => known(w, w === 'garten' ? 5 * DAY : undefined));
    const twice = build(records, [index('ep:web:v', 3)], [session('b', 9 * DAY, 'v'), session('a', DAY, 'v')]);
    expect(twice[0]!.again).toEqual({ since: DAY, lines: 30 });
    expect(build(records, [index('ep:web:v', 3)], [session('a', DAY, 'v')])[0]!.again).toBeUndefined();
  });
  it('says how many words a book not started yet still needs, and nothing once it is started', () => {
    const doc = { id: 'd', lang: 'de', title: 'Buch', chars: 1000, chapters: [{ chars: 1000 }], opened: DAY, added: DAY };
    const book = index('reader:d', 3, { kind: 'book' });
    expect(build([known('der'), known('hund')], [book], [], [doc])[0]).toMatchObject({ kind: 'book', toReady: 4 });
    expect(build([], [index('ep:web:v', 3)], [session('a', DAY, 'v')])[0]!.toReady).toBeUndefined();
  });
});

describe('titles not started yet', () => {
  const list = [entry({ id: 'a', title: 'Fern', toReady: 90, series: 'fern' }), entry({ id: 'b', title: 'Nah', toReady: 12, series: 'nah' }), entry({ id: 'c', title: 'Bereit', toReady: 0 }), entry({ id: 'd', title: 'Angefangen' }), entry({ id: 'e', title: 'Weg', toReady: 1, hidden: true })];
  it('sorts by nearness and leaves out what is started or removed', () => {
    expect(notStarted(list).map((e) => e.title)).toEqual(['Bereit', 'Nah', 'Fern']);
  });
  it('is one line until it is opened, then leads to a title’s words', async () => {
    answers.set('library:entries', list);
    const onWords = vi.fn();
    render(<Entries lang="de" refresh={0} onWords={onWords} onPrime={() => {}} />);
    const user = userEvent.setup();
    const open = await screen.findByRole('button', { name: /3 titles not started yet · nearest: Bereit, ready now/ });
    expect(screen.queryByRole('button', { name: 'Its words: “Nah”' })).toBeNull();
    await user.click(open);
    await user.click(screen.getByRole('button', { name: 'Its words: “Nah”' }));
    expect(onWords).toHaveBeenCalledWith('nah');
    expect(screen.queryByRole('button', { name: 'Its words: “Bereit”' })).toBeNull();
    expect(screen.getByText('Ready when you know 12 more words')).toBeTruthy();
  });
  it('is not there when everything is started', async () => {
    answers.set('library:entries', [entry({})]);
    render(<Entries lang="de" refresh={0} onWords={() => {}} onPrime={() => {}} />);
    await screen.findByText('1 title');
    expect(screen.queryByText(/not started yet/)).toBeNull();
  });
});

describe('watching again', () => {
  it('reads the lines when they are asked for', async () => {
    answers.set('library:entries', [entry({ id: 'v', kind: 'video', title: 'Am See', source: 'ep:web:v', again: { since: DAY, lines: 1 }, rate: { perMinute: 150, unit: 'words' }, pace: 'slow' })]);
    answers.set('library:againLines', [{ source: 'ep:web:v', unit: 3, text: 'Der Hund schläft.', marks: [[4, 8]], place: { kind: 'episode', title: 'Am See', seriesTitle: 'Am See', atMs: 9000 }, open: 'https://v.example/v' }]);
    render(<Entries lang="de" refresh={0} onWords={() => {}} onPrime={() => {}} />);
    const open = await screen.findByRole('button', { name: /you understand 1 line now/ });
    expect(screen.getByText(/about 150 words a minute, slower than most of what you watch/)).toBeTruthy();
    expect(calls.some((c) => c.type === 'library:againLines')).toBe(false);
    await userEvent.setup().click(open);
    expect((await screen.findByText('Hund')).tagName).toBe('MARK');
    expect(calls.find((c) => c.type === 'library:againLines')).toMatchObject({ source: 'ep:web:v', since: DAY });
  });
});

describe('the level estimate', () => {
  it('names the level as an estimate and tells how it was made when asked', async () => {
    const { container } = render(<LevelLine lang="de" known={2000} />);
    expect(screen.getByText('About the vocabulary of B1 (estimate)')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'How this is estimated' }));
    expect(within(container).getByText(/usual size of each CEFR level.*About 1,200 more words to B2\./)).toBeTruthy();
  });
  it('says nothing for a language without levels', () => {
    const { container } = render(<LevelLine lang="lo" known={2000} />);
    expect(container.innerHTML).toBe('');
  });
});
