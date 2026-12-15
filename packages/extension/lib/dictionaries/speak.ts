/**
 * Saying a word or a sentence out loud, in the page (content scripts and extension pages).
 *
 * Computer voices, in this order: the device's own voice for the language (the browser's speech
 * synthesis), then mitaii's built-in voice when the learner downloaded it (lib/tts); the learner can
 * put the built-in voice first in settings. A Lingua Libre recording, when the learner turned
 * recordings on and one exists, comes before either (`playWord`). The result says which one played,
 * so the word panel can label it: a computer voice must never pass for a native speaker.
 */
import { t } from '../i18n/core.ts';
import { callModule } from '../modules/types.ts';
import type { BuiltInSpeech } from '../tts/handler.ts';
import { playSamples, primeAudio, stopBuiltIn } from '../tts/play.ts';
import { loadTtsSettings, type TtsSettings } from '../tts/settings.ts';
import type { Recording } from './types.ts';

export type PlayKind = 'recording' | 'voice' | 'none';

export interface PlayResult {
  kind: PlayKind;
  /** What to show next to the play button. */
  label: string;
  recording?: Recording;
  /** The voice was mitaii's built-in one, not the device's. */
  builtIn?: boolean;
}

/** What the panel says about word audio, in the interface language (`dict.audio.*`, `tts.label.*`). */
export const AUDIO_TEXT = {
  get play() {
    return t('dict.audio.play');
  },
  recording: (r: Recording) => t('dict.audio.recording', { author: r.author, license: r.license }),
  voice: (name?: string) => (name ? t('dict.audio.voiceNamed', { name }) : t('dict.audio.voice')),
  builtIn: (name: string, credit?: string) => (credit ? t('tts.label.builtInCredit', { name, credit }) : t('tts.label.builtIn', { name })),
  get none() {
    return t('dict.audio.none');
  },
  get noVoice() {
    return t('tts.label.none');
  },
  failed: (reason: string) => t('tts.label.failed', { reason }),
};

/**
 * Set once the browser has had its chance to list its voices in this page: from then on an empty list
 * means the device has none, and each word is not held up waiting for voices that never come (W21:
 * 600 ms on every play on a machine without voices).
 */
let voicesListed = false;

/** For tests. */
export function forgetVoiceList(): void {
  voicesListed = false;
}

/** The browser's voices; Chromium fills the list a moment after the page loads. */
export async function deviceVoices(): Promise<SpeechSynthesisVoice[]> {
  const synth = globalThis.speechSynthesis;
  if (!synth) return [];
  const now = synth.getVoices();
  if (now.length || voicesListed) return now;
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      voicesListed = true;
      resolve(synth.getVoices());
    };
    synth.addEventListener?.('voiceschanged', finish, { once: true });
    setTimeout(finish, 600);
  });
}
const voices = deviceVoices;

/** The voice to use for a language: a local one first (it works offline), then any. */
export function pickVoice(list: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | undefined {
  const matching = list.filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === lang.toLowerCase());
  return matching.find((v) => v.localService && v.default) ?? matching.find((v) => v.localService) ?? matching[0];
}

export type VoiceSource = 'system' | 'builtIn';

/**
 * Which computer voices to try, in order: the device's voice if it has one, otherwise the built-in
 * one; with "prefer the built-in voice", the built-in one first and the device's after it.
 */
export function voiceOrder(hasSystemVoice: boolean, preferBuiltIn: boolean): VoiceSource[] {
  if (preferBuiltIn) return hasSystemVoice ? ['builtIn', 'system'] : ['builtIn'];
  return hasSystemVoice ? ['system'] : ['builtIn'];
}

export interface SpeakDeps {
  voices: () => Promise<SpeechSynthesisVoice[]>;
  settings: () => Promise<TtsSettings>;
  /** The background's built-in voice: null when none is downloaded for the language. */
  builtIn: (lang: string, text: string, reading?: string) => Promise<BuiltInSpeech | null>;
  play: (audio: string, sampleRate: number) => Promise<void>;
}

