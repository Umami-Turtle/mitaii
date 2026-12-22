/**
 * Messages between the two halves of the any-site adapter.
 *
 * The page-world half watches the page's own network requests for subtitle files and
 * streaming manifests that list subtitle tracks, and can fetch them with the page's
 * cookies. The extension-world half owns the overlay. They share only the DOM.
 */

/** A subtitle track the page's player downloaded or announced. */
export interface PageTrack {
  id: string;
  /**
   * `file`: one subtitle file. `hls`: an HLS subtitle playlist made of segments. `player`: a
   * track in a known player's own list (Vidstack), which loads it when it is selected.
   */
  kind: 'file' | 'hls' | 'player';
  url: string;
  /** Language the page declared for the track, if any. */
  lang?: string;
  label?: string;
}

/** One piece of a segmented subtitle track, and how far to move its times. */
export interface TrackSegment {
  text: string;
  shiftMs: number;
}

/** A timed line as a player holds it: seconds, text with its tags. */
export interface RawCue {
  start: number;
  end: number;
  text: string;
}

export type PageRequest =
  | { cmd: 'list' }
  | { cmd: 'load'; id: string }
  /** A `<track>` element's file, fetched from inside the page (its `blob:` URLs only work there). */
  | { cmd: 'fetch'; url: string }
  /** Hide (or give back) captions a player draws itself, while mitaii shows the line. */
  | { cmd: 'playerCaptions'; hidden: boolean }
  /** W63 (ACQ-14): the sound tracks a known player lists. */
  | { cmd: 'audio' }
  /** Whether the site is on: until told, requests are watched; when off, the page is left alone. */
  | { cmd: 'active'; active: boolean };

export type PageReply =
  | { ok: true; tracks: PageTrack[]; player?: string; playing?: import('./adapters/media-server.ts').Playing }
  | { ok: true; audio: import('./watch/dubbed.ts').AudioTrack[] }
  | { ok: true; name: string; text?: string; segments?: TrackSegment[]; cues?: RawCue[] }
  | { ok: true }
  | { ok: false; error: string };

export const TO_PAGE = 'mitaii:page:request';
export const FROM_PAGE = 'mitaii:page:reply';
/** Fired by the page-world half whenever it notices a new track. */
export const TRACK_FOUND = 'mitaii:page:track';
/** W71 (SUB-48): fired when a page that plays everything at one address starts something else (or learns its name). */
export const NOW_PLAYING = 'mitaii:page:playing';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' };

/** Cue text without its tags (<i>, <c.yellow>), entities decoded. Not via innerHTML: pages with Trusted Types forbid it. */
export function cueText(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
      e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m),
    );
}

let nextId = 1;

export function askPage<T extends PageReply>(request: PageRequest, timeoutMs = 30000): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      document.removeEventListener(FROM_PAGE, onReply);
      reject(new Error('the page did not answer in time'));
    }, timeoutMs);
    function onReply(event: Event) {
      const data = JSON.parse((event as CustomEvent<string>).detail) as { id: number; reply: T };
      if (data.id !== id) return;
      clearTimeout(timer);
      document.removeEventListener(FROM_PAGE, onReply);
      resolve(data.reply);
    }
    document.addEventListener(FROM_PAGE, onReply);
    document.dispatchEvent(new CustomEvent(TO_PAGE, { detail: JSON.stringify({ id, request }) }));
  });
}

const SUBTITLE_EXT = /\.(web)?vtt$|\.srt$|\.ass$|\.ssa$|\.ttml2?$|\.dfxp$|\.sbv$/i;
const SUBTITLE_TYPE = /text\/vtt|x-subrip|ttml|x-ass|x-ssa/i;

/** True when a response looks like a subtitle file, from its address or content type. */
export function looksLikeSubtitles(url: string, contentType = ''): boolean {
  try {
    return SUBTITLE_EXT.test(new URL(url, 'https://x/').pathname) || SUBTITLE_TYPE.test(contentType);
  } catch {
    return false;
  }
}

/** An XML response, which may be subtitles that only their body gives away (`looksLikeTtml`). */
export function looksLikeXml(contentType = ''): boolean {
  return /[/+]xml\b/i.test(contentType);
}

/**
 * True for a TTML document (EBU-TT-D, IMSC, DFXP) whatever its address and type: ARD Mediathek's
 * player fetches its subtitles as `text/xml` from an address without an extension (W29).
 */
export function looksLikeTtml(text: string): boolean {
  const head = text.slice(0, 3000);
  return /<(?:[\w-]+:)?tt[\s>]/.test(head) && head.includes('http://www.w3.org/ns/ttml');
}

export function looksLikeHls(url: string, contentType = ''): boolean {
  try {
    return /\.m3u8$/i.test(new URL(url, 'https://x/').pathname) || /mpegurl/i.test(contentType);
  } catch {
    return false;
  }
}

export function looksLikeDash(url: string, contentType = ''): boolean {
  try {
    return /\.mpd$/i.test(new URL(url, 'https://x/').pathname) || /dash\+xml/i.test(contentType);
  } catch {
    return false;
  }
}

/** Attributes of an HLS tag line, e.g. `TYPE=SUBTITLES,LANGUAGE="de",URI="subs/de.m3u8"`. */
export function hlsAttributes(line: string): Record<string, string> {
  const out: Record<string, string> = {};
  const body = line.slice(line.indexOf(':') + 1);
  for (const m of body.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) out[m[1]!] = m[2]!.replace(/^"|"$/g, '');
  return out;
}

