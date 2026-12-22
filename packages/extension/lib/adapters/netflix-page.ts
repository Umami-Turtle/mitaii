/**
 * Netflix adapter, page-world half (SUB-41). Installed by the any-site page script
 * (`entrypoints/generic-main.content.ts`) on netflix.com, at document start, before Netflix's
 * player asks for anything.
 *
 * - Reads the manifest as the player parses it (`JSON.parse`), keeping every title's subtitle
 *   tracks with their download addresses.
 * - Once mitaii is on for Netflix, changes the manifest request as it is written
 *   (`JSON.stringify`): asks for the text formats too, for all languages including those Netflix's
 *   menu hides, and for the learner's language in particular.
 * - Reads the title, season and episode from Netflix's `/metadata` replies, or from the player.
 * - Loads a track's file; a track the player has not given an address yet is selected in the
 *   player for a moment so it fetches one, then the previous track is put back.
 * - Seeks through the player's own API: setting `video.currentTime` breaks Netflix's player
 *   (error M7375).
 *
 * Every change to the page is wrapped so that a failure in mitaii's code never breaks Netflix's.
 */
import { fetchTrackText } from '../page-tracks.ts';
import { pageEndpoints } from './profiles/page.ts';
import { FROM_PAGE, SEEK, TO_PAGE, type NetflixReply, type NetflixRequest } from './netflix-bridge.ts';
import {
  adjustManifestRequest,
  findTimedTextUrls,
  manifestOf,
  mergeTracks,
  rawPlayerTrack,
  titleFromMetadata,
  tracksFromManifest,
  tracksFromPlayer,
  type NetflixTitle,
  type NetflixTrack,
} from './netflix-data.ts';

/** The parts of Netflix's player this uses (names from the player's public-looking API). */
interface NetflixPlayer {
  seek?(ms: number): unknown;
  getMovieId?(): number | string;
  getTimedTextTrackList?(): unknown[];
  getTimedTextTrack?(): unknown;
  setTimedTextTrack?(track: unknown): unknown;
}

interface NetflixGlobal {
  appContext?: {
    state?: {
      playerApp?: {
        getAPI?(): {
          videoPlayer?: { getAllPlayerSessionIds?(): string[]; getVideoPlayerBySessionId?(id: string): NetflixPlayer | undefined };
          getVideoMetadataByVideoId?(id: string | number): { getCurrentVideo?(): VideoApi | undefined } | undefined;
        };
        getState?(): { videoPlayer?: { cadmiumPlayerRepository?: { playersById?: Record<string, unknown> } } };
      };
    };
  };
}

interface VideoApi {
  getTitle?(): string;
  isEpisodic?(): boolean;
  getSeason?(): { _season?: { seq?: number } } | undefined;
  getEpisodeNumber?(): number;
  getEpisodeTitle?(): string;
}

interface Manifest {
  tracks: NetflixTrack[];
  /** Whether the request for it was changed to ask for hidden languages. */
  adjusted: boolean;
}

