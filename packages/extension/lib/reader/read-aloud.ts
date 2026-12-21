/**
 * Reading a text aloud (READ-11), wave 10 (W52): sentence by sentence with the learner's computer
 * voice, the sentence and the word being said lit in the text.
 *
 * The voice is chosen as everywhere else (lib/dictionaries/speak.ts): the device's voice for the
 * language, or mitaii's built-in voice when there is none or the learner prefers it. Word timing:
 * - a device voice says where each word starts (`boundary` events): that word is lit;
 * - mitaii's voices, and device voices that say nothing, are timed by an estimate: the sentence's
 *   length spread over its words by their letters, with pauses at punctuation (`wordTimes`).
 * The next sentence of a built-in voice is made while the current one plays, so there is no gap.
 * Pausing keeps the place: a device voice starts again from the word it was on, a built-in voice from
 * the moment it was paused.
 */
import { deviceVoices, pickVoice, voiceOrder } from '../dictionaries/speak.ts';
import { callModule } from '../modules/types.ts';
import type { BuiltInSpeech } from '../tts/handler.ts';
import { base64ToFloat } from '../tts/pcm.ts';
import { primeAudio, stopBuiltIn } from '../tts/play.ts';
import { loadTtsSettings, type TtsSettings } from '../tts/settings.ts';
import type { Place, Sentence } from './view.ts';

export type AloudStatus = 'idle' | 'loading' | 'playing' | 'paused';

export const SPEED_LIMITS = { min: 0.5, max: 1.5, step: 0.1 } as const;

/** What reading aloud needs from the text area (ReaderView). */
export interface AloudText {
  sentenceAt(place: Place): Sentence | undefined;
  sentenceNext(sentence: Sentence, direction: 1 | -1): Sentence | undefined;
  /** The words of a sentence, as offsets in its paragraph. */
  wordsIn(sentence: Sentence): Promise<[number, number][]>;
  setSpeech(speech: { block: number; start: number; end: number; word?: [number, number] } | null): void;
}

export interface AloudEvents {
  onStatus(status: AloudStatus, voice?: { name: string; builtIn: boolean; estimated: boolean }): void;
  onError(message: string): void;
  /** The chapter's last sentence was read. */
  onEnd(): void;
  /** W54 (KNOW-19): a sentence was read aloud to its end. */
  onSpoken?(sentence: Sentence): void;
}

export interface AloudDeps {
  voices: () => Promise<SpeechSynthesisVoice[]>;
  settings: () => Promise<TtsSettings>;
  builtIn: (lang: string, text: string, speed: number) => Promise<BuiltInSpeech | null>;
  synth: () => SpeechSynthesis | undefined;
  audio: () => AudioContext | undefined;
  now: () => number;
  frame: (cb: () => void) => number;
  cancelFrame: (id: number) => void;
}

const DEFAULT_DEPS: AloudDeps = {
  voices: deviceVoices,
  settings: loadTtsSettings,
  builtIn: (lang, text, speed) => callModule<BuiltInSpeech | null>({ type: 'tts:speak', lang, text, speed }),
  synth: () => globalThis.speechSynthesis,
  audio: primeAudio,
  now: () => performance.now(),
  frame: (cb) => requestAnimationFrame(cb),
  cancelFrame: (id) => cancelAnimationFrame(id),
};

export interface TimedWord {
  /** Milliseconds from the start of the sentence's sound. */
  start: number;
  end: number;
  word: [number, number];
}

const SPACED = /^(?!ja|zh|yue|th|lo|km|my)/i;

/** The sentence at its place in its paragraph (blanks before it), so paragraph offsets index it. */
const paragraphOf = (sentence: Sentence) => ' '.repeat(sentence.start) + sentence.text;

/**
 * Estimated word timing: the sound's length spread over the words by their letters, with a pause after
 * punctuation, and a little silence at the start and the end. `text` is the paragraph's text; words are
 * offsets in it; the sentence starts at `from`.
 */
