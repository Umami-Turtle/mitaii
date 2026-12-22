/**
 * Any-site adapter, extension-world half: finds the video on any page (iframes and
 * shadow DOM included), keeps the overlay over it, and lists every subtitle track it can
 * find for the session: the video's own text tracks, and files or streaming tracks the
 * page-world half saw the player download.
 *
 * Registered at run time for the granted hosts (see lib/sites.ts), in every frame, since
 * players often live in an iframe from another host. It runs only if the site of the tab
 * (the page in the address bar) is turned on.
 */
import type { Cue } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import { guessLanguage } from '../lib/language-guess.ts';
import { askPage, NOW_PLAYING, TRACK_FOUND, type PageReply, type PageTrack } from '../lib/page-tracks.ts';
import { loadSettings, send, type ParsedSubtitles, type Settings } from '../lib/protocol.ts';
import { VideoSession } from '../lib/session.ts';
import { Stage } from '../lib/stage.ts';
import { guessTitle } from '../lib/title-guess.ts';
import { vttVoices } from '../lib/overlay/lines.ts'; // W44
import { cueLine } from '../lib/lang-details/ruby.ts'; // W61 (LANG-64)
import { t } from '../lib/i18n/core.ts'; // W63
import { ensureOverlayI18n } from '../lib/overlay/i18n.ts'; // W63
import { startBilibili } from '../lib/adapters/bilibili.ts';
import { isBilibiliHost } from '../lib/adapters/bilibili-urls.ts';
import { isNetflixHost } from '../lib/adapters/netflix-bridge.ts';
import { startNetflix } from '../lib/adapters/netflix.ts';
import { takeMoment } from '../lib/adapters/moment.ts'; // W53 (PLAT-24)
import type { Playing } from '../lib/adapters/media-server.ts'; // W71 (SUB-48)
import { advertOver, somethingBefore } from '../lib/adapters/broadcasters.ts'; // W71 (SUB-45)
import { tellPage } from '../lib/adapters/profiles/page.ts'; // W71 (PLAT-11)
import { loadPageProfile, pageProfile } from '../lib/adapters/profiles/use.ts';
import { chosenVideo, pageKey, printOf, recognise, rememberVideo, type VideoPrint } from '../lib/adapters/video-memory.ts'; // W63 (SUB-68)

const names = new Intl.DisplayNames(['en'], { type: 'language' });
const languageName = (code: string) => names.of(code) ?? code;

/** Smaller videos are previews, adverts in a corner, or decoration. */
const MIN_WIDTH = 240;
const MIN_HEIGHT = 135;
const SCAN_MS = 1500;

type LoadReply = Extract<PageReply, { name: string }>;

/** Every video inside open shadow roots too; walking the whole tree is only done when needed. */
function findVideosDeep(root: Document | ShadowRoot = document, out: HTMLVideoElement[] = []): HTMLVideoElement[] {
  for (const v of root.querySelectorAll('video')) out.push(v);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const shadow = (node as Element).shadowRoot;
    if (shadow) findVideosDeep(shadow, out);
  }
  return out;
}

function area(v: HTMLVideoElement): number {
  const r = v.getBoundingClientRect();
  return r.width >= MIN_WIDTH && r.height >= MIN_HEIGHT ? r.width * r.height : 0;
}

/** The video the learner is watching: a playing one beats a paused one, then the largest. */
function pickVideo(videos: HTMLVideoElement[]): HTMLVideoElement | undefined {
  const usable = videos.filter((v) => area(v) > 0 && (v.currentSrc || v.src || v.readyState > 0));
  usable.sort((a, b) => Number(!b.paused) - Number(!a.paused) || area(b) - area(a));
  return usable[0];
}

function trackCues(track: TextTrack): Cue[] {
  return [...(track.cues ?? [])]
    .map((c) => {
      const raw = (c as VTTCue).text ?? '';
      const speaker = vttVoices(raw); // W44 (SUB-20): a WebVTT voice is the speaker's name
      return { startMs: Math.round(c.startTime * 1000), endMs: Math.round(c.endTime * 1000), ...cueLine(raw), ...(speaker && { speaker }) };
    })
    .filter((c) => c.text && c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs);
}

/** Text tracks load their cues only once they are not disabled; hidden loads them without drawing. */
async function readTextTrack(track: TextTrack): Promise<Cue[]> {
  if (track.mode !== 'showing') track.mode = 'hidden';
  for (let i = 0; i < 40 && !track.cues?.length; i++) await new Promise((r) => setTimeout(r, 250));
  return trackCues(track);
}

