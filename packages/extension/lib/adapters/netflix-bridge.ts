/**
 * Messages between the two halves of the Netflix adapter (SUB-41). The page-world half
 * (`netflix-page.ts`) reaches Netflix's player and sees the manifest; the extension-world half
 * (`netflix.ts`) runs the session. They share only the DOM, so they exchange JSON strings through
 * events on `document`.
 */
import type { NetflixTitle, NetflixTrack } from './netflix-data.ts';

export type NetflixRequest =
  /** Whether mitaii is on for Netflix, and the learner's language (asked for in the manifest). */
  | { cmd: 'config'; active: boolean; targetLang?: string }
  /** The subtitle tracks of the title `id` (or of whatever plays when Netflix uses another id). */
  | { cmd: 'tracks'; id: string }
  /** One track's file, as Netflix serves it. */
  | { cmd: 'load'; id: string; key: string };

export type NetflixReply =
  | { ok: true }
  | {
      ok: true;
      movieId?: string;
      tracks: NetflixTrack[];
      title?: NetflixTitle;
      /** False when the manifest was asked for before mitaii could ask for hidden languages. */
      adjusted?: boolean;
      /** Whether Netflix's player could be reached (seeking needs it). */
      player: boolean;
    }
  | { ok: true; body: string; name: string }
  | { ok: false; error: string };

export const TO_PAGE = 'mitaii:nf:request';
export const FROM_PAGE = 'mitaii:nf:reply';
/** Seek through Netflix's player; `detail` is the time in milliseconds, as a string. */
export const SEEK = 'mitaii:nf:seek';
/** Fired on `document` by the extension-world half when the address moves to another title. */
export const NAVIGATE = 'mitaii:nf:navigate';

export const isNetflixHost = (host: string) => /(^|\.)netflix\.com$/i.test(host);

let nextId = 1;

/** Ask the page-world half something. Used from the extension-world half. */
export function askNetflix<T extends NetflixReply>(request: NetflixRequest, timeoutMs = 20000): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      document.removeEventListener(FROM_PAGE, onReply);
      reject(new Error(`Netflix did not answer "${request.cmd}" in time`));
    }, timeoutMs);
    function onReply(event: Event) {
      const data = JSON.parse((event as CustomEvent<string>).detail) as { id: number; reply: T };
      if (data.id !== id) return;
      clearTimeout(timer);
      document.removeEventListener(FROM_PAGE, onReply);
      resolve(data.reply);
    }
    document.addEventListener(FROM_PAGE, onReply);
    document.dispatchEvent(new CustomEvent(TO_PAGE, { detail: JSON.stringify({ id, request }) }));
  });
}