export function wordTimes(text: string, words: readonly [number, number][], durationMs: number, lead = 0.04, tail = 0.08): TimedWord[] {
  if (!words.length || durationMs <= 0) return [];
  const weights = words.map(([s, e], i) => {
    const letters = [...text.slice(s, e)].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).length || 1;
    const gap = text.slice(e, words[i + 1]?.[0] ?? e);
    const pause = /[.!?。！？…]/.test(gap) ? 3 : /[,;:、，；：—–]/.test(gap) ? 2 : 0;
    return { letters: letters + 0.5, pause };
  });
  const total = weights.reduce((n, w) => n + w.letters + w.pause, 0);
  const spoken = durationMs * (1 - lead - tail);
  let at = durationMs * lead;
  return words.map((word, i) => {
    const w = weights[i]!;
    const start = at;
    const end = start + (w.letters / total) * spoken;
    at = end + (w.pause / total) * spoken;
    return { start, end, word: [word[0], word[1]] };
  });
}

/** The word lit at a time, by the estimate. */
export function wordAtTime(times: readonly TimedWord[], ms: number): [number, number] | undefined {
  let found: TimedWord | undefined;
  for (const t of times) {
    if (t.start <= ms) found = t;
    else break;
  }
  return found?.word;
}

/** Device voices speak about this many characters a second at rate 1, for the estimate when they say nothing. */
export function charsPerSecond(lang: string): number {
  return SPACED.test(lang) ? 14 : 7;
}

export class ReadAloud {
  status: AloudStatus = 'idle';
  speed = 1;
  private sentence: Sentence | undefined;
  private words: [number, number][] = [];
  private word: [number, number] | undefined;
  private generation = 0;
  private engine: 'system' | 'builtIn' | undefined;
  private voice: SpeechSynthesisVoice | undefined;
  private source: AudioBufferSourceNode | undefined;
  private buffer: AudioBuffer | undefined;
  /** Built-in voice: when this sentence's sound started (audio clock, s), and where it was paused (s). */
  private startedAt = 0;
  private pausedAt = 0;
  private frameId = 0;
  private timer = 0;
  private readonly made = new Map<string, Promise<BuiltInSpeech | null>>();
  private readonly deps: AloudDeps;

  constructor(
    private readonly lang: string,
    private readonly text: AloudText,
    private readonly events: AloudEvents,
    deps: Partial<AloudDeps> = {},
  ) {
    this.deps = { ...DEFAULT_DEPS, ...deps };
  }

  get active(): boolean {
    return this.status !== 'idle';
  }

  private set(status: AloudStatus, estimated = false): void {
    this.status = status;
    const name = this.engine === 'system' ? this.voice?.name : this.engine === 'builtIn' ? this.builtInName : undefined;
    this.events.onStatus(status, name ? { name, builtIn: this.engine === 'builtIn', estimated: this.engine === 'builtIn' || estimated } : undefined);
  }

  private builtInName = '';

  /** Starts reading at a place (the word cursor, a click, the top of the screen). Call it from a click. */
  async start(place: Place): Promise<void> {
    this.deps.audio();
    this.halt();
    const generation = ++this.generation;
    this.set('loading');
    const sentence = this.text.sentenceAt(place);
    if (!sentence) {
      this.stop();
      this.events.onEnd();
      return;
    }
    if (!this.engine) {
      const synth = this.deps.synth();
      const [list, settings] = await Promise.all([synth ? this.deps.voices().catch(() => []) : Promise.resolve([]), this.deps.settings().catch(() => ({ preferBuiltIn: false }))]);
      if (generation !== this.generation) return;
      this.voice = pickVoice(list, this.lang);
      this.engine = voiceOrder(Boolean(this.voice), settings.preferBuiltIn)[0];
    }
    const from = Math.max(0, Math.min(place.offset, sentence.end) - sentence.start);
    // A place inside the sentence: from the word there.
    await this.play(sentence, place.block === sentence.block && place.offset > sentence.start ? from : 0, generation);
  }

