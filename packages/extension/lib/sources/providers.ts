/**
 * The subtitle sources mitaii can search. Facts about each (endpoints, keys, limits)
 * are in docs/subtitle-sources.md; only Gestdown could be tested live without a key.
 */
import { t } from '../i18n/index.ts';
import { bytesToBase64, expectOk, fileNameFrom, normalizeTitle, USER_AGENT, type SubtitleProvider, type SubtitleQuery, type SubtitleResult } from './types.ts';

const pad = (n: number) => String(n).padStart(2, '0');
const episodeTag = (q: SubtitleQuery) => (q.season != null && q.episode != null ? ` S${pad(q.season)}E${pad(q.episode)}` : '');

/** The closest title match among candidates: exact, then starts with, then contains. */
function bestTitle<T>(items: T[], name: (t: T) => string[], title: string): T | undefined {
  const want = normalizeTitle(title);
  const names = (t: T) => name(t).filter(Boolean).map(normalizeTitle);
  return items.find((t) => names(t).includes(want)) ?? items.find((t) => names(t).some((n) => n.startsWith(want) || want.startsWith(n))) ?? items.find((t) => names(t).some((n) => n.includes(want)));
}

// ---------------------------------------------------------------- Gestdown (Addic7ed)

interface GestdownShow {
  id: string;
  name: string;
  seasons: number[];
}

interface GestdownSubtitle {
  subtitleId: string;
  version: string;
  hearingImpaired: boolean;
  downloadUri: string;
  language: string;
  downloadCount: number;
  completed: boolean;
}

/** TV only, no key: an open-source proxy for Addic7ed. Verified live on 2026-12-14. */
export const gestdown: SubtitleProvider = {
  id: 'gestdown',
  name: 'Addic7ed (via Gestdown)',
  hosts: ['api.gestdown.info'],
  key: 'none',
  supports: (q) => q.season != null && q.episode != null && q.title.length > 1,
  async search(q, { fetch }) {
    const base = 'https://api.gestdown.info';
    const shows = (await (await expectOk(await fetch(`${base}/shows/search/${encodeURIComponent(q.title)}`, { headers: { 'user-agent': USER_AGENT } }), 'Gestdown')).json()) as { shows?: GestdownShow[] };
    const show = bestTitle(shows.shows ?? [], (s) => [s.name.replace(/\s*\(\d{4}\)$/, '')], q.title);
    if (!show) return [];
    const res = await fetch(`${base}/subtitles/get/${show.id}/${q.season}/${q.episode}/${encodeURIComponent(q.lang)}`, { headers: { 'user-agent': USER_AGENT } });
    // Unknown episodes come back as 404; that is "nothing found", not an error.
    if (res.status === 404) return [];
    const found = (await (await expectOk(res, 'Gestdown')).json()) as { matchingSubtitles?: GestdownSubtitle[] };
    return (found.matchingSubtitles ?? [])
      .filter((s) => s.completed)
      .map((s): SubtitleResult => ({ provider: 'gestdown', id: s.downloadUri, name: s.version, lang: q.lang, title: `${show.name}${episodeTag(q)}`, hearingImpaired: s.hearingImpaired, downloads: s.downloadCount, format: 'srt' }));
  },
  async download(r, { fetch }) {
    const res = await expectOk(await fetch(`https://api.gestdown.info${r.id}`, { headers: { 'user-agent': USER_AGENT } }), 'Gestdown');
    return { name: fileNameFrom(res, `${r.name}.srt`), base64: await bytesToBase64(await res.arrayBuffer()) };
  },
};

// ---------------------------------------------------------------- OpenSubtitles.com

const OS_BASE = 'https://api.opensubtitles.com/api/v1';
/** OpenSubtitles language codes that differ from plain primary tags. */
const OS_LANGUAGES: Record<string, string> = { zh: 'zh-cn,zh-tw,ze', pt: 'pt-pt,pt-br' };

