/**
 * ACQ-28: Subsource, the largest open successor of Subscene, with the learner's own free key.
 * From its documentation (subsource.net/api-docs, read on 2026-12-22): a title is found first, by IMDb id
 * where mitaii knows it (ACQ-27), then its subtitles in one language; files come as ZIP archives.
 * 60 requests a minute for a free key; one search here takes two to seven.
 */
import { bytesToBase64, expectOk, fileNameFrom, normalizeTitle, type ProviderContext, type SubtitleProvider, type SubtitleQuery, type SubtitleResult } from './types.ts';

const API = 'https://api.subsource.net/api/v1';

/** Its languages have names, and some several (its own list). The rest are the English name in small letters. */
const LANGUAGES: Record<string, string[]> = {
  zh: ['chinese', 'chinese_simplified', 'chinese_bg_code', 'chinese_bilingual', 'chinese_traditional', 'big_5_code'],
  yue: ['chinese_cantonese'],
  pt: ['portuguese', 'brazilian_portuguese'],
  es: ['spanish', 'spanish_spain', 'spanish_latin_america'],
  fr: ['french', 'french_france', 'french_canada'],
  fa: ['farsi_persian'],
  nb: ['norwegian'],
  no: ['norwegian'],
};

export function languageNames(lang: string): string[] {
  const own = LANGUAGES[lang];
  if (own) return own;
  const name = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(lang);
  return name ? [name.toLowerCase().replace(/\s+/g, '_')] : [];
}

interface Movie {
  movieId: number;
  title: string;
  alternateTitle?: string | null;
  type: string;
  releaseYear?: number;
  season?: number | null;
  imdbId?: string;
}

interface Subtitle {
  subtitleId: number;
  releaseInfo?: string[] | null;
  hearingImpaired?: boolean;
  /** Only the lines in another language than the film's. */
  foreignParts?: boolean;
  framerate?: string | null;
  productionType?: string | null;
  downloads?: number;
}

async function ask<T>(path: string, params: Record<string, string>, { fetch, key }: ProviderContext): Promise<T[]> {
  const res = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, { headers: { 'x-api-key': key! } });
  if (res.status === 404) return []; // nothing by that name
  return ((await (await expectOk(res, 'Subsource')).json()) as { data?: T[] }).data ?? [];
}

/** The film, or the season of the series: it lists each season as a title of its own. */
export function pickMovie(movies: Movie[], q: Pick<SubtitleQuery, 'title' | 'year' | 'season' | 'episode' | 'ids'>): Movie | undefined {
  const tv = q.season != null || q.episode != null;
  const season = tv ? (q.season ?? 1) : undefined;
  const fits = movies.filter((m) => (tv ? /tv|series/i.test(m.type) && (m.season == null || m.season === season) : !/tv|series/i.test(m.type)));
  if (q.ids?.imdb) return fits.find((m) => m.imdbId === q.ids!.imdb);
  const want = normalizeTitle(q.title);
  const named = fits.filter((m) => [m.title, m.alternateTitle ?? ''].some((t) => normalizeTitle(t) === want));
  return named.find((m) => q.year != null && !tv && m.releaseYear === q.year) ?? named[0];
}

/** "S01E03" or "1x03" of another episode in a release name; a season's pack names none. */
const otherEpisode = (release: string, episode: number): boolean => {
  const m = /s\d{1,2}[ ._-]?e(\d{1,3})|\b\d{1,2}x(\d{2,3})\b/i.exec(release);
  return m != null && Number(m[1] ?? m[2]) !== episode;
};

export const subsource: SubtitleProvider = {
  id: 'subsource',
  name: 'Subsource',
  hosts: ['api.subsource.net'],
  key: 'user',
  keyUrl: 'https://subsource.net/api-docs',
  ids: ['imdb'],
  supports: (q) => q.title.length > 1 && languageNames(q.lang).length > 0,
  async search(q, ctx) {
    const tv = q.season != null || q.episode != null;
    const more: Record<string, string> = tv ? { type: 'series', season: String(q.season ?? 1) } : { type: 'movie' };
    let movie = q.ids?.imdb ? pickMovie(await ask<Movie>('movies/search', { searchType: 'imdb', imdb: q.ids.imdb, ...more }, ctx), q) : undefined;
    movie ??= pickMovie(await ask<Movie>('movies/search', { searchType: 'text', q: q.title, ...more, ...(q.year != null && !tv && { year: String(q.year) }) }, ctx), { ...q, ids: undefined });
    if (!movie) return [];
    const lists = await Promise.all(languageNames(q.lang).map((language) => ask<Subtitle>('subtitles', { movieId: String(movie.movieId), language, limit: '50', sort: 'popular' }, ctx)));
    const title = `${movie.title}${tv ? ` · ${movie.season ?? q.season ?? 1}` : movie.releaseYear ? ` (${movie.releaseYear})` : ''}`;
    return lists
      .flat()
      .filter((s) => !s.foreignParts)
      .flatMap((s): SubtitleResult[] => {
        // One file often names every release it fits.
        const names = (s.releaseInfo ?? []).filter(Boolean);
        const fitting = q.episode != null ? names.filter((n) => !otherEpisode(n, q.episode!)) : names;
        if (names.length && !fitting.length) return [];
        const fps = Number(s.framerate);
        return [{ provider: 'subsource', id: String(s.subtitleId), name: fitting[0] ?? movie.title, lang: q.lang, title, hearingImpaired: s.hearingImpaired, downloads: s.downloads, format: 'zip', ...(fps > 0 && { fps }), ...(/machine|ai\b/i.test(s.productionType ?? '') && { machineTranslated: true }) }];
      });
  },
  async download(r, { fetch, key }) {
    const res = await expectOk(await fetch(`${API}/subtitles/${encodeURIComponent(r.id)}/download`, { headers: { 'x-api-key': key! } }), 'Subsource');
    return { name: fileNameFrom(res, `${r.name}.zip`), base64: await bytesToBase64(await res.arrayBuffer()) };
  },
};
