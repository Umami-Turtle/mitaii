import { describe, expect, it, vi } from 'vitest';
import { voiceById, voiceFor, type VoiceFileRole } from './catalog.ts';
import { VoiceNotInstalledError, VoiceRuntime, type OrtLike, type OrtSession } from './runtime.ts';

class Tensor {
  constructor(
    public type: string,
    public data: BigInt64Array | Float32Array,
    public dims: readonly number[],
  ) {}
}

/** A fake ONNX Runtime: each run returns one sample per input id, and remembers its feeds. */
function fakeOrt() {
  const runs: Record<string, Tensor>[] = [];
  const created: Uint8Array[] = [];
  const released: number[] = [];
  const ort: OrtLike = {
    Tensor: Tensor as unknown as OrtLike['Tensor'],
    InferenceSession: {
      create: vi.fn(async (model: Uint8Array) => {
        created.push(model);
        const session: OrtSession = {
          inputNames: ['input', 'input_lengths', 'scales'],
          outputNames: ['output'],
          run: async (feeds) => {
            runs.push(feeds as Record<string, Tensor>);
            const ids = (feeds.input ?? feeds.input_ids) as Tensor;
            return { output: { data: new Float32Array(ids.data.length).fill(0.25) } };
          },
          release: async () => void released.push(created.length),
        };
        return session;
      }),
    },
  };
  return { ort, runs, created, released };
}

const de = voiceFor('de')!;
const zh = voiceFor('zh')!;
const ja = voiceById('ja-kokoro-jf-alpha-1')!;
const piperConfig = (map: Record<string, number[]>) => new TextEncoder().encode(JSON.stringify({ phoneme_id_map: { _: [0], '^': [1], $: [2], ...map }, vowel_clusters: [['a', 'ɪ']], inference: { noise_scale: 0.5, length_scale: 1, noise_w: 0.333 } }));

function files(extra: Partial<Record<string, Uint8Array>> = {}) {
  const style = new Float32Array(510 * 256).map((_, i) => Math.floor(i / 256));
  const stored: Record<string, Uint8Array | undefined> = {
    [`${de.id}/model`]: new Uint8Array([1]),
    [`${de.id}/config`]: piperConfig({ h: [20], aɪ: [161], ' ': [3], '.': [10] }),
    [`${zh.id}/model`]: new Uint8Array([2]),
    [`${zh.id}/config`]: piperConfig({ n: [10], i: [39], '3': [66], '。': [69] }),
    [`${ja.id}/model`]: new Uint8Array([3]),
    [`${ja.id}/style`]: new Uint8Array(style.buffer),
    ...extra,
  };
  return vi.fn(async (voice: string, role: VoiceFileRole) => stored[`${voice}/${role}`]);
}

function runtime(readFile = files()) {
  const fake = fakeOrt();
  const timers: (() => void)[] = [];
  const espeak = { phonemize: vi.fn((text: string) => (text === 'Hai' ? 'h_ˈaɪ' : 'h_aɪ')) };
  const onEmpty = vi.fn();
  const rt = new VoiceRuntime({
    ort: async () => fake.ort,
    readFile,
    espeak: async () => espeak,
    setTimer: (run) => timers.push(run),
    clearTimer: () => {},
    onEmpty,
  });
  return { rt, fake, timers, espeak, readFile, onEmpty };
}

