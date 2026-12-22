/**
 * SRS-20 (W73): the play, next and previous keys of keyboards and headsets, through the Media Session API. A
 * browser hands those keys to a page only while an audio element of it is playing something, and Chromium only
 * counts sounds longer than five seconds; the lines of cards are shorter and pause between. So a very quiet
 * loop runs meanwhile. **Assumed** until tried by hand: which keys arrive depends on the browser, the system and
 * what else is playing; the keys on the page always work.
 */

/** Ten seconds of near silence: two steps of 16-bit sound, far below hearing, since a wholly silent one may not count. */
function quietLoop(): string {
  const rate = 8000;
  const samples = rate * 10;
  const bytes = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  bytes.setUint32(4, 36 + samples * 2, true);
  text(8, 'WAVEfmt ');
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, 1, true);
  bytes.setUint32(24, rate, true);
  bytes.setUint32(28, rate * 2, true);
  bytes.setUint16(32, 2, true);
  bytes.setUint16(34, 16, true);
  text(36, 'data');
  bytes.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) bytes.setInt16(44 + i * 2, i % 80 < 40 ? 1 : -1, true);
  return URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' }));
}

export interface HeadsetKeys {
  /** What the system shows: which card, and whether it waits. */
  show(title: string, playing: boolean): void;
  release(): void;
}

export function takeMediaKeys(on: { toggle: () => void; next: () => void; previous: () => void }): HeadsetKeys {
  const session = navigator.mediaSession as MediaSession | undefined;
  if (!session) return { show() {}, release() {} };
  const url = quietLoop();
  const loop = new Audio(url);
  loop.loop = true;
  void loop.play().catch(() => {});
  const handlers: [MediaSessionAction, () => void][] = [
    ['play', on.toggle],
    ['pause', on.toggle],
    ['nexttrack', on.next],
    ['previoustrack', on.previous],
  ];
  const set = (action: MediaSessionAction, handler: (() => void) | null) => {
    try {
      session.setActionHandler(action, handler);
    } catch {
      // This browser does not know the action.
    }
  };
  for (const [action, handler] of handlers) set(action, handler);
  return {
    show(title, playing) {
      if (typeof MediaMetadata !== 'undefined') session.metadata = new MediaMetadata({ title, artist: 'mitaii' });
      session.playbackState = playing ? 'playing' : 'paused';
    },
    release() {
      for (const [action] of handlers) set(action, null);
      session.metadata = null;
      session.playbackState = 'none';
      loop.pause();
      loop.removeAttribute('src');
      URL.revokeObjectURL(url);
    },
  };
}
