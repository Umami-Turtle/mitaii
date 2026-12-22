/**
 * YouTube adapter, page-world half.
 *
 * YouTube only serves captions to requests carrying a token its player mints per video;
 * a plain request for a caption URL returns an empty body. So we never build caption
 * requests from scratch: we watch the player make one, then reuse that URL (token
 * included) for other languages of the same video.
 */
import { FROM_PAGE, TO_PAGE, type BridgeReply, type BridgeRequest, type CaptionTrack } from '../lib/youtube-bridge.ts';
import { pageEndpoints } from '../lib/adapters/profiles/page.ts'; // W71 (PLAT-11)
import type { AudioTrack } from '../lib/watch/dubbed.ts'; // W63
import { installAheadPage } from '../lib/ocr/ahead/page.ts'; // W39

/** W63 (ACQ-14): a sound track as YouTube's player response lists it ("en.4", "English original"). */
interface YtAudio {
  id?: string;
  displayName?: string;
  audioIsDefault?: boolean;
  isAutoDubbed?: boolean;
}

interface Player extends HTMLElement {
  getAudioTrack?: () => unknown;
  getVideoData?: () => { video_id?: string };
  getPlayerResponse?: () => { streamingData?: { adaptiveFormats?: { audioTrack?: YtAudio }[] }; captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: { languageCode: string; kind?: string; name?: { simpleText?: string } }[] } } };
  getOption?: (module: string, option: string) => unknown;
  setOption?: (module: string, option: string, value: unknown) => void;
  loadModule?: (module: string) => void;
  isSubtitlesOn?: () => boolean;
  toggleSubtitlesOn?: () => void;
}

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    installAheadPage(); // W39: reading burned-in subtitles ahead of playback (lib/ocr/ahead)
    const endpoint = pageEndpoints();
    /** A caption URL the player itself requested, per video. Ads have their own video ids. */
    const templates = new Map<string, string>();
    /** W71 (SUB-50): the same without a token, as YouTube Music's player asks: used when none with a token comes. */
    const plain = new Map<string, string>();
    const waiters = new Map<string, (() => void)[]>();

    const remember = (rawUrl: string) => {
      try {
        const url = new URL(rawUrl, location.origin);
        const videoId = url.searchParams.get('v');
        if (!url.pathname.includes(endpoint('captions', '/api/timedtext')) || !videoId) return;
        if (!url.searchParams.get('pot')) return void plain.set(videoId, url.href);
        templates.set(videoId, url.href);
        for (const wake of waiters.get(videoId) ?? []) wake();
        waiters.delete(videoId);
      } catch {
        // Not a URL we understand; ignore.
      }
    };

    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
      remember(String(url));
      return (open as (...args: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof open;

    const nativeFetch = window.fetch;
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      remember(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return nativeFetch.call(this, input, init);
    };

    const player = () => document.getElementById('movie_player') as Player | null;

    function listTracks(p: Player): CaptionTrack[] {
      const tracks = p.getPlayerResponse?.()?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
      return tracks.map((t) => ({ languageCode: t.languageCode, kind: t.kind, name: t.name?.simpleText }));
    }

    /** W63 (ACQ-14): the video's sound tracks. The one playing is an object with short names: its id is looked for in it. */
    function listAudio(p: Player): AudioTrack[] {
      const found = new Map<string, YtAudio>();
      for (const f of p.getPlayerResponse?.()?.streamingData?.adaptiveFormats ?? []) if (f.audioTrack?.id) found.set(f.audioTrack.id, f.audioTrack);
      if (found.size < 2) return [];
      const ids = (value: unknown, depth = 0): string | undefined => {
        if (typeof value === 'string') return found.has(value) ? value : undefined;
        if (!value || typeof value !== 'object' || depth > 2) return undefined;
        for (const v of Object.values(value)) {
          const id = ids(v, depth + 1);
          if (id) return id;
        }
        return undefined;
      };
      let playing: string | undefined;
      try {
        playing = ids(p.getAudioTrack?.());
      } catch {
        // Not known: the default one, then.
      }
      playing ??= [...found.values()].find((a) => a.audioIsDefault)?.id;
      const originals = [...found.values()].filter((a) => /\.4$/.test(a.id!));
      return [...found.values()].map((a) => ({ name: a.displayName ?? a.id!, lang: a.id!.split('.')[0], on: a.id === playing, ...(originals.length === 1 && { original: a === originals[0] }), ...(a.isAutoDubbed && { dubbed: true }) }));
    }

    /** Get a caption URL for this video, making the player request one if it has not yet. */
    async function template(p: Player, videoId: string, track: CaptionTrack): Promise<string> {
      const known = templates.get(videoId);
      if (known) return known;
      const arrived = new Promise<void>((resolve) => waiters.set(videoId, [...(waiters.get(videoId) ?? []), resolve]));
      p.loadModule?.('captions');
      if (!p.isSubtitlesOn?.()) p.toggleSubtitlesOn?.();
      p.setOption?.('captions', 'track', { languageCode: track.languageCode });
      const timeout = new Promise<void>((_, reject) => setTimeout(() => reject(new Error('the player did not request captions')), 10000));
      await Promise.race([arrived, timeout]).catch((error) => {
        if (!plain.has(videoId)) throw error;
      });
      return templates.get(videoId) ?? plain.get(videoId)!;
    }

    async function answer(request: BridgeRequest): Promise<BridgeReply> {
      const p = player();
      const videoId = p?.getVideoData?.().video_id;
      if (!p || !videoId) return { ok: false, error: 'no video player on this page' };
      if (request.cmd === 'audio') return { ok: true, videoId, audio: listAudio(p) };
      if (request.cmd === 'tracks') return { ok: true, videoId, tracks: listTracks(p) };

      const url = new URL(await template(p, videoId, request.track));
      url.searchParams.set('lang', request.track.languageCode);
      url.searchParams.set('fmt', 'json3');
      if (request.track.kind) url.searchParams.set('kind', request.track.kind);
      else url.searchParams.delete('kind');
      url.searchParams.delete('name');
      if (request.tlang) url.searchParams.set('tlang', request.tlang);
      else url.searchParams.delete('tlang');
      const res = await nativeFetch(url);
      const body = await res.text();
      if (!res.ok || !body) return { ok: false, error: `YouTube returned no captions (HTTP ${res.status})` };
      return { ok: true, videoId, body };
    }

    document.addEventListener(TO_PAGE, (event) => {
      const { id, request } = JSON.parse((event as CustomEvent<string>).detail) as { id: number; request: BridgeRequest };
      answer(request)
        .catch((error): BridgeReply => ({ ok: false, error: error instanceof Error ? error.message : String(error) }))
        .then((reply) => document.dispatchEvent(new CustomEvent(FROM_PAGE, { detail: JSON.stringify({ id, reply }) })));
    });
  },
});