async function parse(text: string, name?: string): Promise<ParsedSubtitles> {
  return send({ type: 'parseSubtitles', text, name });
}

export default defineContentScript({
  matches: [],
  registration: 'runtime',
  allFrames: true,
  runAt: 'document_idle',
  main() {
    const win = window as unknown as { __mitaiiGeneric?: boolean };
    if (win.__mitaiiGeneric) return;
    win.__mitaiiGeneric = true;
    // W30 (SUB-43): Bilibili's own pages have an adapter of their own.
    if (window.top === window && isBilibiliHost(location.hostname)) return startBilibili();
    // W33 (SUB-41): Netflix has an adapter of its own (lib/adapters/netflix.ts).
    if (isNetflixHost(location.hostname)) return void (window === top && startNetflix());

    let settings: Settings | undefined;
    let video: HTMLVideoElement | undefined;
    let stage: Stage | undefined;
    let session: VideoSession | undefined;
    const pageTracks = new Map<string, PageTrack>();
    /** Text tracks already offered to the current session. */
    let textTracks = new WeakSet<TextTrack>();
    let hiddenTracks: TextTrack[] = [];
    let onAddTrack: (() => void) | undefined;
    /** A known player keeps the real list (lib/players.ts); the video's text tracks only mirror it. */
    let player: string | undefined;
    let playerCaptionsHidden = false;
    /** W71 (SUB-48): what a home media server plays; its page has one address for everything. */
    let playing: Playing | undefined;

    function stop(): void {
      if (video && onAddTrack) video.textTracks.removeEventListener('addtrack', onAddTrack);
      onAddTrack = undefined;
      textTracks = new WeakSet();
      session?.destroy();
      stage?.destroy();
      session = undefined;
      stage = undefined;
      video = undefined;
      // Give the site its own subtitles back.
      for (const t of hiddenTracks) if (t.mode === 'hidden') t.mode = 'showing';
      hiddenTracks = [];
      if (playerCaptionsHidden) void askPage({ cmd: 'playerCaptions', hidden: false }).catch(() => {});
      playerCaptionsHidden = false;
    }

    /** From now on the player's list is the source: drop the mirrored text tracks. */
    function usePlayer(name: string): void {
      if (player) return;
      player = name;
      if (!session || !video) return;
      [...video.textTracks].forEach((_, i) => session!.removeSource(`t${i}`));
    }

    function addPageTrack(track: PageTrack): void {
      pageTracks.set(track.id, track);
      if (track.kind === 'player') usePlayer('player');
      if (!session) return;
      const label = track.label ?? (track.kind === 'hls' ? 'Streaming subtitles' : track.kind === 'player' ? 'Player track' : 'Subtitle file');
      session.addSource(
        { id: track.id, label, lang: track.lang, origin: track.kind === 'player' ? 'page' : 'network', url: track.url }, // url: W34 (SUB-76)
        async () => {
          const reply = await askPage<LoadReply | Extract<PageReply, { ok: false }>>({ cmd: 'load', id: track.id });
          if (!reply.ok) throw new Error(reply.error);
          if (reply.cues) {
            const cues = reply.cues
              .map((c) => ({ startMs: Math.round(c.start * 1000), endMs: Math.round(c.end * 1000), ...cueLine(c.text) }))
              .filter((c) => c.text && c.endMs > c.startMs)
              .sort((a, b) => a.startMs - b.startMs);
            return { cues, format: 'player', lang: track.lang || guessLanguage(cues.slice(0, 200).map((c) => c.text).join('\n')) };
          }
          if (reply.segments) return send({ type: 'parseSegments', segments: reply.segments });
          return parse(reply.text ?? '', reply.name);
        },
        // Files are already in memory: reading them to guess their language is free.
        track.kind === 'file',
      );
    }

    function addTextTrack(track: TextTrack, index: number): void {
      // `playing` (W71): the server's list has them all; Jellyfin's “manualTrack” is a copy of the one it shows.
      if (!session || player || playing || textTracks.has(track) || !['subtitles', 'captions'].includes(track.kind)) return;
      textTracks.add(track);
      const trackSrc = [...(video?.querySelectorAll('track') ?? [])].find((el) => el.track === track)?.src; // W34 (SUB-76)
      session.addSource({ id: `t${index}`, label: track.label || `Page track ${index + 1}`, lang: track.language || undefined, origin: 'page', url: trackSrc || undefined, kind: track.kind === 'captions' ? 'cc' : undefined }, async () => {
        let cues = await readTextTrack(track);
        // Some players keep cues off the track; its file may still be there to read.
        const src = [...(video?.querySelectorAll('track') ?? [])].find((el) => el.track === track)?.src;
        if (!cues.length && src) {
          const reply = await askPage<LoadReply | Extract<PageReply, { ok: false }>>({ cmd: 'fetch', url: src });
          if (reply.ok && reply.text) cues = (await parse(reply.text, reply.name)).cues;
        }
        // Players that stream subtitles add cues as they go; text-only tracks are complete.
        return { cues, format: 'texttrack', lang: track.language || guessLanguage(cues.slice(0, 200).map((c) => c.text).join('\n')) };
      }, !track.language);
    }

    function attach(v: HTMLVideoElement): void {
      stop();
      if (!settings) return;
      video = v;
      stage = new Stage(v);
      const titleKey = playing ? `web:${location.host}/${playing.id}` : `web:${location.host}${location.pathname}`;
      const title = () => playing?.name || document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content || top?.document?.title || document.title || location.host;
      session = new VideoSession({
        video: v,
        mount: stage.el,
        settings,
        titleKey,
        guess: () => playing?.guess ?? guessTitle(document),
        otherVideos: () => usableVideos().filter((other) => other !== v).length,
        switchVideo: () => {
          const all = usableVideos();
          const next = all[(all.indexOf(v) + 1) % all.length];
          if (next && next !== v) {
            pinned = next;
            wanted = undefined;
            attach(next);
            // W63 (SUB-68): the same one again after a reload. Its length may only be known in a moment.
            void rememberVideo(printOf(next, all)).catch(() => {});
            if (!(next.duration > 0)) next.addEventListener('loadedmetadata', () => pinned === next && void rememberVideo(printOf(next, usableVideos())).catch(() => {}), { once: true });
          }
        },
        title: () => {
          try {
            return title();
          } catch {
            // A cross-origin frame cannot read its parent's title.
            return document.title || location.host;
          }
        },
        source: () => {
          const url = playing?.url ?? location.href.split('#')[0]!;
          return { site: 'web', id: url, title: session?.state().title ?? document.title, url };
        },
      });
      session.watchSound(async () => { const r = await askPage<Extract<PageReply, { audio: unknown }> | Extract<PageReply, { ok: false }>>({ cmd: 'audio' }, 3000); return r.ok ? r.audio : undefined; }); // W63 (ACQ-14)
      void takeMoment(v); // W53 (PLAT-24): opened for a card's moment: go there when the video is ready
      // The page's own captions go as soon as our line has something to show (listen-first must not be given away).
      session.overlay.onCuesSet = hideNative;
      onAddTrack = () => [...v.textTracks].forEach(addTextTrack);
      onAddTrack();
      v.textTracks.addEventListener('addtrack', onAddTrack);
      for (const t of pageTracks.values()) addPageTrack(t);
      // If nothing turns up, look online and say how to get subtitles in.
      const mine = session;
      setTimeout(() => {
        if (mine.isAlive && !mine.overlay.hasCues && !mine.state().subtitles) void mine.noSubtitlesFound(languageName(settings!.targetLang));
      }, 6000);
    }

    /** While our line is up, the page's own subtitles would show the same words twice. */
    function hideNative(): void {
      if (!video || !session?.overlay.hasCues) return;
      if (player) {
        // Asked again on every scan: the learner may turn the player's captions back on.
        playerCaptionsHidden = true;
        void askPage({ cmd: 'playerCaptions', hidden: true }, 2000).catch(() => {});
      }
      for (const t of video.textTracks) {
        if (t.mode !== 'showing' || !['subtitles', 'captions'].includes(t.kind)) continue;
        t.mode = 'hidden';
        hiddenTracks.push(t);
      }
    }

    /** W71 (SUB-45, SUB-77): no lines over an advert, before the video in the same player or laid over it. */
    function stepAside(): void {
      if (!video || !session) return;
      const state = session.state();
      const own = state.sources.find((s) => s.id === state.subtitles)?.origin === 'network';
      session.overlay.setHidden((own && somethingBefore(video.duration, session.overlay.currentCues.at(-1)?.endMs)) || advertOver(video, pageProfile().own('advert')));
    }

    /** Videos big enough to be watched, in this frame (open shadow roots included). */
    function usableVideos(): HTMLVideoElement[] {
      let videos = [...document.querySelectorAll('video')];
      if (!pickVideo(videos)) videos = findVideosDeep();
      return videos.filter((v) => area(v) > 0 && (v.currentSrc || v.src || v.readyState > 0));
    }

    /** A video the learner switched to by hand: kept even while another one plays. */
    let pinned: HTMLVideoElement | undefined;

    // W63 (SUB-68): the video chosen on this page before, until it is found (or the learner chooses anew).
    let wanted: VideoPrint | undefined;
    let wantedFor = '';

    function findChosen(videos: HTMLVideoElement[]): boolean {
      const key = pageKey();
      if (key !== wantedFor) {
        // A new page, also one shown without a load: what was chosen there.
        wantedFor = key;
        wanted = undefined;
        void chosenVideo(key).then((print) => {
          if (wantedFor !== key || pinned) return;
          wanted = print;
          if (print) scan();
        });
        return false;
      }
      if (!wanted || videos.length < 2) return false;
      const found = recognise(wanted, videos, (v) => printOf(v, videos));
      if (!found) return false;
      wanted = undefined;
      pinned = found;
      if (found !== video) attach(found);
      const mine = session;
      void ensureOverlayI18n().then(() => mine?.isAlive && mine.overlay.flash(t('watchMore.video.again'), 4000));
      return true;
    }

    function scan(): void {
      if (!active || !settings?.enabled) return;
      hideNative();
      stepAside();
      if (video && video.ownerDocument !== document) return; // W70 (PLAT-14): it plays in the small window on top
      if (video && (!video.isConnected || area(video) === 0)) stop();
      if (pinned && (!pinned.isConnected || pinned !== video)) pinned = undefined;
      if (pinned && wantedFor && wantedFor !== pageKey()) pinned = undefined; // W63: another page
      if (pinned) return;
      const videos = usableVideos();
      if (findChosen(videos)) return;
      const best = pickVideo(videos);
      // Switch only to a video that is playing while ours is not: never in the middle of watching.
      if (best && best !== video && (!video || (video.paused && !best.paused))) attach(best);
    }

    document.addEventListener(TRACK_FOUND, (event) => addPageTrack(JSON.parse((event as CustomEvent<string>).detail) as PageTrack));

    // W71 (SUB-48): something else plays on the same page: a new session with its own tracks. A second message only names it.
    document.addEventListener(NOW_PLAYING, (event) => {
      const next = JSON.parse((event as CustomEvent<string>).detail) as Playing;
      const other = next.id !== playing?.id;
      playing = next;
      if (!other) return;
      pageTracks.clear();
      stop();
    });

    let active = false;

    async function start(): Promise<void> {
      settings = await loadSettings();
      stop();
      active = await send({ type: 'siteActive' }).catch(() => false);
      await loadPageProfile().then(tellPage, () => {}); // W71 (PLAT-11)
      void askPage({ cmd: 'active', active }, 3000).catch(() => {});
      if (!active || !settings.enabled) return;
      const reply = await askPage<Extract<PageReply, { tracks: PageTrack[] }> | Extract<PageReply, { ok: false }>>({ cmd: 'list' }, 3000).catch(() => undefined);
      if (reply?.ok) {
        if (reply.player) usePlayer(reply.player);
        playing = reply.playing; // W71
        reply.tracks.forEach(addPageTrack);
      }
      scan();
    }

    browser.storage.onChanged.addListener((changes) => {
      // The learner turned this site (or every site) on or off.
      if (changes.sites) return void start();
      if (!changes.settings) return;
      const before = changes.settings.oldValue as Partial<Settings> | undefined;
      const after = changes.settings.newValue as Partial<Settings> | undefined;
      const restart = (['enabled', 'targetLang', 'nativeLang', 'showTranslation'] as const).some((k) => before?.[k] !== after?.[k]);
      if (restart) void start();
      else if (after?.appearance) void loadSettings().then((s) => session?.applyAppearance(s.appearance)); // W34 (SUB-68): keeps a site's own look
    });
    // Videos come and go without any event we could rely on, inside shadow roots too.
    setInterval(scan, SCAN_MS);
    document.addEventListener('play', scan, true);
    document.addEventListener('durationchange', () => active && stepAside(), true); // W71 (SUB-45)
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', (event) => void (event.persisted && start())); // W71: back from the browser's cache
    void start();
  },
});
