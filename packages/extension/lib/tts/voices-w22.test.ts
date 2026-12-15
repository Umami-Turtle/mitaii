/**
 * The optional voices with use terms (W22): Piper hi_fi_captain (Japanese, CC BY-NC-SA) and
 * Supertonic 3 (Japanese and German, OpenRAIL-M): catalog, accepting the terms, downloading, choosing
 * between a language's voices, what each reads, and the runtime.
 */
import 'fake-indexeddb/auto';
import type { Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from '../packs/fake-browser.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

await import('../i18n/index.ts'); // the English texts
const catalog = await import('./catalog.ts');
const { installVoice, forgetVoiceDownloads, sha256Hex, voiceProgress, DOWNLOAD_TEXT } = await import('./download.ts');
const { closeVoiceStore, commitVoice, installedVoice, VOICES_DB } = await import('./store.ts');
const { acceptedTerms, setTermsAccepted, termsAccepted, termsText } = await import('./terms.ts');
const { createTtsHandler, prepareInput, speakBuiltIn, ttsStatus } = await import('./handler.ts');
const { parseAccentList } = await import('./openjtalk-phonemes.ts');
const { VoiceRuntime } = await import('./runtime.ts');
import type { OrtLike, OrtSession } from './runtime.ts';
import type { HostMessage, HostReply } from './host.ts';

const captain = catalog.voiceById('ja-hi-fi-captain-medium-1')!;
const kokoro = catalog.voiceById('ja-kokoro-jf-alpha-1')!;
const supertonicJa = catalog.voiceById('ja-supertonic3-f1-1')!;
const supertonicDe = catalog.voiceById('de-supertonic3-f1-1')!;

/** Small stand-ins for a voice's files: the catalog's sizes and checksums are swapped for theirs. */
async function fakeFiles(voice: (typeof catalog.VOICES)[number]) {
  const original = voice.files.map((f) => ({ ...f }));
  const bytes: Record<string, Uint8Array> = {};
  for (const [i, f] of voice.files.entries()) {
    bytes[f.role] = new Uint8Array(40 + i).fill(i + 1);
    f.size = bytes[f.role]!.length;
    f.sha256 = await sha256Hex(bytes[f.role]!);
  }
  const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
    const file = voice.files.find((f) => f.url === String(url));
    return file ? new Response(bytes[file.role]!.slice()) : new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, restore: () => voice.files.forEach((f, i) => Object.assign(f, original[i])) };
}

const restores: (() => void)[] = [];
beforeEach(async () => {
  fake.current = makePackBrowser();
  forgetVoiceDownloads();
  closeVoiceStore();
  await new Promise((r) => {
    const req = indexedDB.deleteDatabase(VOICES_DB);
    req.onsuccess = req.onerror = () => r(undefined);
  });
});
afterEach(() => restores.splice(0).forEach((r) => r()));

