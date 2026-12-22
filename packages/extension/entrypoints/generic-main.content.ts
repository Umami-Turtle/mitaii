/**
 * Any-site adapter, page-world half.
 *
 * Watches the page's own requests for subtitle files and for streaming manifests (HLS,
 * DASH) that list subtitle tracks. Subtitle files are kept as the page received them, so
 * nothing has to be fetched again without the page's cookies or tokens; tracks that are
 * only listed are fetched on request, from inside the page.
 *
 * It also asks known players (lib/players.ts) for their subtitle lists.
 *
 * Registered at run time for the hosts the learner granted (see lib/sites.ts). With players
 * embedded from other hosts that means every host, so until the extension-world half says the
 * tab's site is on, requests are only watched; if it is off, the page is left alone.
 */
import {
  dashTextTracks,
  fetchTrackText,
  fileLabel,
  FROM_PAGE,
  hlsSegments,
  hlsSubtitleMedia,
  isSubtitlePlaylist,
  looksLikeDash,
  looksLikeHls,
  looksLikeSubtitles,
  looksLikeTtml,
  looksLikeXml,
  looksLikeThumbnails,
  NOW_PLAYING,
  timestampMapSeconds,
  TO_PAGE,
  TRACK_FOUND,
  type PageReply,
  type PageRequest,
  type PageTrack,
  type TrackSegment,
} from '../lib/page-tracks.ts';
import { PLAYERS, type PlayerAdapter } from '../lib/players.ts';
import { installBilibiliPage } from '../lib/adapters/bilibili-page.ts';
import { isBilibiliHost } from '../lib/adapters/bilibili-urls.ts';
import { isNetflixHost } from '../lib/adapters/netflix-bridge.ts';
import { installNetflixPage } from '../lib/adapters/netflix-page.ts';
import { isPlaybackInfo, itemPage, readItem, readPlayback, SERVER_SUBTITLE, type Playing } from '../lib/adapters/media-server.ts'; // W71 (SUB-48)
import { ARD_FILE, ARD_ITEM, ardId, isArd, overhearWetv, readArd, readIqiyi, readWetv, readZdf, WETV_ANSWER, ZDF_ANSWER, type Programme } from '../lib/adapters/broadcasters.ts'; // W71 (SUB-45)
import { pageEndpoints } from '../lib/adapters/profiles/page.ts';
import type { AudioTrack } from '../lib/watch/dubbed.ts'; // W71
import { installAheadPage } from '../lib/ocr/ahead/page.ts'; // W39

/** Larger bodies are not subtitles. */
const MAX_BODY = 8 * 1024 * 1024;
/** Files kept before the site is known to be on: enough for a player's languages. */
const MAX_EARLY_FILES = 40;
const PLAYER_POLL_MS = 2000;

