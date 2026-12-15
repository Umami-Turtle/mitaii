/**
 * Netflix (SUB-41): reading what Netflix's player knows about a title, as plain data. Used by
 * both halves of the adapter: the page-world hook (`netflix-page.ts`) turns what it captures into
 * `NetflixTrack`s; the extension-world half (`netflix.ts`) orders and labels them.
 *
 * Two sources describe a title's subtitles (docs/drm-sites.md, "Netflix", has the sources):
 *
 * - The manifest the player asks for when a title starts. Its `timedtexttracks` (older:
 *   `textTracks`) list every subtitle track with download addresses per format in
 *   `ttDownloadables` (older: `downloadables`), each as `downloadUrls: { cdnId: url }` or
 *   `urls: [{ url }]`. Formats: `webvtt-lssdh-ios8` (WebVTT), `dfxp-ls-sdh` (DFXP), `imsc1.1`
 *   (IMSC 1.1, TTML with ruby), `simplesdh` (simple TTML); `nflx-cmisc` is pictures of text.
 * - The player's own list (`getTimedTextTrackList()`), whose tracks get an address only once the
 *   player has loaded them ("hydrated"): `{ type: 'timedtext', trackId, urls: [{ url }] }` in the
 *   player's state, IMSC 1.1.
 *
 * Nothing here touches the page: these are pure functions over the shapes above, tested with
 * synthetic data in `test/netflix.test.ts`.
 */

/** Text formats, best first: WebVTT is the simplest to read; the TTML ones go through the same parser. */
export const TEXT_FORMATS = ['webvtt-lssdh-ios8', 'imsc1.1', 'dfxp-ls-sdh', 'simplesdh'] as const;
/** Formats that are pictures of the text, not text. */
export const IMAGE_FORMATS = ['nflx-cmisc'] as const;
/** What the manifest request asks for, so the text formats are offered at all. */
export const WANTED_PROFILES: readonly string[] = TEXT_FORMATS;

export type NetflixTrackKind = 'subtitles' | 'cc' | 'forced';

export interface NetflixTrack {
  /** Stable within one title: language, kind and a counter for repeats. */
  key: string;
  /** BCP 47 as Netflix gives it (`de`, `zh-Hant`, `pt-BR`). */
  lang: string;
  /** Netflix's own name for it when it gives one ("German [CC]"), else empty. */
  name: string;
  kind: NetflixTrackKind;
  /** A download address, when known. */
  url?: string;
  /** Which of `TEXT_FORMATS` the address is in. */
  format?: string;
  /** Only pictures of the text exist: nothing to read. */
  imageOnly?: boolean;
  /** The player's id for the track, used to make the player load an address for it. */
  trackId?: string;
  /** Listed by the manifest only because hidden languages were asked for (not in Netflix's menu). */
  hidden?: boolean;
}

