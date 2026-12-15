/**
 * One real synthesis per built-in voice, in Node: ONNX Runtime Web (WebAssembly), the vendored eSpeak
 * NG and the real voice files. The voices are 63 to 92 MB, so they are not downloaded here: point
 * MITAII_VOICE_DIR at a folder holding the catalog's files under their own names
 * (de_DE-thorsten-medium.onnx, de_DE-thorsten-medium.onnx.json, zh_CN-chaowen-medium.onnx,
 * zh_CN-chaowen-medium.onnx.json, model_quantized.onnx, jf_alpha.bin; for the optional Japanese voices
 * ja_JP-hi_fi_captain-medium.onnx(.json) and Supertonic 3's duration_predictor.onnx, text_encoder.onnx,
 * vector_estimator.onnx, vocoder.onnx, tts.json, unicode_indexer.json, F1.json). Without them, these tests skip.
 *
 *   MITAII_VOICE_DIR=~/voices bunx vitest run lib/tts/synthesis.real.test.ts
 */
// @vitest-environment node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { voiceById, voiceFor, type VoiceFileRole } from './catalog.ts';
import { startEspeak } from './espeak.ts';
import { sha256Hex } from './download.ts';
import { japanesePhonemes, kanaToKokoro, spokenReading } from './phonemes.ts';
import { japanesePiperPhonemes, japaneseWordPhonemes, parseAccentList } from './openjtalk-phonemes.ts';
import { VoiceRuntime, type OrtLike } from './runtime.ts';

const dir = process.env.MITAII_VOICE_DIR;
const fileName = (url: string) => decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
const haveVoice = (id: string) => Boolean(dir) && voiceById(id)!.files.every((f) => existsSync(join(dir!, fileName(f.url))));
const have = (lang: string) => haveVoice(voiceFor(lang)!.id);

async function readFile(voiceId: string, role: VoiceFileRole): Promise<Uint8Array | undefined> {
  const file = voiceById(voiceId)?.files.find((f) => f.role === role);
  return file && new Uint8Array(readFileSync(join(dir!, fileName(file.url))));
}

const runtime = new VoiceRuntime({
  ort: async () => {
    const ort = await import('onnxruntime-web');
    ort.env.wasm.numThreads = 1;
    return ort as unknown as OrtLike;
  },
  readFile,
  espeak: async () => {
    const vendor = new URL('./vendor/', import.meta.url);
    const loader = (await import('./vendor/espeak-ng.js')).default;
    const data = readFileSync(new URL('espeak-ng-data.bin', vendor));
    return startEspeak(loader as never, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  },
});

function loudness(samples: Float32Array) {
  let peak = 0;
  let sum = 0;
  for (const s of samples) {
    peak = Math.max(peak, Math.abs(s));
    sum += s * s;
  }
  return { peak, rms: Math.sqrt(sum / samples.length) };
}

/** Writes a clip as 16-bit WAV when MITAII_VOICE_WAV_DIR is set. */
function keep(name: string, samples: Float32Array, rate: number): void {
  const out = process.env.MITAII_VOICE_WAV_DIR;
  if (!out) return;
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), 44 + i * 2));
  writeFileSync(join(out, `${name}.wav`), b);
}

async function timed<T>(run: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const value = await run();
  return [value, Math.round(performance.now() - start)];
}

