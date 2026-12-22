// @vitest-environment jsdom
/**
 * W64: words often missed by ear on the progress page and in the drills (KNOW-27), each title's share by
 * ear (LISTEN-02), and the second levels of the progress and library pages.
 */
import './setup-dom.ts';
import { cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MissedWord } from '@mitaii/engine/view';
import type { SourceIndex } from '../lib/library/corpus.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 8000 });

const calls: ModuleMessage[] = [];
const answers = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {}, removeListener: () => {} } },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}`, onMessage: { addListener: () => {} } },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (message: ModuleMessage) => {
    calls.push(message);
    return answers.get(message.type) ?? null;
  },
}));
vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../lib/protocol.ts')>()),
  send: async ({ lines }: { lines: string[] }) => ({
    lines: lines.map((line) => [...line.matchAll(/\p{L}+/gu)].map((m) => ({ text: m[0], start: m.index, end: m.index! + m[0].length, isWord: true, itemKey: `${m[0].toLowerCase()}|x` }))),
    states: {},
  }),
}));

const { ensureI18n } = await import('../lib/i18n/index.ts');
await ensureI18n();
const { earShare, inTurn, placesToHear } = await import('../lib/library/by-ear.ts');
const { roughPercent } = await import('../lib/library/ui.tsx');
const { EarSection } = await import('../entrypoints/progress/EarSection.tsx');
const { GoalsSection, ShowsSection, TimeSection } = await import('../entrypoints/progress/LibrarySections.tsx');
const { Drills } = await import('../entrypoints/library/Drills.tsx');
const { playAt } = await import('../lib/library/drill-audio.ts');
const { Entries } = await import('../entrypoints/library/Entries.tsx');
const { parseRoute, routeHash } = await import('../entrypoints/library/LibraryPage.tsx');

beforeEach(() => {
  calls.length = 0;
  answers.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the share caught by ear (LISTEN-02)', () => {
  const states: Record<string, { state: string }> = { a: { state: 'known' }, b: { state: 'known' }, c: { state: 'learning' }, d: { state: 'ignored' } };
  const recordOf = ((key: string) => states[key]) as never;
  it('counts known words with their estimate, others not at all, and leaves out ignored words and names', () => {
    const counts = new Map([['a', 6], ['b', 2], ['c', 1], ['new', 1], ['d', 50], ['Anna', 50]]);
    const share = earShare(counts, new Set(['Anna']), recordOf, (k) => ({ a: 0.9, b: 0.5 })[k]);
    expect(share).toBeCloseTo((6 * 0.9 + 2 * 0.5) / 10);
    expect(earShare(new Map([['d', 3]]), new Set(), recordOf, () => 1)).toBeUndefined();
  });
  it('is shown to the nearest 5 %', () => {
    expect(roughPercent(0.782)).toBe('80%');
    expect(roughPercent(0.61)).toBe('60%');
  });
});

describe('lines to practise (KNOW-27)', () => {
  const index = (id: string, kind: SourceIndex['kind'], at: number, texts: string[], extra: Partial<SourceIndex> = {}) =>
    ({ id, kind, lang: 'de', title: id, series: id, seriesTitle: id, at, fingerprint: '', version: 1, tokens: 0, counts: {}, places: { w: texts.map((_, i) => i) }, auto: [], heads: {}, units: texts.map((text, i) => ({ at: i, text })), updated: 0, ...extra }) as SourceIndex;
  it('takes heard lines before read ones, newest and shortest first, and no line too short or too long', () => {
    const places = placesToHear(
      [index('book', 'book', 99, ['Ein Satz aus dem Buch.']), index('old', 'episode', 1, ['Ein alter Satz.']), index('new', 'episode', 5, ['Ja.', 'Ein etwas längerer Satz hier.', 'Ein kurzer Satz.', 'x'.repeat(200)]), index('next', 'subtitles', 9, ['Noch nicht gesehen.'], { upcoming: true })],
      'w',
      10,
    );
    expect(places.map((p) => `${p.index.id}:${p.unit}`)).toEqual(['new:2', 'new:1', 'old:0', 'book:0']);
  });
  it('takes the words in turn and no line twice', () => {
    const lines: Record<string, { id: string; text: string }[]> = { a: [{ id: '1', text: 'eins' }, { id: '2', text: 'zwei' }], b: [{ id: '1', text: 'eins' }, { id: '3', text: 'drei' }], c: [] };
    expect(inTurn(['a', 'b', 'c'], (k) => lines[k]!).map((l) => `${l.focus}${l.id}`)).toEqual(['a1', 'b3', 'a2']);
    expect(inTurn(['a', 'b'], (k) => lines[k]!, 1)).toHaveLength(1);
  });
  it('has an address of its own', () => {
    expect(parseRoute('#drills=missed')).toEqual({ tab: 'drills', missed: true });
    expect(routeHash({ tab: 'drills', missed: true })).toBe('#drills=missed');
    expect(parseRoute('#drills')).toEqual({ tab: 'drills' });
  });
});

const missed = (key: string, misses: number, earFails = 0): MissedWord => ({ key, state: 'known', misses, earFails, heard: 0, earPasses: 0, missRate: 0.5, ear: 0.4, lastSeen: 1 });

describe('the progress page', () => {
  it('lists the words, the first six at once, and links to the practice', async () => {
    answers.set('knowledge:missedByEar', [missed('gehen|verb', 2, 1), ...Array.from({ length: 7 }, (_, i) => missed(`wort${i}|noun`, 2))]);
    render(<EarSection lang="de" />);
    const section = await screen.findByRole('region', { name: 'Often missed by ear' });
    expect(within(section).getByText('gehen').getAttribute('lang')).toBe('de');
    expect(within(section).getByText('missed 3 times')).toBeTruthy();
    expect(within(section).getAllByRole('listitem')).toHaveLength(6);
    await userEvent.setup().click(within(section).getByRole('button', { name: '2 more words' }));
    expect(within(section).getAllByRole('listitem')).toHaveLength(8);
    expect(within(section).getByText('Practise lines with them').closest('a')!.getAttribute('href')).toBe('library.html#drills=missed');
  });
  it('says nothing when no word is often missed', async () => {
    answers.set('knowledge:missedByEar', []);
    const { container } = render(<EarSection lang="de" />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container.innerHTML).toBe('');
  });
  it('gives a show its share by ear as an estimate, and a book none', async () => {
    const show = (series: string, ear?: number) => ({ series, title: series, kinds: [], weeks: [], now: { total: 100, known: 94 }, ...(ear !== undefined && { ear }) });
    answers.set('library:progress', { series: [show('Dark', 0.78), show('Buch'), show('C'), show('D'), show('E')], listenedMinutes: 0, readMinutes: 0, pagesRead: 0, mangaPages: 0 });
    render(<ShowsSection lang="de" />);
    expect(await screen.findByText('by ear about 80% (estimate)')).toBeTruthy();
    expect(screen.getAllByText(/by ear about/)).toHaveLength(1);
    expect(screen.queryByText(/of E$/)).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: '1 more title' }));
    expect(screen.getByText(/of E$/)).toBeTruthy();
  });
  it('keeps the forms closed until they are asked for', async () => {
    answers.set('library:time', { days: [], week: { minutes: 0, kinds: {} }, month: { minutes: 0, kinds: {} }, all: { minutes: 0, kinds: {} }, listenedMinutes: 0, manual: [] });
    answers.set('library:goals', []);
    const { container } = render(
      <>
        <TimeSection lang="de" />
        <GoalsSection lang="de" />
      </>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add time done outside the app' }));
    expect(container.querySelector('.time-form')).toBeTruthy();
    expect(container.querySelector('.goal-form')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add a goal' }));
    expect(container.querySelector('.goal-form')).toBeTruthy();
  });
});

describe('the library page', () => {
  const entry = { id: 'video:x', kind: 'video', lang: 'de', title: 'Dark 1', series: 's', seriesTitle: 'Dark', timeMs: 0, wordsLearned: 0, cards: 0, lastAt: 1, open: 'https://example.com/', source: 'ep:x', episodeId: 'e1', progress: 0.5, coverage: { total: 100, known: 94 }, label: 'stretch', ear: 0.78 };
  it('shows both shares, one button and the rest behind More', async () => {
    answers.set('library:entries', [entry]);
    render(<Entries lang="de" refresh={0} onWords={() => {}} onPrime={() => {}} />);
    expect(await screen.findByText('You know 94% of its words · by ear about 80% (estimate)')).toBeTruthy();
    const item = screen.getByRole('heading', { name: 'Dark 1' }).closest('li')!;
    expect(within(item).getByText('Continue')).toBeTruthy();
    expect(within(item).queryByText('Word list')).toBeNull();
    expect(screen.queryByText('Show removed')).toBeNull();
    const user = userEvent.setup();
    await user.click(within(item).getByRole('button', { name: 'More for “Dark 1”' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Word list', 'Words from this video', 'Remove']);
    await user.click(items[2]!);
    await waitFor(() => expect(calls.find((c) => c.type === 'library:hide')).toMatchObject({ id: 'video:x', hidden: true }));
    expect(await screen.findByText('Show removed')).toBeTruthy();
  });
  it('drills the missed word of a line without sound, read by a computer voice', async () => {
    answers.set('library:drillLines', []);
    answers.set('library:missedLines', [{ id: 'text:ep:x:1', kind: 'voice', text: 'Wir gehen heute schwimmen', marks: [], title: 'Dark 1', at: 1, focus: 'gehen|x' }]);
    render(<Drills lang="de" missed onMissed={() => {}} />);
    expect(await screen.findByText(/From Dark 1/)).toBeTruthy();
    await waitFor(() => expect(calls.find((c) => c.type === 'tts:speak')).toMatchObject({ lang: 'de', text: 'Wir gehen heute schwimmen', speed: 1 }));
    // No voice in this browser: said plainly.
    expect((await screen.findByRole('alert')).textContent).toMatch(/no computer voice for this language/);
    const field = screen.getByRole('textbox', { name: 'The missing word' });
    const user = userEvent.setup();
    await user.type(field, 'gehen{Enter}');
    expect(await screen.findByText('Right!')).toBeTruthy();
    expect(calls.find((c) => c.type === 'library:drillResult')).toMatchObject({ caught: ['gehen|x'], missed: [] });
  });
  it('does not play a line that finished loading only after another was asked for', async () => {
    let load = (_: unknown) => {};
    const clip = new Promise((resolve) => (load = resolve));
    answers.set('library:drillLines', [{ id: 'l1', kind: 'video', lineId: 'l1', text: 'Der Hund schläft', marks: [], title: 'Dark 1', at: 1 }]);
    answers.set('library:missedLines', []);
    answers.set('mining:moment', clip);
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    render(<Drills lang="de" />);
    await waitFor(() => expect(calls.filter((c) => c.type === 'mining:moment')).toHaveLength(1));
    // Asked again while it still loads: heard once, not twice over each other.
    await userEvent.setup().click(screen.getByRole('button', { name: 'Play again' }));
    await waitFor(() => expect(calls.filter((c) => c.type === 'mining:moment')).toHaveLength(2));
    load({ audio: { data: 'data:audio/wav;base64,AA==', mime: 'audio/wav', durationMs: 1000, clipStartMs: 0, clipEndMs: 1000 } });
    await waitFor(() => expect(play).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(play).toHaveBeenCalledTimes(1);
  });
  it('does not start a clip stopped before it was ready', () => {
    const audio = document.createElement('audio');
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(0);
    const play = vi.spyOn(audio, 'play').mockResolvedValue();
    playAt({ data: 'data:audio/wav;base64,AA==', clipStartMs: 0, clipEndMs: 1000 } as Parameters<typeof playAt>[0], 1, audio).stop();
    audio.dispatchEvent(new Event('loadedmetadata'));
    expect(play).not.toHaveBeenCalled();
  });
});
