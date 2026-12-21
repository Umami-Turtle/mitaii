/**
 * LISTEN-03 (W55): the sound of a line already heard, for the drills: a card scene's stored clip, or a
 * saved line's moment (W51), played at a speed (the speed ladder: 0.75×, 1×, 1.25×) with its pitch kept.
 */
import type { AudioClip } from '../capture/clip.ts';
import { sceneAudio } from '../capture/store.ts';
import { callModule } from '../modules/types.ts';
import type { DrillLine } from './service.ts';

export async function drillClip(line: Pick<DrillLine, 'sceneId' | 'lineId'>): Promise<AudioClip | undefined> {
  if (line.sceneId) return sceneAudio(line.sceneId);
  if (line.lineId) return (await callModule<{ audio?: AudioClip }>({ type: 'mining:moment', id: line.lineId })).audio;
  return undefined;
}

export interface Playing {
  done: Promise<void>;
  stop: () => void;
}

/** Plays the clip's part at a speed; ends at the clip's end however fast it plays. */
export function playAt(clip: AudioClip, rate = 1, audio: HTMLAudioElement = new Audio()): Playing {
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const endMs = clip.clipEndMs;
  const onTime = () => audio.currentTime * 1000 >= endMs && stop();
  function stop() {
    clearTimeout(timer);
    audio.pause();
    audio.removeEventListener('timeupdate', onTime);
    finish();
  }
  const begin = () => {
    audio.playbackRate = rate;
    audio.preservesPitch = true;
    audio.currentTime = clip.clipStartMs / 1000;
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('ended', stop, { once: true });
    audio.addEventListener('playing', () => (timer = setTimeout(stop, Math.max(0, (endMs - audio.currentTime * 1000) / rate) + 150)), { once: true });
    void audio.play().catch(stop);
  };
  if (audio.src !== clip.data) audio.src = clip.data;
  if (audio.readyState >= 1) begin();
  else audio.addEventListener('loadedmetadata', begin, { once: true });
  return { done, stop };
}
