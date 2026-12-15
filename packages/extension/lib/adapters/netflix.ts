/**
 * Netflix (SUB-41), extension-world half. Netflix is a site the learner turns on like any other
 * (lib/sites.ts); the any-site scripts hand netflix.com to this adapter instead of the generic one
 * (`entrypoints/generic.content.ts`, `generic-main.content.ts`).
 *
 * - Every subtitle track of the title, from the manifest and the player (`netflix-page.ts`),
 *   including languages Netflix's menu hides; the learner's language as the subtitles and their own
 *   as the translation line; tracks that exist only as pictures are listed as unreadable.
 * - Seeking (line keys, replay, loops, slow replay, recording a line's sound) goes through Netflix's
 *   player API (`lib/site-player.ts`): setting `video.currentTime` breaks the player (M7375).
 * - The overlay sits in a box over the video that follows it into fullscreen (`lib/stage.ts`),
 *   above Netflix's controls; Netflix's own subtitles are hidden while mitaii shows a track.
 * - Cards: the title with season and episode, a "Replay the moment" link (`/watch/<id>?t=`), the
 *   title's artwork as the picture (the frames are black: DRM), sound by Chromium's tab recording.
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/core.ts';
import { ensureOverlayI18n, languageNameOf } from '../overlay/i18n.ts';
import { loadSettings, send, type Settings } from '../protocol.ts';
import { displayKey, SHORTCUT_INFO } from '../shortcuts.ts';
import { loadWatching } from '../watching.ts';
import { askNetflix, NAVIGATE, SEEK, type NetflixReply } from './netflix-bridge.ts';
import { displayTitle, momentUrl, orderTracks, watchId, type NetflixTitle, type NetflixTrack } from './netflix-data.ts';
import { runAdapter } from './run.ts';
import type { AdapterContext, SiteAdapter } from './types.ts';

type TracksReply = Extract<NetflixReply, { tracks: NetflixTrack[] }>;
type FileReply = Extract<NetflixReply, { body: string }>;
type Failure = Extract<NetflixReply, { ok: false }>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Smaller videos are previews on Netflix's browse pages. */
const MIN_AREA = 240 * 135;
/** How long to wait for the manifest after the video appears (tries, every 0.5 s)… */
const TRACK_WAIT_TRIES = 40;
/** …before the player's own list, whose tracks mostly have no address yet, is taken alone. */
const PLAYER_ONLY_AFTER = 20;

/** Netflix draws its subtitles here (Assumed: long-standing class names of its player). */
const hideNative = document.createElement('style');
hideNative.textContent = '.player-timedtext,.player-timedtext-text-container{display:none!important}';

let siteOn = false;
let title: NetflixTitle | undefined;

/** The adapter's state between runs, kept apart so tests can reset it. */
export function resetNetflixState(): void {
  siteOn = false;
  title = undefined;
  pendingSeek = undefined;
}

// ---------------------------------------------------------------- seeking through the player

let pendingSeek: { ms: number; at: number; video: HTMLVideoElement } | undefined;

/**
 * Seek through Netflix's player. A loop asks again on every frame until the video has moved: while
 * one seek to the same place is under way (until `seeked`, at most 2 s), repeats are dropped.
 */
export function seekThroughPlayer(seconds: number, video: HTMLVideoElement, now = Date.now()): boolean {
  const ms = Math.max(0, Math.round(seconds * 1000));
  if (pendingSeek && pendingSeek.video === video && Math.abs(pendingSeek.ms - ms) < 50 && now - pendingSeek.at < 2000) return false;
  const mine = { ms, at: now, video };
  pendingSeek = mine;
  video.addEventListener('seeked', () => pendingSeek === mine && (pendingSeek = undefined), { once: true });
  document.dispatchEvent(new CustomEvent(SEEK, { detail: String(ms) }));
  return true;
}

// ---------------------------------------------------------------- track names

/** The name a track gets in the subtitle manager. */
export function trackLabel(track: NetflixTrack): string {
  let name = track.name || languageNameOf(track.lang) || track.lang;
  if (track.kind === 'cc' && !/\bCC\b|\[CC\]|SDH/i.test(name)) name = t('netflix.kind.cc', { name });
  if (track.kind === 'forced') name = t('netflix.kind.forced', { name });
  if (track.hidden) name = t('netflix.hidden', { name });
  if (track.imageOnly) name = t('netflix.pictures', { name });
  return t('netflix.track', { name });
}

function biggestVideo(): HTMLVideoElement | undefined {
  const area = (v: HTMLVideoElement) => {
    const r = v.getBoundingClientRect();
    return r.width * r.height;
  };
  return [...document.querySelectorAll('video')].filter((v) => area(v) >= MIN_AREA && (v.currentSrc || v.readyState > 0)).sort((a, b) => area(b) - area(a))[0];
}

/** The /metadata reply can come after the tracks: keep asking for the title for a while. */
async function waitForTitle(id: string, stale: () => boolean): Promise<void> {
  for (let i = 0; i < 20 && !stale(); i++) {
    await sleep(1000);
    const answer = await askNetflix<TracksReply | Failure>({ cmd: 'tracks', id }).catch(() => undefined);
    if (answer?.ok && answer.title) {
      title = { ...answer.title, id };
      return;
    }
  }
}