describe('the catalog', () => {
  it('offers three Japanese voices, the quick one first, and Supertonic for German too', () => {
    expect(catalog.voicesFor('ja').map((v) => v.id)).toEqual(['ja-hi-fi-captain-medium-1', 'ja-kokoro-jf-alpha-1', 'ja-supertonic3-f1-1']);
    expect(catalog.voiceFor('ja')).toBe(captain);
    expect(catalog.voicesFor('de-AT').map((v) => v.id)).toEqual(['de-thorsten-medium-1', 'de-supertonic3-f1-1']);
    expect(catalog.voiceFor('de')!.id).toBe('de-thorsten-medium-1');
  });

  it('makes Kokoro the Japanese default again when non-commercial voices are switched off', () => {
    // W22's flag (catalog OFFER_NON_COMMERCIAL_VOICES) is a constant: the filter it drives is checked here with it off.
    const off = catalog.offeredVoices(false);
    expect(off.some((v) => v.terms === 'non-commercial')).toBe(false);
    expect(off.map((v) => v.id)).not.toContain(captain.id);
    expect(catalog.voiceFor('ja', off)).toBe(kokoro);
    expect(catalog.voiceFor('ja-JP', off)!.engine).toBe('kokoro');
    expect(catalog.voicesFor('ja', off).map((v) => v.id)).toEqual([kokoro.id, supertonicJa.id]);
    // German and Chinese do not change; Supertonic (OpenRAIL-M, not non-commercial) stays offered.
    expect(catalog.voiceFor('de', off)!.id).toBe('de-thorsten-medium-1');
    expect(catalog.voiceFor('zh', off)!.id).toBe('zh-chaowen-medium-1');
    expect(catalog.offeredVoices()).toEqual(catalog.VOICES);
  });

  it('marks each voice’s terms and credits the ones that need it', () => {
    expect(captain).toMatchObject({ terms: 'non-commercial', licence: { name: 'CC BY-NC-SA 4.0' }, engine: 'piper-japanese', sampleRate: 22050 });
    expect(captain.credit).toContain('Hi-Fi-CAPTAIN');
    // CC BY-NC-SA 4.0 §3(a): creators, licence, link to the material, whether it was changed; the base model's CC BY 4.0 too.
    for (const part of ['NICT', 'CC BY-NC-SA 4.0', 'Hi-Fi TTS', 'CC BY 4.0', 'unchanged', 'non-commercial']) expect(captain.credit).toContain(part);
    expect(captain.creditLinks?.map((l) => l.url)).toEqual(
      expect.arrayContaining(['https://creativecommons.org/licenses/by-nc-sa/4.0/', 'https://creativecommons.org/licenses/by/4.0/', 'https://ast-astrec.nict.go.jp/en/release/hi-fi-captain/']),
    );
    expect(captain.panelCredit).toMatch(/NICT.*CC BY-NC-SA 4\.0/);
    for (const v of [supertonicJa, supertonicDe]) {
      expect(v).toMatchObject({ terms: 'openrail-m', licence: { name: 'OpenRAIL-M' }, engine: 'supertonic', sampleRate: 44100 });
      expect(v.credit).toContain('Supertone');
      expect(v.files.map((f) => f.role).sort()).toEqual(['config', 'durations', 'encoder', 'indexer', 'model', 'style', 'vocoder']);
    }
    expect(kokoro.terms).toBeUndefined();
    expect(catalog.voiceSize(supertonicJa)).toBeGreaterThan(390_000_000);
  });

  it('shows the terms in plain words', () => {
    expect(termsText('non-commercial')).toEqual({ summary: 'Free for non-commercial use only (CC BY-NC-SA 4.0). You may use it to learn, but not to make money.', points: [] });
    const openrail = termsText('openrail-m');
    expect(openrail.points).toHaveLength(12);
    expect(openrail.points.join(' ')).toMatch(/deepfakes.*medical/s);
  });
});

describe('accepting a voice’s terms', () => {
  it('is remembered per voice, and can be withdrawn', async () => {
    expect(await termsAccepted(captain)).toBe(false);
    expect(await termsAccepted(kokoro)).toBe(true);
    await setTermsAccepted(captain.id, true);
    expect(await termsAccepted(captain)).toBe(true);
    expect(await termsAccepted(supertonicJa)).toBe(false);
    expect(Object.keys(await acceptedTerms())).toEqual([captain.id]);
    await setTermsAccepted(captain.id, false);
    expect(await termsAccepted(captain)).toBe(false);
  });

  it('is required: the download refuses before fetching anything', async () => {
    const files = await fakeFiles(captain);
    restores.push(files.restore);
    await expect(installVoice('ja', { voiceId: captain.id, fetch: files.fetch, skipAccessCheck: true })).rejects.toThrow(DOWNLOAD_TEXT.terms);
    expect(files.fetch).not.toHaveBeenCalled();
    expect(voiceProgress('ja')).toMatchObject({ state: 'error', error: DOWNLOAD_TEXT.terms });
    // The background asked by message: same refusal.
    const handle = createTtsHandler();
    await expect(handle({ type: 'tts:install', lang: 'ja', voiceId: supertonicJa.id }, {}) as Promise<unknown>).rejects.toThrow(DOWNLOAD_TEXT.terms);
  });

  it('lets the chosen voice download once accepted, replacing the language’s other voice', async () => {
    await commitVoice({ lang: 'ja', id: kokoro.id, bytes: 1, installedAt: 1 }, [kokoro.id]);
    const files = await fakeFiles(captain);
    restores.push(files.restore);
    await setTermsAccepted(captain.id, true);
    await installVoice('ja', { voiceId: captain.id, fetch: files.fetch, skipAccessCheck: true });
    expect(files.fetch).toHaveBeenCalledTimes(2);
    expect(await installedVoice('ja')).toMatchObject({ id: captain.id });
  });

  it('downloads the preselected voice when none is named, and refuses a voice of another language', async () => {
    await expect(installVoice('de', { voiceId: captain.id, skipAccessCheck: true })).rejects.toThrow(DOWNLOAD_TEXT.unknownLanguage);
    await expect(installVoice('ja', { skipAccessCheck: true, termsAccepted: async () => false })).rejects.toThrow(DOWNLOAD_TEXT.terms);
  });
});