  /** Reads on from another place, with the same voice (a click on a word while reading). */
  jump(place: Place): void {
    void this.start(place);
  }

  pause(): void {
    if (this.status !== 'playing') return;
    this.generation++;
    if (this.engine === 'system') this.deps.synth()?.cancel();
    else if (this.source) {
      const ctx = this.deps.audio();
      this.pausedAt = ctx ? ctx.currentTime - this.startedAt : 0;
      this.stopSource();
    }
    this.stopTimers();
    this.set('paused');
  }

  resume(): void {
    if (this.status !== 'paused' || !this.sentence) return;
    const generation = ++this.generation;
    if (this.engine === 'system') {
      const from = this.word ? this.word[0] - this.sentence.start : 0;
      void this.play(this.sentence, Math.max(0, from), generation);
    } else if (this.buffer) {
      this.startBuffer(this.buffer, this.pausedAt, generation);
      this.set('playing');
    } else void this.play(this.sentence, 0, generation);
  }

  /** The next (1) or previous (-1) sentence. */
  skip(direction: 1 | -1): void {
    if (!this.sentence) return;
    const next = this.text.sentenceNext(this.sentence, direction) ?? (direction < 0 ? this.sentence : undefined);
    if (!next) {
      this.stop();
      this.events.onEnd();
      return;
    }
    const generation = ++this.generation;
    this.halt();
    void this.play(next, 0, generation);
  }

  /** A new speed: from the next sentence for mitaii's voice, at once for a device voice. */
  setSpeed(speed: number): void {
    this.speed = Math.min(SPEED_LIMITS.max, Math.max(SPEED_LIMITS.min, speed));
    this.made.clear();
    if (this.status === 'playing' && this.engine === 'system' && this.sentence) {
      const generation = ++this.generation;
      const from = this.word ? this.word[0] - this.sentence.start : 0;
      this.deps.synth()?.cancel();
      void this.play(this.sentence, Math.max(0, from), generation);
    }
  }

  stop(): void {
    this.generation++;
    this.halt();
    this.sentence = undefined;
    this.word = undefined;
    this.buffer = undefined;
    this.made.clear();
    this.text.setSpeech(null);
    this.set('idle');
  }

  /** Stops the sound and the timers, keeping the place. */
  private halt(): void {
    this.deps.synth()?.cancel();
    this.stopSource();
    this.stopTimers();
  }

