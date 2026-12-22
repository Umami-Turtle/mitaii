/**
 * The subtitle sources mitaii can search. Facts about each (endpoints, keys, limits)
 * are in docs/subtitle-sources.md; only Gestdown could be tested live without a key.
 */
import { t } from '../i18n/index.ts';
import { clockTime } from './reset-time.ts'; // W63
import { lrclib } from './lrclib.ts'; // W71 (SUB-50)
import { subsource } from './subsource.ts'; // W71 (ACQ-28)
import { bytesToBase64, DownloadsUsedUp, expectOk, fileNameFrom, normalizeTitle, SessionEnded, USER_AGENT, type ProviderContext, type SubtitleProvider, type SubtitleQuery, type SubtitleResult } from './types.ts';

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

/** W63 (ACQ-25): a signed-in learner's requests go to the server their account belongs to, with their token. */
const osBase = (account: ProviderContext['account']) => `https://${account?.host ?? 'api.opensubtitles.com'}/api/v1`;
const osHeaders = (key: string, account: ProviderContext['account']) => ({ 'api-key': key, 'user-agent': USER_AGENT, ...(account && { authorization: `Bearer ${account.token}` }) });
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
  ids: ['imdb'],
  supports: (q) => q.title.length > 1,
  async search(q, ctx) {
    const { fetch, key, account } = ctx;
    // Parameters sorted and lower-cased, as the API asks (it redirects otherwise).
    const params: Record<string, string> = { languages: OS_LANGUAGES[q.lang] ?? q.lang };
    // W71 (ACQ-27): by the work's id when it is known; a series' id is its episodes' parent.
    const imdb = q.ids?.imdb?.replace(/^tt0*/, '');
    if (!imdb) params.query = q.title.toLowerCase();
    else params[q.season != null || q.episode != null ? 'parent_imdb_id' : 'imdb_id'] = imdb;
    if (q.season != null) params.season_number = String(q.season);
    if (q.episode != null) params.episode_number = String(q.episode);
    if (q.year != null && q.season == null && !imdb) params.year = String(q.year);
    const search = Object.keys(params).sort().map((k) => `${k}=${encodeURIComponent(params[k]!)}`).join('&');
    const res = await osAnswer(await fetch(`${osBase(account)}/subtitles?${search}`, { headers: osHeaders(key!, account) }), account);
    const body = (await res.json()) as { data?: OsSubtitle[] };
    if (imdb && !body.data?.length) return openSubtitles.search({ ...q, ids: undefined }, ctx);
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
  async download(r, { fetch, key, account }) {
    const res = await fetch(`${osBase(account)}/download`, {
      method: 'POST',
      headers: { ...osHeaders(key!, account), 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ file_id: Number(r.id) }),
    });
    // W63 (ACQ-25): 406 is "your downloads for today are used up", with the time they come back.
    if (res.status === 406) {
      const body = (await res.json().catch(() => ({}))) as OsDownload;
      const resetAt = resetTime(body.reset_time_utc);
      throw new DownloadsUsedUp(usedUpText(resetAt, Boolean(account)), resetAt);
    }
    if (res.status === 401 && !account) throw new Error(t('watchMorePages.os.wantsAccount'));
    const { link, file_name, remaining, reset_time_utc } = (await (await osAnswer(res, account)).json()) as OsDownload;
    const file = await expectOk(await fetch(link!), 'OpenSubtitles');
    const resetAt = resetTime(reset_time_utc);
    return { name: file_name ?? fileNameFrom(file, `${r.name}.srt`), base64: await bytesToBase64(await file.arrayBuffer()), ...(typeof remaining === 'number' && { remaining }), ...(resetAt && { resetAt }) };
  },
};

interface OsDownload {
  link?: string;
  file_name?: string;
  remaining?: number;
  /** "2022-04-08T13:03:16.000Z" */
  reset_time_utc?: string;
}

/** A 401 to a signed-in learner means the session is over; anything else is told as usual. */
function osAnswer(res: Response, account: ProviderContext['account']): Promise<Response> {
  if (res.status === 401 && account) throw new SessionEnded();
  return expectOk(res, 'OpenSubtitles');
}

