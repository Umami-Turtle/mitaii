/**
 * SRS-20 (W73): sounds of a review by ear that say when they have ended: a card's recorded line, a line read by
 * the downloaded voice, and a meaning read by the device's own voice. Nothing goes to a server.
 */
import type { AudioClip } from '../capture/clip.ts';
import { deviceVoices, pickVoice } from '../dictionaries/speak.ts';
import { playAt, type Playing } from '../library/drill-audio.ts';
import { callModule } from '../modules/types.ts';
import type { BuiltInSpeech } from '../tts/handler.ts';
import { playSamples, stopBuiltIn } from '../tts/play.ts';

/** Speech engines sometimes never say they are done; this long after the expected end the review goes on. */
const GRACE_MS = 1500;
/** Characters a voice reads in a second, at the slowest. **Assumed.** */
const SLOWEST = 5;

function until(start: (finish: () => void) => () => void, limitMs?: number): Playing {
  let stopNow: () => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const done = new Promise<void>((resolve) => {
    let ended = false;
    let end: () => void = () => {};
    const finish = () => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      resolve();
    };
    end = start(finish);
    if (limitMs) timer = setTimeout(finish, limitMs);
    stopNow = () => {
      if (!ended) end();
      finish();
    };
  });
  return { done, stop: () => stopNow() };
}

/** The line of a card: its recording, or the downloaded voice (`text`) when it has none. */
export function playLine(lang: string, clip: AudioClip | undefined, text: string): Playing {
  if (clip) return playAt(clip);
  return until((finish) => {
    let stopped = false;
    void callModule<BuiltInSpeech | null>({ type: 'tts:speak', lang, text }).then(
      async (speech) => {
        if (stopped || !speech) return finish();
        // `playSamples` ends when the sound begins; its length says when it is over (16-bit samples in base64).
        await playSamples(speech.audio, speech.sampleRate);
        setTimeout(finish, ((speech.audio.length * 3) / 4 / 2 / speech.sampleRate) * 1000);
      },
    ).catch(finish);
    return () => {
      stopped = true;
      stopBuiltIn();
    };
  });
}

/** Whether the device can read meanings in this language aloud. */
export async function meaningVoice(lang: string): Promise<SpeechSynthesisVoice | undefined> {
  if (typeof SpeechSynthesisUtterance === 'undefined') return undefined;
  return pickVoice(await deviceVoices().catch(() => []), lang);
}

export function sayMeaning(text: string, voice: SpeechSynthesisVoice): Playing {
  return until((finish) => {
    const words = new SpeechSynthesisUtterance(text);
    words.lang = voice.lang;
    words.voice = voice;
    words.onend = words.onerror = finish;
    speechSynthesis.cancel();
    speechSynthesis.speak(words);
    return () => speechSynthesis.cancel();
  }, (text.length / SLOWEST) * 1000 + GRACE_MS);
}

/** A wait that can be stopped. */
export function wait(ms: number): Playing {
  return until((finish) => {
    const timer = setTimeout(finish, ms);
    return () => clearTimeout(timer);
  });
}