interface OsSubtitle {
  id: string;
  attributes: {
    language: string;
    release: string;
    download_count: number;
    hearing_impaired: boolean;
    fps?: number;
    ai_translated?: boolean;
    machine_translated?: boolean;
    from_trusted?: boolean;
    files: { file_id: number; file_name: string }[];
    feature_details?: { title?: string; movie_name?: string; year?: number; season_number?: number; episode_number?: number };
  };
}

/** Every language, files always UTF-8. Needs an app key (mitaii's, or the learner's until mitaii registers one). */
export const openSubtitles: SubtitleProvider = {
  id: 'opensubtitles',
  name: 'OpenSubtitles',
  // Download links point at other opensubtitles hosts.
  hosts: ['api.opensubtitles.com', '*.opensubtitles.com', '*.opensubtitles.org'],
  key: 'app',
  keyUrl: 'https://www.opensubtitles.com/en/consumers',
  supports: (q) => q.title.length > 1,
  async search(q, { fetch, key }) {
    // Parameters sorted and lower-cased, as the API asks (it redirects otherwise).
    const params: Record<string, string> = { languages: OS_LANGUAGES[q.lang] ?? q.lang, query: q.title.toLowerCase() };
    if (q.season != null) params.season_number = String(q.season);
    if (q.episode != null) params.episode_number = String(q.episode);
    if (q.year != null && q.season == null) params.year = String(q.year);
    const search = Object.keys(params).sort().map((k) => `${k}=${encodeURIComponent(params[k]!)}`).join('&');
    const res = await expectOk(await fetch(`${OS_BASE}/subtitles?${search}`, { headers: { 'api-key': key!, 'user-agent': USER_AGENT } }), 'OpenSubtitles');
    const body = (await res.json()) as { data?: OsSubtitle[] };
    return (body.data ?? [])
      .filter((s) => s.attributes.files[0])
      .map((s): SubtitleResult => {
        const f = s.attributes.feature_details;
        const title = f ? `${f.movie_name ?? f.title ?? q.title}${f.season_number != null ? ` S${pad(f.season_number)}E${pad(f.episode_number ?? 0)}` : f.year ? ` (${f.year})` : ''}` : undefined;
        const a = s.attributes;
        return {
          provider: 'opensubtitles',
          id: String(a.files[0]!.file_id),
          name: a.release || a.files[0]!.file_name,
          lang: a.language,
          title,
          hearingImpaired: a.hearing_impaired,
          downloads: a.download_count,
          format: 'srt',
          ...(a.fps ? { fps: a.fps } : {}),
          ...(a.ai_translated || a.machine_translated ? { machineTranslated: true } : {}),
          ...(a.from_trusted ? { trusted: true } : {}),
        };
      });
  },
  async download(r, { fetch, key }) {
    const res = await expectOk(
      await fetch(`${OS_BASE}/download`, { method: 'POST', headers: { 'api-key': key!, 'user-agent': USER_AGENT, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ file_id: Number(r.id) }) }),
      'OpenSubtitles',
    );
    const { link, file_name, remaining } = (await res.json()) as { link: string; file_name?: string; remaining?: number };
    const file = await expectOk(await fetch(link), 'OpenSubtitles');
    return { name: file_name ?? fileNameFrom(file, `${r.name}.srt`), base64: await bytesToBase64(await file.arrayBuffer()), ...(typeof remaining === 'number' ? { remaining } : {}) };
  },
};

// ---------------------------------------------------------------- SubDL

interface SubdlSubtitle {
  release_name: string;
  name: string;
  lang: string;
  url: string;
  hi?: boolean;
  season?: number;
  episode?: number;
}

