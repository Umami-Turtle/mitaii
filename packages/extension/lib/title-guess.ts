/**
 * Working out what is playing, to search subtitle sites for it: the page's structured
 * data first (schema.org Movie / TVEpisode), then its title with the site's decoration
 * removed and any season and episode numbers pulled out.
 */
export interface TitleGuess {
  title: string;
  year?: number;
  season?: number;
  episode?: number;
  /** W71 (SUB-50): it is a song; `title` is its name. */
  song?: { artist: string; seconds?: number };
}

const EPISODE_PATTERNS: RegExp[] = [
  /\bS(\d{1,2})\s*[.\-_ ]?\s*E(\d{1,3})\b/i,
  /\b(\d{1,2})x(\d{1,3})\b/,
  /\bSeason\s*(\d{1,2})\D{1,12}?Episode\s*(\d{1,3})\b/i,
  /\bStaffel\s*(\d{1,2})\D{1,12}?(?:Folge|Episode)\s*(\d{1,3})\b/i,
  /第\s*(\d{1,2})\s*[季期]\s*第\s*(\d{1,3})\s*[集話话回]/,
];
const EPISODE_ONLY: RegExp[] = [/\b(?:Episode|Ep\.?|Folge|E)\s*(\d{1,3})\b/i, /第\s*(\d{1,4})\s*[集話话回]/];
/** Words sites wrap titles in. */
const NOISE = /\b(watch|online|free|full|hd|1080p|720p|4k|stream(ing)?|sub(bed|titled)?|dub(bed)?|ansehen|kostenlos|anschauen|in hd)\b|免费|在线观看|高清/gi;

