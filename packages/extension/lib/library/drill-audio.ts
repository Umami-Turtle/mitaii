/**
 * LISTEN-03 (W55): the sound of a line already heard, for the drills: a card scene's stored clip, or a
 * saved line's moment (W51), played at a speed (the speed ladder: 0.75×, 1×, 1.25×) with its pitch kept.
 */
import type { AudioClip } from '../capture/clip.ts';
import { deviceVoices, pickVoice } from '../dictionaries/speak.ts';
import type { BuiltInSpeech } from '../tts/handler.ts';
import { playSamples, primeAudio, stopBuiltIn } from '../tts/play.ts';
import { sceneAudio } from '../capture/store.ts';
import { callModule } from '../modules/types.ts';
import type { DrillLine } from './service.ts';

export async function drillClip(line: Pick<DrillLine, 'sceneId' | 'lineId'>): Promise<AudioClip | undefined> {
  if (line.sceneId) return sceneAudio(line.sceneId);
  if (line.lineId) return (await callModule<{ audio?: AudioClip }>({ type: 'mining:moment', id: line.lineId })).audio;
  return undefined;
}

/** Counts what was asked to be said, so a voice that is ready late does not speak over the next line. */
let turn = 0;

/** Ends when the line said last has been said or was stopped (W64, shadowing). */
let said: Promise<void> = Promise.resolve();
export const lineSaid = (): Promise<void> => said;

/** Stops a line read by a computer voice. */
export function stopVoice(): void {
  turn++;
  stopBuiltIn();
  globalThis.speechSynthesis?.cancel();
}

/**
 * W64 (KNOW-27): a line whose sound is not kept, read by a computer voice at a speed: the downloaded
 * voice first (it sounds nearer to a person), then the device's own.
 * Says which voice read it, or undefined when there is none for the language.
 */
export async function sayLine(lang: string, text: string, rate = 1): Promise<string | undefined> {
  primeAudio();
  stopVoice();
  const mine = turn;
  const speech = await callModule<BuiltInSpeech | null>({ type: 'tts:speak', lang, text, speed: rate }).catch(() => null);
  if (speech) {
    if (mine !== turn) return speech.voice;
    said = playSamples(speech.audio, speech.sampleRate).then(() => {}, () => {});
    await said;
    return speech.voice;
  }
  const voice = pickVoice(await deviceVoices().catch(() => []), lang);
  if (voice && mine !== turn) return voice.name;
  if (!voice || typeof SpeechSynthesisUtterance === 'undefined') return undefined;
  const words = new SpeechSynthesisUtterance(text);
  words.lang = voice.lang;
  words.voice = voice;
  words.rate = rate;
  said = new Promise((resolve) => (words.onend = words.onerror = () => resolve()));
  globalThis.speechSynthesis.speak(words);
  return voice.name;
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
    // Stopped before it was ready: it does not start after all.
    audio.removeEventListener('loadedmetadata', begin);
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
