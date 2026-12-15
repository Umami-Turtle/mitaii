/**
 * Runs Supertonic 3 (Supertone, OpenRAIL-M; code MIT): four ONNX models in a row, ported from the
 * reference web helper (supertone-inc/supertonic `web/helper.js`):
 *
 * 1. `duration_predictor` gives the clip's length from the text and the voice style;
 * 2. `text_encoder` encodes the text;
 * 3. `vector_estimator` turns random noise into sound features in `steps` denoising steps;
 * 4. `vocoder` turns the features into 44.1 kHz sound.
 *
 * Everything it touches is passed in, so the tests run it with a fake ONNX Runtime.
 */
import type { OrtLike, OrtSession } from './runtime.ts';
import { supertonicChunks, supertonicIds, supertonicPreprocess } from './supertonic-text.ts';

interface SupertonicConfig {
  ae: { sample_rate: number; base_chunk_size: number };
  ttl: { latent_dim: number; chunk_compress_factor: number };
}

interface StyleTensor {
  data: unknown;
  dims: number[];
}

export interface SupertonicFiles {
  durations: Uint8Array;
  encoder: Uint8Array;
  estimator: Uint8Array;
  vocoder: Uint8Array;
  /** tts.json */
  config: Uint8Array;
  /** unicode_indexer.json */
  indexer: Uint8Array;
  /** voice_styles/<name>.json */
  style: Uint8Array;
}

/** Upstream's default pace; the request's speed multiplies it. */
const BASE_SPEED = 1.05;
/** Silence between chunks, in seconds (upstream: 0.3). */
const CHUNK_GAP = 0.3;

const json = <T>(bytes: Uint8Array): T => JSON.parse(new TextDecoder().decode(bytes)) as T;

function flat(values: unknown): Float32Array {
  return Float32Array.from((values as unknown[]).flat(Infinity as 1) as number[]);
}

export class SupertonicModel {
  private constructor(
    private readonly ort: OrtLike,
    private readonly sessions: { durations: OrtSession; encoder: OrtSession; estimator: OrtSession; vocoder: OrtSession },
    private readonly config: SupertonicConfig,
    private readonly indexer: number[],
    private readonly style: { ttl: Float32Array; ttlDims: number[]; dp: Float32Array; dpDims: number[] },
    private readonly random: () => number,
  ) {}

  static async load(ort: OrtLike, files: SupertonicFiles, random: () => number = Math.random): Promise<SupertonicModel> {
    const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    // One at a time: the estimator alone is 256 MB, and two copies in memory at once is plenty.
    const durations = await ort.InferenceSession.create(files.durations, options);
    const encoder = await ort.InferenceSession.create(files.encoder, options);
    const estimator = await ort.InferenceSession.create(files.estimator, options);
    const vocoder = await ort.InferenceSession.create(files.vocoder, options);
    const style = json<{ style_ttl: StyleTensor; style_dp: StyleTensor }>(files.style);
    return new SupertonicModel(
      ort,
      { durations, encoder, estimator, vocoder },
      json<SupertonicConfig>(files.config),
      json<number[]>(files.indexer),
      { ttl: flat(style.style_ttl.data), ttlDims: style.style_ttl.dims, dp: flat(style.style_dp.data), dpDims: style.style_dp.dims },
      random,
    );
  }

  get sampleRate(): number {
    return this.config.ae.sample_rate;
  }

  async release(): Promise<void> {
    await Promise.all(Object.values(this.sessions).map((s) => s.release?.()));
  }

  /** Says `text` (in `lang`, a language tag Supertonic knows) in `steps` denoising steps. */
  async synth(text: string, lang: string, steps: number, speed = 1): Promise<Float32Array> {
    const clips: Float32Array[] = [];
    for (const chunk of supertonicChunks(text, lang)) clips.push(await this.chunk(chunk, lang, steps, speed));
    if (clips.length === 1) return clips[0]!;
    const gap = Math.round(CHUNK_GAP * this.sampleRate);
    const out = new Float32Array(clips.reduce((n, c) => n + c.length, 0) + gap * (clips.length - 1));
    let at = 0;
    for (const clip of clips) {
      out.set(clip, at);
      at += clip.length + gap;
    }
    return out;
  }

  private async chunk(text: string, lang: string, steps: number, speed: number): Promise<Float32Array> {
    const { ort, sessions, config, style } = this;
    const ids = supertonicIds(supertonicPreprocess(text, lang), this.indexer);
    const textIds = new ort.Tensor('int64', BigInt64Array.from(ids.map((i) => BigInt(i))), [1, ids.length]);
    const textMask = new ort.Tensor('float32', new Float32Array(ids.length).fill(1), [1, 1, ids.length]);
    const styleTtl = new ort.Tensor('float32', style.ttl, style.ttlDims);
    const styleDp = new ort.Tensor('float32', style.dp, style.dpDims);

    const predicted = await sessions.durations.run({ text_ids: textIds, style_dp: styleDp, text_mask: textMask });
    const seconds = Number((predicted.duration?.data as Float32Array | undefined)?.[0] ?? 0) / (BASE_SPEED * speed);
    const encoded = await sessions.encoder.run({ text_ids: textIds, style_ttl: styleTtl, text_mask: textMask });
    const textEmb = encoded.text_emb;
    if (!textEmb || !(seconds > 0)) throw new Error('the voice model returned no sound');

    const rate = config.ae.sample_rate;
    const chunkSize = config.ae.base_chunk_size * config.ttl.chunk_compress_factor;
    const samples = Math.floor(seconds * rate);
    const frames = Math.max(1, Math.ceil(samples / chunkSize));
    const dim = config.ttl.latent_dim * config.ttl.chunk_compress_factor;
    let latent: Float32Array = new Float32Array(dim * frames);
    for (let i = 0; i < latent.length; i++) latent[i] = this.gaussian();
    const latentMask = new ort.Tensor('float32', new Float32Array(frames).fill(1), [1, 1, frames]);
    const total = new ort.Tensor('float32', Float32Array.from([steps]), [1]);
    for (let step = 0; step < steps; step++) {
      const out = await sessions.estimator.run({
        noisy_latent: new ort.Tensor('float32', latent, [1, dim, frames]),
        text_emb: textEmb,
        style_ttl: styleTtl,
        latent_mask: latentMask,
        text_mask: textMask,
        current_step: new ort.Tensor('float32', Float32Array.from([step]), [1]),
        total_step: total,
      });
      const next = out.denoised_latent?.data;
      if (!(next instanceof Float32Array)) throw new Error('the voice model returned no sound');
      latent = next;
    }
    const sound = (await sessions.vocoder.run({ latent: new ort.Tensor('float32', latent, [1, dim, frames]) })).wav_tts?.data;
    if (!(sound instanceof Float32Array)) throw new Error('the voice model returned no sound');
    return sound.slice(0, samples);
  }

  /** Standard normal noise (Box–Muller), as upstream. */
  private gaussian(): number {
    const u1 = Math.max(0.0001, this.random());
    const u2 = this.random();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
}