/** Broad catch-all including the old Subscene archive; the learner's own free key. Serves zip archives. */
export const subdl: SubtitleProvider = {
  id: 'subdl',
  name: 'SubDL',
  hosts: ['api.subdl.com', 'dl.subdl.com'],
  key: 'user',
  keyUrl: 'https://subdl.com/panel/api',
  supports: (q) => q.title.length > 1,
  async search(q, { fetch, key }) {
    const params = new URLSearchParams({ api_key: key!, film_name: q.title, languages: q.lang.toUpperCase(), subs_per_page: '30' });
    if (q.season != null) {
      params.set('type', 'tv');
      params.set('season_number', String(q.season));
      if (q.episode != null) params.set('episode_number', String(q.episode));
    } else if (q.year != null) {
      params.set('year', String(q.year));
    }
    const res = await expectOk(await fetch(`https://api.subdl.com/api/v1/subtitles?${params}`), 'SubDL');
    const body = (await res.json()) as { status?: boolean; error?: string; subtitles?: SubdlSubtitle[]; results?: { name?: string; year?: number }[] };
    if (body.status === false) {
      if (/not found|can't find/i.test(body.error ?? '')) return [];
      throw new Error(body.error ? t('errors.source.failedDetail', { source: 'SubDL', detail: body.error }) : t('errors.source.failed', { source: 'SubDL' }));
    }
    const film = body.results?.[0];
    return (body.subtitles ?? []).map((s): SubtitleResult => ({ provider: 'subdl', id: s.url, name: s.release_name || s.name, lang: q.lang, title: film?.name ? `${film.name}${episodeTag(q)}` : undefined, hearingImpaired: s.hi, format: 'zip' }));
  },
  async download(r, { fetch }) {
    const res = await expectOk(await fetch(`https://dl.subdl.com${r.id}`), 'SubDL');
    return { name: fileNameFrom(res, `${r.name}.zip`), base64: await bytesToBase64(await res.arrayBuffer()) };
  },
};

// ---------------------------------------------------------------- Jimaku

interface JimakuEntry {
  id: number;
  name: string;
  english_name?: string;
  japanese_name?: string;
}

interface JimakuFile {
  url: string;
  name: string;
}

/** Japanese subtitles for anime (and some live action); the learner's own free key. */
export const jimaku: SubtitleProvider = {
  id: 'jimaku',
  name: 'Jimaku',
  hosts: ['jimaku.cc'],
  key: 'user',
  keyUrl: 'https://jimaku.cc/account',
  languages: ['ja'],
  supports: (q) => q.lang === 'ja' && q.title.length > 1,
  async search(q, { fetch, key }) {
    const headers = { authorization: key!, 'x-client-id': USER_AGENT };
    const entries = (await (await expectOk(await fetch(`https://jimaku.cc/api/entries/search?query=${encodeURIComponent(q.title)}`, { headers }), 'Jimaku')).json()) as JimakuEntry[];
    const entry = bestTitle(entries, (e) => [e.name, e.english_name ?? '', e.japanese_name ?? ''], q.title) ?? entries[0];
    if (!entry) return [];
    const episode = q.episode != null ? `?episode=${q.episode}` : '';
    const files = (await (await expectOk(await fetch(`https://jimaku.cc/api/entries/${entry.id}/files${episode}`, { headers }), 'Jimaku')).json()) as JimakuFile[];
    return files
      // Picture-based subtitles have no text to read.
      .filter((f) => !/\.(sup|idx|sub)$/i.test(f.name))
      .map((f): SubtitleResult => ({ provider: 'jimaku', id: f.url, name: f.name, lang: 'ja', title: `${entry.english_name || entry.name}${episodeTag(q)}`, format: f.name.split('.').pop()?.toLowerCase() }));
  },
  async download(r, { fetch, key }) {
    const res = await expectOk(await fetch(r.id, { headers: { authorization: key!, 'x-client-id': USER_AGENT } }), 'Jimaku');
    return { name: fileNameFrom(res, r.name), base64: await bytesToBase64(await res.arrayBuffer()) };
  },
};

export const PROVIDERS: SubtitleProvider[] = [openSubtitles, gestdown, subdl, jimaku];
