/**
 * Speech detection for clips runs in the background, where the engine is loaded. Samples travel
 * as 16 kHz 16-bit PCM in base64: Chromium's extension messaging is JSON, so typed arrays and
 * Blobs do not survive it, and 16 kHz is the detector's own rate (it resamples to it anyway).
 */
import { resample } from './clip.ts';
import { base64, fromBase64 } from './encode.ts';

export const SPEECH_RATE = 16_000;

export interface SpeechInput {
  pcm: string;
  sampleRate: number;
}

export function packSpeech(samples: Float32Array, sampleRate: number): SpeechInput {
  const low = resample(samples, sampleRate, SPEECH_RATE);
  const pcm = new Int16Array(low.length);
  for (let i = 0; i < low.length; i++) pcm[i] = Math.round(Math.max(-1, Math.min(1, low[i]!)) * 32767);
  return { pcm: base64(new Uint8Array(pcm.buffer)), sampleRate: SPEECH_RATE };
}

export function unpackSpeech(input: SpeechInput): Float32Array {
  const bytes = fromBase64(input.pcm);
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i]! / 32767;
  return out;
}
