import { describe, expect, it, vi } from 'vitest';
import { adjustRange, applyGain, buildClip, downmix, joinPieces, loudness, normalisingGain, peak, placeClip, resample } from '../lib/capture/clip.ts';
import { cutRecording, recordingPosition } from '../lib/capture/recording.ts';
import { SampleRing } from '../lib/capture/ring.ts';
import { packSpeech, unpackSpeech } from '../lib/capture/speech.ts';
import { Timeline } from '../lib/capture/timeline.ts';

const sine = (freq: number, seconds: number, rate: number, amplitude = 1) =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amplitude * Math.sin((2 * Math.PI * freq * i) / rate));

describe('playback timeline', () => {
  it('maps a line heard in one go to its wall-clock time', () => {
    const t = new Timeline();
    // Playing from media 10 s at wall 1000, reported every 250 ms.
    for (let w = 1000; w <= 5000; w += 250) t.observe(w, 10_000 + (w - 1000), 1, true);
    const { pieces, coveredMs } = t.cover(11_000, 12_500);
    expect(coveredMs).toBe(1500);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]).toMatchObject({ wallFrom: 2000, wallTo: 3500 });
  });

  it('joins the two halves of a line paused in the middle', () => {
    const t = new Timeline();
    for (let w = 0; w <= 1000; w += 100) t.observe(w, 5000 + w, 1, true);
    t.observe(1000, 6000, 1, false); // paused at 6 s to look a word up
    for (let w = 20_000; w <= 21_500; w += 100) t.observe(w, 6000 + (w - 20_000), 1, true);
    const { pieces, coveredMs } = t.cover(5500, 7000);
    expect(coveredMs).toBe(1500);
    expect(pieces.map((p) => [p.mediaFrom, p.mediaTo, p.wallFrom])).toEqual([
      [5500, 6000, 500],
      [6000, 7000, 20_000],
    ]);
  });

  it('prefers the latest playthrough and ignores time spent elsewhere after a seek', () => {
    const t = new Timeline();
    for (let w = 0; w <= 3000; w += 100) t.observe(w, w, 1, true);
    // Seek back to 1 s and play again.
    for (let w = 10_000; w <= 12_000; w += 100) t.observe(w, 1000 + (w - 10_000), 1, true);
    const { pieces } = t.cover(1500, 2500);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.wallFrom).toBe(10_500);
    // Not heard at all: a part never played.
    expect(t.cover(50_000, 51_000).coveredMs).toBe(0);
  });

  it('follows playback speed and absorbs small clock drift', () => {
    const t = new Timeline();
    for (let w = 0; w <= 2000; w += 100) t.observe(w, w * 1.5, 1.5, true);
    expect(t.cover(600, 1500).pieces[0]).toMatchObject({ wallFrom: 400, wallTo: 1000, rate: 1.5 });
    const drift = new Timeline();
    for (let w = 0; w <= 10_000; w += 100) drift.observe(w, w * 1.01, 1, true); // video clock 1 % fast
    const covered = drift.cover(1000, 9000);
    expect(covered.coveredMs).toBeGreaterThan(7900);
    const mid = covered.pieces.find((p) => p.mediaFrom <= 5050 && p.mediaTo >= 5050)!;
    const wallAt = mid.wallFrom + ((5050 - mid.mediaFrom) * (mid.wallTo - mid.wallFrom)) / (mid.mediaTo - mid.mediaFrom);
    expect(Math.abs(wallAt - 5000)).toBeLessThan(45);
  });

  it('stops a segment at a stall', () => {
    const t = new Timeline();
    for (let w = 0; w <= 1000; w += 100) t.observe(w, w, 1, true);
    for (let w = 1100; w <= 2000; w += 100) t.observe(w, 1000, 1, true); // buffering: position frozen
    expect(t.cover(0, 2000).coveredMs).toBeLessThanOrEqual(1100);
  });
});

