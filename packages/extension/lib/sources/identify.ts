/**
 * ACQ-27: which work a title is, as the ids the subtitle sites know it by (IMDb, TMDB, AniList).
 *
 * "Dark" finds "Are You Afraid of the Dark?" on some sites; tt5753856 finds only Dark. Wikidata (no key, CC0)
 * has the ids and the names in every language, so a German page title finds the film whose English name
 * the site uses. Two requests, only while a search that can use ids is running.
 *
 * An id is given only when it is certain: the name matches exactly in some language, and season, year and
 * kind leave one work. Otherwise nothing, and the sites are searched by title as before.
 */
import { normalizeTitle, USER_AGENT, type SubtitleQuery, type TitleIds } from './types.ts';

const API = 'https://www.wikidata.org/w/api.php';
const TIMEOUT_MS = 5000;
/** IMDb, TMDB film, TMDB series, AniList. */
const IDS = { imdb: 'P345', film: 'P4947', series: 'P4983', anilist: 'P8729' } as const;

interface Claim {
  rank?: string;
  mainsnak?: { datavalue?: { value?: unknown } };
  qualifiers?: Record<string, { datavalue?: { value?: unknown } }[]>;
}

export interface Entity {
  labels?: Record<string, { value: string }>;
  aliases?: Record<string, { value: string }[]>;
  claims?: Record<string, Claim[]>;
}

const values = (e: Entity, property: string): unknown[] => {
  const claims = (e.claims?.[property] ?? []).filter((c) => c.rank !== 'deprecated');
  const best = claims.filter((c) => c.rank === 'preferred');
  return (best.length ? best : claims).map((c) => c.mainsnak?.datavalue?.value).filter((v) => v !== undefined);
};
const text = (e: Entity, property: string): string | undefined => {
  const v = values(e, property)[0];
  return typeof v === 'string' && /^[\w-]{1,20}$/.test(v) ? v : undefined;
};
const years = (e: Entity, property: string): number[] =>
  (e.claims?.[property] ?? []).map((c) => Number(/^\+(\d{4})/.exec(String((c.mainsnak?.datavalue?.value as { time?: string } | undefined)?.time ?? ''))?.[1])).filter(Boolean);
const names = (e: Entity): string[] => [...Object.values(e.labels ?? {}).map((l) => l.value), ...Object.values(e.aliases ?? {}).flatMap((l) => l.map((a) => a.value))];

const SEASON = /[,:]?\s*(?:season|staffel|saison|temporada|stagione)\s*(\d{1,2})$|\s*第\s*(\d{1,2})\s*[期季]$|\s+(\d{1,2})(?:st|nd|rd|th) season$/i;

/** "Frieren, season 2", "葬送のフリーレン 第2期" → the show's name and 2. */
export function seasonOf(name: string): { show: string; season: number } | undefined {
  const m = SEASON.exec(name);
  return m ? { show: name.slice(0, m.index), season: Number(m[1] ?? m[2] ?? m[3]) } : undefined;
}