  private stopSource(): void {
    const source = this.source;
    this.source = undefined;
    if (source) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // already stopped
      }
    }
  }

  private stopTimers(): void {
    this.deps.cancelFrame(this.frameId);
    clearTimeout(this.timer);
  }

  private light(word?: [number, number]): void {
    const s = this.sentence;
    if (!s) return;
    this.word = word;
    this.text.setSpeech({ block: s.block, start: s.start, end: s.end, ...(word && { word }) });
  }

  private async play(sentence: Sentence, from: number, generation: number): Promise<void> {
    this.sentence = sentence;
    this.word = undefined;
    this.buffer = undefined;
    this.light();
    this.words = await this.text.wordsIn(sentence).catch(() => []);
    if (generation !== this.generation) return;
    try {
      if (this.engine === 'system' && this.voice) this.speakSystem(sentence, from, generation);
      else await this.speakBuiltIn(sentence, generation);
    } catch (error) {
      if (generation !== this.generation) return;
      this.stop();
      this.events.onError(error instanceof Error ? error.message : String(error));
    }
  }

  private next(generation: number): void {
    if (generation !== this.generation || this.status !== 'playing' || !this.sentence) return;
    this.events.onSpoken?.(this.sentence);
    const next = this.text.sentenceNext(this.sentence, 1);
    if (!next) {
      this.stop();
      this.events.onEnd();
      return;
    }
    void this.play(next, 0, generation);
  }

  // ---------------------------------------------------------------- the device's voice

  private speakSystem(sentence: Sentence, from: number, generation: number): void {
    const synth = this.deps.synth();
    const voice = this.voice;
    if (!synth || !voice) throw new Error('no voice');
    const text = sentence.text.slice(from);
    const base = sentence.start + from;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = this.speed;
    let boundaries = false;
    utterance.onboundary = (event) => {
      if (generation !== this.generation || (event.name && event.name !== 'word')) return;
      boundaries = true;
      this.stopTimers();
      const at = base + event.charIndex;
      const word = this.words.find(([s, e]) => s <= at && at < e) ?? [at, at + Math.max(1, event.charLength || 1)];
      this.light([word[0], word[1]]);
    };
    utterance.onend = () => this.next(generation);
    utterance.onerror = (event) => {
      if (generation !== this.generation || event.error === 'interrupted' || event.error === 'canceled') return;
      this.stop();
      this.events.onError(event.error);
    };
    synth.cancel();
    synth.speak(utterance);
    this.set('playing');
    // Without word boundaries from the voice, the words are lit by an estimate.
    const startedAt = this.deps.now();
    const words = this.words.filter(([s]) => s >= base);
    const estimate = wordTimes(paragraphOf(sentence), words, ((sentence.end - base) / (charsPerSecond(this.lang) * this.speed)) * 1000);
    this.timer = window.setTimeout(() => {
      if (boundaries || generation !== this.generation) return;
      this.set('playing', true);
      const tick = () => {
        if (generation !== this.generation || boundaries) return;
        this.light(wordAtTime(estimate, this.deps.now() - startedAt));
        this.frameId = this.deps.frame(tick);
      };
      tick();
    }, 700);
  }

  // ---------------------------------------------------------------- mitaii's own voice

  private make(sentence: Sentence): Promise<BuiltInSpeech | null> {
    const key = `${sentence.block}:${sentence.start}:${this.speed}`;
    let made = this.made.get(key);
    if (!made) {
      made = this.deps.builtIn(this.lang, sentence.text, Math.round(0.95 * this.speed * 100) / 100);
      made.catch(() => this.made.delete(key));
      this.made.set(key, made);
      // Only the sentences around the one being read are kept.
      if (this.made.size > 4) this.made.delete(this.made.keys().next().value!);
    }
    return made;
  }

  private async speakBuiltIn(sentence: Sentence, generation: number): Promise<void> {
    const speech = await this.make(sentence);
    if (generation !== this.generation) return;
    if (!speech) throw new Error('no voice');
    this.builtInName = speech.voice;
    const ctx = this.deps.audio();
    if (!ctx) throw new Error('this page cannot play sound');
    const samples = base64ToFloat(speech.audio);
    const buffer = ctx.createBuffer(1, Math.max(1, samples.length), speech.sampleRate);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    this.buffer = buffer;
    this.startBuffer(buffer, 0, generation);
    this.set('playing');
    // The next sentence is made while this one plays.
    const next = this.text.sentenceNext(sentence, 1);
    if (next) void this.make(next).catch(() => undefined);
  }

  private startBuffer(buffer: AudioBuffer, offset: number, generation: number): void {
    const ctx = this.deps.audio();
    const sentence = this.sentence;
    if (!ctx || !sentence) return;
    stopBuiltIn();
    this.stopSource();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      if (this.source === source) this.source = undefined;
      this.next(generation);
    };
    this.source = source;
    this.startedAt = ctx.currentTime - offset;
    source.start(0, Math.min(offset, buffer.duration));
    const times = wordTimes(paragraphOf(sentence), this.words, buffer.duration * 1000);
    const tick = () => {
      if (generation !== this.generation || this.source !== source) return;
      this.light(wordAtTime(times, (ctx.currentTime - this.startedAt) * 1000));
      this.frameId = this.deps.frame(tick);
    };
    tick();
  }
}
