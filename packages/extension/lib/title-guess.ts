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

export function guessFromText(text: string): TitleGuess {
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
