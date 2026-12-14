import { describe, expect, it } from 'vitest';
import { base64, dataUrlBytes, encodeOpusWebCodecs, encodeWav, fromBase64, muxOggOpus, oggCrc, opusHead, recorderType } from '../lib/capture/encode.ts';

/** Splits an Ogg stream into pages and checks each one's CRC. */
function readPages(bytes: Uint8Array) {
  const pages: { flags: number; granule: bigint; sequence: number; packets: Uint8Array[] }[] = [];
  let at = 0;
  let pending: number[] = [];
  while (at < bytes.length) {
    expect(String.fromCharCode(...bytes.subarray(at, at + 4))).toBe('OggS');
    const view = new DataView(bytes.buffer, bytes.byteOffset + at);
    const count = bytes[at + 26]!;
    const lacing = bytes.subarray(at + 27, at + 27 + count);
    const length = 27 + count + lacing.reduce((n, l) => n + l, 0);
    const page = bytes.slice(at, at + length);
    const crc = view.getUint32(22, true);
    page.fill(0, 22, 26);
    expect(oggCrc(page)).toBe(crc);
    const packets: Uint8Array[] = [];
    let body = at + 27 + count;
    for (const l of lacing) {
      pending.push(...bytes.subarray(body, body + l));
      body += l;
      if (l < 255) {
        packets.push(Uint8Array.from(pending));
        pending = [];
      }
    }
    pages.push({ flags: bytes[at + 5]!, granule: view.getBigInt64(6, true), sequence: view.getUint32(18, true), packets });
    at += length;
  }
  return pages;
}

describe('Ogg Opus muxing', () => {
  it('computes the Ogg CRC (CRC-32, polynomial 0x04C11DB7, no reflection, no final xor)', () => {
    // "123456789" is 0x765E7680 under CRC-32/POSIX, which only adds a final inversion.
    expect(oggCrc(new TextEncoder().encode('123456789'))).toBe(~0x765e7680 >>> 0);
  });

  it('writes headers, laces packets across pages and ends at the true length', () => {
    const packets = Array.from({ length: 120 }, (_, i) => new Uint8Array(i === 5 ? 600 : 80).fill(i));
    const frames = packets.map(() => 960);
    const bytes = muxOggOpus(packets, frames, { preSkip: 312, inputRate: 44_100, samples: 120 * 960 - 500 });
    const pages = readPages(bytes);
    expect(pages[0]!.flags).toBe(0x02);
    const head = pages[0]!.packets[0]!;
    expect(String.fromCharCode(...head.subarray(0, 8))).toBe('OpusHead');
    expect(head[9]).toBe(1);
    expect(head[10]! | (head[11]! << 8)).toBe(312);
    expect(String.fromCharCode(...pages[1]!.packets[0]!.subarray(0, 8))).toBe('OpusTags');
    const audio = pages.slice(2).flatMap((p) => p.packets);
    expect(audio).toHaveLength(120);
    expect(audio[5]!.length).toBe(600); // a packet over 255 bytes survives lacing
    expect(audio[7]![0]).toBe(7);
    const last = pages[pages.length - 1]!;
    expect(last.flags).toBe(0x04);
    expect(last.granule).toBe(BigInt(312 + 120 * 960 - 500));
    // Granules grow page by page; sequence numbers count up.
    const granules = pages.slice(2).map((p) => p.granule);
    expect([...granules].sort((a, b) => (a < b ? -1 : 1))).toEqual(granules);
    expect(pages.map((p) => p.sequence)).toEqual(pages.map((_, i) => i));
  });

  it('builds the identification header', () => {
    const head = opusHead(2, 3840, 48_000);
    expect(head.length).toBe(19);
    expect(new DataView(head.buffer).getUint32(12, true)).toBe(48_000);
  });
});

describe('encoding a clip', () => {
  it('encodes with WebCodecs and takes the pre-skip the encoder reports', async () => {
    const seen: { format: string; sampleRate: number; numberOfFrames: number }[] = [];
    let configured: Record<string, unknown> | undefined;
    class FakeAudioData {
      constructor(readonly init: { format: string; sampleRate: number; numberOfFrames: number }) {
        seen.push(init);
      }
      close() {}
    }
    class FakeEncoder {
      static isConfigSupported = async () => ({ supported: true });
      private frames = 0;
      constructor(private readonly init: { output: (chunk: unknown, meta?: unknown) => void }) {}
      configure(config: Record<string, unknown>) {
        configured = config;
      }
      encode(data: FakeAudioData) {
        this.frames += data.init.numberOfFrames;
        while (this.frames >= 960) {
          this.frames -= 960;
          const description = opusHead(1, 120, 48_000);
          this.init.output({ byteLength: 3, duration: 20_000, copyTo: (dest: Uint8Array) => dest.set([0xfc, 1, 2]) }, { decoderConfig: { description } });
        }
      }
      async flush() {}
      close() {}
    }
    const encoded = await encodeOpusWebCodecs(new Float32Array(16_000), 16_000, 32_000, { AudioEncoder: FakeEncoder as never, AudioData: FakeAudioData as never });
    expect(configured).toMatchObject({ codec: 'opus', sampleRate: 48_000, numberOfChannels: 1, bitrate: 32_000 });
    expect(seen.every((d) => d.format === 'f32-planar' && d.sampleRate === 48_000)).toBe(true);
    expect(seen.reduce((n, d) => n + d.numberOfFrames, 0)).toBe(48_000);
    expect(encoded?.mime).toBe('audio/ogg');
    const pages = readPages(dataUrlBytes(encoded!.data).bytes);
    expect(pages[0]!.packets[0]![10]).toBe(120);
    expect(pages.slice(2).flatMap((p) => p.packets)).toHaveLength(50);
  });

  it('falls back when WebCodecs is missing or refuses Opus', async () => {
    expect(await encodeOpusWebCodecs(new Float32Array(10), 48_000, 32_000, {})).toBeUndefined();
    const refusing = { isConfigSupported: async () => ({ supported: false }) };
    expect(await encodeOpusWebCodecs(new Float32Array(10), 48_000, 32_000, { AudioEncoder: refusing as never, AudioData: class {} as never })).toBeUndefined();
  });

  it('picks the recorder format each browser offers', () => {
    expect(recorderType((t) => t.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus'); // Chromium
    expect(recorderType(() => true)).toBe('audio/ogg;codecs=opus'); // Firefox
    expect(recorderType(() => false)).toBeUndefined();
  });

  it('writes a valid 16 kHz WAV as the last resort', () => {
    const wav = encodeWav(Float32Array.from({ length: 4800 }, (_, i) => (i % 2 ? 0.5 : -0.5)), 48_000);
    const { bytes, mime } = dataUrlBytes(wav.data);
    expect(mime).toBe('audio/wav');
    const view = new DataView(bytes.buffer);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(40, true)).toBe(1600 * 2);
  });

  it('round-trips base64', () => {
    const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i * 7);
    expect(fromBase64(base64(bytes))).toEqual(bytes);
  });
});
