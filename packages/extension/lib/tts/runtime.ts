/**
 * Runs the built-in voices: loads a voice's model once (ONNX Runtime Web, WebAssembly), keeps it
 * warm while it is used, and turns prepared input into sound. Where it runs: Chromium's offscreen
 * document, Firefox's background page (lib/tts/host.ts). Everything it touches is injected, so the
 * same code runs under Node in the tests.
 */
import { voiceById, type VoiceFileRole, type VoiceInfo } from './catalog.ts';
import { KOKORO_VOCAB } from './kokoro-vocab.ts';
import { espeakPhonemes, espeakSentence, kokoroChunks, kokoroIds, piperIds, pinyinIds, sentences, type IdMap } from './phonemes.ts';
import { SupertonicModel } from './supertonic.ts';

/** What the runtime needs from ONNX Runtime (`onnxruntime-web`). */
export interface OrtSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown }>>;
  release?(): Promise<void>;
}

export interface OrtLike {
  InferenceSession: { create(model: Uint8Array, options?: Record<string, unknown>): Promise<OrtSession> };
  Tensor: new (type: 'int64' | 'float32', data: BigInt64Array | Float32Array, dims: readonly number[]) => unknown;
}

/** eSpeak NG's text to IPA, for voices that read eSpeak phonemes. */
export interface Espeak {
  phonemize(text: string, voice: string): string;
}

/** Input prepared by the background (lib/tts/handler.ts): what each kind of voice reads. */
export type SynthInput =
  /** German and other eSpeak voices: the text itself, phonemised here. */
  | { kind: 'text'; text: string }
  /** Chinese: pinyin phonemes (initial, final, tone, punctuation), one list per sentence. */
  | { kind: 'pinyin'; sentences: string[][] }
  /** Japanese: Kokoro phoneme strings, one per sentence. */
  | { kind: 'kokoro'; sentences: string[] }
  /** Piper voices whose phonemes are made in the background (Japanese): one list per sentence. */
  | { kind: 'phonemes'; sentences: string[][] }
  /** Supertonic: the text it reads (Japanese as kana) and its language tag. */
  | { kind: 'supertonic'; text: string; lang: string };

export interface SynthRequest {
  voiceId: string;
  input: SynthInput;
  /** 1 is the voice's own pace; 0.9 a little slower, for learners. */
  speed?: number;
}

export interface SynthResult {
  samples: Float32Array;
  sampleRate: number;
}

export interface RuntimeDeps {
  ort: () => Promise<OrtLike>;
  readFile: (voiceId: string, role: VoiceFileRole) => Promise<Uint8Array | undefined>;
  espeak: () => Promise<Espeak>;
  /** Unload a voice after this long without use (ms). */
  idleMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  /**
   * Called when the last loaded voice is unloaded (idle, or removed). WebAssembly memory never
   * shrinks, so only closing the page the voices run in gives it back (lib/tts/bridge.ts `closeHost`).
   */
  onEmpty?: () => void;
}

interface PiperConfig {
  phoneme_id_map: IdMap;
  vowel_clusters?: string[][];
  inference?: { noise_scale?: number; length_scale?: number; noise_w?: number };
  num_speakers?: number;
}

interface LoadedVoice {
  info: VoiceInfo;
  session: OrtSession;
  piper?: PiperConfig;
  /** Kokoro: 510 style vectors of 256 floats, chosen by input length. */
  style?: Float32Array;
  /** Supertonic: its four models (lib/tts/supertonic.ts); `session` then only releases them. */
  supertonic?: SupertonicModel;
  timer?: unknown;
}

/** Silence between sentences, in seconds. */
const SENTENCE_GAP = 0.2;
const CACHE_SIZE = 40;
const STYLE_DIM = 256;

export class VoiceNotInstalledError extends Error {}

export class VoiceRuntime {
  private loaded = new Map<string, Promise<LoadedVoice>>();
  private cache = new Map<string, SynthResult>();
  private ortModule?: Promise<OrtLike>;

  constructor(private readonly deps: RuntimeDeps) {}

  private ort(): Promise<OrtLike> {
    this.ortModule ??= this.deps.ort();
    this.ortModule.catch(() => (this.ortModule = undefined));
    return this.ortModule;
  }

