import { afterEach, describe, expect, it, vi } from 'vitest';
import { identify, pickIds, seasonOf, type Entity } from '../lib/sources/identify.ts';
import { jimaku, openSubtitles, subdl } from '../lib/sources/providers.ts';
import { guessFromRelease, guessFromText, looksLikeRelease } from '../lib/title-guess.ts';

describe('release names (ACQ-27)', () => {
  // Each also read by guessit-js 5.5.1 on 2026-12-22; "≠" marks the ones it reads differently.
  it.each([
    ['Dark.S02E05.German.1080p.WEB.x264', { title: 'Dark', season: 2, episode: 5 }],
    ['[SubsPlease] Sousou no Frieren - 07 (1080p) [ABCD1234]', { title: 'Sousou no Frieren', season: 1, episode: 7 }],
    ['[Erai-raws] Jujutsu Kaisen 2nd Season - 15 [1080p][Multiple Subtitle]', { title: 'Jujutsu Kaisen', season: 2, episode: 15 }],
    ['Das.Leben.der.Anderen.2006.German.BDRip.x264', { title: 'Das Leben der Anderen', year: 2006 }],
    ['Blade.Runner.2049.2017.1080p.BluRay', { title: 'Blade Runner 2049', year: 2017 }],
    ['1917.2019.German.DL.1080p', { title: '1917', year: 2019 }],
    ['2001 A Space Odyssey (1968)', { title: '2001 A Space Odyssey', year: 1968 }],
    ['Babylon.Berlin.S03E01E02.GERMAN.720p.HDTV', { title: 'Babylon Berlin', season: 3, episode: 1 }], // ≠ both episodes
    ['漫长的季节.The.Long.Season.2023.S01E03.2160p.WEB-DL', { title: '漫长的季节 The Long Season', season: 1, episode: 3, year: 2023 }], // ≠ drops the Chinese name
    ['漫长的季节 第03集', { title: '漫长的季节', season: 1, episode: 3 }],
    ['[Nekomoe kissaten][Bocchi the Rock!][08][1080p][JPSC]', { title: 'Bocchi the Rock!', season: 1, episode: 8 }], // ≠ takes the group for the title
    ['葬送のフリーレン 第5話「死者の幻影」', { title: '葬送のフリーレン', season: 1, episode: 5 }],
    ['Tatort - S2023E12 - Borowski', { title: 'Tatort', season: 2023, episode: 12 }],
    ['Deutschland 83 - 1x02 - Brave Guy', { title: 'Deutschland 83', season: 1, episode: 2 }],
    ['Mob Psycho 100 - 09', { title: 'Mob Psycho 100', season: 1, episode: 9 }],
    ['24.S01E01', { title: '24', season: 1, episode: 1 }],
    ['[HorribleSubs] One Piece - 1023 [720p]', { title: 'One Piece', season: 1, episode: 1023 }],
    ['Der.Untergang.EXTENDED.2004.German.DTS.1080p.BluRay.x264-iNFO', { title: 'Der Untergang', year: 2004 }],
    ['The.English.Patient.1996.1080p.BluRay', { title: 'The English Patient', year: 1996 }],
    ['Terrace House Tokyo 2019-2020 - Part 1 E03', { title: 'Terrace House Tokyo', season: 1, episode: 3, year: 2019 }],
    ['holiday', { title: 'holiday' }],
  ])('%s', (name, want) => expect(guessFromRelease(name)).toEqual(want));

  it('reads a page title that is a file name, and leaves other titles to the rules for pages', () => {
    expect(guessFromText('Dark.S01E03.1080p.WEB.x264-GRP - Plex')).toEqual({ title: 'Dark', season: 1, episode: 3 });
    for (const title of ['Dark - Season 1 Episode 3 - Netflix', 'Dr. House | Staffel 2, Folge 3', 'Das Web.', 'Charlotte’s Web - Trailer']) expect(looksLikeRelease(title), title).toBe(false);
  });
});