const HYDRATE_TIMEOUT_MS = 10_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function installNetflixPage(win: Window & typeof globalThis = window, doc: Document = document): void {
  const nativeParse = win.JSON.parse;
  const nativeStringify = win.JSON.stringify;
  const nativeFetch = win.fetch.bind(win);
  const endpoint = pageEndpoints(doc, 'netflix.com');
  const manifests = new Map<string, Manifest>();
  const metadata: unknown[] = [];
  let latest: string | undefined;
  let active: boolean | undefined;
  let targetLang: string | undefined;
  /** Whether the last manifest request went out changed (only known once one went out). */
  let lastRequestAdjusted = false;

  // ------------------------------------------------------------ manifest, as the player reads it

  win.JSON.parse = function (this: unknown, text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) {
    const value = nativeParse.call(win.JSON, text, reviver);
    try {
      const found = typeof value === 'object' && value !== null ? manifestOf(value) : undefined;
      if (found) {
        manifests.set(found.movieId, { tracks: tracksFromManifest(found.tracks), adjusted: lastRequestAdjusted });
        latest = found.movieId;
      }
    } catch {
      // Never let mitaii break Netflix.
    }
    return value;
  } as typeof JSON.parse;

  win.JSON.stringify = function (this: unknown, value: unknown, replacer?: never, space?: string | number) {
    try {
      const request = typeof value === 'object' && value !== null && typeof (value as { url?: unknown }).url === 'string' && (value as { url: string }).url.toLowerCase().includes(endpoint('manifest', 'manifest'));
      if (request) lastRequestAdjusted = active === true && adjustManifestRequest(value, targetLang);
    } catch {
      // as above
    }
    return nativeStringify.call(win.JSON, value, replacer, space);
  } as typeof JSON.stringify;

  // ------------------------------------------------------------ the title, from /metadata replies

  const keepMetadata = (data: unknown) => {
    metadata.unshift(data);
    metadata.length = Math.min(metadata.length, 8);
  };
  win.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const response = nativeFetch(input, init);
    try {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes(endpoint('metadata', '/metadata?'))) {
        void response
          .then((r) => r.clone().json())
          .then(keepMetadata)
          .catch(() => {});
      }
    } catch {
      // as above
    }
    return response;
  } as typeof fetch;
  const open = win.XMLHttpRequest.prototype.open;
  win.XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    try {
      if (String(url).includes(endpoint('metadata', '/metadata?'))) {
        this.addEventListener('load', () => {
          try {
            const body: unknown = this.responseType === 'json' ? this.response : this.responseType === '' || this.responseType === 'text' ? nativeParse(this.responseText) : undefined;
            if (body) keepMetadata(body);
          } catch {
            // not JSON
          }
        });
      }
    } catch {
      // as above
    }
    return (open as (...args: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof open;

  // ------------------------------------------------------------ the player

  const netflix = () => (win as unknown as { netflix?: NetflixGlobal }).netflix;
  const api = () => {
    try {
      return netflix()?.appContext?.state?.playerApp?.getAPI?.();
    } catch {
      return undefined;
    }
  };
  function sessionId(): string | undefined {
    const ids = api()?.videoPlayer?.getAllPlayerSessionIds?.() ?? [];
    return ids[ids.length - 1];
  }
  function player(): NetflixPlayer | undefined {
    const id = sessionId();
    return id ? api()?.videoPlayer?.getVideoPlayerBySessionId?.(id) : undefined;
  }
  function playerUrls(): Map<string, string> {
    try {
      const id = sessionId();
      const state = netflix()?.appContext?.state?.playerApp?.getState?.()?.videoPlayer;
      const root = (id && state?.cadmiumPlayerRepository?.playersById?.[id]) || state;
      return root ? findTimedTextUrls(root) : new Map();
    } catch {
      return new Map();
    }
  }
  function playerTracks(): NetflixTrack[] {
    try {
      return tracksFromPlayer(player()?.getTimedTextTrackList?.() ?? [], playerUrls());
    } catch {
      return [];
    }
  }

  function titleFor(id: string): NetflixTitle | undefined {
    for (const data of metadata) {
      const found = titleFromMetadata(data, id);
      if (found) return found;
    }
    try {
      const video = api()?.getVideoMetadataByVideoId?.(id)?.getCurrentVideo?.();
      const title = video?.getTitle?.();
      if (typeof title !== 'string' || !title) return undefined;
      if (!video?.isEpisodic?.()) return { id, title };
      const season = video.getSeason?.()?._season?.seq;
      const episode = video.getEpisodeNumber?.();
      return { id, title, season: typeof season === 'number' ? season : undefined, episode: typeof episode === 'number' ? episode : undefined, episodeTitle: video.getEpisodeTitle?.() || undefined };
    } catch {
      return undefined;
    }
  }

  /**
   * The title Netflix plays for `id`: an episode's id can differ from the address's. While the player
   * names a title whose manifest has not come yet (the next episode), there is none: never the last one.
   */
  function movieIdFor(id: string): string | undefined {
    if (manifests.has(id)) return id;
    let playing: number | string | undefined;
    try {
      playing = player()?.getMovieId?.();
    } catch {
      // no player yet
    }
    if (playing != null) return manifests.has(String(playing)) ? String(playing) : undefined;
    return latest;
  }

  function tracksFor(id: string): { movieId?: string; tracks: NetflixTrack[]; adjusted?: boolean } {
    const movieId = movieIdFor(id);
    const manifest = movieId ? manifests.get(movieId) : undefined;
    return { movieId, tracks: mergeTracks(manifest?.tracks ?? [], playerTracks()), adjusted: manifest?.adjusted };
  }

  // ------------------------------------------------------------ loading a track

  let hydrating: Promise<unknown> = Promise.resolve();

  /** Make the player fetch an address for a track by selecting it for a moment. */
  function hydrate(track: NetflixTrack): Promise<string> {
    const run = hydrating.then(async () => {
      const p = player();
      if (!p?.setTimedTextTrack || !p.getTimedTextTrackList) throw new Error('Netflix’s player is not ready');
      const found = rawPlayerTrack(p.getTimedTextTrackList() ?? [], track);
      const trackId = found?.trackId;
      if (!found || !trackId) throw new Error('Netflix’s player does not offer this track');
      const before = p.getTimedTextTrack?.();
      await p.setTimedTextTrack(found.raw);
      try {
        const until = Date.now() + HYDRATE_TIMEOUT_MS;
        while (Date.now() < until) {
          const url = playerUrls().get(trackId);
          if (url) return url;
          await sleep(250);
        }
        throw new Error('Netflix did not give an address for this track');
      } finally {
        if (before !== undefined) await Promise.resolve(p.setTimedTextTrack(before)).catch(() => {});
      }
    });
    hydrating = run.catch(() => {});
    return run;
  }

  async function load(id: string, key: string): Promise<{ body: string; name: string }> {
    const track = tracksFor(id).tracks.find((t) => t.key === key);
    if (!track) throw new Error('that track is gone');
    if (track.imageOnly) throw new Error('this track is pictures, not text');
    const url = track.url ?? (await hydrate(track));
    const body = await fetchTrackText(url, nativeFetch);
    const ext = (track.format ?? 'imsc1.1').startsWith('webvtt') ? 'vtt' : 'ttml';
    return { body, name: `netflix-${track.key.replace(/:/g, '-')}.${ext}` };
  }

  // ------------------------------------------------------------ the extension-world half's questions

  async function answer(request: NetflixRequest): Promise<NetflixReply> {
    switch (request.cmd) {
      case 'config':
        active = request.active;
        targetLang = request.targetLang;
        return { ok: true };
      case 'tracks': {
        const found = tracksFor(request.id);
        return { ok: true, ...found, title: titleFor(found.movieId ?? request.id) ?? titleFor(request.id), player: Boolean(player()) };
      }
      case 'load':
        return { ok: true, ...(await load(request.id, request.key)) };
    }
  }

  doc.addEventListener(TO_PAGE, (event) => {
    let parsed: { id: number; request: NetflixRequest };
    try {
      parsed = nativeParse((event as CustomEvent<string>).detail) as typeof parsed;
    } catch {
      return;
    }
    answer(parsed.request)
      .catch((error): NetflixReply => ({ ok: false, error: errorText(error) }))
      .then((reply) => doc.dispatchEvent(new CustomEvent(FROM_PAGE, { detail: nativeStringify({ id: parsed.id, reply }) })));
  });

  doc.addEventListener(SEEK, (event) => {
    const ms = Number((event as CustomEvent<string>).detail);
    if (!Number.isFinite(ms)) return;
    try {
      void Promise.resolve(player()?.seek?.(Math.max(0, Math.round(ms)))).catch(() => {});
    } catch {
      // The player is gone (the title changed); the next seek finds the new one.
    }
  });
}
