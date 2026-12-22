/**
 * Encoding a clip's samples for storage, the smallest way the browser allows:
 *
 * 1. WebCodecs `AudioEncoder` (Opus) with our own Ogg muxer: faster than real time. Chromium 94+
 *    and Firefox 130+ (desktop), secure contexts only (Documented, MDN / caniuse).
 * 2. `MediaRecorder` on the samples played silently through an `AudioContext`: works everywhere
 *    but takes as long as the clip. Chromium records `audio/webm;codecs=opus`, Firefox
 *    `audio/ogg;codecs=opus` (both also offer WebM).
 * 3. 16-bit WAV at 16 kHz: no codec needed, about 32 KB per second.
 *
 * A 3-second Opus clip at 32 kbit/s is about 12 KB.
 */
import { resample } from './clip.ts';

export interface Encoded {
  data: string;
  mime: string;
}

export function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export const dataUrl = (bytes: Uint8Array, mime: string): string => `data:${mime};base64,${base64(bytes)}`;

export function dataUrlBytes(url: string): { bytes: Uint8Array; mime: string } {
  const comma = url.indexOf(',');
  const mime = url.slice(5, comma).replace(/;base64$/, '');
  return { bytes: fromBase64(url.slice(comma + 1)), mime };
}

// ---------------------------------------------------------------- Ogg

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    table[i] = r >>> 0;
  }
  return table;
})();

/** Ogg's CRC-32: polynomial 0x04C11DB7, no reflection, initial value and final xor 0. */
export function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ byte) & 0xff]!) >>> 0;
  return crc;
}

function oggPage(packets: Uint8Array[], granule: bigint, serial: number, sequence: number, flags: number): Uint8Array {
  const lacing: number[] = [];
  for (const packet of packets) {
    let left = packet.length;
    while (left >= 255) {
      lacing.push(255);
      left -= 255;
    }
    lacing.push(left);
  }
  const body = packets.reduce((n, p) => n + p.length, 0);
  const page = new Uint8Array(27 + lacing.length + body);
  const view = new DataView(page.buffer);
  page.set([0x4f, 0x67, 0x67, 0x53]); // "OggS"
  page[4] = 0;
  page[5] = flags;
  view.setBigInt64(6, granule, true);
  view.setUint32(14, serial, true);
  view.setUint32(18, sequence, true);
  page[26] = lacing.length;
  page.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const packet of packets) {
    page.set(packet, at);
    at += packet.length;
  }
  view.setUint32(22, oggCrc(page), true);
  return page;
}

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

export function opusHead(channels: number, preSkip: number, inputRate: number): Uint8Array {
  const head = new Uint8Array(19);
  const view = new DataView(head.buffer);
  head.set(ascii('OpusHead'));
  head[8] = 1;
  head[9] = channels;
  view.setUint16(10, preSkip, true);
  view.setUint32(12, inputRate, true);
  view.setInt16(16, 0, true);
  head[18] = 0;
  return head;
}

function opusTags(vendor: string): Uint8Array {
  const v = ascii(vendor);
  const tags = new Uint8Array(8 + 4 + v.length + 4);
  const view = new DataView(tags.buffer);
  tags.set(ascii('OpusTags'));
  view.setUint32(8, v.length, true);
  tags.set(v, 12);
  view.setUint32(12 + v.length, 0, true);
  return tags;
}

/**
 * An Ogg Opus file (RFC 7845) from raw Opus packets. `frames` is each packet's length in
 * 48 kHz samples; `samples` the true length of the audio, which trims the last packet's padding.
 */
export function muxOggOpus(packets: Uint8Array[], frames: number[], options: { preSkip: number; inputRate: number; samples: number; channels?: number }): Uint8Array {
  const serial = 0x6d697461; // "mita"
  const pages: Uint8Array[] = [];
  let sequence = 0;
  pages.push(oggPage([opusHead(options.channels ?? 1, options.preSkip, options.inputRate)], 0n, serial, sequence++, 0x02));
  pages.push(oggPage([opusTags('mitaii')], 0n, serial, sequence++, 0));
  const end = BigInt(options.preSkip + options.samples);
  let granule = BigInt(options.preSkip);
  let page: Uint8Array[] = [];
  let segments = 0;
  let pageFrames = 0n;
  const flush = (last: boolean) => {
    granule += pageFrames;
    const position = last && granule > end ? end : granule;
    pages.push(oggPage(page, position, serial, sequence++, last ? 0x04 : 0));
    page = [];
    segments = 0;
    pageFrames = 0n;
  };
  packets.forEach((packet, i) => {
    const needed = Math.floor(packet.length / 255) + 1;
    if (segments + needed > 255 || page.length >= 50) flush(false);
    page.push(packet);
    segments += needed;
    pageFrames += BigInt(frames[i] ?? 960);
  });
  flush(true);
  const total = pages.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of pages) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---------------------------------------------------------------- WebCodecs

export interface EncoderGlobals {
  AudioEncoder?: {
    new (init: { output: (chunk: { byteLength: number; duration: number | null; copyTo(dest: Uint8Array): void }, meta?: { decoderConfig?: { description?: BufferSource } }) => void; error: (e: Error) => void }): {
      configure(config: object): void;
      encode(data: unknown): void;
      flush(): Promise<void>;
      close(): void;
    };
    isConfigSupported?(config: object): Promise<{ supported?: boolean }>;
  };
  AudioData?: new (init: object) => { close(): void };
}

