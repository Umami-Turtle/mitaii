/**
 * Bilibili addresses (SUB-43): which pages have the video player, the address of a video, part or
 * episode, and the same address starting at a moment ("Replay the moment" on a card). No DOM and no
 * extension APIs, so the review page can use it too.
 */

/** Hosts whose top page runs the Bilibili adapter instead of the any-site one. */
export function isBilibiliHost(hostname: string): boolean {
  return hostname === 'www.bilibili.com' || hostname === 'bilibili.com';
}

/**
 * Pages with Bilibili's player: videos (`/video/BV…`, `/video/av…`, also under a locale prefix
 * such as `/en/`), series and films (`/bangumi/play/ep…|ss…`), festival pages and play lists.
 */
const WATCH_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?(?:video\/(?:BV[0-9A-Za-z]{10}|av\d+)|bangumi\/play\/(?:ep|ss)\d+|festival\/[^/]+|list\/[^/]+|medialist\/play\/)/i;

export function isBilibiliWatchPath(pathname: string): boolean {
  return WATCH_PATH.test(pathname);
}

/** What is playing, as far as the address and the player say. */
export interface BilibiliVideoRef {
  aid?: number;
  bvid?: string | null;
  /** Part of a multi-part video, from 1. */
  p?: number;
  /** Bangumi episode id (`ep…`). */
  epId?: number | null;
}

/** The id timing and track choices are remembered under, and that cards keep. */
export function bilibiliVideoId(ref: BilibiliVideoRef): string {
  if (ref.epId) return `ep${ref.epId}`;
  const base = ref.bvid || (ref.aid ? `av${ref.aid}` : '');
  return ref.p && ref.p > 1 ? `${base}:p${ref.p}` : base;
}

/** The plain address of the video, part or episode (no tracking parameters). */
export function bilibiliVideoUrl(ref: BilibiliVideoRef): string {
  if (ref.epId) return `https://www.bilibili.com/bangumi/play/ep${ref.epId}`;
  const base = `https://www.bilibili.com/video/${ref.bvid || `av${ref.aid ?? ''}`}/`;
  return ref.p && ref.p > 1 ? `${base}?p=${ref.p}` : base;
}

/** The same address starting at `seconds` (Bilibili reads `t` in seconds on videos and episodes). */
export function bilibiliMomentUrl(url: string, seconds: number): string {
  try {
    const u = new URL(url);
    u.searchParams.set('t', String(Math.max(0, Math.floor(seconds))));
    return u.href;
  } catch {
    return url;
  }
}

/** Subtitle files are listed as `http://` or `//` addresses, which an https page cannot fetch. */
export function httpsUrl(url: string): string {
  return url.replace(/^(?:https?:)?\/\//i, 'https://');
}
