/**
 * W34, subtitles that just work: the track choice (ACQ-13), ranking search results on recorded result
 * shapes (ACQ-20), the files remembered per title and the next episode fetched in advance within the
 * sources' limits (ACQ-21), copies of one track (SUB-76) and the cleanup settings (SUB-72).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openSubtitles } from '../lib/sources/providers.ts';
import { DEFAULT_CLEANUP, normalizeCleanup } from '../lib/sources/cleanup-settings.ts';
import { rankResults, releaseGroup, scoreResult } from '../lib/sources/rank.ts';
import { chooseTrack, kindOf, type Candidate } from '../lib/sources/track-choice.ts';
import { cueFingerprint, keeper, normalizeAddress, sameAddress, sameLines } from '../lib/sources/track-merge.ts';
import type { SubtitleResult } from '../lib/sources/types.ts';
import { nextEpisode, titleIds } from '../lib/subtitle-memory/keys.ts';
import { mayPrefetch, prefetchNext, type PrefetchDeps } from '../lib/subtitle-memory/prefetch.ts';
import { countDownload, filesFor, forgetTitle, getTitle, listMemory, putFile, putTitle, quotaFor, resetSubtitleDb, type RememberedFile } from '../lib/subtitle-memory/store.ts';
import { withSiteLook } from '../lib/subtitle-memory/site-look.ts';

const track = (id: string, label: string, lang: string | undefined, origin: Candidate['origin'] = 'site', extra: Partial<Candidate> = {}): Candidate => ({ id, label, lang, origin, ...extra });

describe('choosing the track (ACQ-13)', () => {
  it('reads the kind from the adapter, or from the track’s name', () => {
    expect(kindOf({ label: 'YouTube: Deutsch (auto-generated)' })).toBe('auto');
    expect(kindOf({ label: 'YouTube: machine translation into English' })).toBe('translated');
    expect(kindOf({ label: 'Netflix: Deutsch (for the deaf)' })).toBe('cc');
    expect(kindOf({ label: 'Netflix: Deutsch (für Hörgeschädigte)' })).toBe('cc');
    expect(kindOf({ label: 'English [CC]' })).toBe('cc');
    expect(kindOf({ label: 'German SDH' })).toBe('cc');
    expect(kindOf({ label: 'Netflix: Deutsch (on-screen text only)' })).toBe('forced');
    expect(kindOf({ label: '中文（自动生成）' })).toBe('auto');
    expect(kindOf({ label: 'Deutsch' })).toBe('subtitles');
    expect(kindOf({ label: 'Anything', kind: 'cc' })).toBe('cc');
  });

  it('puts people’s subtitles before captions, translations and speech recognition', () => {
    const candidates = [
      track('asr', 'YouTube: Deutsch (auto-generated)', 'de'),
      track('mt', 'YouTube: machine translation into German', 'de'),
      track('cc', 'Deutsch [CC]', 'de'),
      track('human', 'Deutsch', 'de'),
      track('en', 'English', 'en'),
    ];
    expect(chooseTrack({ candidates, lang: 'de' })).toEqual({ id: 'human', reason: { why: 'best', kind: 'subtitles', lang: 'de', others: 3 } });
    expect(chooseTrack({ candidates: candidates.filter((c) => c.id !== 'human'), lang: 'de' })?.id).toBe('cc');
    expect(chooseTrack({ candidates: [candidates[0]!, candidates[1]!], lang: 'de' })).toEqual({ id: 'mt', reason: { why: 'fallback', kind: 'translated', lang: 'de', missing: 'subtitles' } });
    expect(chooseTrack({ candidates: [candidates[0]!], lang: 'de' })).toEqual({ id: 'asr', reason: { why: 'only', kind: 'auto', lang: 'de' } });
    expect(chooseTrack({ candidates, lang: 'ja' })).toBeUndefined();
  });

  it('lets the learner’s choice for this title win over everything, even another language', () => {
    const candidates = [track('human', 'Deutsch', 'de'), track('en', 'English', 'en')];
    expect(chooseTrack({ candidates, lang: 'de', rememberedId: 'en' })).toEqual({ id: 'en', reason: { why: 'remembered' } });
    // A remembered track that is gone, or broken, does not count.
    expect(chooseTrack({ candidates: [track('human', 'Deutsch', 'de'), track('en', 'English', 'en', 'site', { error: 'x' })], lang: 'de', rememberedId: 'en' })?.id).toBe('human');
  });

  it('prefers the site’s own list, then the adapter’s order; never a live track or an excluded or empty one', () => {
    const candidates = [track('net', 'Subtitle file', 'de', 'network'), track('site1', 'Deutsch', 'de'), track('site2', 'Deutsch (2)', 'de')];
    expect(chooseTrack({ candidates, lang: 'de' })?.id).toBe('site1');
    expect(chooseTrack({ candidates, lang: 'de', exclude: ['site1'] })?.id).toBe('site2');
    expect(chooseTrack({ candidates: [track('pic', 'Read from the picture', 'de', 'picture', { live: true })], lang: 'de' })).toBeUndefined();
    expect(chooseTrack({ candidates: [track('empty', 'Deutsch', 'de', 'site', { lines: 0 }), track('asr', 'x', 'de', 'site', { kind: 'auto' })], lang: 'de' })?.id).toBe('asr');
  });

  it('chooses Netflix and Bilibili tracks by the kinds their adapters give', () => {
    const netflix = [track('nf:forced', 'Netflix: Deutsch', 'de', 'site', { kind: 'forced' }), track('nf:cc', 'Netflix: Deutsch', 'de', 'site', { kind: 'cc' }), track('nf:sub', 'Netflix: Deutsch', 'de', 'site', { kind: 'subtitles' })];
    expect(chooseTrack({ candidates: netflix, lang: 'de' })?.id).toBe('nf:sub');
    const bilibili = [track('bili:ai-zh', 'Bilibili: 中文（自动生成）', 'zh', 'site', { kind: 'auto' }), track('bili:zh', 'Bilibili: 中文', 'zh', 'site', { kind: 'subtitles' })];
    expect(chooseTrack({ candidates: bilibili, lang: 'zh' })?.id).toBe('bili:zh');
  });
});

/** Shapes recorded from OpenSubtitles' and Gestdown's answers (ids and names changed). */
const RESULTS: SubtitleResult[] = [
  { provider: 'opensubtitles', id: '1', name: 'Dark.S01E01.GERMAN.1080p.BluRay.x264-DETAiLS', lang: 'de', hearingImpaired: false, downloads: 25000, fps: 25 },
  { provider: 'opensubtitles', id: '2', name: 'Dark.S01E01.GERMAN.1080p.WEB.H264-NTb', lang: 'de', hearingImpaired: false, downloads: 9000, fps: 23.976 },
  { provider: 'opensubtitles', id: '3', name: 'Dark.S01E01.German.WEBRip.x264-STRiFE', lang: 'de', hearingImpaired: true, downloads: 40000, fps: 23.976 },
  { provider: 'opensubtitles', id: '4', name: 'Dark.S01E01.MT', lang: 'de', downloads: 90000, machineTranslated: true },
  { provider: 'gestdown', id: '/subtitles/download/a', name: 'WEBRip.x264-STRiFE', lang: 'de', hearingImpaired: false, downloads: 142 },
];