export default defineContentScript({
  matches: [],
  registration: 'runtime',
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    const win = window as unknown as { __mitaiiPage?: boolean };
    if (win.__mitaiiPage) return;
    win.__mitaiiPage = true;
    // W39: reading burned-in subtitles ahead of playback (lib/ocr/ahead); never on Netflix (protected).
    if (!isNetflixHost(location.hostname)) installAheadPage();
    // W30 (SUB-43): Bilibili's own pages have an adapter of their own (its page-world half).
    if (window.top === window && isBilibiliHost(location.hostname)) return void installBilibiliPage();
    // W33 (SUB-41): Netflix has an adapter of its own (lib/adapters/netflix*.ts); its player is in the top frame.
    if (isNetflixHost(location.hostname)) return void (window === top && installNetflixPage());

    const nativeFetch = window.fetch.bind(window);
    const tracks = new Map<string, PageTrack & { text?: string; player?: PlayerAdapter; key?: string }>();
    /** Undefined until the extension-world half says whether this tab's site is on. */
    let active: boolean | undefined;
    const seenUrls = new Set<string>();
    /** Segment addresses of known HLS subtitle playlists: their files are parts, not tracks. */
    const segmentUrls = new Set<string>();
    let nextId = 1;

    function add(track: Omit<PageTrack, 'id'> & { text?: string; player?: PlayerAdapter; key?: string }): void {
      if (active === false || seenUrls.has(track.url)) return;
      if (active === undefined && tracks.size >= MAX_EARLY_FILES) return;
      seenUrls.add(track.url);
      const full = { ...track, id: `p${nextId++}` };
      tracks.set(full.id, full);
      const { text: _text, player: _player, key: _key, ...visible } = full;
      document.dispatchEvent(new CustomEvent(TRACK_FOUND, { detail: JSON.stringify(visible) }));
    }

    // W71 (SUB-48): what a home media server's player plays, and its sound tracks.
    let playing: Playing | undefined;
    /** Its site named every subtitle there is: files the player loads are those, or pieces of them. */
    let listComplete = false;
    let serverAudio: AudioTrack[] = [];

    /** Something else plays on the same page: what is listed belongs to the film before. */
    function startPlaying(now: Playing): () => void {
      playing = now;
      listComplete = false;
      tracks.clear();
      seenUrls.clear();
      segmentUrls.clear();
      const tell = () => void document.dispatchEvent(new CustomEvent(NOW_PLAYING, { detail: JSON.stringify(now) }));
      tell();
      return tell;
    }

    // W71 (SUB-45): ARD has its answer about a programme in the page itself: asked for once more, once per programme.
    const endpoint = pageEndpoints();
    let asked: string | undefined;
    async function askArd(): Promise<void> {
      const id = active && isArd(location.hostname) ? ardId(location.pathname) : undefined;
      if (!id || id === asked) return;
      asked = id;
      const text = await fetchTrackText(`${endpoint('item', ARD_ITEM)}${id}?embedded=true&mcV6=true`, nativeFetch);
      if (asked === id && active) showProgramme(readArd(id, location.href, text));
    }
    function showProgramme(found: Programme | undefined): void {
      if (!found?.tracks.length || active === false) return;
      if (playing?.id !== found.playing.id) startPlaying(found.playing);
      for (const { hls, ...t } of found.tracks) add({ kind: hls ? 'hls' : 'file', ...t });
      listComplete = true;
    }

    // W71 (SUB-77): WeTV's list of subtitles comes through a script tag, not a request that can be read.
    if (/(?:^|\.)wetv\.vip$/.test(location.hostname)) overhearWetv(document, window as unknown as Record<string, unknown>, (text) => showProgramme(readWetv(location.href, text)));

    function inspectPlayback(url: string, text: string): void {
      const found = readPlayback(url, text);
      if (!found || active === false) return;
      serverAudio = found.audio;
      if (playing?.id !== found.id) {
        const now: Playing = { id: found.id, url: itemPage(location.href, found.id) };
        const tell = startPlaying(now);
        // Its name, as the page itself would ask for it.
        const api = (window as unknown as { ApiClient?: { getItem?(user: string, id: string): Promise<object>; getCurrentUserId?(): string } }).ApiClient;
        void (async () => {
          const item = await api?.getItem?.(api.getCurrentUserId?.() ?? '', found.id);
          if (!item || playing !== now) return;
          Object.assign(now, readItem(item));
          tell();
        })().catch(() => {});
      }
      for (const t of found.tracks) add({ kind: 'file', ...t });
    }

    function fileName(url: string): string {
      try {
        return decodeURIComponent(new URL(url).pathname.split('/').pop() || url);
      } catch {
        return url;
      }
    }

    async function inspectHls(url: string, text: string): Promise<void> {
      for (const media of hlsSubtitleMedia(text, url)) {
        add({ kind: 'hls', url: media.url, lang: media.lang, label: [media.name, media.forced && '(forced)'].filter(Boolean).join(' ') || undefined });
      }
      if (isSubtitlePlaylist(text, url)) {
        for (const s of hlsSegments(text, url)) segmentUrls.add(s);
        if (!listComplete) add({ kind: 'hls', url });
      }
    }

    function inspect(url: string, contentType: string, text: string): void {
      if (!text || text.length > MAX_BODY) return;
      if (isPlaybackInfo(url)) return inspectPlayback(url, text); // W71
      if (WETV_ANSWER.test(url)) return showProgramme(readWetv(location.href, text)); // W71 (SUB-77)
      if (ZDF_ANSWER.test(url)) return showProgramme(readZdf(location.href, text)); // W71 (SUB-45)
      if (looksLikeHls(url, contentType) || text.startsWith('#EXTM3U')) return void inspectHls(url, text);
      if (looksLikeDash(url, contentType)) {
        try {
          for (const t of dashTextTracks(text, url)) add({ kind: 'file', url: t.url, lang: t.lang, label: t.label });
        } catch {
          // Not a manifest we can read.
        }
        return;
      }
      const iqiyi = looksLikeXml(contentType) ? readIqiyi(text) : undefined; // W71 (SUB-77)
      if (iqiyi) {
        // The next episode comes on the same page: a session of its own.
        const id = `iqiyi:${location.pathname}`;
        if (playing?.id !== id) startPlaying({ id, url: location.href.split(/[?#]/)[0]!, name: document.querySelector('.iqp-video-title')?.textContent?.trim() || undefined });
        return add({ kind: 'file', url, label: 'iQIYI', text: iqiyi });
      }
      // TTML served as plain XML (ARD Mediathek) is known only by its body.
      if (!(looksLikeSubtitles(url, contentType) || (looksLikeXml(contentType) && looksLikeTtml(text))) || segmentUrls.has(url) || (playing && (SERVER_SUBTITLE.test(url) || ARD_FILE.test(url)))) return;
      // A piece of a segmented track, met before its playlist: wait for the playlist.
      if (timestampMapSeconds(text) !== undefined || looksLikeThumbnails(text)) return;
      // W63 (SUB-75): a known player that just loaded the file knows its language and name: its entry comes first.
      pollPlayers();
      const listed = [...tracks.values()].find((t) => t.url === url);
      if (listed && listed.kind === 'file') listed.text ??= text;
      else if (!listComplete) add({ kind: 'file', url, label: fileLabel(url), text });
    }

    const interesting = (url: string, type = '') => active !== false && (isPlaybackInfo(url) || ZDF_ANSWER.test(url) || WETV_ANSWER.test(url) || looksLikeSubtitles(url, type) || looksLikeHls(url, type) || looksLikeDash(url, type) || looksLikeXml(type));

    /** Players found in this frame, and their tracks as sources. */
    function pollPlayers(): string | undefined {
      if (active === false) return undefined;
      let found: string | undefined;
      for (const player of PLAYERS) {
        try {
          if (!player.present()) continue;
          found ??= player.name;
          for (const t of player.tracks()) {
            if (t.url) add({ kind: 'file', url: t.url, lang: t.lang, label: t.label });
            else add({ kind: 'player', url: `player:${t.key}`, lang: t.lang, label: t.label, player, key: t.key });
          }
        } catch {
          // A player in a state we do not understand: never break the page.
        }
      }
      return found;
    }
    const look = () => {
      pollPlayers();
      void askArd().catch(() => {}); // The page's own way still works: its player's subtitles, once turned on.
    };
    let playerTimer: ReturnType<typeof setInterval> | undefined = setInterval(look, PLAYER_POLL_MS);

    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      const promise = nativeFetch(input, init);
      promise.then(
        (res) => {
          const type = res.headers.get('content-type') ?? '';
          const url = res.url || (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
          if (!interesting(url, type)) return;
          const size = Number(res.headers.get('content-length') ?? 0);
          if (size > MAX_BODY) return;
          res
            .clone()
            .text()
            .then((text) => inspect(url, type, text), () => {});
        },
        () => {},
      );
      return promise;
    } as typeof window.fetch;

    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
      const href = String(url);
      this.addEventListener('load', () => {
        try {
          const finalUrl = this.responseURL || new URL(href, location.href).href;
          const type = this.getResponseHeader('content-type') ?? '';
          if (!interesting(finalUrl, type)) return;
          let text = '';
          if (this.responseType === '' || this.responseType === 'text') text = this.responseText;
          else if (this.responseType === 'arraybuffer' && this.response) text = new TextDecoder().decode(this.response as ArrayBuffer);
          else if (this.responseType === 'blob' && this.response) return void (this.response as Blob).text().then((t) => inspect(finalUrl, type, t));
          inspect(finalUrl, type, text);
        } catch {
          // Never break the page's own request.
        }
      });
      return (open as (...args: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof open;

    async function loadHls(url: string): Promise<TrackSegment[]> {
      const playlist = await fetchTrackText(url, nativeFetch);
      const urls = hlsSegments(playlist, url);
      if (!urls.length) throw new Error('the subtitle playlist is empty');
      const bodies: string[] = new Array(urls.length);
      let next = 0;
      async function worker() {
        while (next < urls.length) {
          const i = next++;
          bodies[i] = await fetchTrackText(urls[i]!, nativeFetch);
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, urls.length) }, worker));
      // Segment times are moved onto the video's clock, taking the first segment as zero
      // the way players do; a constant error is fixed by the timing offset.
      const shifts = bodies.map((b) => timestampMapSeconds(b));
      const base = shifts.find((s) => s !== undefined) ?? 0;
      return bodies.map((text, i) => ({ text, shiftMs: Math.round(((shifts[i] ?? base) - base) * 1000) }));
    }

    async function answer(request: PageRequest): Promise<PageReply> {
      switch (request.cmd) {
        case 'active':
          active = request.active;
          if (!active) {
            tracks.clear();
            seenUrls.clear();
            clearInterval(playerTimer);
            playerTimer = undefined;
          } else {
            playerTimer ??= setInterval(look, PLAYER_POLL_MS);
            look();
          }
          return { ok: true };
        case 'list': {
          const player = pollPlayers();
          return { ok: true, player, playing, tracks: [...tracks.values()].map(({ text: _t, player: _p, key: _k, ...t }) => t) };
        }
        case 'fetch':
          return { ok: true, name: fileName(request.url), text: await fetchTrackText(request.url, nativeFetch) };
        case 'playerCaptions':
          for (const player of PLAYERS) if (player.present()) player.setCaptionsHidden(request.hidden);
          return { ok: true };
        case 'audio': // W63 (ACQ-14)
          return { ok: true, audio: active === false ? [] : (PLAYERS.filter((p) => p.audio && p.present()).map((p) => p.audio!()).find((a) => a.length) ?? serverAudio) };
      }
      const track = tracks.get(request.id);
      if (!track) return { ok: false, error: 'that track is gone' };
      const name = track.label ?? fileName(track.url);
      if (track.kind === 'player') return { ok: true, name, cues: await track.player!.load(track.key!) };
      if (track.kind === 'hls') return { ok: true, name, segments: await loadHls(track.url) };
      const text = track.text ?? (await fetchTrackText(track.url, nativeFetch));
      return { ok: true, name, text };
    }

    document.addEventListener(TO_PAGE, (event) => {
      const { id, request } = JSON.parse((event as CustomEvent<string>).detail) as { id: number; request: PageRequest };
      answer(request)
        .catch((error): PageReply => ({ ok: false, error: error instanceof Error ? error.message : String(error) }))
        .then((reply) => document.dispatchEvent(new CustomEvent(FROM_PAGE, { detail: JSON.stringify({ id, reply }) })));
    });
  },
});