const DEFAULT_DEPS: SpeakDeps = {
  voices,
  settings: loadTtsSettings,
  builtIn: (lang, text, reading) => callModule<BuiltInSpeech | null>({ type: 'tts:speak', lang, text, ...(reading ? { reading } : {}) }),
  play: playSamples,
};

export interface SpeakOptions {
  /** The word's reading (kana, pinyin), when the caller knows it: the built-in voice then needs no analysis. */
  reading?: string;
  /** Only this kind of voice (the settings page's test button). */
  only?: VoiceSource;
  deps?: Partial<SpeakDeps>;
}

function speakSystem(voice: SpeechSynthesisVoice, text: string): PlayResult {
  const synth = globalThis.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = voice.lang;
  utterance.voice = voice;
  utterance.rate = 0.9;
  stopBuiltIn();
  synth.cancel();
  synth.speak(utterance);
  return { kind: 'voice', label: AUDIO_TEXT.voice(voice.name) };
}

/** Says `text` with a computer voice. Call it from a click: it claims the page's audio before awaiting anything. */
export async function speak(lang: string, text: string, options: SpeakOptions = {}): Promise<PlayResult> {
  primeAudio();
  const deps = { ...DEFAULT_DEPS, ...options.deps };
  const hasSynth = Boolean(globalThis.speechSynthesis) && typeof SpeechSynthesisUtterance !== 'undefined';
  const [list, settings] = await Promise.all([hasSynth ? deps.voices().catch(() => []) : Promise.resolve([]), deps.settings().catch(() => ({ preferBuiltIn: false }))]);
  const system = pickVoice(list, lang);
  let order = voiceOrder(Boolean(system), settings.preferBuiltIn);
  if (options.only) order = [options.only];
  let failure: string | undefined;
  for (const source of order) {
    if (source === 'system') {
      if (system) return speakSystem(system, text);
      continue;
    }
    try {
      const speech = await deps.builtIn(lang, text, options.reading);
      if (!speech) continue;
      globalThis.speechSynthesis?.cancel();
      await deps.play(speech.audio, speech.sampleRate);
      return { kind: 'voice', builtIn: true, label: AUDIO_TEXT.builtIn(speech.voice, speech.credit) };
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
  }
  return { kind: 'none', label: failure ? AUDIO_TEXT.failed(failure) : AUDIO_TEXT.noVoice };
}

/**
 * Loads the built-in voice ahead of use (call when the word panel opens), unless the device's own
 * voice will speak. Never throws.
 */
export async function warmVoice(lang: string, deps: Partial<Pick<SpeakDeps, 'voices' | 'settings'>> & { warm?: (lang: string) => Promise<unknown> } = {}): Promise<void> {
  try {
    const list = await (deps.voices ?? DEFAULT_DEPS.voices)();
    const settings = await (deps.settings ?? DEFAULT_DEPS.settings)();
    if (pickVoice(list, lang) && !settings.preferBuiltIn) return;
    await (deps.warm ?? ((l: string) => callModule({ type: 'tts:warm', lang: l })))(lang);
  } catch {
    // Warming up is only a head start.
  }
}

let playing: HTMLAudioElement | undefined;

/** Plays a recording; resolves once playback started, rejects if the page or the file will not play. */
function playUrl(url: string): Promise<void> {
  playing?.pause();
  const audio = new Audio(url);
  playing = audio;
  return audio.play();
}

/**
 * Says the word: recording first, voice second.
 * `findRecording` is the background lookup; injectable for tests.
 */
export async function playWord(
  lang: string,
  term: string,
  findRecording: (lang: string, term: string) => Promise<Recording | null> = (l, t) => callModule<Recording | null>({ type: 'dict:audio', lang: l, term: t }),
  options: SpeakOptions = {},
): Promise<PlayResult> {
  primeAudio();
  const recording = await findRecording(lang, term).catch(() => null);
  if (recording) {
    try {
      await playUrl(recording.url);
      return { kind: 'recording', label: AUDIO_TEXT.recording(recording), recording };
    } catch {
      // The site's content rules may forbid outside audio: the voice still works.
    }
  }
  return speak(lang, term, options);
}
