/** W73: what next (DISC-06), the learner's list and its backup, Jiten's word counts (DISC-07), articles at the learner's level (DISC-17), the value of words met again (MINE-27). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeRecord } from '@mitaii/engine/view';
import type { LibraryEntry } from '../lib/library/catalog.ts';
import type { SourceIndex } from '../lib/library/corpus.ts';

const stored: Record<string, unknown> = {};
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async (keys: string | string[]) => Object.fromEntries([keys].flat().filter((k) => k in stored).map((k) => [k, structuredClone(stored[k])])), set: async (v: Record<string, unknown>) => void Object.assign(stored, structuredClone(v)) } },
    runtime: { getURL: (p: string) => p },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));

const { fitOf, rankNext } = await import('../lib/library/next.ts');
const { cleanPlan, loadPlans, pageKey, planParts, putPlan, removePlan } = await import('../lib/library/plans.ts');
const { buildCatalog, recordLookup } = await import('../lib/library/catalog.ts');
const { dumpLibrary, restoreLibrary } = await import('../lib/library/backup.ts');
const { indexOfWords } = await import('../lib/library/corpus.ts');
const { coverageOf } = await import('../lib/library/words.ts');
const { jitenWords, plainWord, searchJiten } = await import('../lib/library/jiten.ts');
const { plannedCounts, plannedSources } = await import('../lib/library/planned.ts');
const { pickArticles, topicsOf } = await import('../lib/library/topics.ts');
const { suggestWords } = await import('../lib/mining/value.ts');

const DAY = 86_400_000;
const NOW = 1000 * DAY;
beforeEach(() => {
  for (const k of Object.keys(stored)) delete stored[k];
});

const entry = (over: Partial<LibraryEntry> & { id: string }): LibraryEntry => ({ kind: 'book', lang: 'de', title: over.id, series: over.id, seriesTitle: over.series ?? over.id, timeMs: 0, wordsLearned: 0, cards: 0, lastAt: NOW, ...over });
const share = (known: number) => ({ coverage: { total: 100, known: known * 100 }, label: 'stretch' as const });

describe('the order of what comes next', () => {
  it('likes 95 to 98 % best and falls off on both sides', () => {
    expect(fitOf(0.96)).toBe(1);
    expect(fitOf(1)).toBeCloseTo(0.85);
    expect(fitOf(0.9)).toBeCloseTo(0.8);
    expect(fitOf(0.7)).toBeLessThan(fitOf(0.85));
    expect(fitOf(0.2)).toBe(0.1);
  });
  it('ranks by the share known, and puts titles it knows nothing about last, without a number', () => {
    const picks = rankNext([entry({ id: 'hard', ...share(0.6) }), entry({ id: 'blank', planned: 'p' }), entry({ id: 'good', ...share(0.96) }), entry({ id: 'fine', ...share(0.91) })], NOW);
    expect(picks.map((p) => p.entry.id)).toEqual(['good', 'fine', 'hard', 'blank']);
    expect(picks.at(-1)).not.toHaveProperty('known');
    expect(picks.at(-1)).not.toHaveProperty('basis');
  });
  it('favours what is started, a series followed and an author read before, less as time goes by', () => {
    const list = (ago: number) => [
      entry({ id: 'new', ...share(0.96) }),
      entry({ id: 'v1', kind: 'manga', series: 'm', volume: 1, progress: 1, timeMs: 1, lastAt: NOW - ago }),
      entry({ id: 'v3', kind: 'manga', series: 'm', volume: 3, ...share(0.96) }),
      entry({ id: 'v2', kind: 'manga', series: 'm', volume: 2, ...share(0.93) }),
      entry({ id: 'half', progress: 0.4, author: 'Ende', ...share(0.92), lastAt: NOW - ago }),
      entry({ id: 'momo', author: 'Ende', ...share(0.95) }),
    ];
    const recent = rankNext(list(0), NOW);
    expect(recent.map((p) => p.entry.id).indexOf('half')).toBeLessThan(recent.map((p) => p.entry.id).indexOf('new'));
    // The next volume, not the one after it, and not the finished one.
    expect(recent.map((p) => p.entry.id).filter((id) => id.startsWith('v'))).toEqual(['v2']);
    expect(recent.find((p) => p.entry.id === 'v2')!.reasons).toEqual(['series']);
    expect(recent.find((p) => p.entry.id === 'momo')!.reasons).toEqual(['author']);
    // Left four months ago: not suggested any more.
    expect(rankNext(list(130 * DAY), NOW).map((p) => p.entry.id)).not.toContain('half');
  });
  it('leaves out a video opened for a moment, removed titles and finished ones', () => {
    expect(rankNext([entry({ id: 'a', kind: 'video', progress: 0.01, ...share(0.96) }), entry({ id: 'b', hidden: true, ...share(0.96) }), entry({ id: 'c', progress: 1, ...share(0.96) })], NOW)).toEqual([]);
  });
});

describe('the learner’s list', () => {
  it('keeps a page once, however it was linked', async () => {
    expect(pageKey('https://www.youtube.com/watch?v=abc&t=12s')).toBe(pageKey('https://youtu.be/abc?si=x'));
    expect(pageKey('https://example.org/a/?utm_source=x&b=1')).toBe(pageKey('http://www.example.org/a?b=1'));
    const first = await putPlan({ lang: 'de-DE', title: ' Dark  S1E5 ', url: 'https://youtu.be/abc' });
    const again = await putPlan({ lang: 'de', title: 'Dark S1E5', url: 'https://www.youtube.com/watch?v=abc', words: 'lines' });
    expect(again!.id).toBe(first!.id);
    expect(await loadPlans()).toMatchObject([{ lang: 'de', title: 'Dark S1E5', words: 'lines' }]);
    expect(planParts({ title: 'Dark S1E5' })).toEqual({ seriesTitle: 'Dark', season: 1, episode: 5 });
    expect(planParts({ title: 'Der Tatortreiniger' }).seriesTitle).toBe('Der Tatortreiniger');
    await removePlan(first!.id);
    expect(await loadPlans()).toEqual([]);
  });
  it('refuses what is no title and drops a link that is no web address', () => {
    expect(cleanPlan({ lang: 'de', title: '  ' })).toBeUndefined();
    expect(cleanPlan({ lang: 'de', title: 'x', url: 'javascript:alert(1)' })).not.toHaveProperty('url');
  });
  it('is in backups, its words marked as not known again', async () => {
    await putPlan({ lang: 'ja', title: 'よつばと！', words: 'jiten', jiten: { id: 7, title: 'よつばと！' }, version: 3 });
    const saved = JSON.parse(JSON.stringify(await dumpLibrary()));
    delete stored.watchList;
    expect(await restoreLibrary(saved)).toBe(1);
    const [plan] = await loadPlans();
    expect(plan).toMatchObject({ title: 'よつばと！', jiten: { id: 7 } });
    expect(plan).not.toHaveProperty('words');
    // A backup from before there was a list leaves it alone.
    await restoreLibrary({ log: null, goals: [], hidden: [] });
    expect(await loadPlans()).toHaveLength(1);
  });
});

const words = Array.from({ length: 10 }, (_, i) => `w${i}`);
const index = (id: string, over: Partial<SourceIndex> = {}): SourceIndex => ({ id, kind: 'episode', lang: 'de', title: id, series: 'video:de:dark', seriesTitle: 'Dark', at: NOW, fingerprint: 'f', version: 1, tokens: 100, counts: Object.fromEntries(words.map((w) => [w, 10])), places: {}, auto: [], heads: {}, units: [], updated: 1, ...over });
const known = (n: number) => words.slice(0, n).map((key) => ({ key, state: 'known' }) as KnowledgeRecord);
const session = (video: string, progress: number) => ({ id: video, lang: 'de', title: video, host: 'v.example', startedAt: NOW - DAY, endedAt: NOW - DAY + 1000, watchedMs: 1000, lines: 30, newWords: [], newCount: 0, nowKnown: [], mined: [], hardLines: [], place: { site: 'web' as const, id: video, url: `https://v.example/${video}`, title: video, atMs: progress * 1000, durationMs: 1000 } });
const catalog = (input: { sessions?: unknown[]; indexes?: SourceIndex[]; plans?: unknown[]; known?: number }) =>
  buildCatalog({ sessions: (input.sessions ?? []) as never, episodes: [], docs: [], reading: [], volumes: [], mangaReading: [], indexes: input.indexes ?? [], cards: [], lookups: [], log: { days: {}, sources: {}, manual: [] } as never, hidden: new Set(), recordOf: () => recordLookup(known(input.known ?? 9)), getURL: (p) => p, mangaSeries: new Map(), plans: (input.plans ?? []) as never });

describe('the list in the library', () => {
  it('expects of a saved episode what the watched ones of its series were, and says from how many', () => {
    const entries = catalog({ sessions: [session('e4', 1)], indexes: [index('ep:web:e4', { episode: 4, season: 1 })], plans: [{ id: 'p', lang: 'de', title: 'Dark S1E9', kind: 'video', added: NOW }, { id: 'q', lang: 'de', title: 'Unbekannt', kind: 'video', added: NOW }] });
    expect(entries.find((e) => e.id === 'plan:p')).toMatchObject({ basis: 'series', basisCount: 1, coverage: { total: 100, known: 90 } });
    expect(entries.find((e) => e.id === 'plan:q')).not.toHaveProperty('coverage');
  });
  it('uses the title’s own words when they are known', () => {
    const [e] = catalog({ indexes: [index('plan:p', { kind: 'subtitles', upcoming: true, series: 'video:de:film' })], plans: [{ id: 'p', lang: 'de', title: 'Film', kind: 'video', added: NOW, words: 'lines', url: 'https://www.v.example/film' }] });
    expect(e).toMatchObject({ id: 'plan:p', source: 'plan:p', toReady: 1, open: 'https://www.v.example/film', site: 'v.example' });
    expect(e).not.toHaveProperty('basis');
  });
  it('does not list a saved page twice once it was watched', () => {
    const entries = catalog({ sessions: [session('film', 0.5)], plans: [{ id: 'p', lang: 'de', title: 'Film', kind: 'video', added: NOW, url: 'https://v.example/film' }] });
    expect(entries.map((e) => [e.id, e.planned])).toEqual([['video:web:film', 'p']]);
  });
  it('offers the episode after the newest one watched, only when nothing in the library is it', () => {
    const indexes = [index('ep:web:e3', { episode: 3, season: 1 }), index('ep:web:e4', { episode: 4, season: 1 })];
    const sessions = [session('e4', 1), session('e3', 1)];
    const pick = rankNext(catalog({ sessions, indexes }), NOW);
    expect(pick).toHaveLength(1);
    expect(pick[0]).toMatchObject({ kind: 'nextEpisode', basis: 'series', episodes: 2, known: 0.9, entry: { nextEpisode: { episode: 5 } } });
    const fetched = index('sub:x', { kind: 'subtitles', upcoming: true, episode: 5, season: 1 });
    expect(rankNext(catalog({ sessions, indexes: [...indexes, fetched] }), NOW).map((p) => [p.entry.id, p.kind])).toEqual([['upcoming:x', 'start']]);
  });
});

describe('word counts from Jiten', () => {
  const reply = (value: unknown, status = 200) => ({ ok: status < 400, status, json: async () => value }) as Response;
  const word = (text: string, occurrences: number) => ({ mainReading: { text }, occurrences });
  it('finds titles and reads the pages of a word list, saying what is left out', async () => {
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      if (url.includes('get-media-decks')) return reply({ data: [{ deckId: 7, originalTitle: 'よつばと！', englishTitle: 'Yotsuba&!', mediaType: 9, wordCount: 1000 }, { deckId: 'x' }] });
      const page = Number(new URL(url).searchParams.get('offset')) / 200;
      return reply({ totalItems: 250, data: { deck: { wordCount: 1000 }, words: page === 0 ? Array.from({ length: 200 }, () => word('来[く]る', 4)) : [word('猫[ねこ]', 1)] } });
    }) as unknown as typeof fetch;
    const [title] = await searchJiten('よつばと', fetcher);
    expect(title).toEqual({ id: 7, title: 'よつばと！', english: 'Yotsuba&!', kind: 'manga', words: 1000 });
    const got = await jitenWords(title!, fetcher);
    expect(got.words).toHaveLength(201);
    expect(got.words.at(-1)).toEqual({ text: '猫', count: 1 });
    expect(got.rest).toBe(1000 - 801);
    expect(asked).toHaveLength(3);
    expect(plainWord('食[た]べ物[もの]')).toBe('食べ物');
  });
  it('says why it did not work', async () => {
    await expect(searchJiten('x', (async () => reply({}, 429)) as never)).rejects.toMatchObject({ problem: 'busy' });
    await expect(searchJiten('x', (async () => Promise.reject(new TypeError())) as never)).rejects.toMatchObject({ problem: 'access' });
    await expect(jitenWords({ id: 1, words: 0 }, (async () => reply({ data: null })) as never)).rejects.toMatchObject({ problem: 'empty' });
  });
  it('counts the words, and takes the rare rest as known as often as the rarest ones listed', async () => {
    const analyze = async (_l: string, lines: string[]) => ({ tokens: lines.map((text) => [{ text, isWord: true, itemKey: text, start: 0, end: 1 }]) as never });
    const made = await indexOfWords({ id: 'plan:p', kind: 'subtitles', lang: 'ja', title: 't', series: 's', seriesTitle: 't', at: 0, fingerprint: '' }, [{ text: 'a', count: 80 }, { text: 'b', count: 10 }, { text: 'c', count: 10 }], 100, analyze);
    expect(made).toMatchObject({ tokens: 100, counts: { a: 80, b: 10, c: 10 }, rest: 100, units: [] });
    const counts = new Map(Object.entries(made.counts));
    const know = (...keys: string[]) => (k: string) => (keys.includes(k) ? { state: 'known' as const } : undefined);
    expect(coverageOf(counts, new Set(), know('a'), 100)).toEqual({ total: 200, known: 80 });
    expect(coverageOf(counts, new Set(), know('a', 'b'), 100)).toEqual({ total: 200, known: 190 });
  });
});

describe('words in what is planned (MINE-27)', () => {
  it('counts lists, fetched episodes and unfinished books, one title at most ten times', () => {
    const sources = [index('ep:web:a', { episode: 1 }), index('sub:old', { kind: 'subtitles', upcoming: true, episode: 1 }), index('plan:p', { kind: 'subtitles', upcoming: true, counts: { Hund: 3 } }), index('reader:done', { kind: 'book' }), index('reader:open', { kind: 'book', counts: { Hund: 500, toString: 2 } })];
    const ahead = plannedSources(sources, new Set(['reader:done']));
    expect(ahead.map((i) => i.id)).toEqual(['plan:p', 'reader:open']);
    expect(plannedCounts(ahead, ['Hund', 'Katze', 'constructor'])).toEqual({ Hund: 13 });
  });
  it('raises a word’s value and keeps a rare one that comes up again', () => {
    const token = (text: string) => ({ text, lemma: text, isWord: true, itemKey: text, start: 0, end: text.length }) as never;
    const input = { lang: 'de', tokens: [[token('Hund')], [token('Katze')]], states: {}, facts: { Hund: { rank: 30_000 }, Katze: { rank: 30_000 } } };
    const plain = suggestWords(input);
    expect(plain.every((s) => s.skip)).toBe(true);
    const [first, second] = suggestWords({ ...input, plannedCounts: { Katze: 8 } });
    expect(first).toMatchObject({ key: 'Katze', skip: false, plannedCount: 8 });
    expect(first!.score).toBeGreaterThan(second!.score);
  });
});

describe('articles from the feeds (DISC-17)', () => {
  it('finds the words that set the learner’s texts apart', () => {
    const text = (counts: Record<string, number>) => ({ counts, auto: [], tokens: 300 });
    const topics = topicsOf([text({ der: 40, Rakete: 9 }), text({ der: 50, Garten: 3 }), text({ der: 45, Garten: 1 })]);
    expect(topics.Rakete).toBe(1);
    expect(topics.der).toBeUndefined();
    expect(topicsOf([text({ Rakete: 9 })])).toEqual({});
  });
  it('offers what the learner would understand, their subjects first, nothing old or hard', () => {
    const a = (id: string, k: number | undefined, keys: string[] = [], at = NOW) => ({ id, known: k, keys, at });
    const picks = pickArticles([a('hard', 0.7), a('old', 0.96, [], NOW - 40 * DAY), a('unsure', undefined), a('plain', 0.96), a('rocket', 0.95, ['Rakete'])], { Rakete: 1 }, NOW);
    expect(picks.map((p) => p.id)).toEqual(['rocket', 'plain']);
  });
});