describe.skipIf(!have('de'))('German (Piper thorsten, eSpeak NG)', () => {
  it('has the files the catalog pins', async () => {
    for (const f of voiceFor('de')!.files) expect(await sha256Hex(new Uint8Array(readFileSync(join(dir!, fileName(f.url)))))).toBe(f.sha256);
  });

  it('says a sentence and a word', { timeout: 120_000 }, async () => {
    const voice = voiceFor('de')!;
    const [, loadMs] = await timed(() => runtime.warm(voice.id));
    const [sentence, sentenceMs] = await timed(() => runtime.synth({ voiceId: voice.id, input: { kind: 'text', text: 'Guten Tag! Wie geht es dir?' } }));
    const [word, wordMs] = await timed(() => runtime.synth({ voiceId: voice.id, input: { kind: 'text', text: 'Straßenbahn' } }));
    keep('de-sentence', sentence.samples, sentence.sampleRate);
    keep('de-word', word.samples, word.sampleRate);
    const seconds = sentence.samples.length / sentence.sampleRate;
    console.info(`de: load ${loadMs} ms; sentence ${seconds.toFixed(2)} s of sound in ${sentenceMs} ms; word ${(word.samples.length / word.sampleRate).toFixed(2)} s in ${wordMs} ms`);
    expect(seconds).toBeGreaterThan(1);
    expect(seconds).toBeLessThan(6);
    expect(word.samples.length / word.sampleRate).toBeGreaterThan(0.4);
    expect(loudness(sentence.samples).rms).toBeGreaterThan(0.02);
    expect(loudness(word.samples).peak).toBeGreaterThan(0.1);
  });
});

describe.skipIf(!have('zh'))('Chinese (Piper chaowen, pinyin)', () => {
  it('says a sentence from pinyin', { timeout: 120_000 }, async () => {
    const voice = voiceFor('zh')!;
    await runtime.warm(voice.id);
    const pinyin = [['n', 'i', '3', 'h', 'ao', '3', '，', 'w', 'o', '3', 'm', 'en', '5', 'q', 'u', '4', 'k', 'an', '4', 'd', 'ian', '4', 'y', 'ing', '3', 'b', 'a', '5', '。']];
    const [out, ms] = await timed(() => runtime.synth({ voiceId: voice.id, input: { kind: 'pinyin', sentences: pinyin } }));
    keep('zh-sentence', out.samples, out.sampleRate);
    const seconds = out.samples.length / out.sampleRate;
    console.info(`zh: ${seconds.toFixed(2)} s of sound in ${ms} ms`);
    expect(seconds).toBeGreaterThan(1);
    expect(seconds).toBeLessThan(6);
    expect(loudness(out.samples).rms).toBeGreaterThan(0.02);
  });
});

describe.skipIf(!haveVoice('ja-kokoro-jf-alpha-1'))('Japanese (Kokoro jf_alpha)', () => {
  it('says a word and a sentence', { timeout: 180_000 }, async () => {
    const voice = voiceById('ja-kokoro-jf-alpha-1')!;
    const [, loadMs] = await timed(() => runtime.warm(voice.id));
    const at = (text: string, start: number, reading?: string, pos?: string) => ({ text, start, end: start + text.length, isWord: true, ...(reading ? { reading } : {}), ...(pos ? { pos } : {}) });
    const sentence = japanesePhonemes([at('今日', 0, 'きょう'), at('は', 2, 'は', 'particle'), at('いい', 3), at('天気', 5, 'てんき'), at('です', 7), at('ね', 9), { text: '。', start: 10, end: 11, isWord: false }]);
    const [out, ms] = await timed(() => runtime.synth({ voiceId: voice.id, input: { kind: 'kokoro', sentences: sentence } }));
    const [word, wordMs] = await timed(() => runtime.synth({ voiceId: voice.id, input: { kind: 'kokoro', sentences: [kanaToKokoro(spokenReading('たべる', true))] } }));
    keep('ja-sentence', out.samples, out.sampleRate);
    keep('ja-word', word.samples, word.sampleRate);
    console.info(`ja: load ${loadMs} ms; "${sentence[0]}" ${(out.samples.length / out.sampleRate).toFixed(2)} s in ${ms} ms; word ${(word.samples.length / word.sampleRate).toFixed(2)} s in ${wordMs} ms`);
    expect(out.samples.length / out.sampleRate).toBeGreaterThan(1);
    expect(out.samples.length / out.sampleRate).toBeLessThan(6);
    expect(loudness(out.samples).rms).toBeGreaterThan(0.02);
    expect(loudness(word.samples).peak).toBeGreaterThan(0.1);
  });
});