/** What is known about the title playing, for its name on cards and searches. */
export interface NetflixTitle {
  id: string;
  title: string;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  /** A picture of the title, for cards (the video frames are black under DRM). */
  artwork?: string;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** The first address of a downloadable, in either shape. */
export function downloadUrl(downloadable: unknown): string | undefined {
  if (!isObject(downloadable)) return undefined;
  const { urls, downloadUrls } = downloadable;
  if (Array.isArray(urls)) {
    for (const u of urls) {
      const url = typeof u === 'string' ? u : isObject(u) ? str(u.url) : undefined;
      if (url) return url;
    }
  }
  if (isObject(downloadUrls)) for (const u of Object.values(downloadUrls)) if (str(u)) return u as string;
  return undefined;
}

function kindOf(track: Json): NetflixTrackKind {
  if (track.isForcedNarrative === true) return 'forced';
  const raw = String(track.rawTrackType ?? track.trackType ?? '').toLowerCase();
  return raw === 'closedcaptions' || raw === 'assistive' ? 'cc' : 'subtitles';
}

/** Gives each track a key that stays the same when the list is read again. */
function keyed(tracks: Omit<NetflixTrack, 'key'>[]): NetflixTrack[] {
  const seen = new Map<string, number>();
  return tracks.map((t) => {
    const base = `${t.lang}:${t.kind}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...t, key: n ? `${base}:${n}` : base };
  });
}

/** The manifest's result object, wherever it sits in a parsed reply; undefined for anything else. */
export function manifestOf(value: unknown): { movieId: string; tracks: unknown[] } | undefined {
  if (!isObject(value)) return undefined;
  const result = isObject(value.result) ? value.result : value;
  const list = result.timedtexttracks ?? result.textTracks;
  const movieId = result.movieId;
  if (!Array.isArray(list) || (typeof movieId !== 'number' && typeof movieId !== 'string')) return undefined;
  return { movieId: String(movieId), tracks: list };
}

/** The manifest's subtitle tracks, without the "Off" entry. */
export function tracksFromManifest(list: unknown[]): NetflixTrack[] {
  const out: Omit<NetflixTrack, 'key'>[] = [];
  for (const raw of list) {
    if (!isObject(raw) || raw.isNoneTrack === true) continue;
    const lang = str(raw.language) ?? str(raw.bcp47);
    if (!lang) continue;
    const downloadables = isObject(raw.ttDownloadables) ? raw.ttDownloadables : isObject(raw.downloadables) ? raw.downloadables : {};
    let url: string | undefined;
    let format: string | undefined;
    for (const f of TEXT_FORMATS) {
      url = downloadUrl(downloadables[f]);
      if (url) {
        format = f;
        break;
      }
    }
    const pictures = IMAGE_FORMATS.some((f) => f in downloadables) || raw.isImageBased === true;
    const trackId = str(raw.new_track_id) ?? str(raw.trackId) ?? str(raw.id);
    out.push({
      lang,
      name: str(raw.languageDescription) ?? str(raw.displayName) ?? '',
      kind: kindOf(raw),
      ...(url ? { url, format } : {}),
      ...(!url && pictures ? { imageOnly: true } : {}),
      ...(trackId ? { trackId } : {}),
    });
  }
  return keyed(out);
}

/** The player's own track list (`getTimedTextTrackList()`), with addresses where its state has them. */
export function tracksFromPlayer(list: unknown[], urls: Map<string, string> = new Map()): NetflixTrack[] {
  const out: Omit<NetflixTrack, 'key'>[] = [];
  for (const raw of list) {
    if (!isObject(raw) || raw.isNoneTrack === true) continue;
    const lang = str(raw.bcp47) ?? str(raw.language);
    if (!lang) continue;
    const trackId = str(raw.trackId);
    const url = trackId ? urls.get(trackId) : undefined;
    out.push({
      lang,
      name: str(raw.displayName) ?? '',
      kind: kindOf(raw),
      ...(url ? { url, format: 'imsc1.1' } : {}),
      ...(raw.isImageBased === true && !url ? { imageOnly: true } : {}),
      ...(trackId ? { trackId } : {}),
    });
  }
  return keyed(out);
}

/** The player's own entry for a track (to select it in the player), with the player's id for it. */
export function rawPlayerTrack(list: unknown[], track: Pick<NetflixTrack, 'key' | 'trackId'>): { raw: unknown; trackId?: string } | undefined {
  const usable = list.filter((raw) => isObject(raw) && raw.isNoneTrack !== true && Boolean(str(raw.bcp47) ?? str(raw.language)));
  const own = tracksFromPlayer(usable);
  let i = track.trackId ? own.findIndex((t) => t.trackId === track.trackId) : -1;
  if (i < 0) i = own.findIndex((t) => t.key === track.key);
  return i < 0 ? undefined : { raw: usable[i], trackId: own[i]!.trackId };
}

/**
 * Adds what the player knows to the manifest's list: an address for a track the manifest left
 * without one, the player's id, and tracks the manifest did not list at all. The player's list is
 * its menu, so a manifest track missing from it is one Netflix hides.
 */
export function mergeTracks(manifest: NetflixTrack[], player: NetflixTrack[]): NetflixTrack[] {
  if (!manifest.length) return player;
  // Forced tracks (on-screen text only) are never in the menu: the player picks them by itself.
  const merged = manifest.map((t) => (player.length && t.kind !== 'forced' && !player.some((p) => p.key === t.key) ? { ...t, hidden: true } : { ...t }));
  for (const p of player) {
    const same = merged.find((m) => m.key === p.key);
    if (!same) {
      merged.push(p);
      continue;
    }
    same.trackId ??= p.trackId;
    if (!same.url && p.url) {
      same.url = p.url;
      same.format = p.format;
      delete same.imageOnly;
    }
  }
  return merged;
}

/**
 * Walks the player's state for subtitle addresses: objects shaped `{ type: 'timedtext', trackId,
 * urls: [{ url }] }`, wherever they sit (their path in the minified state changes between
 * releases). Depth and node count are capped: the state is large.
 */
export function findTimedTextUrls(root: unknown, maxDepth = 20, maxNodes = 200_000): Map<string, string> {
  const urls = new Map<string, string>();
  const seen = new WeakSet<object>();
  const stack: [unknown, number][] = [[root, 0]];
  let visited = 0;
  while (stack.length && visited < maxNodes) {
    const [node, depth] = stack.pop()!;
    if (typeof node !== 'object' || node === null || depth > maxDepth || seen.has(node)) continue;
    if (node instanceof ArrayBuffer || ArrayBuffer.isView(node)) continue;
    seen.add(node);
    visited++;
    try {
      const n = node as Json;
      if (n.type === 'timedtext' && typeof n.trackId === 'string' && !urls.has(n.trackId)) {
        const url = downloadUrl(n);
        if (url) urls.set(n.trackId, url);
      }
      const children = Array.isArray(node) ? node : Object.keys(node).map((k) => (node as Json)[k]);
      for (const child of children) if (typeof child === 'object' && child !== null) stack.push([child, depth + 1]);
    } catch {
      // A getter that throws: skip it.
    }
  }
  return urls;
}

/** Netflix's `/metadata` reply (`{ video: … }`): the title, and for a show the playing episode. */
export function titleFromMetadata(value: unknown, wantedId?: string): NetflixTitle | undefined {
  const video = isObject(value) && isObject(value.video) ? value.video : undefined;
  if (!video) return undefined;
  const title = str(video.title);
  if (!title) return undefined;
  const artwork = artworkOf(video);
  if (video.type === 'show' && Array.isArray(video.seasons)) {
    const want = wantedId ?? String(video.currentEpisode ?? '');
    for (const season of video.seasons) {
      if (!isObject(season) || !Array.isArray(season.episodes)) continue;
      for (const episode of season.episodes) {
        if (!isObject(episode) || String(episode.id ?? episode.episodeId) !== want) continue;
        return {
          id: want,
          title,
          season: typeof season.seq === 'number' ? season.seq : undefined,
          episode: typeof episode.seq === 'number' ? episode.seq : undefined,
          episodeTitle: str(episode.title),
          artwork: artworkOf(episode) ?? artwork,
        };
      }
    }
    return undefined;
  }
  const id = String(video.id ?? '');
  if (wantedId && id && id !== wantedId) return undefined;
  return { id: id || wantedId || '', title, artwork };
}

/** The widest picture among the usual artwork fields of a metadata entry. */
function artworkOf(entry: Json): string | undefined {
  const pictures: { url: string; w: number }[] = [];
  for (const field of ['artwork', 'boxart', 'storyart', 'stills', 'thumbs']) {
    const list = entry[field];
    for (const item of Array.isArray(list) ? list : []) {
      if (!isObject(item)) continue;
      const url = str(item.url);
      if (url && /^https:\/\//.test(url)) pictures.push({ url, w: typeof item.w === 'number' ? item.w : 0 });
    }
    if (pictures.length) break;
  }
  return pictures.sort((a, b) => b.w - a.w)[0]?.url;
}

/** "Dark – S1:E3 „Vergangenheit und Gegenwart“" style name for cards and the manager. */
export function displayTitle(t: NetflixTitle | undefined): string {
  if (!t) return 'Netflix';
  if (t.season == null && t.episode == null) return t.title;
  const where = `S${t.season ?? '?'}:E${t.episode ?? '?'}`;
  return t.episodeTitle ? `${t.title} – ${where} ${t.episodeTitle}` : `${t.title} – ${where}`;
}

/** The title id in a `/watch/<id>` address. */
export function watchId(pathname: string): string | undefined {
  return /^\/watch\/(\d+)/.exec(pathname)?.[1];
}

/** Where a card's "Replay the moment" goes: the title at a second (`?t=`). */
export function momentUrl(id: string, seconds?: number): string {
  const base = `https://www.netflix.com/watch/${id}`;
  return seconds == null ? base : `${base}?t=${Math.max(0, Math.floor(seconds))}`;
}

const primary = (code: string) => code.toLowerCase().split('-')[0]!;

/**
 * The order tracks are offered in: the learner's language first (plain subtitles before captions
 * for the deaf, on-screen-text-only tracks last), then their own language, then the rest; tracks
 * that cannot be read go to the end. The session shows the first readable match.
 */
export function orderTracks(tracks: NetflixTrack[], target: string, native: string): NetflixTrack[] {
  const rank = (t: NetflixTrack) => {
    const lang = primary(t.lang) === primary(target) ? 0 : primary(t.lang) === primary(native) ? 1 : 2;
    const kind = t.kind === 'subtitles' ? 0 : t.kind === 'cc' ? 1 : 2;
    return (t.imageOnly ? 100 : 0) + lang * 10 + kind;
  };
  return tracks
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map(({ t }) => t);
}

/** What the manifest request is changed to ask for: text formats, hidden languages, the learner's language. */
export function adjustManifestRequest(data: unknown, targetLang: string | undefined): boolean {
  if (!isObject(data) || typeof data.url !== 'string' || !/manifest|licensedManifest/i.test(data.url)) return false;
  let changed = false;
  for (const value of Object.values(data)) {
    if (!isObject(value) || !(Array.isArray(value.profiles) || 'showAllSubDubTracks' in value)) continue;
    if (Array.isArray(value.profiles)) {
      for (const profile of WANTED_PROFILES) {
        if (!value.profiles.includes(profile)) {
          value.profiles.push(profile);
          changed = true;
        }
      }
    }
    if ('showAllSubDubTracks' in value && value.showAllSubDubTracks !== true) {
      value.showAllSubDubTracks = true;
      changed = true;
    }
    // Netflix now lists a language its menu hides only when it is the preferred one (Documented in
    // the subtitle downloader userscript, see docs/drm-sites.md).
    if (targetLang && value.preferredTextLocale !== targetLang) {
      value.preferredTextLocale = targetLang;
      changed = true;
    }
  }
  return changed;
}
