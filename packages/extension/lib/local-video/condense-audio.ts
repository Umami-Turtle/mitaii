/**
 * LISTEN-04 (W64): the condensed sound of a video file on this computer, made in the page: the file is
 * decoded, the parts `condense` keeps are taken out one by one and encoded as Ogg Opus (WAV where the
 * browser has no audio encoder). Nothing is uploaded or stored; the learner saves the file.
 *
 * `decodeAudioData` decodes a whole file at once, so length and size are limited: at 16 kHz (enough for
 * speech) an hour of stereo sound is about 460 MB while the file is being made.
 */
import { joinPieces, resample } from '../capture/clip.ts';
import { dataUrlBytes, encodeWav, muxOggOpus, type EncoderGlobals } from '../capture/encode.ts';
import { PAUSE_MS, type Piece } from './condense.ts';

export const DECODE_RATE = 16_000;
const OPUS_RATE = 48_000;
const FRAME = OPUS_RATE / 50;
/** Longer or larger files are refused before the memory runs out. **Assumed** to fit an ordinary computer. */
export const MAX_SECONDS = 90 * 60;
export const MAX_BYTES = 1.5 * 1024 ** 3;

export type CondenseProblem = 'long' | 'sound';
export class CondenseError extends Error {
  constructor(readonly problem: CondenseProblem, options?: ErrorOptions) {
    super(problem, options);
  }
}

/** The file's sound, ready to take parts out of. */
export interface Sound {
  part(piece: Piece): Float32Array;
  rate: number;
}

export async function readSound(file: Blob, seconds: number): Promise<Sound> {
  if (seconds > MAX_SECONDS || file.size > MAX_BYTES) throw new CondenseError('long');
  let buffer: AudioBuffer;
  try {
    buffer = await new OfflineAudioContext(1, 1, DECODE_RATE).decodeAudioData(await file.arrayBuffer());
  } catch (error) {
    throw new CondenseError('sound', { cause: error });
  }
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const rate = buffer.sampleRate;
  return {
    rate,
    part({ fromMs, toMs }) {
      const from = Math.min(buffer.length, Math.round((fromMs * rate) / 1000));
      const to = Math.min(buffer.length, Math.round((toMs * rate) / 1000));
      const out = new Float32Array(Math.max(0, to - from));
      for (const channel of channels) for (let i = 0; i < out.length; i++) out[i]! += channel[from + i]! / channels.length;
      return out;
    },
  };
}

/** Cuts samples into frames of one length across pieces; the last is filled with silence. */
export function* framesOf(pieces: Iterable<Float32Array>, size: number): Generator<Float32Array<ArrayBuffer>> {
  let frame = new Float32Array(size);
  let filled = 0;
  for (const piece of pieces) {
    let at = 0;
    while (at < piece.length) {
      const n = Math.min(size - filled, piece.length - at);
      frame.set(piece.subarray(at, at + n), filled);
      filled += n;
      at += n;
      if (filled < size) continue;
      yield frame;
      frame = new Float32Array(size);
      filled = 0;
    }
  }
  if (filled) yield frame;
}

/** The pieces with their edges faded and a pause between them. */
export function* withPauses(sound: Sound, pieces: readonly Piece[], onPiece?: (done: number) => void): Generator<Float32Array> {
  const pause = new Float32Array(Math.round((PAUSE_MS * sound.rate) / 1000));
  for (const [i, piece] of pieces.entries()) {
    // Between two pauses, so that both its edges are faded.
    yield joinPieces([...(i ? [pause] : []), sound.part(piece), new Float32Array(1)], sound.rate, 8);
    onPiece?.((i + 1) / pieces.length);
  }
}

async function encodeOpus(sound: Sound, pieces: readonly Piece[], onProgress: (share: number) => void, signal: AbortSignal, scope: EncoderGlobals): Promise<Uint8Array | undefined> {
  const { AudioEncoder, AudioData } = scope;
  if (!AudioEncoder || !AudioData) return undefined;
  const config = { codec: 'opus', sampleRate: OPUS_RATE, numberOfChannels: 1, bitrate: 32_000 };
  if (AudioEncoder.isConfigSupported && !(await AudioEncoder.isConfigSupported(config).catch(() => ({ supported: false }))).supported) return undefined;
  const packets: Uint8Array[] = [];
  const frames: number[] = [];
  let failure: Error | undefined;
  let preSkip = 312;
  const encoder = new AudioEncoder({
    output(chunk, meta) {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      packets.push(bytes);
      frames.push(chunk.duration ? Math.round((chunk.duration * OPUS_RATE) / 1_000_000) : FRAME);
      const d = meta?.decoderConfig?.description;
      const head = d && (d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
      if (head && head.length >= 12) preSkip = head[10]! | (head[11]! << 8);
    },
    error: (e) => (failure = e),
  });
  let count = 0;
  try {
    encoder.configure(config);
    const parts = (function* () {
      for (const part of withPauses(sound, pieces, onProgress)) yield resample(part, sound.rate, OPUS_RATE);
    })();
    for (const data of framesOf(parts, FRAME)) {
      signal.throwIfAborted();
      if (failure) return undefined;
      const audio = new AudioData({ format: 'f32-planar', sampleRate: OPUS_RATE, numberOfFrames: FRAME, numberOfChannels: 1, timestamp: count * 20_000, data });
      encoder.encode(audio);
      audio.close();
      // Every ten seconds of sound: let the encoder catch up, and the page breathe.
      if (++count % 500 === 0) do await new Promise((r) => setTimeout(r));
      while (!failure && ((encoder as { encodeQueueSize?: number }).encodeQueueSize ?? 0) > 500);
    }
    await encoder.flush();
  } finally {
    try {
      encoder.close();
    } catch {
      // already closed after an error
    }
  }
  return failure || !packets.length ? undefined : muxOggOpus(packets, frames, { preSkip, inputRate: sound.rate, samples: count * FRAME });
}

/** The condensed sound as a file's content. */
export async function condensedSound(sound: Sound, pieces: readonly Piece[], onProgress: (share: number) => void, signal: AbortSignal, scope: EncoderGlobals = globalThis as EncoderGlobals): Promise<{ blob: Blob; extension: 'ogg' | 'wav' }> {
  const opus = await encodeOpus(sound, pieces, onProgress, signal, scope).catch((e: unknown) => {
    if (signal.aborted) throw e;
    return undefined;
  });
  if (opus) return { blob: new Blob([opus as Uint8Array<ArrayBuffer>], { type: 'audio/ogg' }), extension: 'ogg' };
  const wav = encodeWav(joinPieces([...withPauses(sound, pieces, onProgress)], sound.rate, 0), sound.rate);
  const { bytes, mime } = dataUrlBytes(wav.data);
  return { blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }), extension: 'wav' };
}