const at = (text: string, start: number, reading?: string, pos?: string) => ({ text, start, end: start + text.length, isWord: true, ...(reading ? { reading } : {}), ...(pos ? { pos } : {}) });
const tenki = [at('今日', 0, 'きょう'), at('は', 2, 'は', 'particle'), at('いい', 3), at('天気', 5, 'てんき'), at('です', 7, 'です', 'aux'), at('ね', 9, 'ね', 'particle'), { text: '。', start: 10, end: 11, isWord: false }];

describe.skipIf(!haveVoice('ja-hi-fi-captain-medium-1'))('Japanese (Piper hi_fi_captain, OpenJTalk-style phonemes)', () => {
  it('has the files the catalog pins', async () => {
    for (const f of voiceById('ja-hi-fi-captain-medium-1')!.files) expect(await sha256Hex(new Uint8Array(readFileSync(join(dir!, fileName(f.url)))))).toBe(f.sha256);
  });

  it('says a sentence with pitch accents and a word', { timeout: 120_000 }, async () => {
    const id = 'ja-hi-fi-captain-medium-1';
    const accents = parseAccentList(readFileSync(new URL('./vendor/ja-accent.txt', import.meta.url), 'utf8'));
    const [, loadMs] = await timed(() => runtime.warm(id));
    const phonemes = japanesePiperPhonemes(tenki, accents);
    const [out, ms] = await timed(() => runtime.synth({ voiceId: id, input: { kind: 'phonemes', sentences: phonemes.map((s) => [...s]) } }));
    const [word, wordMs] = await timed(() => runtime.synth({ voiceId: id, input: { kind: 'phonemes', sentences: [[...japaneseWordPhonemes('たべる', 2)]] } }));
    keep('ja-hfc-sentence', out.samples, out.sampleRate);
    keep('ja-hfc-word', word.samples, word.sampleRate);
    console.info(`ja hi_fi_captain: load ${loadMs} ms; "${phonemes.map((s) => s.join('')).join(' ')}" ${(out.samples.length / out.sampleRate).toFixed(2)} s in ${ms} ms; word ${(word.samples.length / word.sampleRate).toFixed(2)} s in ${wordMs} ms`);
    expect(out.sampleRate).toBe(22050);
    expect(out.samples.length / out.sampleRate).toBeGreaterThan(1);
    expect(out.samples.length / out.sampleRate).toBeLessThan(6);
    expect(loudness(out.samples).rms).toBeGreaterThan(0.02);
    expect(loudness(word.samples).peak).toBeGreaterThan(0.1);
  });
});

describe.skipIf(!haveVoice('ja-supertonic3-f1-1'))('Supertonic 3 (Japanese from kana, German from text)', () => {
  it('has the files the catalog pins', async () => {
    for (const f of voiceById('ja-supertonic3-f1-1')!.files) expect(await sha256Hex(new Uint8Array(readFileSync(join(dir!, fileName(f.url)))))).toBe(f.sha256);
  });

  it('says a Japanese and a German sentence', { timeout: 300_000 }, async () => {
    for (const [id, lang, text] of [
      ['ja-supertonic3-f1-1', 'ja', 'きょうはいいてんきですね。'],
      ['de-supertonic3-f1-1', 'de', 'Guten Tag! Wie geht es dir?'],
    ] as const) {
      const [, loadMs] = await timed(() => runtime.warm(id));
      const [out, ms] = await timed(() => runtime.synth({ voiceId: id, input: { kind: 'supertonic', text, lang } }));
      keep(`${lang}-supertonic-sentence`, out.samples, out.sampleRate);
      console.info(`${lang} supertonic: load ${loadMs} ms; ${(out.samples.length / out.sampleRate).toFixed(2)} s of sound in ${ms} ms`);
      expect(out.sampleRate).toBe(44100);
      expect(out.samples.length / out.sampleRate).toBeGreaterThan(1);
      expect(out.samples.length / out.sampleRate).toBeLessThan(8);
      expect(loudness(out.samples).rms).toBeGreaterThan(0.02);
    }
  });
});
