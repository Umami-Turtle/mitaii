import type { Token } from '@mitaii/engine/view';
import { describe, expect, it, vi } from 'vitest';
import type { OrtLike, OrtSession } from './runtime.ts';
import { SupertonicModel } from './supertonic.ts';
import { supertonicChunks, supertonicIds, supertonicJapanese, supertonicPreprocess } from './supertonic-text.ts';

describe('Supertonic text', () => {
  it('cleans text as its own front end does, and wraps it in a language tag', () => {
    expect(supertonicPreprocess('Guten  Tag , wie geht’s dir', 'de')).toBe("<de>Guten Tag, wie geht's dir.</de>");
    expect(supertonicPreprocess('きょうは', 'ja')).toBe(`<ja>${'きょうは'.normalize('NFKD')}.</ja>`);
    expect(supertonicPreprocess('そうですか？', 'ja')).toBe(`<ja>${'そうですか?'.normalize('NFKD')}</ja>`);
    expect(supertonicPreprocess('a — b [c] 😀 @home', 'en')).toBe('<en>a - b c at home.</en>');
  });

  it('turns characters into ids with the indexer, -1 when unknown', () => {
    const indexer = Array.from({ length: 128 }, (_, i) => (i === 97 ? 5 : -1));
    expect(supertonicIds('aa€', indexer)).toEqual([5, 5, -1]);
  });

  it('splits long text at sentence ends, shorter pieces for Japanese', () => {
    const sentence = 'あ'.repeat(70) + '。';
    expect(supertonicChunks(`${sentence}${sentence}`, 'ja')).toEqual([sentence, sentence]);
    expect(supertonicChunks(`${sentence}${sentence}`, 'de')).toEqual([`${sentence} ${sentence}`]);
    expect(supertonicChunks('Hallo', 'de')).toEqual(['Hallo']);
  });

  it('reads Japanese from the pack’s kana, keeping punctuation and words it has no reading for', () => {
    const t = (text: string, reading?: string, lemma?: string): Token => ({ text, start: 0, end: text.length, isWord: Boolean(reading), ...(reading ? { reading } : {}), ...(lemma ? { lemma } : {}) });
    expect(supertonicJapanese([t('東京', 'とうきょう'), t('へ', 'へ'), t('行きます', 'いきます', '行く'), t('。')], '東京へ行きます。')).toBe('とうきょうへいきます。');
    expect(supertonicJapanese([], '東京')).toBe('東京');
  });
});

class Tensor {
  constructor(
    public type: string,
    public data: BigInt64Array | Float32Array,
    public dims: readonly number[],
  ) {}
}

/** Four fake models, told apart by their first byte; each remembers what it was fed. */
function fakeOrt(duration = 0.1) {
  const runs: { model: number; feeds: Record<string, Tensor> }[] = [];
  const ort: OrtLike = {
    Tensor: Tensor as unknown as OrtLike['Tensor'],
    InferenceSession: {
      create: vi.fn(async (bytes: Uint8Array) => {
        const model = bytes[0]!;
        const session: OrtSession = {
          inputNames: [],
          outputNames: [],
          run: async (feeds): Promise<Record<string, { data: unknown }>> => {
            runs.push({ model, feeds: feeds as Record<string, Tensor> });
            if (model === 1) return { duration: { data: Float32Array.from([duration]) } };
            if (model === 2) return { text_emb: { data: new Float32Array(4) } };
            if (model === 3) return { denoised_latent: { data: ((feeds.noisy_latent as Tensor).data as Float32Array).map((v) => v * 0.5) } };
            const latent = feeds.latent as Tensor;
            return { wav_tts: { data: new Float32Array(latent.dims[2]! * 3072).fill(0.5) } };
          },
          release: vi.fn(async () => {}),
        };
        return session;
      }),
    },
  };
  return { ort, runs };
}

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const files = {
  durations: Uint8Array.from([1]),
  encoder: Uint8Array.from([2]),
  estimator: Uint8Array.from([3]),
  vocoder: Uint8Array.from([4]),
  config: encode({ ae: { sample_rate: 44100, base_chunk_size: 512 }, ttl: { latent_dim: 24, chunk_compress_factor: 6 } }),
  indexer: encode(Array.from({ length: 128 }, (_, i) => i)),
  style: encode({ style_ttl: { data: [[[1, 2], [3, 4]]], dims: [1, 2, 2] }, style_dp: { data: [[[5]]], dims: [1, 1, 1] } }),
};

describe('Supertonic model', () => {
  it('predicts the length, encodes the text, denoises in the given steps and returns the vocoder’s sound', async () => {
    const { ort, runs } = fakeOrt(0.105);
    const model = await SupertonicModel.load(ort, files, () => 0.5);
    expect(model.sampleRate).toBe(44100);
    const sound = await model.synth('Hallo', 'de', 3, 1);
    expect(runs.map((r) => r.model)).toEqual([1, 2, 3, 3, 3, 4]);
    const ids = runs[0]!.feeds.text_ids!;
    expect(ids.dims).toEqual([1, '<de>Hallo.</de>'.length]);
    expect([...(ids.data as BigInt64Array)].slice(0, 4).map(Number)).toEqual([...'<de>'].map((c) => c.charCodeAt(0)));
    expect(runs[0]!.feeds.style_dp!.dims).toEqual([1, 1, 1]);
    expect([...(runs[1]!.feeds.style_ttl!.data as Float32Array)]).toEqual([1, 2, 3, 4]);
    // 0.105 s / 1.05 = 0.1 s, about 4410 samples: 2 latent frames of 3072 samples, 144 values each.
    expect(runs[2]!.feeds.noisy_latent!.dims).toEqual([1, 144, 2]);
    expect([...(runs[3]!.feeds.current_step!.data as Float32Array)]).toEqual([1]);
    expect([...(runs[3]!.feeds.total_step!.data as Float32Array)]).toEqual([3]);
    expect(sound.length).toBe(Math.floor((Math.fround(0.105) / 1.05) * 44100));
  });

  it('is slower with a lower speed, and joins long text with a pause', async () => {
    const { ort } = fakeOrt(0.105);
    const model = await SupertonicModel.load(ort, files, () => 0.5);
    expect((await model.synth('Hallo', 'de', 1, 0.5)).length).toBe(Math.floor((Math.fround(0.105) / (1.05 * 0.5)) * 44100));
    const sentence = 'あ'.repeat(70) + '。';
    expect((await model.synth(sentence + sentence, 'ja', 1, 1)).length).toBe(Math.floor((Math.fround(0.105) / 1.05) * 44100) * 2 + Math.round(0.3 * 44100));
  });

  it('fails clearly when the model predicts no sound', async () => {
    const { ort } = fakeOrt(0);
    const model = await SupertonicModel.load(ort, files);
    await expect(model.synth('Hallo', 'de', 2)).rejects.toThrow('the voice model returned no sound');
  });
});
