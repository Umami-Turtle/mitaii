/**
 * Online subtitle sources, as plug-ins behind one interface. Which sources exist, their
 * keys and limits are researched in docs/subtitle-sources.md.
 */
import { t } from '../i18n/index.ts';

/** W71 (ACQ-27): a series' ids are the show's, except AniList's, which is the season's. */
export interface TitleIds {
  imdb?: string;
  tmdb?: string;
  anilist?: string;
}

/** What is being looked for. */
export interface SubtitleQuery {
  title: string;
  year?: number;
  season?: number;
  episode?: number;
  /** W71 (SUB-50): a song, which only sources of lyrics know. */
  song?: { artist: string; seconds?: number };
  /** Primary language tag of the subtitles wanted. */
  lang: string;
  /** W71 (ACQ-27): the ids the work is known by, when they are certain. */
  ids?: TitleIds;
  /** W34 (ACQ-20): what the results are ranked against; not sent to the sources. */
  rank?: import('./rank.ts').RankContext;
}

export interface SubtitleResult {
  provider: string;
  /** The provider's own id for the file, opaque to everyone else. */
  id: string;
  /** Release or file name, to match against the video's version. */
  name: string;
  lang: string;
  /** What the provider thinks the result is: "Dark S01E01", "Frieren (2023)". */
  title?: string;
  hearingImpaired?: boolean;
  downloads?: number;
  /** Format or packaging when known ahead of the download (srt, ass, zip…). */
  format?: string;
  // W34 (ACQ-20): what ranking uses when the source tells it.
  /** Frame rate the file was timed to. */
  fps?: number;
  /** Translated by a machine (OpenSubtitles marks these). */
  machineTranslated?: boolean;
  /** Uploaded by someone the source trusts. */
  trusted?: boolean;
  /** Where the file's last line ends, once it was downloaded (for a preview). */
  durationMs?: number;
}

export interface Download {
  name: string;
  base64: string;
  /** W34 (ACQ-21): downloads the source still allows today, when it says. */
  remaining?: number;
  /** W63 (ACQ-25): when the source starts counting again. */
  resetAt?: number;
}

/** W63 (ACQ-25): the day's downloads are used up. */
export class DownloadsUsedUp extends Error {
  constructor(
    message: string,
    readonly resetAt?: number,
  ) {
    super(message);
  }
}

/** W63 (ACQ-25): the learner's session with the source was refused. */
export class SessionEnded extends Error {}

export interface ProviderContext {
  /** The learner's key for this source, if it needs one. */
  key?: string;
  /** W63 (ACQ-25): the learner's session with the source, and the server it belongs to. */
  account?: { token: string; host: string };
  fetch: typeof fetch;
}

export interface SubtitleProvider {
  id: string;
  name: string;
  /** Hosts the extension must be allowed to reach. */
  hosts: string[];
  /** `user`: works only with the learner's own key. `app`: needs mitaii's key (or the learner's, until mitaii has one). */
  key: 'none' | 'app' | 'user';
  /** W63 (LEGAL-05): the credit the source asks for, in its own words and language, shown with its results. */
  credit?: { text: string; lang: string; url: string };
  /** Where to get a key, shown next to the key field. */
  keyUrl?: string;
  /** Languages it is worth asking for; undefined means any. */
  languages?: string[];
  /** W71 (ACQ-27): it can be searched by these ids, more surely than by title. */
  ids?: (keyof TitleIds)[];
  /** W71 (SUB-50): it has song lyrics, and nothing else. */
  songs?: boolean;
  /** Whether it can answer this query at all (e.g. TV-only sources need an episode). */
  supports(query: SubtitleQuery): boolean;
  search(query: SubtitleQuery, ctx: ProviderContext): Promise<SubtitleResult[]>;
  download(result: SubtitleResult, ctx: ProviderContext): Promise<Download>;
}

/** Identifies mitaii to the sources; OpenSubtitles requires a named agent. */
export const USER_AGENT = 'mitaii v0.0.1';

export async function bytesToBase64(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** `attachment; filename=Dark.S01E01.de.srt` → `Dark.S01E01.de.srt` */
export function fileNameFrom(res: Response, fallback: string): string {
  const header = res.headers.get('content-disposition') ?? '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) return decodeURIComponent(star[1]!);
  const plain = /filename="?([^";]+)"?/i.exec(header);
  if (plain) return plain[1]!;
  try {
    return decodeURIComponent(new URL(res.url).pathname.split('/').pop() || fallback);
  } catch {
    return fallback;
  }
}

export async function expectOk(res: Response, source: string): Promise<Response> {
  if (res.ok) return res;
  let detail = '';
  try {
    const body = await res.text();
    detail = (JSON.parse(body) as { message?: string; error?: string; errmsg?: string }).message ?? body.slice(0, 120);
  } catch {
    // No body worth showing.
  }
  if (res.status === 401 || res.status === 403) throw new Error(t('errors.source.refused', { source, detail: detail || String(res.status) }));
  if (res.status === 429) throw new Error(t('errors.source.tooMany', { source }));
  const status = String(res.status);
  throw new Error(detail ? t('errors.source.httpDetail', { source, status, detail }) : t('errors.source.http', { source, status }));
}

export const normalizeTitle = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