export interface HlsSubtitleMedia {
  url: string;
  lang?: string;
  name?: string;
  forced: boolean;
}

/** Subtitle renditions listed in an HLS master playlist. */
export function hlsSubtitleMedia(playlist: string, base: string): HlsSubtitleMedia[] {
  const out: HlsSubtitleMedia[] = [];
  for (const line of playlist.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-MEDIA:')) continue;
    const a = hlsAttributes(line);
    if (a.TYPE !== 'SUBTITLES' || !a.URI) continue;
    out.push({ url: new URL(a.URI, base).href, lang: a.LANGUAGE || undefined, name: a.NAME || undefined, forced: a.FORCED === 'YES' });
  }
  return out;
}

/** Segment addresses in an HLS media playlist. */
export function hlsSegments(playlist: string, base: string): string[] {
  return playlist
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => new URL(l, base).href);
}

/** True for a media playlist whose segments are subtitle files. */
export function isSubtitlePlaylist(playlist: string, base: string): boolean {
  if (!playlist.includes('#EXTINF')) return false;
  const segments = hlsSegments(playlist, base);
  return segments.length > 0 && segments.every((s) => looksLikeSubtitles(s));
}

/**
 * Seconds to move a WebVTT segment's times by, from its `X-TIMESTAMP-MAP` header
 * (`MPEGTS:900000,LOCAL:00:00:00.000`): the stream clock, at 90 kHz, against the file's own.
 */
export function timestampMapSeconds(vtt: string): number | undefined {
  const m = /X-TIMESTAMP-MAP=([^\r\n]*)/.exec(vtt.slice(0, 500));
  if (!m) return undefined;
  const mpegts = /MPEGTS:(\d+)/.exec(m[1]!);
  const local = /LOCAL:(?:(\d+):)?(\d+):(\d+)[.,](\d+)/.exec(m[1]!);
  if (!mpegts) return undefined;
  const localSec = local ? Number(local[1] ?? 0) * 3600 + Number(local[2]) * 60 + Number(local[3]) + Number(`0.${local[4]}`) : 0;
  return Number(mpegts[1]) / 90000 - localSec;
}

export interface DashTextTrack {
  url: string;
  lang?: string;
  label?: string;
}

/** Text tracks in a DASH manifest that are single plain files (segmented ones are not handled). */
export function dashTextTracks(mpd: string, base: string): DashTextTrack[] {
  const doc = new DOMParser().parseFromString(mpd, 'application/xml');
  const out: DashTextTrack[] = [];
  const mpdBase = doc.querySelector('MPD > BaseURL')?.textContent?.trim();
  const root = mpdBase ? new URL(mpdBase, base).href : base;
  for (const set of doc.querySelectorAll('AdaptationSet')) {
    const mime = set.getAttribute('mimeType') ?? '';
    const isText = set.getAttribute('contentType') === 'text' || /vtt|ttml/.test(mime);
    if (!isText) continue;
    for (const rep of set.querySelectorAll('Representation')) {
      const repMime = rep.getAttribute('mimeType') ?? mime;
      if (/mp4/.test(repMime)) continue; // subtitles boxed in MP4 segments
      if (rep.querySelector('SegmentTemplate, SegmentList') || set.querySelector('SegmentTemplate, SegmentList')) continue;
      const file = rep.querySelector('BaseURL')?.textContent?.trim();
      if (!file) continue;
      out.push({ url: new URL(file, root).href, lang: set.getAttribute('lang') ?? undefined, label: set.querySelector('Label')?.textContent ?? undefined });
    }
  }
  return out;
}

/** A WebVTT map of preview images for the seek bar (sprite file and `#xywh=` box per cue): not subtitles. */
export function looksLikeThumbnails(text: string): boolean {
  if (text.includes('#xywh=')) return true;
  return (text.match(/^\S+\.(?:jpe?g|png|webp|avif)(?:\?\S*)?\s*$/gim)?.length ?? 0) >= 3;
}

/** A label for a file found on the network: its name, unless that is only a hash or an id. */
export function fileLabel(url: string): string | undefined {
  let name: string;
  try {
    name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
  } catch {
    return undefined;
  }
  const stem = name.replace(/\.[a-z0-9]{2,5}$/i, '');
  return !stem || /^[0-9a-f-]{16,}$/i.test(stem) || /^[A-Za-z0-9_-]{24,}$/.test(stem) ? undefined : name;
}

/**
 * Fetches a subtitle file or playlist from inside the page, the way players do. Most video CDNs answer
 * `Access-Control-Allow-Origin: *`, and browsers refuse such an answer to a request that carries
 * cookies, so the file is asked for without the page's cookies first; only when that fails is it
 * asked for with them (sites that keep files behind a session). Found on Joyn and Arte, where every
 * listed subtitle file failed with "Failed to fetch" (packages/e2e probe, docs/drm-sites.md).
 */
export async function fetchTrackText(url: string, fetcher: typeof fetch = fetch): Promise<string> {
  let problem: unknown;
  try {
    const response = await fetcher(url);
    if (response.ok) return await response.text();
    problem = new Error(`the site answered ${response.status}`);
  } catch (error) {
    problem = error;
  }
  try {
    const response = await fetcher(url, { credentials: 'include' });
    if (response.ok) return await response.text();
  } catch {
    // Report the first problem: it is the one players meet too.
  }
  throw problem;
}