describe('the background', () => {
  const tok = (text: string, reading?: string, pos?: string, lemma?: string): Token => ({ text, start: 0, end: text.length, isWord: Boolean(reading), ...(reading ? { reading } : {}), ...(pos ? { pos } : {}), ...(lemma ? { lemma } : {}) });
  const analyze = vi.fn(async (lang: string, lines: string[]): Promise<Token[][]> => {
    if (lang === 'ja') return [[tok('雨', 'あめ', 'noun', '雨'), tok('が', 'が', 'particle', 'が'), tok('降る', 'ふる', 'verb', '降る'), tok('。')]];
    return [lines.map((l) => tok(l, l))];
  });
  const accents = async () => parseAccentList('雨\tあめ\t1\n降る\tふる\t1\n');

  it('gives the Piper Japanese voice phonemes with pitch accent, for a word or a sentence', async () => {
    expect(await prepareInput(captain, '雨', 'あめ', analyze, accents)).toEqual({ kind: 'phonemes', sentences: [['a', '↓', 'm', 'e', '.']] });
    expect(await prepareInput(captain, '雨が降る。', undefined, analyze, accents)).toEqual({ kind: 'phonemes', sentences: [[...'a↓meɡa#ɸɯ↓ɾɯ.']] });
    // Without the accent list (it failed to load) words are flat, but still said.
    expect(await prepareInput(captain, '雨', 'あめ', analyze, async () => Promise.reject(new Error('offline')))).toEqual({ kind: 'phonemes', sentences: [[...'a↑me.']] });
  });

  it('gives Supertonic kana for Japanese and the text itself for German', async () => {
    expect(await prepareInput(supertonicJa, '雨が降る。', undefined, analyze)).toEqual({ kind: 'supertonic', text: 'あめがふる。', lang: 'ja' });
    expect(await prepareInput(supertonicJa, '雨', 'アメ', analyze)).toEqual({ kind: 'supertonic', text: 'あめ', lang: 'ja' });
    expect(await prepareInput(supertonicDe, ' Guten Tag ', undefined, analyze)).toEqual({ kind: 'supertonic', text: 'Guten Tag', lang: 'de' });
  });

  it('reports every voice with its terms, acceptance and whether it is preselected', async () => {
    await setTermsAccepted(supertonicJa.id, true);
    await commitVoice({ lang: 'ja', id: kokoro.id, bytes: 1, installedAt: 1 }, [kokoro.id]);
    const status = await ttsStatus();
    const byId = Object.fromEntries(status.voices.map((v) => [v.id, v]));
    expect(byId[captain.id]).toMatchObject({ lang: 'ja', terms: 'non-commercial', accepted: false, preferred: true, installed: false, engine: 'piper-japanese' });
    expect(byId[supertonicJa.id]).toMatchObject({ terms: 'openrail-m', accepted: true, preferred: false });
    expect(byId[kokoro.id]).toMatchObject({ installed: true, preferred: false });
    expect(byId[kokoro.id]!.terms).toBeUndefined();
  });

  it('sends the licence credit with the sound of a voice that asks for one', async () => {
    await commitVoice({ lang: 'ja', id: captain.id, bytes: 1, installedAt: 1 }, [captain.id]);
    const callHost = vi.fn(async (_m: HostMessage): Promise<HostReply> => ({ audio: 'AAAA', sampleRate: 22050, ms: 5 }));
    const spoken = await speakBuiltIn('ja', '雨', 'あめ', { analyze, callHost });
    expect(spoken).toMatchObject({ voice: 'Hi-Fi-CAPTAIN', credit: captain.panelCredit });
  });

  it('speaks with the voice that is downloaded, even when it is not the preselected one', async () => {
    await commitVoice({ lang: 'ja', id: kokoro.id, bytes: 1, installedAt: 1 }, [kokoro.id]);
    const callHost = vi.fn(async (_m: HostMessage): Promise<HostReply> => ({ audio: 'AAAA', sampleRate: 24000, ms: 5 }));
    const spoken = await speakBuiltIn('ja', '雨', 'あめ', { analyze, callHost });
    expect(spoken).toMatchObject({ voice: kokoro.name, sampleRate: 24000 });
    expect(spoken).not.toHaveProperty('credit');
    expect(callHost.mock.calls[0]![0]).toMatchObject({ type: 'ttsHost:synth', request: { voiceId: kokoro.id, input: { kind: 'kokoro' } } });
  });
});

class Tensor {
  constructor(
    public type: string,
    public data: BigInt64Array | Float32Array,
    public dims: readonly number[],
  ) {}
}