describe('sample ring', () => {
  it('reads back exactly what was pushed, by wall time', () => {
    const ring = new SampleRing(1000, 10);
    ring.push(Float32Array.from({ length: 500 }, (_, i) => i), 1500); // 1000..1500
    ring.push(Float32Array.from({ length: 500 }, (_, i) => 500 + i), 2010); // jitter: joins at 1500
    const { samples, covered } = ring.read(1400, 1600);
    expect(covered).toBe(1);
    expect(samples[0]).toBe(400);
    expect(samples[199]).toBe(599);
  });

  it('leaves silence where nothing was heard and forgets the oldest audio', () => {
    const ring = new SampleRing(1000, 2);
    ring.push(new Float32Array(1000).fill(0.5), 2000); // 1000..2000
    ring.push(new Float32Array(1000).fill(0.25), 4000); // 3000..4000, gap before
    const gap = ring.read(1500, 3500);
    expect(gap.covered).toBeCloseTo(0.5, 2);
    expect(gap.samples[0]).toBe(0.5);
    expect(gap.samples[1000]).toBe(0);
    expect(gap.samples[1999]).toBe(0.25);
    ring.push(new Float32Array(1500).fill(0.1), 5500);
    expect(ring.earliest).toBe(3000);
  });

  it('cuts a paused line out of the buffer in two pieces', () => {
    const ring = new SampleRing(1000, 60);
    ring.push(new Float32Array(1000).fill(0.1), 1000); // wall 0..1000
    ring.push(new Float32Array(1000).fill(0.2), 21_000); // wall 20000..21000
    const pieces = [
      { mediaFrom: 5000, mediaTo: 5800, wallFrom: 200, wallTo: 1000, rate: 1 },
      { mediaFrom: 5800, mediaTo: 6500, wallFrom: 20_000, wallTo: 20_700, rate: 1 },
    ];
    const { recording, covered } = cutRecording(ring, pieces, { startMs: 5500, endMs: 6200 }, 'element');
    expect(covered).toBe(1);
    expect(recording!.samples.length).toBe(1500);
    expect(recording!.lineStartMs).toBe(500);
    expect(recording!.lineEndMs).toBe(1200);
    expect(recording!.samples[100]).toBeCloseTo(0.1);
    expect(recording!.samples[1200]).toBeCloseTo(0.2);
    expect(recordingPosition(pieces, 9000)).toBe(1500);
  });
});

