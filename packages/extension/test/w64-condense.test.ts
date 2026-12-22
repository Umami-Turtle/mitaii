/** W64 (LISTEN-04): which parts of the sound are kept, where the lines end up, and the encoded file. */
import { describe, expect, it } from 'vitest';
import { condense, condensedSrt, PAD_AFTER_MS, PAD_BEFORE_MS, PAUSE_MS } from '../lib/local-video/condense.ts';
import { condensedSound, framesOf, readSound, withPauses, type Sound } from '../lib/local-video/condense-audio.ts';

const cue = (startMs: number, endMs: number, text = 'Der Hund schläft.', role?: 'sign') => ({ startMs, endMs, text, ...(role && { role }) }) as never;
const RATE = 16_000;
/** A second of sound per second, each sample its own second's number / 100. */
const sound: Sound = { rate: RATE, part: ({ fromMs, toMs }) => Float32Array.from({ length: ((toMs - fromMs) * RATE) / 1000 }, (_, i) => Math.floor(fromMs / 1000 + i / RATE) / 100) };

describe('what is kept', () => {
  it('cuts the silences, joins lines close together and pauses between scenes', () => {
    const c = condense([cue(1000, 3000), cue(3500, 5000), cue(60_000, 62_000)], 120_000);
    expect(c.pieces).toEqual([
      { fromMs: 1000 - PAD_BEFORE_MS, toMs: 5000 + PAD_AFTER_MS },
      { fromMs: 60_000 - PAD_BEFORE_MS, toMs: 62_000 + PAD_AFTER_MS },
    ]);
    const first = 4000 + PAD_BEFORE_MS + PAD_AFTER_MS;
    expect(c.lines.map((l) => [l.startMs, l.endMs])).toEqual([[200, 2200], [2700, 4200], [first + PAUSE_MS + 200, first + PAUSE_MS + 2200]]);
    expect(c.durationMs).toBe(first + PAUSE_MS + 2000 + PAD_BEFORE_MS + PAD_AFTER_MS);
  });
  it('leaves out signs, sound notes and what comes after the end asked for', () => {
    const c = condense([cue(1000, 2000, '[Musik]'), cue(1000, 2000, '♪ la la ♪'), cue(3000, 4000, 'AUSGANG', 'sign'), cue(5000, 9000, 'Er\nkommt.'), cue(20_000, 21_000)], 8000);
    expect(c.lines).toEqual([{ text: 'Er kommt.', startMs: 200, endMs: 3200, videoMs: 5000 }]);
    expect(c.pieces).toEqual([{ fromMs: 4800, toMs: 8000 }]);
    expect(condense([], 1000)).toEqual({ pieces: [], lines: [], durationMs: 0 });
  });
  it('writes the lines as subtitles for the new file', () => {
    expect(condensedSrt([{ text: 'Er kommt.', startMs: 200, endMs: 3_723_045, videoMs: 0 }])).toBe('1\n00:00:00,200 --> 01:02:03,045\nEr kommt.\n');
  });
});

describe('the sound file', () => {
  const pieces = [{ fromMs: 1000, toMs: 2000 }, { fromMs: 5000, toMs: 6000 }];
  it('has the length the lines were placed by, with silence between the pieces', () => {
    const all = [...withPauses(sound, pieces)];
    const length = all.reduce((n, p) => n + p.length, 0);
    expect(Math.abs(length / RATE - (2000 + PAUSE_MS) / 1000)).toBeLessThan(0.001);
    const flat = Float32Array.from(all.flatMap((p) => [...p]));
    expect(flat[RATE / 2]).toBeCloseTo(0.01);
    expect(flat[RATE + (PAUSE_MS * RATE) / 2000]).toBe(0);
    expect(flat[RATE + (PAUSE_MS * RATE) / 1000 + RATE / 2]).toBeCloseTo(0.05);
  });
  it('cuts frames across pieces and fills the last', () => {
    const frames = [...framesOf([Float32Array.of(1, 2, 3), Float32Array.of(4, 5)], 2)];
    expect(frames.map((f) => [...f])).toEqual([[1, 2], [3, 4], [5, 0]]);
  });
  it('falls back to WAV without an audio encoder, and says how far it is', async () => {
    const shares: number[] = [];
    const { blob, extension } = await condensedSound(sound, pieces, (s) => shares.push(s), new AbortController().signal, {});
    expect([extension, blob.type]).toEqual(['wav', 'audio/wav']);
    expect(shares).toEqual([0.5, 1]);
    const view = new DataView(await blob.arrayBuffer());
    expect(Math.abs(view.getUint32(40, true) / 2 / RATE - 2.4)).toBeLessThan(0.001);
  });
  it('makes Ogg Opus where the browser encodes, and stops when asked', async () => {
    const fake = {
      AudioData: class { close() {} },
      AudioEncoder: class {
        constructor(readonly init: { output: (chunk: { byteLength: number; duration: number; copyTo(d: Uint8Array): void }) => void }) {}
        configure() {}
        encode() {
          this.init.output({ byteLength: 3, duration: 20_000, copyTo: (d) => d.set([1, 2, 3]) });
        }
        async flush() {}
        close() {}
      },
    } as never;
    const { blob, extension } = await condensedSound(sound, pieces, () => {}, new AbortController().signal, fake);
    expect([extension, blob.type]).toEqual(['ogg', 'audio/ogg']);
    expect(new TextDecoder().decode((await blob.arrayBuffer()).slice(0, 4))).toBe('OggS');
    const stopped = new AbortController();
    stopped.abort();
    await expect(condensedSound(sound, pieces, () => {}, stopped.signal, fake)).rejects.toThrow();
  });
  it('refuses a file too long to decode at once', async () => {
    await expect(readSound(new Blob(['x']), 3 * 3600)).rejects.toMatchObject({ problem: 'long' });
    await expect(readSound(new Blob(['x']), 60)).rejects.toMatchObject({ problem: 'sound' });
  });
});