function resetTime(utc: string | undefined): number | undefined {
  const at = Date.parse(utc ?? '');
  return Number.isFinite(at) ? at : undefined;
}

function usedUpText(resetAt: number | undefined, account: boolean): string {
  const text = resetAt ? t('watchMorePages.os.usedUpUntil', { time: clockTime(resetAt) }) : t('watchMorePages.os.usedUp');
  return account ? text : `${text} ${t('watchMorePages.os.moreWithAccount')}`;
}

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
  ids: ['imdb'],
  supports: (q) => q.title.length > 1,
  async search(q, ctx): Promise<SubtitleResult[]> {
    const { fetch, key } = ctx;
    const imdb = q.ids?.imdb; // W71 (ACQ-27)
    const params = new URLSearchParams({ api_key: key!, ...(imdb ? { imdb_id: imdb } : { film_name: q.title }), languages: q.lang.toUpperCase(), subs_per_page: '30' });
    if (q.season != null) {
      params.set('type', 'tv');
      params.set('season_number', String(q.season));
      if (q.episode != null) params.set('episode_number', String(q.episode));
    } else if (q.year != null && !imdb) {
      params.set('year', String(q.year));
    }
    const res = await expectOk(await fetch(`https://api.subdl.com/api/v1/subtitles?${params}`), 'SubDL');
    const body = (await res.json()) as { status?: boolean; error?: string; subtitles?: SubdlSubtitle[]; results?: { name?: string; year?: number }[] };
    if (imdb && (body.status === false || !body.subtitles?.length)) return subdl.search({ ...q, ids: undefined }, ctx);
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
  ids: ['anilist'],
  supports: (q) => q.lang === 'ja' && q.title.length > 1,
  async search(q, { fetch, key }) {
    const headers = { authorization: key!, 'x-client-id': USER_AGENT };
    const find = async (by: string) => (await (await expectOk(await fetch(`https://jimaku.cc/api/entries/search?${by}`, { headers }), 'Jimaku')).json()) as JimakuEntry[];
    // W71 (ACQ-27): its entries are AniList's, one a season, so the id finds the right season.
    const [known] = q.ids?.anilist ? await find(`anilist_id=${q.ids.anilist}`) : [];
    const entries = known ? [] : await find(`query=${encodeURIComponent(q.title)}`);
    const entry = known ?? bestTitle(entries, (e) => [e.name, e.english_name ?? '', e.japanese_name ?? ''], q.title) ?? entries[0];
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

// ---------------------------------------------------------------- Assrt 射手网(伪), W63 (LEGAL-05)

interface AssrtSub {
  id: number;
  native_name?: string;
  videoname?: string;
  subtype?: string;
  vote_machine_translate?: number;
  down_count?: number;
  url?: string;
  filename?: string;
  lang?: { desc?: string; langlist?: Record<string, boolean> };
  filelist?: { url: string; f: string; s?: string }[];
}

interface AssrtReply {
  status: number;
  errmsg?: string;
  sub?: { subs?: AssrtSub[] };
}

/** Text formats, best first; anything else in an archive (pictures, fonts) is not for reading. */
const ASSRT_TEXT = ['srt', 'ass', 'ssa', 'vtt'];

/** The file of an Assrt entry to read: this episode, a text format, simplified Chinese before traditional. */
export function assrtFile(files: { url: string; f: string }[], episode?: number): { url: string; f: string } | undefined {
  const ext = (f: string) => ASSRT_TEXT.indexOf(/\.(\w+)$/.exec(f)?.[1]?.toLowerCase() ?? '');
  let texts = files.filter((x) => ext(x.f) >= 0);
  if (episode != null && texts.length > 1) texts = texts.filter((x) => new RegExp(`(?:e|ep|第|[\\s\\[_-])0*${episode}(?!\\d)`, 'i').test(x.f));
  const chinese = (f: string) => (/chs|sc\b|gb|简/i.test(f) ? 0 : /cht|tc\b|big5|繁/i.test(f) ? 2 : 1);
  return [...texts].sort((a, b) => chinese(a.f) - chinese(b.f) || ext(a.f) - ext(b.f))[0];
}

async function assrt(path: string, { fetch, key }: ProviderContext): Promise<AssrtSub[]> {
  const res = await fetch(`https://api.assrt.net/v1/${path}`, { headers: { authorization: `Bearer ${key!}` } });
  // Errors carry a status in the body, with or without an HTTP error.
  const body = (await res.json().catch(() => undefined)) as AssrtReply | undefined;
  if (body?.status === 20001) throw new Error(t('errors.source.refused', { source: 'Assrt', detail: body.errmsg ?? '20001' }));
  if (body?.status === 30900 || res.status === 429) throw new Error(t('errors.source.tooMany', { source: 'Assrt' }));
  if (body?.status === 20900) return [];
  if (!body || body.status !== 0) throw new Error(body?.errmsg ? t('errors.source.failedDetail', { source: 'Assrt', detail: body.errmsg }) : t('errors.source.http', { source: 'Assrt', status: String(res.status) }));
  return body.sub?.subs ?? [];
}

/** Chinese subtitles; the learner's own free token. Asks for a credit with a link wherever it is used. */
export const assrtNet: SubtitleProvider = {
  id: 'assrt',
  name: 'Assrt 射手网(伪)',
  hosts: ['api.assrt.net', '*.assrt.net'],
  key: 'user',
  keyUrl: 'https://assrt.net/usercp.php',
  credit: { text: '字幕服务由 assrt.net 提供', lang: 'zh-Hans', url: 'https://assrt.net/' },
  languages: ['zh'],
  // It wants three characters at least.
  supports: (q) => q.lang === 'zh' && `${q.title}${episodeTag(q)}`.length >= 3,
  async search(q, ctx) {
    const words = q.season != null && q.episode != null ? `${q.title}${episodeTag(q)}` : q.episode != null ? `${q.title} ${pad(q.episode)}` : [q.title, q.year].filter(Boolean).join(' ');
    const find = (text: string) => assrt(`sub/search?q=${encodeURIComponent(text)}&cnt=15`, ctx);
    let subs = await find(words);
    if (!subs.length && words !== q.title && q.title.length >= 3) subs = await find(q.title);
    const at = q.episode != null ? `:${q.episode}` : '';
    return subs
      .filter((s) => !/vobsub|pgs|sup/i.test(s.subtype ?? '') && (!s.lang?.langlist || s.lang.langlist.langchs || s.lang.langlist.langcht || s.lang.langlist.langdou))
      .map((s): SubtitleResult => ({
        provider: 'assrt',
        id: `${s.id}${at}`,
        name: s.videoname || s.native_name || String(s.id),
        lang: 'zh',
        title: [s.native_name, s.lang?.desc].filter(Boolean).join(' · ') || undefined,
        format: /srt|subrip/i.test(s.subtype ?? '') ? 'srt' : /ssa|ass/i.test(s.subtype ?? '') ? 'ass' : undefined,
        ...(s.vote_machine_translate ? { machineTranslated: true } : {}),
      }));
  },
  async download(r, ctx) {
    const [id, episode] = r.id.split(':');
    const [sub] = await assrt(`sub/detail?id=${encodeURIComponent(id!)}`, ctx);
    const file = assrtFile(sub?.filelist ?? [], episode ? Number(episode) : undefined) ?? (sub?.url ? { url: sub.url, f: sub.filename ?? r.name } : undefined);
    if (!file) throw new Error(t('errors.source.failed', { source: 'Assrt' }));
    // Addresses come as http and last a short while: asked for afresh each time, and over https.
    const res = await expectOk(await ctx.fetch(file.url.replace(/^http:/, 'https:')), 'Assrt');
    return { name: file.f, base64: await bytesToBase64(await res.arrayBuffer()) };
  },
};

export const PROVIDERS: SubtitleProvider[] = [openSubtitles, gestdown, subdl, jimaku, assrtNet, subsource, lrclib];