describe('the voice runtime', () => {
  it('phonemises German with eSpeak and feeds Piper ids, lengths and the voice’s scales', async () => {
    const { rt, fake, espeak } = runtime();
    const out = await rt.synth({ voiceId: de.id, input: { kind: 'text', text: 'Hai. Hai.' }, speed: 0.5 });
    expect(espeak.phonemize).toHaveBeenCalledWith('Hai', 'de');
    expect(fake.runs).toHaveLength(2);
    const feeds = fake.runs[0]!;
    // ^ _ h _ aɪ _ . _ $   (ˈ is not in this voice's map)
    expect([...(feeds.input!.data as BigInt64Array)].map(Number)).toEqual([1, 0, 20, 0, 161, 0, 10, 0, 2]);
    expect(feeds.input!.dims).toEqual([1, 9]);
    expect([...(feeds.input_lengths!.data as BigInt64Array)].map(Number)).toEqual([9]);
    expect([...(feeds.scales!.data as Float32Array)]).toEqual([0.5, 2, expect.closeTo(0.333, 5)]);
    // Two sentences of 9 samples with 0.2 s of silence between them.
    expect(out.sampleRate).toBe(22050);
    expect(out.samples.length).toBe(18 + Math.round(0.2 * 22050));
  });

  it('feeds Chinese pinyin groups with a pad after each', async () => {
    const { rt, fake } = runtime();
    await rt.synth({ voiceId: zh.id, input: { kind: 'pinyin', sentences: [['n', 'i', '3', '。']] } });
    expect([...(fake.runs[0]!.input!.data as BigInt64Array)].map(Number)).toEqual([1, 10, 39, 66, 0, 69, 0, 2]);
  });

  it('feeds Kokoro its ids, the style vector for that length and the speed', async () => {
    const { rt, fake } = runtime();
    const out = await rt.synth({ voiceId: ja.id, input: { kind: 'kokoro', sentences: ['ne.'] }, speed: 0.9 });
    const feeds = fake.runs[0]!;
    expect(feeds.input_ids!.dims).toEqual([1, 5]);
    expect(feeds.style!.dims).toEqual([1, 256]);
    // Style row 3 (three phonemes): every value of the fake row is its index.
    expect([...(feeds.style!.data as Float32Array)].every((v) => v === 3)).toBe(true);
    expect([...(feeds.speed!.data as Float32Array)]).toEqual([expect.closeTo(0.9, 5)]);
    expect(out.sampleRate).toBe(24000);
  });

  it('loads a voice once, keeps it warm, remembers recent sounds, and unloads it when idle', async () => {
    const { rt, fake, timers } = runtime();
    await rt.warm(de.id);
    expect(rt.isWarm(de.id)).toBe(true);
    await rt.synth({ voiceId: de.id, input: { kind: 'text', text: 'Hai' } });
    await rt.synth({ voiceId: de.id, input: { kind: 'text', text: 'Hai' } });
    expect(fake.ort.InferenceSession.create).toHaveBeenCalledTimes(1);
    expect(fake.runs).toHaveLength(1);
    timers.at(-1)!();
    expect(rt.isWarm(de.id)).toBe(false);
    await vi.waitFor(() => expect(fake.released).toHaveLength(1));
    await rt.synth({ voiceId: de.id, input: { kind: 'text', text: 'Hai' } });
    expect(fake.ort.InferenceSession.create).toHaveBeenCalledTimes(2);
  });

  it('says when the last loaded voice is unloaded, so the page can be closed to give its memory back', async () => {
    const { rt, timers, onEmpty } = runtime();
    rt.forget(de.id); // nothing loaded: nothing to say
    expect(onEmpty).not.toHaveBeenCalled();
    await rt.warm(de.id);
    await rt.warm(zh.id);
    rt.forget(de.id); // removed; Chinese is still loaded
    expect(onEmpty).not.toHaveBeenCalled();
    timers.at(-1)!(); // Chinese idle
    expect(onEmpty).toHaveBeenCalledOnce();
  });

  it('says when a voice is not downloaded, and tries again later', async () => {
    const readFile = files({ [`${de.id}/model`]: undefined });
    const { rt } = runtime(readFile);
    await expect(rt.synth({ voiceId: de.id, input: { kind: 'text', text: 'Hai' } })).rejects.toBeInstanceOf(VoiceNotInstalledError);
    await expect(rt.warm('nope')).rejects.toBeInstanceOf(VoiceNotInstalledError);
    expect(rt.isWarm(de.id)).toBe(false);
  });

  it('refuses input meant for another kind of voice', async () => {
    const { rt } = runtime();
    await expect(rt.synth({ voiceId: de.id, input: { kind: 'kokoro', sentences: ['ne'] } })).rejects.toThrow(/reads text/);
  });
});