describe('ranking search results (ACQ-20)', () => {
  it('finds the release group', () => {
    expect(releaseGroup('Dark.S01E01.GERMAN.1080p.WEB.H264-NTb.srt')).toBe('ntb');
    expect(releaseGroup('[SubsPlease] Sousou no Frieren - 01 (1080p).ass')).toBe('subsplease');
    expect(releaseGroup('Dark.S01E01.1080p')).toBeUndefined();
  });

  it('without anything known about the video: popular plain files first, machine translations last', () => {
    const ranked = rankResults(RESULTS);
    expect(ranked.at(-1)!.id).toBe('4');
    expect(ranked.at(-1)!.reasons).toContainEqual({ key: 'machine' });
    // The hearing-impaired file has the most downloads, but plain ones come first.
    expect(ranked[0]!.id).toBe('1');
    expect(ranked.findIndex((r) => r.id === '3')).toBeGreaterThan(ranked.findIndex((r) => r.id === '2'));
  });

  it('matches the video’s release: group, kind of release, cut and frame rate', () => {
    const ranked = rankResults(RESULTS, { release: 'Dark.S01E01.GERMAN.1080p.WEB.H264-NTb.mkv', fps: 23.976 });
    expect(ranked[0]!.id).toBe('2');
    expect(ranked[0]!.reasons).toEqual(expect.arrayContaining([{ key: 'group', group: 'ntb' }, { key: 'source', source: 'web', good: true }, { key: 'fps', good: true, fps: 23.976 }]));
    const bluray = ranked.find((r) => r.id === '1')!;
    expect(bluray.reasons).toEqual(expect.arrayContaining([{ key: 'source', source: 'bluray', good: false }, { key: 'fps', good: false, fps: 25 }]));
    const cut = scoreResult({ provider: 'x', id: 'c', name: 'Film.2019.Extended.Cut.BluRay-GRP', lang: 'de' }, { release: 'Film.2019.BluRay-GRP' });
    expect(cut.reasons).toContainEqual({ key: 'cut', cut: 'extended', good: false });
  });

  it('weighs the file’s length against the video’s once it is known, and the source used before', () => {
    const video = 45 * 60_000;
    const fits = scoreResult({ ...RESULTS[1]!, durationMs: video - 90_000 }, { durationMs: video });
    const short = scoreResult({ ...RESULTS[1]!, durationMs: video - 12 * 60_000 }, { durationMs: video });
    expect(fits.reasons).toContainEqual({ key: 'duration', good: true, minutes: 2 });
    expect(short.reasons).toContainEqual({ key: 'duration', good: false, minutes: 12 });
    expect(fits.score).toBeGreaterThan(short.score);
    const ranked = rankResults(RESULTS.filter((r) => !r.machineTranslated), { provider: 'gestdown', release: 'WEBRip.x264-STRiFE' });
    expect(ranked[0]!.provider).toBe('gestdown');
    expect(ranked[0]!.reasons).toContainEqual({ key: 'usedBefore' });
  });

  it('OpenSubtitles results carry the frame rate, machine translation and trust, and downloads say what is left', async () => {
    const json = (body: unknown) => new Response(JSON.stringify(body));
    const fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/subtitles?')) return json({ data: [{ id: '1', attributes: { language: 'de', release: 'Dark.S01E01.WEB', download_count: 900, hearing_impaired: false, fps: 23.976, ai_translated: false, machine_translated: true, from_trusted: true, files: [{ file_id: 77, file_name: 'x.srt' }] } }] });
      if (url.endsWith('/download')) return json({ link: 'https://www.opensubtitles.com/download/abc/x.srt', file_name: 'x.srt', remaining: 3 });
      return new Response('WEBVTT\n');
    }) as typeof globalThis.fetch;
    const [result] = await openSubtitles.search({ title: 'Dark', season: 1, episode: 1, lang: 'de' }, { fetch, key: 'K' });
    expect(result).toMatchObject({ fps: 23.976, machineTranslated: true, trusted: true });
    expect((await openSubtitles.download(result!, { fetch, key: 'K' })).remaining).toBe(3);
  });
});

