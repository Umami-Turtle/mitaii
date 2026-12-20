/**
 * W53 (SUB-67): copy-protected video (Netflix, Disney+, Prime…) is noticed up front, once the video
 * has its media keys, not when the first card comes out without a
 * picture. The learner is told once per site, quietly, what does not work there (the picture for cards
 * and for reading burned-in subtitles; the sound, which Chromium can record from the tab and Firefox
 * cannot) and what does (lines, lookup, colours, cards with their text).
 *
 * Section 35 of docs/architecture.md: a canvas copy of protected video is pure black in both browsers.
 */

/** The video has media keys: the browser decrypts it, and the page (and we) see black frames and no sound. */
export function isEncrypted(video: Pick<HTMLVideoElement, 'mediaKeys'> | { mediaKeys?: unknown }): boolean {
  try {
    return Boolean((video as { mediaKeys?: unknown }).mediaKeys);
  } catch {
    return false;
  }
}

/** Which note fits this browser: the interface text key. */
export const drmNoteKey = (firefox: boolean) => (firefox ? 'subTools.drm.firefox' : 'subTools.drm.chromium');

/**
 * Calls `onProtected` once, as soon as the video is known to be protected: at once if it already has
 * media keys, else when the video loads or plays with keys set, or 1, 3 or 8 s after this is called (a
 * page can set its keys with no event of the video's). Only the `mediaKeys` property is read: mitaii
 * never touches the protection itself (LEGAL-04, test/legal.test.ts). Returns a function that stops
 * listening.
 */
export function watchProtection(video: HTMLVideoElement, onProtected: () => void): () => void {
  let done = false;
  const check = () => {
    if (done || !isEncrypted(video)) return;
    done = true;
    stop();
    onProtected();
  };
  const events = ['loadedmetadata', 'loadeddata', 'canplay', 'play', 'playing', 'waiting'] as const;
  const timers = [1000, 3000, 8000].map((ms) => setTimeout(check, ms));
  const stop = () => {
    for (const e of events) video.removeEventListener(e, check);
    timers.forEach(clearTimeout);
  };
  for (const e of events) video.addEventListener(e, check);
  check();
  return () => {
    done = true;
    stop();
  };
}