describe('clip processing', () => {
  it('measures loudness as BS.1770 does', () => {
    // A full-scale 1 kHz sine in one channel reads -3.01 LUFS by definition.
    expect(loudness(sine(1000, 3, 48_000), 48_000)).toBeCloseTo(-3.01, 1);
    expect(loudness(sine(1000, 3, 44_100), 44_100)).toBeCloseTo(-3.01, 1);
    expect(loudness(sine(1000, 3, 48_000, 0.1), 48_000)).toBeCloseTo(-23.01, 1);
    expect(loudness(new Float32Array(48_000), 48_000)).toBe(-Infinity);
    // The gates ignore the silence around the speech: ungated, these 4 s would read -29 LUFS.
    // (Blocks straddling the tone's edges still pass the relative gate and pull it down a little.)
    const mixed = new Float32Array(48_000 * 4);
    mixed.set(sine(1000, 1, 48_000, 0.1), 48_000);
    expect(loudness(mixed, 48_000)).toBeGreaterThan(-25);
    expect(loudness(mixed, 48_000)).toBeLessThan(-22.9);
  });

  it('evens out loudness without clipping or blowing up silence', () => {
    expect(normalisingGain(-30, 0.1, -20)).toBeCloseTo(10);
    expect(normalisingGain(-10, 0.5, -20)).toBeCloseTo(-10);
    // Peak at -6 dBFS leaves 5 dB of room under -1 dBFS.
    expect(normalisingGain(-35, 0.5, -20)).toBeCloseTo(-1 - 20 * Math.log10(0.5), 5);
    expect(normalisingGain(-60, 0.001, -20)).toBe(20);
    expect(normalisingGain(-Infinity, 0, -20)).toBe(0);
    const louder = applyGain(sine(500, 0.1, 8000, 0.1), 20 * Math.log10(5));
    expect(peak(louder)).toBeCloseTo(0.5, 2);
  });

  it('places the clip on the speech that overlaps the line, with padding', () => {
    const line = { startMs: 1000, endMs: 3000 };
    // Speech begins a little early and ends a little late.
    expect(placeClip(line, [{ startMs: 900, endMs: 3100 }], 5000)).toEqual({ startMs: 750, endMs: 3350, speech: true });
    // Only the speech near the line counts; a breath at 4.5 s does not.
    expect(placeClip(line, [{ startMs: 1200, endMs: 2500 }, { startMs: 4500, endMs: 4800 }], 5000)).toEqual({ startMs: 1050, endMs: 2750, speech: true });
    // Talking straight through from the line before is cut at the reach.
    expect(placeClip(line, [{ startMs: 0, endMs: 2800 }], 5000).startMs).toBe(450);
    // No speech: subtitle timing plus padding.
    expect(placeClip(line, [], 5000)).toEqual({ startMs: 850, endMs: 3250, speech: false });
    expect(placeClip({ startMs: 50, endMs: 4990 }, [], 5000)).toEqual({ startMs: 0, endMs: 5000, speech: false });
  });

  it('builds a clip: tight, normalised, with margins kept for adjusting', async () => {
    const rate = 16_000;
    const samples = new Float32Array(rate * 5);
    samples.set(sine(300, 1.5, rate, 0.05), rate * 1.5); // "speech" 1.5..3.0 s
    const encode = vi.fn(async (s: Float32Array) => ({ data: `data:audio/ogg;base64,${s.length}`, mime: 'audio/ogg' }));
    const detectSpeech = vi.fn(async () => [{ startMs: 1500, endMs: 3000 }]);
    const clip = (await buildClip({ samples, sampleRate: rate, lineStartMs: 1400, lineEndMs: 2900, playbackRate: 1, origin: 'element' }, { detectSpeech, encode }))!;
    expect(clip.speech).toBe(true);
    // Clip 1350..3250 in the recording; 1 s kept either side: stored 350..4250.
    expect(clip.durationMs).toBe(3900);
    expect([clip.clipStartMs, clip.clipEndMs]).toEqual([1000, 2900]);
    expect([clip.lineStartMs, clip.lineEndMs]).toEqual([1050, 2550]);
    expect(clip.loudness).toBeLessThan(-25);
    expect(clip.gainDb).toBeGreaterThan(0);
    const encoded = encode.mock.calls[0]![0];
    expect(encoded.length).toBe(Math.round(3.9 * rate));
    // The gain was applied to what was encoded.
    expect(peak(encoded)).toBeGreaterThan(0.05);
    expect(peak(encoded)).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6);
  });

  it('keeps the recording level when normalising is off, and gives up on silence', async () => {
    const encode = vi.fn(async () => ({ data: 'data:,', mime: 'audio/wav' }));
    const samples = sine(200, 2, 8000, 0.2);
    const clip = await buildClip({ samples, sampleRate: 8000, lineStartMs: 500, lineEndMs: 1500, playbackRate: 1, origin: 'tab' }, { encode }, { targetLufs: null });
    expect(clip?.gainDb).toBe(0);
    expect(clip?.speech).toBe(false);
    expect(await buildClip({ samples: new Float32Array(8000), sampleRate: 8000, lineStartMs: 0, lineEndMs: 500, playbackRate: 1, origin: 'tab' }, { encode })).toBeUndefined();
  });

  it('keeps an adjusted range inside the recording', () => {
    expect(adjustRange({ durationMs: 4000 }, -300, 5000)).toEqual({ clipStartMs: 0, clipEndMs: 4000 });
    expect(adjustRange({ durationMs: 4000 }, 3000, 3050)).toEqual({ clipStartMs: 3000, clipEndMs: 3200 });
  });

  it('resamples, downmixes and joins without clicks', () => {
    const up = resample(Float32Array.from([0, 1, 0, -1]), 1, 2);
    expect(Array.from(up)).toEqual([0, 0.5, 1, 0.5, 0, -0.5, -1, -1]);
    const down = resample(Float32Array.from([1, 1, 0, 0]), 4, 2);
    expect(Array.from(down)).toEqual([1, 0]);
    expect(resample(sine(440, 1, 44_100), 44_100, 48_000).length).toBe(48_000);
    expect(Array.from(downmix([Float32Array.from([1, 0]), Float32Array.from([0, 1])]))).toEqual([0.5, 0.5]);
    const joined = joinPieces([new Float32Array(100).fill(1), new Float32Array(100).fill(1)], 1000, 10);
    expect(joined.length).toBe(200);
    expect(joined[99]).toBe(0); // faded out at the join
    expect(joined[100]).toBe(0); // and back in
    expect(joined[0]).toBe(1);
    expect(joined[199]).toBe(1);
  });

  it('sends speech-detector input as compact 16 kHz PCM', () => {
    const packed = packSpeech(sine(200, 1, 48_000, 0.5), 48_000);
    expect(packed.sampleRate).toBe(16_000);
    const back = unpackSpeech(packed);
    expect(back.length).toBe(16_000);
    expect(peak(back)).toBeGreaterThan(0.49);
    expect(peak(back)).toBeLessThanOrEqual(0.5001);
  });
});