async function messageFor(key: 'netflix.noList' | 'netflix.reloadForHidden', settings: Settings): Promise<string> {
  if (key === 'netflix.reloadForHidden') return t(key, { language: languageNameOf(settings.targetLang) || settings.targetLang });
  const watching = await loadWatching().catch(() => undefined);
  return t(key, { key: displayKey(watching?.shortcuts.keys.openManager ?? SHORTCUT_INFO.openManager.key) });
}

export const netflix: SiteAdapter = {
  site: 'netflix',
  navigationEvents: [NAVIGATE],
  handles: (loc) => siteOn && Boolean(watchId(loc.pathname)),
  videoId: () => watchId(location.pathname) ?? '',
  title: () => displayTitle(title?.id === netflix.videoId() ? title : undefined),
  url: () => momentUrl(netflix.videoId()),
  guess: () => (title ? { title: title.title, season: title.season, episode: title.episode } : undefined),
  seek: (seconds, video) => void seekThroughPlayer(seconds, video),
  poster: () => title?.artwork,

  async findVideo({ stale }: AdapterContext) {
    for (let i = 0; i < 240 && !stale(); i++) {
      const video = biggestVideo();
      if (video) return { video };
      await sleep(500);
    }
    return undefined;
  },

  cleanup: () => hideNative.remove(),

  async addTracks(session, { settings, stale }) {
    const id = netflix.videoId();
    await ensureOverlayI18n();
    let reply: TracksReply | undefined;
    for (let i = 0; i < TRACK_WAIT_TRIES && !stale(); i++) {
      const answer = await askNetflix<TracksReply | Failure>({ cmd: 'tracks', id }).catch(() => undefined);
      if (answer?.ok) {
        reply = answer;
        if (answer.title) title = { ...answer.title, id };
        // The player's list can come before the manifest; wait a while for the manifest's addresses.
        if (answer.tracks.length && (answer.movieId || i >= PLAYER_ONLY_AFTER)) break;
      }
      await sleep(500);
    }
    if (stale()) return;
    if (!title || title.id !== id) void waitForTitle(id, stale);
    if (!reply?.tracks.length) {
      session.setMessage(await messageFor('netflix.noList', settings));
      setTimeout(() => !stale() && session.setMessage(''), 12000);
      return;
    }
    const ordered = orderTracks(reply.tracks, settings.targetLang, settings.nativeLang);
    for (const track of ordered) {
      const info = { id: `nf:${track.key}`, label: trackLabel(track), lang: track.lang, origin: 'site' as const, kind: track.kind }; // kind: W34 (ACQ-13)
      if (track.imageOnly) {
        // Listed so the learner knows it exists; the error keeps it from being picked.
        session.addSource({ ...info, error: t('netflix.imageOnly') }, () => Promise.reject(new Error(t('netflix.imageOnly'))));
        continue;
      }
      session.addSource(info, async () => {
        const file = await askNetflix<FileReply | Failure>({ cmd: 'load', id, key: track.key }, 30000);
        if (!file.ok) throw new Error(file.error);
        const parsed = await send({ type: 'parseSubtitles', text: file.body, name: file.name });
        document.head.append(hideNative);
        return { ...parsed, lang: track.lang };
      });
    }
    const readable = (lang: string) => ordered.some((tr) => !tr.imageOnly && tr.lang.toLowerCase().split('-')[0] === lang.toLowerCase().split('-')[0]);
    if (!readable(settings.targetLang)) {
      if (reply.adjusted !== true) {
        // The manifest was asked for before mitaii could ask for hidden languages (the page was just
        // opened, or Netflix was turned on while it played).
        session.setMessage(await messageFor('netflix.reloadForHidden', settings));
        setTimeout(() => !stale() && session.setMessage(''), 15000);
      } else {
        void session.noSubtitlesFound(languageNameOf(settings.targetLang) || settings.targetLang);
      }
    }
  },
};

/**
 * Starts the Netflix adapter in this tab: only when the learner turned Netflix on (the scripts run
 * on every granted host), restarting when that changes or the address moves to another title.
 */
export function startNetflix(): void {
  let handle: ReturnType<typeof runAdapter> | undefined;
  /** Tells the page-world half whether to ask Netflix for hidden languages, and which one. */
  const tellPage = async () => {
    const settings = await loadSettings().catch(() => undefined);
    void askNetflix({ cmd: 'config', active: siteOn && (settings?.enabled ?? false), targetLang: settings?.targetLang }, 5000).catch(() => {});
  };
  const configure = async () => {
    siteOn = await send({ type: 'siteActive' }).catch(() => false);
    await tellPage();
    if (siteOn) {
      if (handle) void handle.restart();
      else handle = runAdapter(netflix);
    } else {
      handle?.stop();
    }
  };
  browser.storage.onChanged.addListener((changes) => {
    // The learner turned Netflix (or every site) on or off; other settings restart the run by themselves.
    if (changes.sites) void configure();
    else if (changes.settings) void tellPage();
  });
  // Netflix moves between titles (the next episode) without loading a page.
  let path = location.pathname;
  const check = () => {
    if (location.pathname === path) return;
    path = location.pathname;
    document.dispatchEvent(new Event(NAVIGATE));
  };
  setInterval(check, 1000);
  window.addEventListener('popstate', check);
  void configure();
}