describe('copies of one track (SUB-76)', () => {
  it('knows one address in other clothes', () => {
    expect(normalizeAddress('https://CDN.example.com/subs/de.vtt?_=123&lang=de#x')).toBe('https://cdn.example.com/subs/de.vtt?lang=de');
    expect(sameAddress('https://a.example/de.vtt?token=1', 'https://a.example/de.vtt?token=2')).toBe(true);
    expect(sameAddress('https://a.example/de.vtt', 'https://a.example/en.vtt')).toBe(false);
    expect(sameAddress(undefined, 'https://a.example/de.vtt')).toBe(false);
  });

  it('knows the same lines, but not a translation that shares the timing', () => {
    const de = [{ startMs: 1000, endMs: 2000, text: '<i>Hallo</i>' }, { startMs: 3000, endMs: 4000, text: 'Wie geht’s?' }];
    const deAgain = [{ startMs: 1000, endMs: 2000, text: 'Hallo' }, { startMs: 3000, endMs: 4000, text: 'Wie geht’s?' }];
    const en = [{ startMs: 1000, endMs: 2000, text: 'Hello' }, { startMs: 3000, endMs: 4000, text: 'How are you?' }];
    expect(sameLines({ lang: 'de', cues: de }, { cues: deAgain })).toBe(true);
    expect(sameLines({ cues: de }, { cues: en })).toBe(false);
    expect(sameLines({ lang: 'de', cues: de }, { lang: 'en', cues: deAgain })).toBe(false);
    expect(cueFingerprint([])).toBe('');
  });

  it('keeps the entry from the better route', () => {
    expect(keeper({ origin: 'network' as const, n: 1 }, { origin: 'page' as const, n: 2 }).n).toBe(2);
    expect(keeper({ origin: 'site' as const, n: 1 }, { origin: 'network' as const, n: 2 }).n).toBe(1);
  });
});

