/**
 * Messages between the two halves of the YouTube adapter.
 *
 * The page-world half can reach YouTube's player and see its network requests; the
 * extension-world half can talk to the background service. They share only the DOM,
 * so they exchange JSON strings through events on `document`.
 */
export interface CaptionTrack {
  languageCode: string;
  /** `asr` for auto-generated tracks. */
  kind?: string;
  name?: string;
}

export type BridgeRequest =
  | { cmd: 'tracks' }
  /** Get a track's captions in YouTube's json3 format; `tlang` asks for a machine translation of it. */
  | { cmd: 'captions'; track: CaptionTrack; tlang?: string };

export type BridgeReply =
  | { ok: true; videoId: string; tracks: CaptionTrack[] }
  | { ok: true; videoId: string; body: string }
  | { ok: false; error: string };

export const TO_PAGE = 'mitaii:yt:request';
export const FROM_PAGE = 'mitaii:yt:reply';

let nextId = 1;

/** Ask the page-world half for something. Used from the extension-world half. */
export function askPage<T extends BridgeReply>(request: BridgeRequest, timeoutMs = 15000): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      document.removeEventListener(FROM_PAGE, onReply);
      reject(new Error(`YouTube did not answer "${request.cmd}" in time`));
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