  private async load(info: VoiceInfo): Promise<LoadedVoice> {
    if (info.engine === 'supertonic') return this.loadSupertonic(info);
    const model = await this.deps.readFile(info.id, 'model');
    if (!model) throw new VoiceNotInstalledError(info.id);
    const ort = await this.ort();
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const voice: LoadedVoice = { info, session };
    if (info.engine === 'kokoro') {
      const style = await this.deps.readFile(info.id, 'style');
      if (!style) throw new VoiceNotInstalledError(info.id);
      voice.style = new Float32Array(style.buffer.slice(style.byteOffset, style.byteOffset + style.byteLength));
    } else {
      const config = await this.deps.readFile(info.id, 'config');
      if (!config) throw new VoiceNotInstalledError(info.id);
      voice.piper = JSON.parse(new TextDecoder().decode(config)) as PiperConfig;
    }
    return voice;
  }

  private async loadSupertonic(info: VoiceInfo): Promise<LoadedVoice> {
    const roles = ['durations', 'encoder', 'model', 'vocoder', 'config', 'indexer', 'style'] as const;
    const files: Partial<Record<(typeof roles)[number], Uint8Array>> = {};
    for (const role of roles) {
      const file = await this.deps.readFile(info.id, role);
      if (!file) throw new VoiceNotInstalledError(info.id);
      files[role] = file;
    }
    const ort = await this.ort();
    const model = await SupertonicModel.load(ort, { durations: files.durations!, encoder: files.encoder!, estimator: files.model!, vocoder: files.vocoder!, config: files.config!, indexer: files.indexer!, style: files.style! });
    const session: OrtSession = { inputNames: [], outputNames: [], run: () => Promise.reject(new Error('Supertonic runs through its model')), release: () => model.release() };
    return { info, session, supertonic: model };
  }

  /** The voice, loading it the first time; each use postpones unloading it. */
  private async voice(voiceId: string): Promise<LoadedVoice> {
    const info = voiceById(voiceId);
    if (!info) throw new VoiceNotInstalledError(voiceId);
    let pending = this.loaded.get(voiceId);
    if (!pending) {
      pending = this.load(info);
      this.loaded.set(voiceId, pending);
      pending.catch(() => this.loaded.delete(voiceId));
    }
    const voice = await pending;
    this.keepWarm(voice);
    return voice;
  }

  private keepWarm(voice: LoadedVoice): void {
    const idle = this.deps.idleMs ?? 10 * 60_000;
    const set = this.deps.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
    const clear = this.deps.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
    if (voice.timer !== undefined) clear(voice.timer);
    voice.timer = set(() => this.forget(voice.info.id), idle);
  }

  /** Loads a voice ahead of use, so the first word plays quickly. */
  async warm(voiceId: string): Promise<void> {
    await this.voice(voiceId);
  }

  /** Whether a voice is loaded (for tests and status). */
  isWarm(voiceId: string): boolean {
    return this.loaded.has(voiceId);
  }

  /** Unloads a voice (removed, or idle) and drops its cached sounds. */
  forget(voiceId: string): void {
    const pending = this.loaded.get(voiceId);
    this.loaded.delete(voiceId);
    for (const key of [...this.cache.keys()]) if (key.startsWith(`${voiceId}\u0000`)) this.cache.delete(key);
    void pending?.then((v) => v.session.release?.()).catch(() => {});
    if (pending && this.loaded.size === 0) this.deps.onEmpty?.();
  }

