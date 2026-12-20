/**
 * W53 (PLAT-24): "replay the moment" on any site, not only on the sites with an adapter of their own.
 *
 * A card's, bookmark's or lookup's link for a video on another site goes through mitaii's small
 * `moment.html` page: it keeps the moment for its own tab in session storage (gone when the browser
 * closes) and then opens the video's address, with the time in it where the site reads one (Vimeo,
 * Dailymotion, Twitch videos, Niconico, the Internet Archive, a video file opened directly). When the
 * page's video is ready, the any-site adapter asks the background for that tab's moment and seeks there,
 * so the moment also works where the address cannot carry it.
 *
 * Pure apart from `takeMoment`, which runs in the page.
 */
import { callModule } from '../modules/types.ts';
import { seekVideo } from '../site-player.ts';

/** A moment kept for a tab, in `storage.session` under `moment:<tab id>`. */
export interface PendingMoment {
  url: string;
  seconds: number;
  at: number;
}

export const MOMENT_PREFIX = 'moment:';
/** A moment is taken only this soon after its link was opened. */
export const MOMENT_TTL_MS = 2 * 60_000;

function hms(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}h` : ''}${h || m ? `${m}m` : ''}${s % 60}s`;
}

/** The video's address with the start time in it, on the sites that read one; undefined elsewhere. */
export function addressWithTime(url: string, seconds: number): string | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
  const s = Math.max(0, Math.floor(seconds));
  const host = u.hostname.replace(/^(www|m)\./, '');
  if (host === 'vimeo.com' || host === 'player.vimeo.com') u.hash = `t=${s}s`;
  else if (host === 'dailymotion.com') u.searchParams.set('start', String(s));
  else if (host === 'twitch.tv' && u.pathname.startsWith('/videos/')) u.searchParams.set('t', hms(s));
  else if (host === 'nicovideo.jp' && u.pathname.startsWith('/watch/')) u.searchParams.set('from', String(s));
  else if (host === 'archive.org' && u.pathname.startsWith('/details/')) u.searchParams.set('start', String(s));
  // A video file opened on its own: the browser reads a media fragment (`#t=`).
  else if (/\.(mp4|m4v|webm|ogv|ogg|mov)$/i.test(u.pathname)) u.hash = `t=${s}`;
  else return undefined;
  return u.href;
}

/** The link that opens a video on any other site at `seconds`: through mitaii's moment page. */
export function anySiteMoment(url: string, seconds: number, getURL: (path: string) => string): string {
  // A page read rather than watched (its lines start at 0) opens as it is.
  if (!/^https?:/i.test(url) || !(seconds > 0)) return url;
  return `${getURL('/moment.html')}?${new URLSearchParams({ u: url, t: String(Math.max(0, Math.floor(seconds))) })}`;
}

/** Where the moment page goes: an http(s) address only, with the time in it where the site reads one. */
export function momentTarget(search: string): { url: string; seconds: number } | undefined {
  const params = new URLSearchParams(search);
  const url = params.get('u') ?? '';
  const seconds = Number(params.get('t'));
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
  } catch {
    return undefined;
  }
  return { url, seconds: Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0 };
}

/** The same page, whatever the address added (the time, a fragment): origin and path. */
export function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '');
  } catch {
    return false;
  }
}

/** Whether a kept moment is for this page and fresh enough. */
export function momentFor(pending: PendingMoment | undefined, url: string, now = Date.now()): number | undefined {
  if (!pending || now - pending.at > MOMENT_TTL_MS || !samePage(pending.url, url)) return undefined;
  return pending.seconds;
}

/**
 * In the page: when this tab was opened for a moment of this page, seek the video there once it is
 * ready. Asked once per video.
 */
export async function takeMoment(video: HTMLVideoElement): Promise<boolean> {
  let seconds: number | undefined;
  try {
    seconds = await callModule<number | null>({ type: 'subs:momentTake', url: location.href }).then((s) => s ?? undefined);
  } catch {
    return false;
  }
  if (!seconds) return false;
  const seek = () => {
    const d = video.duration;
    if (Number.isFinite(d) && d > 0 && seconds! >= d) return;
    // Already there (the address carried the time): leave it.
    if (Math.abs(video.currentTime - seconds!) < 1.5) return;
    seekVideo(video, seconds!);
  };
  if (video.readyState >= 1) seek();
  else video.addEventListener('loadedmetadata', seek, { once: true });
  return true;
}
