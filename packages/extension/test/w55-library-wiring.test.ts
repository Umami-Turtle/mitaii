// @vitest-environment jsdom
/**
 * W55, the wiring: the library's entries and the way back in (DISC-09, DISC-02), the place a watch
 * summary carries, the library page's addresses, the word panel's lines (DICT-08, DICT-11), the backup
 * part (DISC-13, DISC-14) and drill results feeding listening knowledge (LISTEN-03).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeRecord } from '@mitaii/engine/view';

const stored: Record<string, unknown> = {};
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: vi.fn(async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in stored).map((k) => [k, structuredClone(stored[k])]))),
        set: vi.fn(async (v: Record<string, unknown>) => void Object.assign(stored, structuredClone(v))),
      },
    },
    runtime: { getURL: (p: string) => `chrome-extension://x${p}`, sendMessage: vi.fn() },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));
const recorded: { lang: string; keys: string[]; type: string }[] = [];
vi.mock('../lib/db.ts', () => ({
  recordEvents: vi.fn(async (lang: string, keys: string[], event: { type: string }) => {
    recorded.push({ lang, keys, type: event.type });
    return [];
  }),
}));

const { buildCatalog, recordLookup } = await import('../lib/library/catalog.ts');
const { withPlace, cleanPlace, videoMomentUrl, readerUrl, mangaUrl } = await import('../lib/library/place.ts');
const { cleanSummary } = await import('../lib/knowledge/history.ts');
const { dumpLibrary, restoreLibrary } = await import('../lib/library/backup.ts');
const { drillResult } = await import('../lib/library/handler.ts');
const { whereText, wordUsesBody } = await import('../lib/library/panel.ts');
const { filterEntries } = await import('../entrypoints/library/Entries.tsx');
const { parseRoute, routeHash } = await import('../entrypoints/library/LibraryPage.tsx');
const { emptyTimeLog } = await import('../lib/library/timelog.ts');
const { ensureI18n } = await import('../lib/i18n/index.ts');
await ensureI18n();

const getURL = (p: string) => `chrome-extension://x${p}`;
const summary = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  lang: 'de',
  title: 'Dark S1E4',
  host: 'www.youtube.com',
  startedAt: 1000,
  endedAt: 5000,
  watchedMs: 20 * 60_000,
  lines: 200,
  newWords: ['laufen|verb'],
  newCount: 12,
  nowKnown: [],
  mined: [],
  hardLines: [],
  ...over,
});

describe('the place a watch summary carries (DISC-09)', () => {
  it('adds the video and the moment, and keeps them through the check', () => {
    const placed = withPlace(summary(), { currentTime: 754.2, duration: 3000 }, () => ({ site: 'youtube', id: 'abc', url: 'https://www.youtube.com/watch?v=abc', title: 'Dark' }));
    const clean = cleanSummary(placed)!;
    expect(clean.place).toEqual({ site: 'youtube', id: 'abc', url: 'https://www.youtube.com/watch?v=abc', title: 'Dark', atMs: 754200, durationMs: 3000000 });
    expect(withPlace(summary() as never, undefined, undefined)).not.toHaveProperty('place');
    expect(cleanPlace({ site: 'nowhere', id: 'x', url: 'y' })).toBeUndefined();
  });

  it('opens each kind at its place', () => {
    expect(videoMomentUrl({ site: 'youtube', url: 'https://www.youtube.com/watch?v=abc', title: '' }, 754_200, getURL)).toBe('https://www.youtube.com/watch?v=abc&t=753s');
    expect(videoMomentUrl({ site: 'netflix', url: 'https://www.netflix.com/watch/1?x=1', title: '' }, 10_000, getURL)).toBe('https://www.netflix.com/watch/1?t=9');
    expect(readerUrl('d 1', getURL, { chapter: 2, block: 7 })).toBe('chrome-extension://x/reader.html?doc=d%201&ch=2&b=7');
    expect(mangaUrl('v1', 12, getURL, 3)).toBe('chrome-extension://x/manga.html?v=v1&p=12&b=3');
  });
});

describe('the library’s entries (DISC-09, DISC-02)', () => {
  const records: KnowledgeRecord[] = [{ key: 'laufen|verb', state: 'known' } as KnowledgeRecord, { key: 'buch|noun', state: 'known' } as KnowledgeRecord];
  const counts = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`w${i}|noun`, 1]));
  const index = (id: string, kind: 'episode' | 'book' | 'manga', extra: Record<string, unknown> = {}) => ({
    id,
    kind,
    lang: 'de',
    title: 'T',
    series: `s:${id}`,
    seriesTitle: 'S',
    at: 1,
    fingerprint: 'f',
    version: 1,
    tokens: 30,
    counts,
    places: { 'w0|noun': [0] },
    auto: [],
    heads: {},
    units: [{ at: 0, text: 'x' }],
    updated: 1,
    ...extra,
  });
  const input = () => ({
    sessions: [withPlace(summary(), { currentTime: 600, duration: 1200 }, () => ({ site: 'youtube' as const, id: 'abc', url: 'https://www.youtube.com/watch?v=abc', title: 'Dark' })) as never],
    episodes: [],
    docs: [{ id: 'b1', kind: 'book', title: 'Momo', lang: 'de', created: 1, opened: 3000, chapters: [{ title: '', chars: 1000 }, { title: '', chars: 1000 }], toc: [], chars: 15_000 } as never],
    reading: [{ id: 'b1', position: { chapter: 1, block: 0, share: 0 }, readingMs: 30 * 60_000, readWords: 500 } as never],
    volumes: [{ id: 'v1', series: 'yotsuba', title: 'Yotsuba 1', number: 1, lang: 'ja', direction: 'rtl', pages: 200, bytes: 1, textPages: 200, created: 1, opened: 2000 } as never],
    mangaReading: [{ id: 'v1', page: 49, read: Array.from({ length: 50 }, (_, i) => i) } as never],
    indexes: [index('ep:youtube:abc', 'episode'), index('reader:b1', 'book'), index('manga:v1', 'manga')] as never[],
    cards: [{ id: 'c1', itemKey: 'laufen|verb', scenes: [{ source: { site: 'youtube', id: 'abc', url: '' } }] } as never],
    lookups: [],
    log: { ...emptyTimeLog(), sources: { 'manga:v1': 15 * 60_000 } },
    hidden: new Set(['manga:v1']),
    recordOf: () => recordLookup(records),
    getURL,
    mangaSeries: new Map([['yotsuba', 'Yotsuba&!']]),
  });

  it('lists a watched video, a book and a manga volume, each with the way back in', () => {
    const entries = buildCatalog(input());
    expect(entries.map((e) => e.id)).toEqual(['video:youtube:abc', 'reader:b1', 'manga:v1']);
    const [video, book, manga] = entries;
    expect(video).toMatchObject({ kind: 'video', progress: 0.5, atMs: 600_000, timeMs: 20 * 60_000, wordsMet: 12, wordsLearned: 1, cards: 1, open: 'https://www.youtube.com/watch?v=abc&t=599s', label: 'hard' });
    expect(book).toMatchObject({ kind: 'book', progress: 0.5, timeMs: 30 * 60_000, open: 'chrome-extension://x/reader.html?doc=b1', source: 'reader:b1' });
    expect(manga).toMatchObject({ kind: 'manga', seriesTitle: 'Yotsuba&!', progress: 0.25, pagesRead: 50, atPage: 50, timeMs: 15 * 60_000, open: 'chrome-extension://x/manga.html?v=v1&p=49', hidden: true });
  });

  it('counts the words of the lines up to where a video was left when its session counted none', () => {
    const base = input();
    const lines = { 'a|noun': [0], 'b|noun': [1], 'c|noun': [2], 'name|name': [0] };
    const units = [{ at: 0, text: 'a', startMs: 1000 }, { at: 1, text: 'b', startMs: 500_000 }, { at: 2, text: 'c', startMs: 900_000 }];
    const [video] = buildCatalog({
      ...base,
      sessions: base.sessions.map((s) => ({ ...(s as object), newCount: 0 })) as never[],
      indexes: [index('ep:youtube:abc', 'episode', { places: lines, units, auto: ['name|name'] }), ...base.indexes.slice(1)] as never[],
    });
    // Left at 10:00: lines at 0:01 and 8:20 were heard, the one at 15:00 not; the name is not counted.
    expect(video).toMatchObject({ id: 'video:youtube:abc', wordsMet: 2 });
  });

  it('finds entries by title, series or site, by kind, and keeps removed ones out unless asked', () => {
    const entries = buildCatalog(input());
    expect(filterEntries(entries, '', 'all', false).map((e) => e.id)).toEqual(['video:youtube:abc', 'reader:b1']);
    expect(filterEntries(entries, 'yotsuba', 'all', true).map((e) => e.id)).toEqual(['manga:v1']);
    expect(filterEntries(entries, 'youtube', 'all', false).map((e) => e.id)).toEqual(['video:youtube:abc']);
    expect(filterEntries(entries, '', 'book', false).map((e) => e.id)).toEqual(['reader:b1']);
  });
});

describe('the library page’s addresses', () => {
  it('reads and writes what is shown', () => {
    expect(parseRoute('#prime=sub%3A1')).toEqual({ tab: 'all', prime: 'sub:1' });
    expect(parseRoute('#words=video%3Ade%3Adark')).toEqual({ tab: 'words', series: 'video:de:dark' });
    expect(parseRoute('#search=lauf*')).toEqual({ tab: 'search', query: 'lauf*' });
    expect(parseRoute('#drills')).toEqual({ tab: 'drills' });
    expect(parseRoute('')).toEqual({ tab: 'all' });
    for (const r of [{ tab: 'words' as const, series: 'a=b' }, { tab: 'search' as const, query: 'x y' }, { tab: 'all' as const, prime: 'ep:1' }]) expect(parseRoute(routeHash(r))).toEqual(r);
  });
});

describe('the word panel’s lines (DICT-08, DICT-11)', () => {
  it('says how often and where the learner met the word', () => {
    const uses = {
      count: { total: 37, sources: 4, series: { id: 's', title: 'Dark', count: 12 } },
      examples: [{ source: 'ep:1', unit: 3, text: 'Wir laufen weg.', marks: [[4, 10]] as [number, number][], place: { kind: 'episode' as const, title: 'Dark S1E4', seriesTitle: 'Dark', episode: 4, atMs: 65_000 } }],
    };
    const body = wordUsesBody(uses, 'de');
    const text = body.map((n) => n.textContent).join(' | ');
    expect(text).toContain('Appears 37 times in your library · 12 times in Dark');
    expect(text).toContain('You heard this in episode 4 of Dark · 1:05');
    expect((body[1] as HTMLElement).querySelector('mark')?.textContent).toBe('laufen');
    expect((body[1] as HTMLElement).querySelector('.example')?.getAttribute('lang')).toBe('de');
    expect(wordUsesBody({ count: { total: 0, sources: 0 }, examples: [] }, 'de')).toEqual([]);
    expect(whereText({ place: { kind: 'manga', title: 'Yotsuba 1', seriesTitle: 'Yotsuba', page: 11 } })).toBe('You read this in Yotsuba 1, page 12');
  });
});

describe('backups and drills (DISC-13, DISC-14, LISTEN-03)', () => {
  beforeEach(() => {
    for (const k of Object.keys(stored)) delete stored[k];
    recorded.length = 0;
  });

  it('keeps the time log, goals and removed entries in the backup part', async () => {
    expect(await dumpLibrary()).toBeUndefined();
    stored.immersionLog = { days: {}, sources: {}, manual: [{ id: 'm1', lang: 'de', day: '2026-12-01', minutes: 30, kind: 'listen', added: 1 }] };
    stored.immersionGoals = [{ id: 'g1', kind: 'minutes', lang: 'de', perDay: 20, created: 1 }];
    stored.libraryHidden = ['manga:v1'];
    const dump = await dumpLibrary();
    for (const k of Object.keys(stored)) delete stored[k];
    expect(await restoreLibrary(dump)).toBe(2);
    expect(stored.libraryHidden).toEqual(['manga:v1']);
    expect((stored.immersionGoals as { perDay: number }[])[0]!.perDay).toBe(20);
  });

  it('records words caught by ear as heard and words missed as missed', async () => {
    await drillResult('de', ['a', 'b'], ['b', 'c']);
    expect(recorded).toEqual([
      { lang: 'de', keys: ['a'], type: 'heard' },
      { lang: 'de', keys: ['b', 'c'], type: 'listenMiss' },
    ]);
  });
});