  async synth(request: SynthRequest): Promise<SynthResult> {
    const key = `${request.voiceId}\u0000${request.speed ?? 1}\u0000${JSON.stringify(request.input)}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      void this.voice(request.voiceId).catch(() => {});
      return hit;
    }
    const voice = await this.voice(request.voiceId);
    if (voice.supertonic) {
      if (request.input.kind !== 'supertonic') throw new Error(`voice ${voice.info.id} reads text, not ${request.input.kind}`);
      const samples = await voice.supertonic.synth(request.input.text, request.input.lang, voice.info.supertonic?.steps ?? 8, request.speed ?? 1);
      const result = { samples, sampleRate: voice.supertonic.sampleRate };
      this.cache.set(key, result);
      while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
      return result;
    }
    const pieces = await this.idSequences(voice, request.input);
    const ort = await this.ort();
    const clips: Float32Array[] = [];
    for (const ids of pieces) clips.push(await this.run(ort, voice, ids, request.speed ?? 1));
    const result = { samples: joinClips(clips, Math.round(SENTENCE_GAP * voice.info.sampleRate)), sampleRate: voice.info.sampleRate };
    this.cache.set(key, result);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    return result;
  }

  /** The model's input ids, one sequence per sentence (or Kokoro chunk). */
  private async idSequences(voice: LoadedVoice, input: SynthInput): Promise<number[][]> {
    const engine = voice.info.engine;
    if (engine === 'piper-espeak') {
      if (input.kind !== 'text') throw new Error(`voice ${voice.info.id} reads text, not ${input.kind}`);
      const espeak = await this.deps.espeak();
      const config = voice.piper!;
      return sentences(input.text)
        .map((clauses) =>
          espeakSentence(
            clauses.map((c) => ({ phonemes: espeakPhonemes(espeak.phonemize(c.clause, voice.info.espeakVoice ?? voice.info.lang), config.vowel_clusters), end: c.end, final: c.final })),
          ),
        )
        .filter((p) => p.length)
        .map((p) => piperIds(p, config.phoneme_id_map));
    }
    if (engine === 'piper-japanese') {
      if (input.kind !== 'phonemes') throw new Error(`voice ${voice.info.id} reads phonemes, not ${input.kind}`);
      return input.sentences.filter((s) => s.length).map((s) => piperIds(s, voice.piper!.phoneme_id_map));
    }
    if (engine === 'piper-pinyin') {
      if (input.kind !== 'pinyin') throw new Error(`voice ${voice.info.id} reads pinyin, not ${input.kind}`);
      return input.sentences.filter((s) => s.length).map((s) => pinyinIds(s, voice.piper!.phoneme_id_map));
    }
    if (input.kind !== 'kokoro') throw new Error(`voice ${voice.info.id} reads Kokoro phonemes, not ${input.kind}`);
    return input.sentences.flatMap((s) => kokoroChunks(s)).map((s) => kokoroIds(s, KOKORO_VOCAB)).filter((ids) => ids.length > 2);
  }

  private async run(ort: OrtLike, voice: LoadedVoice, ids: number[], speed: number): Promise<Float32Array> {
    const int64 = (values: number[]) => BigInt64Array.from(values.map((v) => BigInt(v)));
    let feeds: Record<string, unknown>;
    if (voice.info.engine === 'kokoro') {
      const tokens = Math.min(Math.max(ids.length - 2, 0), 509);
      const style = voice.style!.slice(tokens * STYLE_DIM, tokens * STYLE_DIM + STYLE_DIM);
      feeds = {
        input_ids: new ort.Tensor('int64', int64(ids), [1, ids.length]),
        style: new ort.Tensor('float32', style, [1, STYLE_DIM]),
        speed: new ort.Tensor('float32', Float32Array.from([speed]), [1]),
      };
    } else {
      const inference = voice.piper!.inference ?? {};
      const scales = voice.info.scales;
      feeds = {
        input: new ort.Tensor('int64', int64(ids), [1, ids.length]),
        input_lengths: new ort.Tensor('int64', int64([ids.length]), [1]),
        scales: new ort.Tensor('float32', Float32Array.from([inference.noise_scale ?? scales?.noise ?? 0.667, (inference.length_scale ?? scales?.length ?? 1) / speed, inference.noise_w ?? scales?.noiseW ?? 0.8]), [3]),
      };
      if ((voice.piper!.num_speakers ?? 1) > 1 && voice.session.inputNames.includes('sid')) feeds.sid = new ort.Tensor('int64', int64([0]), [1]);
    }
    const out = await voice.session.run(feeds);
    const data = out[voice.session.outputNames[0]!]?.data;
    if (!(data instanceof Float32Array)) throw new Error('the voice model returned no sound');
    return data;
  }
}

function joinClips(clips: Float32Array[], gap: number): Float32Array {
  if (clips.length === 1) return clips[0]!;
  const total = clips.reduce((n, c) => n + c.length, 0) + gap * Math.max(0, clips.length - 1);
  const out = new Float32Array(total);
  let at = 0;
  clips.forEach((c, i) => {
    out.set(c, at);
    at += c.length + (i < clips.length - 1 ? gap : 0);
  });
  return out;
}