const time = (year: number) => ({ mainsnak: { datavalue: { value: { time: `+${year}-01-01T00:00:00Z` } } } });
const id = (value: string) => ({ mainsnak: { datavalue: { value } } });
/** An entity as `wbgetentities` gives it (shape recorded on 2026-12-22), with what is read from it. */
const entity = (labels: Record<string, string>, claims: Record<string, unknown[]>): Entity => ({ labels: Object.fromEntries(Object.entries(labels).map(([k, value]) => [k, { value }])), claims: claims as Entity['claims'] });
const DARK = entity({ en: 'Dark', ja: 'ダーク' }, { P345: [id('tt5753856')], P4983: [id('70523')], P580: [time(2017)] });
const AFRAID = entity({ en: 'Are You Afraid of the Dark?' }, { P345: [id('tt0103352')], P4983: [id('2913')], P580: [time(1990)] });
const film = (imdb: string, year: number) => entity({ en: 'Dune', de: 'Dune' }, { P345: [id(imdb)], P4947: [id('1')], P577: [time(year)] });
const FRIEREN = entity({ en: 'Frieren', ja: '葬送のフリーレン' }, { P345: [id('tt22248376')], P4983: [id('209867')] });
const FRIEREN1 = entity({ en: 'Frieren, season 1', ja: '葬送のフリーレン 第1期' }, { P8729: [id('154587')] });
const FRIEREN2 = entity({ en: 'Frieren, season 2', ja: '葬送のフリーレン 第2期' }, { P8729: [id('182255')] });

describe('ids from Wikidata (ACQ-27)', () => {
  it('takes the work whose name is the title, in any language', () => {
    expect(pickIds([AFRAID, DARK], { title: 'Dark', season: 1, episode: 3 })).toEqual({ imdb: 'tt5753856', tmdb: '70523' });
    expect(pickIds([AFRAID, DARK], { title: 'ダーク', season: 1 })).toEqual({ imdb: 'tt5753856', tmdb: '70523' });
    expect(pickIds([AFRAID], { title: 'Dark', season: 1 })).toBeUndefined();
  });

  it('tells remakes apart by year, and gives none when it cannot', () => {
    const films = [film('tt0087182', 1984), film('tt1160419', 2021)];
    expect(pickIds(films, { title: 'Dune', year: 2021 })?.imdb).toBe('tt1160419');
    expect(pickIds(films, { title: 'Dune', year: 1985 })?.imdb).toBe('tt0087182');
    expect(pickIds(films, { title: 'Dune' })).toBeUndefined();
    expect(pickIds(films.slice(0, 1), { title: 'Dune', year: 2021 })).toBeUndefined();
    expect(pickIds([DARK], { title: 'Dark', year: 2017 })).toBeUndefined(); // a series is no film
  });

  it('gives AniList’s entry for the season asked for', () => {
    expect(seasonOf('Frieren, season 2')).toEqual({ show: 'Frieren', season: 2 });
    expect(seasonOf('Dark')).toBeUndefined();
    const all = [FRIEREN1, FRIEREN2, FRIEREN];
    expect(pickIds(all, { title: '葬送のフリーレン', season: 2, episode: 1 })).toEqual({ imdb: 'tt22248376', tmdb: '209867', anilist: '182255' });
    expect(pickIds(all, { title: 'Frieren', episode: 1 })?.anilist).toBe('154587');
    expect(pickIds(all, { title: 'Frieren', season: 3 })?.anilist).toBeUndefined();
  });

  it('knows a release that gives the Chinese and the English name', () => {
    const show = entity({ zh: '漫长的季节' }, { P345: [id('tt23880862')], P4983: [id('5')] });
    expect(pickIds([show], { title: '漫长的季节 The Long Season', season: 1 })?.imdb).toBe('tt23880862');
  });

  it('asks twice at most, once per title, and is silent when Wikidata fails', async () => {
    const fetch = vi.fn(async (url: string | URL | Request) =>
      String(url).includes('list=search')
        ? new Response(JSON.stringify({ query: { search: [{ title: 'Q28443710' }, { title: 'Talk:Q1' }] } }))
        : new Response(JSON.stringify({ entities: { Q28443710: DARK } })),
    );
    const q = { title: 'Dark', season: 1, episode: 3, lang: 'de' };
    expect((await identify(q, fetch as never))?.imdb).toBe('tt5753856');
    await identify({ ...q, episode: 4, lang: 'en' }, fetch as never);
    expect(fetch).toHaveBeenCalledTimes(2);
    const asked = new URL(String(fetch.mock.calls[0]![0])).searchParams;
    expect(asked.get('srsearch')).toBe('Dark haswbstatement:P4983|P8729');
    expect(asked.get('origin')).toBe('*');

    const down = vi.fn(async () => new Response('', { status: 503 }));
    const other = { title: 'Babylon Berlin', season: 1, lang: 'de' };
    expect(await identify(other, down as never)).toBeUndefined();
    await identify(other, down as never);
    expect(down).toHaveBeenCalledTimes(2); // not remembered as "unknown"

    // Busy for a moment (their answer of 2026-12-22): asked once more.
    const busy = vi.fn(async () => new Response('too many requests', { status: 429, headers: { 'retry-after': '0' } }));
    expect(await identify({ title: 'Tatort', season: 1, lang: 'de' }, busy as never)).toBeUndefined();
    expect(busy).toHaveBeenCalledTimes(2);
  });
});