describe('cleanup settings (SUB-72) and the look per site (SUB-68)', () => {
  it('hides notes in the subtitles and keeps them in the translation by default', () => {
    expect(normalizeCleanup(undefined)).toEqual(DEFAULT_CLEANUP);
    expect(DEFAULT_CLEANUP.subtitles.hearingImpaired).toBe(true);
    expect(DEFAULT_CLEANUP.translation.hearingImpaired).toBe(false);
    expect(normalizeCleanup({ translation: { music: true } }).translation).toEqual({ ...DEFAULT_CLEANUP.translation, music: true }); // W53: tidying options too
  });

  it('lays a site’s own look over the look for every site', () => {
    expect(withSiteLook({ scale: 1, bottom: 8, background: 0.5 } as never, { scale: 1.4 }).scale).toBe(1.4);
    expect(withSiteLook({ scale: 1, bottom: 8, background: 0.5 } as never, undefined).bottom).toBe(8);
  });
});

describe('remembered per title and episode (ACQ-21)', () => {
  beforeEach(async () => {
    resetSubtitleDb();
    await new Promise<void>((resolve) => {
      const r = indexedDB.deleteDatabase('mitaii-subtitles');
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
  });

  it('keys an episode by site, series, season and episode; a film by its page', () => {
    const ids = titleIds('web:www.aniworld.to/anime/stream/frieren/staffel-1/episode-3', 'www.aniworld.to', { title: 'Frieren', season: 1, episode: 3 });
    expect(ids).toEqual({ site: 'aniworld.to', titleId: 'aniworld.to|frieren', episodeId: 'aniworld.to|frieren|1|3', series: 'frieren', season: 1, episode: 3 });
    expect(nextEpisode(ids)?.episodeId).toBe('aniworld.to|frieren|1|4');
    const film = titleIds('youtube:abc', 'www.youtube.com', { title: 'Das Leben der Anderen', year: 2006 });
    expect(film.episodeId).toBe('youtube.com|youtube:abc');
    expect(nextEpisode(film)).toBeUndefined();
    expect(titleIds('local:Dark.S01E02.mkv', 'abcdef', undefined).site).toBe('local');
  });

  const file = (episodeId: string, extra: Partial<RememberedFile> = {}): RememberedFile => ({ id: `${episodeId}|subtitles`, episodeId, titleId: 'site|dark', role: 'subtitles', label: 'x.srt', origin: 'online', cues: [{ startMs: 0, endMs: 1000, text: 'Hallo' }], savedAt: 1, usedAt: 1, ...extra });

  it('keeps files per episode, drops the ones used longest ago, and forgets a title', async () => {
    await putFile(file('site|dark|1|1', { usedAt: 5 }));
    await putFile(file('site|dark|1|2', { usedAt: 1 }));
    await putFile(file('site|dark|1|3', { usedAt: 9 }), 2);
    expect((await filesFor('site|dark|1|1')).map((f) => f.label)).toEqual(['x.srt']);
    expect(await filesFor('site|dark|1|2')).toEqual([]);
    const listed = await listMemory();
    expect(listed.files.map((f) => f.episodeId).sort()).toEqual(['site|dark|1|1', 'site|dark|1|3']);
    expect('cues' in listed.files[0]!).toBe(false);
    expect(await forgetTitle('site|dark')).toBe(2);
    expect((await listMemory()).files).toEqual([]);
  });

  it('stays within each source’s daily limit, keeping two downloads for the learner', async () => {
    expect(mayPrefetch('opensubtitles', { used: 0 })).toBe(true);
    expect(mayPrefetch('opensubtitles', { used: 2 })).toBe(true);
    expect(mayPrefetch('opensubtitles', { used: 3 })).toBe(false);
    expect(mayPrefetch('opensubtitles', { used: 0, remaining: 2 })).toBe(false);
    expect(mayPrefetch('gestdown', { used: 400 })).toBe(true);
    const day = Date.UTC(2026, 11, 15, 10);
    await countDownload('opensubtitles', undefined, day);
    expect((await quotaFor('opensubtitles', day)).used).toBe(1);
    // A new day starts from nothing.
    expect((await quotaFor('opensubtitles', day + 86_400_000)).used).toBe(0);
  });

  const ids = titleIds('web:example.org/dark/s1e1', 'example.org', { title: 'Dark', season: 1, episode: 1 });
  const deps = (results: SubtitleResult[], calls: { searched: unknown[]; downloaded: string[] }): PrefetchDeps => ({
    search: async (q) => {
      calls.searched.push(q);
      return { results, errors: [], skipped: [] };
    },
    download: async (r) => {
      calls.downloaded.push(r.id);
      return { cues: [{ startMs: 0, endMs: 900, text: 'Folge zwei' }], name: `${r.name}.srt`, format: 'srt', remaining: 3 };
    },
    now: () => Date.UTC(2026, 11, 15, 12),
  });

  it('fetches the next episode from the source used for this title only, matching the release', async () => {
    await putTitle({ titleId: ids.titleId, site: ids.site, sources: { subtitles: { provider: 'gestdown', lang: 'de', release: 'WEBRip.x264-STRiFE', query: { title: 'Dark', season: 1 } } }, updated: 1 });
    const calls = { searched: [] as unknown[], downloaded: [] as string[] };
    const results: SubtitleResult[] = [
      { provider: 'opensubtitles', id: 'os', name: 'Dark.S01E02.WEB', lang: 'de', downloads: 99999 },
      { provider: 'gestdown', id: 'g2', name: 'WEBRip.x264-STRiFE', lang: 'de' },
    ];
    const outcome = await prefetchNext(ids, 'subtitles', deps(results, calls));
    expect(outcome).toMatchObject({ outcome: 'saved', episode: 2, name: 'WEBRip.x264-STRiFE' });
    expect(calls.searched[0]).toMatchObject({ title: 'Dark', season: 1, episode: 2, lang: 'de', rank: { release: 'WEBRip.x264-STRiFE', provider: 'gestdown' } });
    expect(calls.downloaded).toEqual(['g2']);
    const [saved] = await filesFor(nextEpisode(ids)!.episodeId);
    expect(saved).toMatchObject({ prefetched: true, provider: 'gestdown', episode: 2, label: 'WEBRip.x264-STRiFE' });
    expect((await getTitle(ids.titleId))?.prefetch?.subtitles).toMatchObject({ outcome: 'saved', episode: 2 });
    // Already there: nothing is downloaded again.
    expect(await prefetchNext(ids, 'subtitles', deps(results, calls))).toMatchObject({ outcome: 'had' });
    expect(calls.downloaded).toEqual(['g2']);
  });

  it('does not fetch when the limit is near, the source is not allowed, or only machine translations exist', async () => {
    await putTitle({ titleId: ids.titleId, site: ids.site, sources: { subtitles: { provider: 'opensubtitles', lang: 'de', query: { title: 'Dark', season: 1 } } }, updated: 1 });
    const calls = { searched: [] as unknown[], downloaded: [] as string[] };
    const now = Date.UTC(2026, 11, 15, 12);
    for (let i = 0; i < 3; i++) await countDownload('opensubtitles', undefined, now);
    expect(await prefetchNext(ids, 'subtitles', deps([], calls))).toMatchObject({ outcome: 'limit' });
    expect(calls.searched).toEqual([]);
    resetSubtitleDb();
    await new Promise<void>((resolve) => {
      const r = indexedDB.deleteDatabase('mitaii-subtitles');
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
    await putTitle({ titleId: ids.titleId, site: ids.site, sources: { subtitles: { provider: 'opensubtitles', lang: 'de', query: { title: 'Dark', season: 1 } } }, updated: 1 });
    expect(await prefetchNext(ids, 'subtitles', deps([{ provider: 'opensubtitles', id: 'mt', name: 'MT', lang: 'de', machineTranslated: true }], calls))).toMatchObject({ outcome: 'none' });
    const blocked: PrefetchDeps = { ...deps([], calls), search: async () => ({ results: [], errors: [], skipped: [{ provider: 'opensubtitles', reason: 'permission' }] }) };
    expect(await prefetchNext(ids, 'subtitles', blocked)).toMatchObject({ outcome: 'notAllowed' });
    expect(calls.downloaded).toEqual([]);
    // A title with no online source (a file from disk) is never fetched for.
    expect(await prefetchNext(titleIds('local:x.mkv', 'h', { title: 'X', episode: 1 }), 'subtitles', deps([], calls))).toBeUndefined();
  });
});

describe('ranking by title (lead, after the live run)', async () => {
  const { titleMatches, rankResults } = await import('../lib/sources/rank.ts');
  it('tells the searched title from a longer one that starts with it', () => {
    expect(titleMatches('dark-1-x-1-WEBRip.x264-STRiFE-49088-www.My-Subs.Com', 'Dark')).toBe(true);
    expect(titleMatches('Dark.S01E01.Geheimnisse.German.NetflixHD.x264-TVS', 'Dark')).toBe(true);
    expect(titleMatches('Dark.Desire.2020.S01E01.Its.just.sex.720p.NF.WEB-DL', 'Dark')).toBe(false);
    expect(titleMatches('Sousou no Frieren - 01 (AT-X 1280x720 x264 AAC).srt', 'Sousou no Frieren')).toBe(true);
    expect(titleMatches('The.Office.US.S02E01.720p', 'The Office US')).toBe(true);
    expect(titleMatches('[KitaujiSub] Sousou no Frieren - 01-04', '葬送のフリーレン')).toBeUndefined();
  });
  it('puts another show last even when it is popular', () => {
    const ranked = rankResults(
      [
        { provider: 'opensubtitles', id: '1', name: 'Dark.Desire.2020.S01E01.720p.NF.WEB-DL', lang: 'de', downloads: 90_000 },
        { provider: 'opensubtitles', id: '2', name: 'Dark.S01E01.German.WEBRip-STRiFE', lang: 'de', downloads: 20_000 },
      ] as never,
      { title: 'Dark' },
    );
    expect(ranked.map((r) => r.id)).toEqual(['2', '1']);
  });
});
