/**
 * Messages between the two halves of the Bilibili adapter (SUB-43).
 *
 * The page-world half (`bilibili-page.ts`) can reach Bilibili's player, sees the player's own
 * requests, and fetches with the page's cookies; the extension-world half (`bilibili.ts`) talks to
 * the background and draws the overlay. They share only the DOM, so they exchange JSON strings
 * through events on `document`, as the YouTube adapter's halves do.
 */
import type { BilibiliTrack } from './bilibili-tracks.ts';

/** What is playing, from the player and Bilibili's public video and season answers. */
export interface BilibiliInfo {
  aid: number;
  cid: number;
  bvid: string | null;
  /** Part of a multi-part video, from 1. */
  p: number;
  epId: number | null;
  seasonId: number | null;
  /** The video's title, or the series' title for an episode. */
  title: string;
  /** Number of parts of a multi-part video. */
  parts?: number;
  /** The part's own name (multi-part videos). */
  partTitle?: string;
  /** The episode as Bilibili names it (`第1话 喵`). */
  episodeTitle?: string;
  /** The episode's number, when it is one. */
  episode?: number;
  /** True when the player's answer said someone is logged in. Not kept anywhere. */
  loggedIn?: boolean;
}

export type BilibiliRequest =
  | { cmd: 'info' }
  /** Every subtitle track of the video: `dm/view` asked from the page, and the player's own answer. */
  | { cmd: 'tracks'; aid: number; cid: number }
  /** A subtitle file's text. */
  | { cmd: 'file'; url: string };

export type BilibiliReply =
  | { ok: true; info: BilibiliInfo }
  | { ok: true; tracks: BilibiliTrack[]; listed: { dmView: number | string; player: number | 'not seen'; needLogin?: boolean } }
  | { ok: true; text: string }
  | { ok: false; error: string };

export const BILI_TO_PAGE = 'mitaii:bili:request';
export const BILI_FROM_PAGE = 'mitaii:bili:reply';
/** Fired on `document` by the page-world half when the player moves to another video, part or episode. */
export const BILI_VIDEO_CHANGED = 'mitaii:bili:video';

let nextId = 1;

/** Ask the page-world half. Used from the extension-world half. */
export function askBilibili<T extends BilibiliReply>(request: BilibiliRequest, timeoutMs = 15000): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      document.removeEventListener(BILI_FROM_PAGE, onReply);
      reject(new Error(`Bilibili did not answer "${request.cmd}" in time`));
    }, timeoutMs);
    function onReply(event: Event) {
      const data = JSON.parse((event as CustomEvent<string>).detail) as { id: number; reply: T };
      if (data.id !== id) return;
      clearTimeout(timer);
      document.removeEventListener(BILI_FROM_PAGE, onReply);
      resolve(data.reply);
    }
    document.addEventListener(BILI_FROM_PAGE, onReply);
    document.dispatchEvent(new CustomEvent(BILI_TO_PAGE, { detail: JSON.stringify({ id, request }) }));
  });
}
