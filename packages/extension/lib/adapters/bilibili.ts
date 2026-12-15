/**
 * Bilibili (SUB-43): the site's own subtitle tracks (uploader tracks, its speech recognition
 * `ai-zh`, and its machine translations) with the overlay inside Bilibili's player, above the
 * danmaku and clear of the control bar, so it stays in web-fullscreen and fullscreen. When a
 * video has no track in the learner's language (most series and films have their subtitles
 * burned into the picture) it hands over to reading the picture (SUB-44) or says plainly what
 * the learner can do.
 *
 * Bilibili is not an install host: this runs from the any-site scripts once the learner turns
 * mitaii on for bilibili.com (`entrypoints/generic.content.ts` calls `startBilibili`). The
 * page-world half is `bilibili-page.ts`.
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/core.ts';
import { ensureOverlayI18n, languageNameOf } from '../overlay/i18n.ts';
import { send, type ParsedSubtitles } from '../protocol.ts';
import type { VideoSession } from '../session.ts';
import { displayKey, SHORTCUT_INFO } from '../shortcuts.ts';
import { loadWatching } from '../watching.ts';
import { askBilibili, BILI_VIDEO_CHANGED, type BilibiliInfo, type BilibiliReply } from './bilibili-bridge.ts';
import { bccToCues, bestTrack, orderTracks, type BilibiliTrack } from './bilibili-tracks.ts';
import { bilibiliVideoId, bilibiliVideoUrl, isBilibiliWatchPath } from './bilibili-urls.ts';
import { runAdapter } from './run.ts';
import type { AdapterContext, SiteAdapter } from './types.ts';

type InfoReply = Extract<BilibiliReply, { info: BilibiliInfo }>;
type TracksReply = Extract<BilibiliReply, { tracks: BilibiliTrack[] }>;
type FileReply = Extract<BilibiliReply, { text: string }>;
type Failed = Extract<BilibiliReply, { ok: false }>;

/** W31's picture reading (SUB-44), when it is there: true when it took over or offered itself. */
type WithPictureReading = VideoSession & { offerPictureReading?: (reason: 'no-track') => Promise<boolean> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MESSAGE_MS = 15000;

/** Whether the learner turned mitaii on for this site (checked with the background). */
let siteOn = false;
/** What the current run is showing. */
let info: BilibiliInfo | undefined;
let layer: HTMLElement | undefined;
let resize: ResizeObserver | undefined;

const hideNative = document.createElement('style');
// Bilibili's own subtitles (logged in) would show the same words twice under our line.
hideNative.textContent = '.bpx-player-subtitle-wrap{display:none!important}';

export const infoKey = (i: Pick<BilibiliInfo, 'aid' | 'cid' | 'epId'>) => `${i.aid}:${i.cid}:${i.epId ?? ''}`;

/** The title for cards and the subtitle manager: the part or episode included. */
export function bilibiliTitle(i: BilibiliInfo): string {
  if (i.epId) return [i.title, i.episodeTitle].filter(Boolean).join(' ');
  if (i.parts && i.parts > 1) return `${i.title} · P${i.p}${i.partTitle ? ` ${i.partTitle}` : ''}`;
  return i.title;
}

/** The track's name in the subtitle manager, in the interface language. */
export function trackLabel(track: BilibiliTrack): string {
  const language = languageNameOf(track.lang) || track.name;
  return t(`bilibili.track.${track.kind}`, { language });
}

/**
 * A layer for the overlay inside Bilibili's video area: above the danmaku (z-index 11) and the
 * player's own controls (75) and toasts (76), and ending above the control bar so the line is
 * never under it. It is inside the element Bilibili makes fullscreen, so it goes along.
 */
function makeLayer(area: HTMLElement): HTMLElement {
  const el = document.createElement('div');
  area.querySelector('[data-mitaii-bilibili]')?.remove();
  el.dataset.mitaiiBilibili = 'layer';
  el.style.cssText = 'position:absolute;left:0;right:0;top:0;bottom:0;z-index:80;pointer-events:none;';
  area.append(el);
  const fit = () => {
    const bar = area.querySelector<HTMLElement>('.bpx-player-control-wrap');
    const height = area.getBoundingClientRect().height;
    const barHeight = bar?.getBoundingClientRect().height ?? 0;
    el.style.bottom = `${Math.round(Math.min(barHeight, height * 0.25))}px`;
  };
  fit();
  resize = new ResizeObserver(fit);
  resize.observe(area);
  const bar = area.querySelector('.bpx-player-control-wrap');
  if (bar) resize.observe(bar);
  return el;
}

async function managerKey(): Promise<string> {
  const watching = await loadWatching().catch(() => undefined);
  return displayKey(watching?.shortcuts.keys.openManager ?? SHORTCUT_INFO.openManager.key);
}

async function say(session: VideoSession, stale: () => boolean, message: (key: string) => string): Promise<void> {
  await ensureOverlayI18n();
  const text = message(await managerKey());
  if (stale()) return;
  session.setMessage(text);
  setTimeout(() => !stale() && session.isAlive && !session.overlay.hasCues && session.setMessage(''), MESSAGE_MS);
}

async function listTracks(aid: number, cid: number): Promise<TracksReply> {
  const reply = await askBilibili<TracksReply | Failed>({ cmd: 'tracks', aid, cid });
  if (!reply.ok) throw new Error(reply.error);
  return reply;
}

/** A track's cues. Addresses carry a time-limited key: if the file fails, list again and retry once. */
async function loadTrack(track: BilibiliTrack, aid: number, cid: number): Promise<ParsedSubtitles> {
  const fetchFile = async (url: string) => {
    const reply = await askBilibili<FileReply | Failed>({ cmd: 'file', url }, 30000);
    if (!reply.ok) throw new Error(reply.error);
    return bccToCues(reply.text);
  };
  let cues;
  try {
    cues = await fetchFile(track.url);
  } catch (error) {
    const fresh = (await listTracks(aid, cid).catch(() => undefined))?.tracks.find((t) => t.key === track.key || (t.kind === track.kind && t.lang === track.lang));
    if (!fresh || fresh.url === track.url) throw error;
    cues = await fetchFile(fresh.url);
  }
  document.head.append(hideNative);
  return { cues, format: 'bilibili', lang: track.lang };
}

export const bilibili: SiteAdapter = {
  site: 'bilibili',
  handles: (loc) => siteOn && isBilibiliWatchPath(loc.pathname),
  videoId: () => (info ? bilibiliVideoId(info) : ''),
  title: () => (info ? bilibiliTitle(info) : document.title),
  url: () => (info ? bilibiliVideoUrl(info) : location.href.split('#')[0]!),
  guess: () => (info ? { title: info.title, episode: info.epId ? info.episode : undefined } : undefined),

  async findVideo({ stale }: AdapterContext) {
    info = undefined;
    let video: HTMLVideoElement | null = null;
    let area: HTMLElement | null = null;
    for (let i = 0; i < 120 && !stale(); i++) {
      area = document.querySelector<HTMLElement>('.bpx-player-video-area');
      video = area?.querySelector('video') ?? document.querySelector<HTMLVideoElement>('.bpx-player-container video');
      if (area && video) {
        const reply = await askBilibili<InfoReply | Failed>({ cmd: 'info' }, 5000).catch(() => undefined);
        if (reply?.ok && !stale()) {
          info = reply.info;
          break;
        }
      }
      await sleep(500);
    }
    if (stale() || !area || !video || !info) return undefined;
    layer = makeLayer(area);
    return { video, mount: layer };
  },

  cleanup() {
    hideNative.remove();
    resize?.disconnect();
    resize = undefined;
    layer?.remove();
    layer = undefined;
  },

  async addTracks(session, { settings, stale }) {
    const playing = info;
    if (!playing) return;
    let listed: TracksReply;
    try {
      listed = await listTracks(playing.aid, playing.cid);
    } catch {
      if (stale()) return;
      if (await offerPicture(session)) return;
      return say(session, stale, (key) => t('bilibili.listFailed', { key }));
    }
    if (stale()) return;
    const target = settings.targetLang;
    for (const track of orderTracks(listed.tracks, target)) {
      session.addSource({ id: `bili:${track.key}`, label: trackLabel(track), lang: track.lang, origin: 'site', kind: track.kind === 'speech' ? 'auto' : track.kind === 'translation' ? 'translated' : 'subtitles' }, () => loadTrack(track, playing.aid, playing.cid)); // kind: W34 (ACQ-13)
    }
    if (bestTrack(listed.tracks, target)) return;
    // Nothing in the learner's language: most often the subtitles are part of the picture.
    if (await offerPicture(session)) return;
    if (stale()) return;
    await ensureOverlayI18n();
    const language = languageNameOf(target);
    return say(session, stale, (key) => (listed.tracks.length ? t('bilibili.noTrackInLanguage', { language, key }) : t('bilibili.noTrack', { key })));
  },
};

async function offerPicture(session: VideoSession): Promise<boolean> {
  const offer = (session as WithPictureReading).offerPictureReading;
  if (typeof offer !== 'function') return false;
  return offer.call(session, 'no-track').catch(() => false);
}

/**
 * Start the adapter in this page: once the learner has turned mitaii on for the site, and again
 * whenever the player moves to another video, part or episode, or the site is turned on or off.
 */
export function startBilibili(): void {
  const runner = runAdapter(bilibili);
  const check = async () => {
    const on = await send({ type: 'siteActive' }).catch(() => false);
    const was = siteOn;
    siteOn = on;
    if (on) await runner.restart();
    else if (was) runner.stop();
  };
  browser.storage.onChanged.addListener((changes) => {
    if (changes.sites) void check();
  });
  document.addEventListener(BILI_VIDEO_CHANGED, (event) => {
    const key = (event as CustomEvent<string>).detail;
    if (siteOn && (!info || key !== infoKey(info))) void runner.restart();
  });
  window.addEventListener('pagehide', () => runner.stop());
  void check();
}