describe('searching by id (ACQ-27)', () => {
  afterEach(() => vi.restoreAllMocks());
  const calls = (answers: unknown[]) => {
    const urls: URL[] = [];
    const fetch = (async (url: string) => {
      urls.push(new URL(url));
      return new Response(JSON.stringify(answers[Math.min(urls.length, answers.length) - 1]));
    }) as unknown as typeof globalThis.fetch;
    return { urls, fetch };
  };
  const ids = { imdb: 'tt0087182', anilist: '182255' };

  it('OpenSubtitles: a film by its own id, an episode by its show’s, by title when the id finds nothing', async () => {
    const { urls, fetch } = calls([{ data: [] }]);
    await openSubtitles.search({ title: 'Dune', year: 1984, lang: 'de', ids }, { fetch, key: 'k' });
    expect(Object.fromEntries(urls[0]!.searchParams)).toEqual({ imdb_id: '87182', languages: 'de' });
    expect(Object.fromEntries(urls[1]!.searchParams)).toEqual({ query: 'dune', year: '1984', languages: 'de' });
    await openSubtitles.search({ title: 'Dark', season: 1, episode: 2, lang: 'de', ids }, { fetch, key: 'k' });
    expect(Object.fromEntries(urls[2]!.searchParams)).toEqual({ parent_imdb_id: '87182', season_number: '1', episode_number: '2', languages: 'de' });
  });

  it('SubDL: by IMDb id, then by title', async () => {
    const { urls, fetch } = calls([{ status: false, error: "can't find movie or tv" }, { status: true, subtitles: [{ release_name: 'Dune.1984', name: 'x', lang: 'DE', url: '/x.zip' }] }]);
    const found = await subdl.search({ title: 'Dune', year: 1984, lang: 'de', ids }, { fetch, key: 'k' });
    expect(urls[0]!.searchParams.get('imdb_id')).toBe('tt0087182');
    expect(urls[0]!.searchParams.has('film_name')).toBe(false);
    expect(urls[1]!.searchParams.get('film_name')).toBe('Dune');
    expect(found).toHaveLength(1);
  });

  it('Jimaku: the season’s own entry by AniList id', async () => {
    const { urls, fetch } = calls([[{ id: 9, name: 'Sousou no Frieren 2nd Season' }], [{ url: 'https://jimaku.cc/f/1', name: 'Frieren 01.srt' }]]);
    const found = await jimaku.search({ title: '葬送のフリーレン', season: 2, episode: 1, lang: 'ja', ids }, { fetch, key: 'k' });
    expect(urls.map((u) => u.pathname + u.search)).toEqual(['/api/entries/search?anilist_id=182255', '/api/entries/9/files?episode=1']);
    expect(found).toHaveLength(1);
  });
});