/** The one work these can only be, among what the search found. */
export function pickIds(entities: Entity[], q: Pick<SubtitleQuery, 'title' | 'year' | 'season' | 'episode'>): TitleIds | undefined {
  // Chinese releases give both names: "漫长的季节 The Long Season". Either will do.
  const both = /^([\p{Script=Han}\p{N}：:·\s]*\p{Script=Han}[\p{Script=Han}\p{N}]*)\s+(\p{Script=Latin}.*)$/u.exec(q.title);
  const wants = [q.title, ...(both ? [both[1]!, both[2]!] : [])].map(normalizeTitle).filter(Boolean);
  if (!wants.length) return undefined;
  const tv = q.season != null || q.episode != null;
  const same = entities.filter((e) => names(e).some((n) => wants.includes(normalizeTitle(n))));
  let works = same.filter((e) => (tv ? text(e, IDS.series) : text(e, IDS.film)));
  // A film's year may be a festival's or the next country's: one year off still counts. A series counts from its start.
  if (q.year != null && works.length > 1) {
    const near = (e: Entity, by: number) => years(e, tv ? 'P580' : 'P577').some((y) => Math.abs(y - q.year!) <= by);
    const exact = works.filter((e) => near(e, 0));
    works = exact.length ? exact : works.filter((e) => near(e, 1));
  }
  const work = works.length === 1 ? works[0] : undefined;
  // One film with another year than the page says is another film (a remake Wikidata has no id for).
  if (work && !tv && q.year != null) {
    const known = years(work, 'P577');
    if (known.length && !known.some((y) => Math.abs(y - q.year!) <= 1)) return undefined;
  }
  // AniList keeps each season as its own entry, and so does Wikidata.
  const seasons = tv ? entities.filter((e) => text(e, IDS.anilist) && names(e).some((n) => { const s = seasonOf(n); return s?.season === (q.season ?? 1) && wants.includes(normalizeTitle(s.show)); })) : [];
  const anilist = seasons.length === 1 ? text(seasons[0]!, IDS.anilist) : work && (q.season ?? 1) === 1 ? text(work, IDS.anilist) : undefined;
  const imdb = work && text(work, IDS.imdb);
  const tmdb = work && text(work, tv ? IDS.series : IDS.film);
  const ids: TitleIds = { ...(imdb && /^tt\d+$/.test(imdb) && { imdb }), ...(tmdb && /^\d+$/.test(tmdb) && { tmdb }), ...(anilist && /^\d+$/.test(anilist) && { anilist }) };
  return Object.keys(ids).length ? ids : undefined;
}

const cache = new Map<string, Promise<TitleIds | undefined>>();

async function ask(params: Record<string, string>, fetch: typeof globalThis.fetch): Promise<Record<string, unknown>> {
  // `origin=*`: an anonymous request, allowed from anywhere, without cookies. Programs in a browser name
  // themselves in Api-User-Agent; without a name Wikimedia allows only a few requests.
  for (let again = false; ; again = true) {
    const res = await fetch(`${API}?${new URLSearchParams({ format: 'json', origin: '*', ...params })}`, { credentials: 'omit', headers: { 'api-user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = res.ok ? ((await res.json()) as Record<string, unknown>) : undefined;
    if (body && !body.error) return body;
    // Too many, or busy for a moment: once more, after as long as it says, if that is short.
    const wait = Number(res.headers.get('retry-after') ?? 2);
    if (again || !(res.status === 429 || body) || !(wait <= 3)) throw new Error(String(res.status));
    await new Promise((done) => setTimeout(done, wait * 1000));
  }
}

async function find(q: SubtitleQuery, fetch: typeof globalThis.fetch): Promise<TitleIds | undefined> {
  const tv = q.season != null || q.episode != null;
  // Quotes and operators in a title are words here, not search syntax.
  const words = q.title.replace(/["*?~\\:!|()[\]{}<>^]/g, ' ').replace(/(^|\s)-/g, '$1').trim();
  if (!words) return undefined;
  const having = `haswbstatement:${(tv ? [IDS.series, IDS.anilist] : [IDS.film]).join('|')}`;
  const found = (await ask({ action: 'query', list: 'search', srlimit: '10', srprop: '', srsearch: `${words} ${having}` }, fetch)) as { query?: { search?: { title: string }[] } };
  const ids = (found.query?.search ?? []).map((s) => s.title).filter((id) => /^Q\d+$/.test(id));
  if (!ids.length) return undefined;
  const got = (await ask({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|aliases|claims' }, fetch)) as { entities?: Record<string, Entity> };
  return pickIds(ids.map((id) => got.entities?.[id]).filter((e): e is Entity => Boolean(e)), q);
}

/** The work's ids, or nothing when it is not certain or Wikidata does not answer: never an error, never long. */
export function identify(q: SubtitleQuery, fetch: typeof globalThis.fetch): Promise<TitleIds | undefined> {
  const key = JSON.stringify([normalizeTitle(q.title), q.year, q.season, q.episode != null]);
  let answer = cache.get(key);
  if (!answer) {
    answer = find(q, fetch).catch(() => {
      cache.delete(key); // asked again next time
      return undefined;
    });
    cache.set(key, answer);
  }
  return answer;
}