function cleanTitle(raw: string): string {
  let t = raw;
  // "Title - Site", "Title | Site", "Title – Site": the site is usually the last part.
  const parts = t.split(/\s+[|–—·•]\s+|\s+-\s+/);
  if (parts.length > 1) t = parts.slice(0, -1).join(' - ');
  for (const p of [...EPISODE_PATTERNS, ...EPISODE_ONLY]) t = t.replace(p, ' ');
  t = t.replace(/\b(19|20)\d{2}\b/, ' ').replace(NOISE, ' ').replace(/[()[\]{}"“”]/g, ' ');
  return t.replace(/\s*[-:,]\s*$/g, '').replace(/\s+/g, ' ').trim();
}

/** W71 (ACQ-27): what only a release's name has: picture size, where it came from, how it was made. */
const RELEASE_TAG =
  /(?<![\p{L}\p{N}])(?:480[pi]|576[pi]|720p|1080[pi]|1440p|2160p|4k|uhd|blu-?ray|b[dr]-?rip|dvd-?(?:rip|r|scr)?|web-?rip|web-?dl|web|hdtv(?:rip)?|hd-?rip|tv-?rip|remux|[xh][ .]?26[45]|hevc|avc|xvid|divx|av1|10-?bit|aac|ac3|e-?ac3|ddp?\d?|dts|flac|proper|repack|internal|multi|subbed|dubbed)(?![\p{L}\p{N}])/iu;
/** The cut of a film: ends the title too, but the year can still follow it. */
const RELEASE_CUT = /(?<![\p{L}\p{N}])(?:extended|unrated|uncut|theatrical|directors cut|director's cut|remastered)(?![\p{L}\p{N}])/iu;
/** A language counts as such a word only where the title is over: before another one, a year or the end ("The English Patient"). */
const RELEASE_LANGUAGE = /(?<![\p{L}\p{N}])(?:german|deutsch|english|japanese|chinese|french|italian|spanish|korean|dual|dl|sub|eng|ger|jpn|chs|cht)(?=\s*(?:$|[[(]|(?:19|20)\d{2}\b))/iu;
const RELEASE_EPISODE: RegExp[] = [
  /(?<![\p{L}\p{N}])S(\d{1,4})\s*E(\d{1,4})(?:\s*-?\s*E\d{1,4})*(?!\d)/iu,
  /(?<![\p{L}\p{N}])(\d{1,2})x(\d{2,3})(?!\d)/iu,
  /()第\s*(\d{1,4})\s*[集話话回]/u,
  /()(?<![\p{L}\p{N}])(?:Episode|Ep|Folge|E)\s*(\d{1,4})(?!\d)/iu,
  // Anime releases number episodes alone, and often through all seasons: "Title - 1023v2".
  /()\s-\s(\d{1,4})(?:v\d)?(?=\s*(?:$|[[(]))/u,
];
const RELEASE_SEASON = /\s+(?:(\d{1,2})(?:st|nd|rd|th) Season|Season (\d{1,2})|Staffel (\d{1,2})|S(\d{1,2})|第\s*(\d{1,2})\s*[季期])$/iu;

/** Whether a name is a file's or a release's, dots for spaces and all, rather than a page's title. */
export const looksLikeRelease = (text: string) => /^\S+[._]\S*$/.test(text.trim().split(/\s+-\s+/)[0]!) && (RELEASE_TAG.test(text.replace(/[._]+/g, ' ')) || /S\d{1,2}E\d{1,3}/i.test(text));

/**
 * W71 (ACQ-27): what a release's or a file's name says: "Dark.S02E05.German.1080p.WEB.x264-GRP" → Dark,
 * season 2, episode 5. Written against guessit-js (LGPL), which reads more fields but is 300 KB:
 * the names it was compared on are in `test/w71-titles.test.ts`.
 */
export function guessFromRelease(name: string): TitleGuess {
  let text = name.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  let episode: number | undefined;
  // "[Group][Title][08][1080p]": everything in brackets.
  if (/^(?:\s*[[【][^\]】]*[\]】]\s*){3,}$/u.test(text)) {
    const parts = [...text.matchAll(/[[【]([^\]】]*)[\]】]/gu)].map((m) => m[1]!.trim());
    const at = parts.findIndex((p) => /^\d{1,4}(?:v\d)?$/.test(p) && !/^(?:480|576|720|1080|2160)$/.test(p));
    if (at > 1) episode = parseInt(parts[at]!, 10);
    text = parts[1]!;
  }
  // A year in brackets is told apart from a number in the title; other brackets hold no title.
  const bracketed = /\(((?:19|20)\d{2})\)/.exec(text);
  text = text.replace(/^\s*[[【][^\]】]*[\]】]/u, ' ').replace(/[[【][^\]】]*[\]】]/gu, ' [] ').replace(/\(((?:19|20)\d{2})\)/, ' $1 ').replace(/\([^)]*\)/g, ' [] ').replace(/\s+/g, ' ').trim();

  let end = text.length;
  let season: number | undefined;
  const cut = (at: number) => { if (at > 0 && at < end) end = at; };
  for (const p of RELEASE_EPISODE) {
    const m = p.exec(text);
    if (!m) continue;
    if (m[1]) season = Number(m[1]);
    episode = Number(m[2]);
    end = m.index;
    break;
  }
  for (const m of [text.indexOf(' ['), RELEASE_TAG.exec(text)?.index ?? -1, RELEASE_CUT.exec(text)?.index ?? -1, RELEASE_LANGUAGE.exec(text)?.index ?? -1, text.search(/[「『]/u)]) cut(m);

  // The last year before the first tag is the film's; one the name starts with is its title ("1917", "2001: …").
  const next = new Date().getFullYear() + 1;
  const years = [...text.matchAll(/(?<![\p{L}\p{N}]|\d-)(?:19|20)\d{2}(?!\d)/gu)].filter((m) => m.index > 0 && Number(m[0]) <= next);
  const tag = RELEASE_TAG.exec(text)?.index ?? text.length;
  const year = bracketed ? years.find((m) => m[0] === bracketed[1]) : years.filter((m) => m.index < tag).pop();
  if (year) cut(year.index);

  let title = text.slice(0, end).replace(/[\s[\-–—:,]+$/u, '').trim();
  const part = RELEASE_SEASON.exec(title);
  if (part && season == null) {
    season = Number(part.slice(1).find(Boolean));
    title = title.slice(0, part.index).trim();
  }
  const out: TitleGuess = { title };
  if (episode != null) Object.assign(out, { season: season ?? 1, episode });
  else if (season != null) out.season = season;
  if (year) out.year = Number(year[0]);
  return out;
}

export function guessFromText(text: string): TitleGuess {
  // W71 (ACQ-27): media servers and file pages show the file's name; the site's own name comes after a dash.
  if (looksLikeRelease(text)) {
    const release = guessFromRelease(text.trim().split(/\s+[-|–—]\s+/)[0]!);
    if (release.title) return release;
  }
  const guess: TitleGuess = { title: cleanTitle(text) };
  for (const p of EPISODE_PATTERNS) {
    const m = p.exec(text);
    if (m) {
      guess.season = Number(m[1]);
      guess.episode = Number(m[2]);
      break;
    }
  }
  if (guess.episode == null) {
    for (const p of EPISODE_ONLY) {
      const m = p.exec(text);
      if (m) {
        guess.season = 1;
        guess.episode = Number(m[1]);
        break;
      }
    }
  }
  const year = /\b((?:19|20)\d{2})\b/.exec(text);
  if (year) guess.year = Number(year[1]);
  return guess;
}

type Json = Record<string, unknown>;

function nodes(data: unknown): Json[] {
  if (Array.isArray(data)) return data.flatMap(nodes);
  if (data && typeof data === 'object') {
    const obj = data as Json;
    return [obj, ...(obj['@graph'] ? nodes(obj['@graph']) : [])];
  }
  return [];
}

const types = (n: Json) => [n['@type']].flat().map(String);
const nameOf = (v: unknown) => (typeof v === 'string' ? v : v && typeof v === 'object' ? String((v as Json).name ?? '') : '');

/** From schema.org data in the page, when the site provides it. */
export function guessFromStructuredData(doc: Document): TitleGuess | undefined {
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown;
    try {
      data = JSON.parse(script.textContent ?? '');
    } catch {
      continue;
    }
    for (const n of nodes(data)) {
      const t = types(n);
      if (t.includes('TVEpisode') || t.includes('Episode')) {
        const series = nameOf(n.partOfSeries) || nameOf((n.partOfSeason as Json | undefined)?.partOfSeries);
        const season = Number((n.partOfSeason as Json | undefined)?.seasonNumber ?? NaN);
        const episode = Number(n.episodeNumber ?? NaN);
        if (series) return { title: series, season: Number.isFinite(season) ? season : undefined, episode: Number.isFinite(episode) ? episode : undefined };
      }
      if (t.includes('Movie')) {
        const name = nameOf(n.name);
        const year = /\d{4}/.exec(String(n.datePublished ?? n.dateCreated ?? ''))?.[0];
        if (name) return { title: name, year: year ? Number(year) : undefined };
      }
    }
  }
  return undefined;
}

/** The best guess for this document. */
export function guessTitle(doc: Document = document): TitleGuess {
  const structured = guessFromStructuredData(doc);
  if (structured) return structured;
  const og = doc.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content;
  return guessFromText(og || doc.title);
}