describe('the runtime', () => {
  it('feeds the Piper Japanese voice Piper ids per sentence, with the female speaker', async () => {
    const runs: Record<string, Tensor>[] = [];
    const ort: OrtLike = {
      Tensor: Tensor as unknown as OrtLike['Tensor'],
      InferenceSession: {
        create: async () =>
          ({
            inputNames: ['input', 'input_lengths', 'scales', 'sid'],
            outputNames: ['output'],
            run: async (feeds) => {
              runs.push(feeds as Record<string, Tensor>);
              return { output: { data: new Float32Array(100).fill(0.2) } };
            },
          }) satisfies OrtSession,
      },
    };
    const config = new TextEncoder().encode(JSON.stringify({ phoneme_id_map: { _: [0], '^': [1], $: [2], a: [14], m: [25], e: [18], '↓': [148], '.': [10] }, num_speakers: 2, inference: { noise_scale: 0.5, length_scale: 1, noise_w: 0.333 } }));
    const runtime = new VoiceRuntime({ ort: async () => ort, readFile: async (_id, role) => (role === 'config' ? config : new Uint8Array(1)), espeak: async () => ({ phonemize: () => '' }) });
    const out = await runtime.synth({ voiceId: captain.id, input: { kind: 'phonemes', sentences: [['a', '↓', 'm', 'e', '.'], ['a']] } });
    expect(runs).toHaveLength(2);
    expect([...(runs[0]!.input!.data as BigInt64Array)].map(Number)).toEqual([1, 0, 14, 0, 148, 0, 25, 0, 18, 0, 10, 0, 2]);
    expect([...(runs[0]!.sid!.data as BigInt64Array)].map(Number)).toEqual([0]);
    expect(out.sampleRate).toBe(22050);
    await expect(runtime.synth({ voiceId: captain.id, input: { kind: 'kokoro', sentences: ['a'] } })).rejects.toThrow('reads phonemes');
  });

  it('runs Supertonic through its four models, and releases them all when forgotten', async () => {
    const released = vi.fn(async () => {});
    const ort: OrtLike = {
      Tensor: Tensor as unknown as OrtLike['Tensor'],
      InferenceSession: {
        create: async (bytes: Uint8Array) =>
          ({
            inputNames: [],
            outputNames: [],
            run: async (feeds): Promise<Record<string, { data: unknown }>> => {
              const kind = bytes[0];
              if (kind === 1) return { duration: { data: Float32Array.from([0.5]) } };
              if (kind === 2) return { text_emb: { data: new Float32Array(1) } };
              if (kind === 3) return { denoised_latent: { data: (feeds.noisy_latent as Tensor).data } };
              return { wav_tts: { data: new Float32Array(44100).fill(0.3) } };
            },
            release: released,
          }) satisfies OrtSession,
      },
    };
    const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    const files: Record<string, Uint8Array> = {
      durations: Uint8Array.from([1]),
      encoder: Uint8Array.from([2]),
      model: Uint8Array.from([3]),
      vocoder: Uint8Array.from([4]),
      config: json({ ae: { sample_rate: 44100, base_chunk_size: 512 }, ttl: { latent_dim: 24, chunk_compress_factor: 6 } }),
      indexer: json(Array.from({ length: 70000 }, () => 1)),
      style: json({ style_ttl: { data: [[[0]]], dims: [1, 1, 1] }, style_dp: { data: [[[0]]], dims: [1, 1, 1] } }),
    };
    const runtime = new VoiceRuntime({ ort: async () => ort, readFile: async (_id, role) => files[role], espeak: async () => ({ phonemize: () => '' }) });
    const out = await runtime.synth({ voiceId: supertonicDe.id, input: { kind: 'supertonic', text: 'Hallo', lang: 'de' }, speed: 1 });
    expect(out.sampleRate).toBe(44100);
    expect(out.samples.length).toBe(Math.floor((0.5 / 1.05) * 44100));
    await expect(runtime.synth({ voiceId: supertonicDe.id, input: { kind: 'text', text: 'Hallo' } })).rejects.toThrow('reads text');
    runtime.forget(supertonicDe.id);
    await vi.waitFor(() => expect(released).toHaveBeenCalledTimes(4));
  });

  it('says a Supertonic voice is not installed when a file is missing', async () => {
    const runtime = new VoiceRuntime({ ort: async () => ({}) as OrtLike, readFile: async () => undefined, espeak: async () => ({ phonemize: () => '' }) });
    await expect(runtime.warm(supertonicJa.id)).rejects.toThrow(supertonicJa.id);
  });
});
