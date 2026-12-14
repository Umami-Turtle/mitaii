/**
 * Playing a card's clip: only the chosen part of the stored recording (see `AudioClip`), so the
 * review page can play, and the learner can nudge, the range without re-encoding anything.
 */
import type { AudioClip } from './clip.ts';

export interface ClipPlayback {
  /** Settles when the clip finished or was stopped. */
  done: Promise<void>;
  stop(): void;
}

/** Plays `clip.clipStartMs..clipEndMs` (or the given range) of the recording on an audio element. */
export function playClip(clip: AudioClip, range: { startMs?: number; endMs?: number } = {}, audio: HTMLAudioElement = new Audio()): ClipPlayback {
  const startMs = range.startMs ?? clip.clipStartMs;
  const endMs = range.endMs ?? clip.clipEndMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  const stop = () => {
    clearTimeout(timer);
    audio.pause();
    audio.removeEventListener('timeupdate', onTime);
    finish();
  };
  // A timer ends it on time; `timeupdate` (4 times a second) is the safety net if playback stalls.
  const onTime = () => audio.currentTime * 1000 >= endMs && stop();
  const begin = () => {
    audio.currentTime = startMs / 1000;
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('ended', stop, { once: true });
    audio.addEventListener('playing', () => (timer = setTimeout(stop, Math.max(0, endMs - audio.currentTime * 1000))), { once: true });
    void audio.play().catch(stop);
  };
  if (audio.src !== clip.data) audio.src = clip.data;
  if (audio.readyState >= 1) begin();
  else audio.addEventListener('loadedmetadata', begin, { once: true });
  return { done, stop };
}