const OPUS_RATE = 48_000;

export async function encodeOpusWebCodecs(samples: Float32Array, sampleRate: number, bitrate = 32_000, scope: EncoderGlobals = globalThis as EncoderGlobals): Promise<Encoded | undefined> {
  const { AudioEncoder, AudioData } = scope;
  if (!AudioEncoder || !AudioData) return undefined;
  const config = { codec: 'opus', sampleRate: OPUS_RATE, numberOfChannels: 1, bitrate };
  if (AudioEncoder.isConfigSupported && !(await AudioEncoder.isConfigSupported(config).catch(() => ({ supported: false }))).supported) return undefined;
  const input = resample(samples, sampleRate, OPUS_RATE);
  const packets: Uint8Array[] = [];
  const frames: number[] = [];
  let preSkip = 312; // libopus's look-ahead at 48 kHz, when the encoder does not say
  let failure: Error | undefined;
  const encoder = new AudioEncoder({
    output(chunk, meta) {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      packets.push(bytes);
      frames.push(chunk.duration ? Math.round((chunk.duration * OPUS_RATE) / 1_000_000) : 960);
      const description = meta?.decoderConfig?.description;
      if (description) {
        const head = description instanceof ArrayBuffer ? new Uint8Array(description) : new Uint8Array(description.buffer, description.byteOffset, description.byteLength);
        if (head.length >= 12 && String.fromCharCode(...head.subarray(0, 8)) === 'OpusHead') preSkip = head[10]! | (head[11]! << 8);
      }
    },
    error(e) {
      failure = e;
    },
  });
  try {
    encoder.configure(config);
    // 20 ms frames of input; the encoder may regroup them.
    const step = OPUS_RATE / 50;
    for (let at = 0; at < input.length; at += step) {
      const part = input.slice(at, Math.min(input.length, at + step));
      const data = new AudioData({ format: 'f32-planar', sampleRate: OPUS_RATE, numberOfFrames: part.length, numberOfChannels: 1, timestamp: Math.round((at / OPUS_RATE) * 1_000_000), data: part });
      encoder.encode(data);
      data.close();
    }
    await encoder.flush();
  } catch (error) {
    failure ??= error instanceof Error ? error : new Error(String(error));
  } finally {
    try {
      encoder.close();
    } catch {
      // already closed after an error
    }
  }
  if (failure || !packets.length) return undefined;
  const bytes = muxOggOpus(packets, frames, { preSkip, inputRate: sampleRate, samples: input.length });
  return { data: dataUrl(bytes, 'audio/ogg'), mime: 'audio/ogg' };
}

// ---------------------------------------------------------------- MediaRecorder

const RECORDER_TYPES = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm'];

export function recorderType(isTypeSupported: (type: string) => boolean): string | undefined {
  return RECORDER_TYPES.find((t) => isTypeSupported(t));
}

async function blobDataUrl(blob: Blob): Promise<string> {
  return dataUrl(new Uint8Array(await blob.arrayBuffer()), blob.type.split(';')[0] || 'audio/webm');
}

export async function encodeWithRecorder(samples: Float32Array, sampleRate: number): Promise<Encoded | undefined> {
  const Recorder = globalThis.MediaRecorder;
  const Context = globalThis.AudioContext;
  if (!Recorder || !Context) return undefined;
  const type = recorderType((t) => Recorder.isTypeSupported(t));
  if (!type) return undefined;
  const context = new Context({ sampleRate });
  try {
    if (context.state === 'suspended') await context.resume().catch(() => {});
    if (context.state !== 'running') return undefined;
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const destination = context.createMediaStreamDestination();
    source.connect(destination); // not to the speakers: recording is silent
    const recorder = new Recorder(destination.stream, { mimeType: type, audioBitsPerSecond: 32_000 });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
    recorder.start();
    source.start();
    await new Promise<void>((resolve) => (source.onended = () => resolve()));
    recorder.stop();
    await stopped;
    const blob = new Blob(parts, { type: parts[0]?.type || type });
    return { data: await blobDataUrl(blob), mime: blob.type.split(';')[0] || 'audio/webm' };
  } catch {
    return undefined;
  } finally {
    void context.close().catch(() => {});
  }
}

// ---------------------------------------------------------------- WAV

export function encodeWav(samples: Float32Array, sampleRate: number, outRate = 16_000): Encoded {
  const pcm = resample(samples, sampleRate, outRate);
  const bytes = new Uint8Array(44 + pcm.length * 2);
  const view = new DataView(bytes.buffer);
  bytes.set(ascii('RIFF'));
  view.setUint32(4, 36 + pcm.length * 2, true);
  bytes.set(ascii('WAVEfmt '), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, outRate, true);
  view.setUint32(28, outRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set(ascii('data'), 36);
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, pcm[i]!)) * 32767), true);
  return { data: dataUrl(bytes, 'audio/wav'), mime: 'audio/wav' };
}

/** The smallest encoding available here (see the top of this file). */
export async function encodeClip(samples: Float32Array, sampleRate: number): Promise<Encoded> {
  return (await encodeOpusWebCodecs(samples, sampleRate).catch(() => undefined)) ?? (await encodeWithRecorder(samples, sampleRate)) ?? encodeWav(samples, sampleRate);
}
