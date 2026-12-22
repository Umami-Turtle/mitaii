// W63 (ACQ-23): listening along to see whether a file's lines fit what is said.
import type { HeardCheck } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decide, Heard, SyncWatch, WARM_UP_MS, type HeardPiece, type SyncHost, type SyncMove } from '../lib/watch/sync.ts';

const check = (over: Partial<HeardCheck> = {}): HeardCheck => ({ offsetMs: 0, ratio: 1, shiftMs: 0, now: 0.8, fit: 0.8, next: 0.1, heardMs: 90_000, speechMs: 60_000, lines: 25, sure: true, unrelated: false, ...over });

describe('what an answer means', () => {
  it('moves nothing for lines that fit, or an answer that is not clear', () => {
    expect(decide(check({ offsetMs: 200, shiftMs: 200 }), undefined)).toBe('fits');
    expect(decide(check({ sure: false, shiftMs: 5000 }), undefined)).toBeUndefined();
  });

  it('moves every line at first, with the frame rate', () => {
    expect(decide(check({ offsetMs: -2300, shiftMs: -2300 }), undefined)).toEqual({ offsetMs: -2300, ratio: 1, shiftMs: -2300 });
    expect(decide(check({ offsetMs: 100, ratio: 1.0427, shiftMs: 9000 }), undefined)).toEqual({ offsetMs: 100, ratio: 1.0427, shiftMs: 9000 });
  });

  it('after a good answer moves only the lines from there on, and only for a clear jump', () => {
    expect(decide(check({ offsetMs: 40_000, shiftMs: 40_000 }), 600_000)).toEqual({ offsetMs: 40_000, ratio: 1, shiftMs: 40_000, fromMs: 600_000 });
    expect(decide(check({ offsetMs: 500, shiftMs: 500 }), 600_000)).toBe('fits');
    expect(decide(check({ ratio: 1.0427, shiftMs: 9000 }), 600_000)).toBeUndefined();
  });

  it('calls a file unrelated only while it never fitted', () => {
    expect(decide(check({ sure: false, unrelated: true }), undefined)).toBe('unrelated');
    expect(decide(check({ sure: false, unrelated: true }), 1000)).toBeUndefined();
  });
});

describe('what was heard', () => {
  it('keeps the newest of a part heard twice, and no more than the window', () => {
    const h = new Heard();
    for (let i = 0; i < 10; i++) h.add({ startMs: i * 6000, endMs: (i + 1) * 6000 }, [{ startMs: i * 6000 + 1000, endMs: i * 6000 + 3000 }]);
    h.add({ startMs: 6000, endMs: 12_000 }, []);
    expect(h.heardMs).toBe(60_000);
    expect(h.speechMs).toBe(18_000);
    h.keep(30_000);
    expect(h.heardMs).toBe(30_000);
    // The part heard last is the newest, wherever it is in the video.
    expect(h.heard[0]).toEqual({ startMs: 6000, endMs: 12_000 });
  });

  it('keeps an earlier look when the next one overlaps it by a little', () => {
    const h = new Heard();
    for (let i = 0; i < 10; i++) h.add({ startMs: i * 6000, endMs: (i + 1) * 6000 + 40 }, [{ startMs: i * 6000 + 1000, endMs: (i + 1) * 6000 + 40 }]);
    expect(h.heardMs).toBe(60_040);
    expect(h.speechMs).toBe(50_040);
    // Heard again in the middle of one look: what is on both sides of it stays.
    h.add({ startMs: 2000, endMs: 3000 }, []);
    expect(h.heardMs).toBe(60_040);
    expect(h.speechMs).toBe(49_040);
  });
});

describe('listening along', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** A video playing at `rate` whose sound is always there; answers come from `answers`, the last one again and again. */
  function watch(answers: HeardCheck[], { rate = 1, hears = true } = {}) {
    const video = { currentTime: 0, playbackRate: rate } as HTMLVideoElement;
    const asked: { heard: { startMs: number; endMs: number }[]; speech: { startMs: number; endMs: number }[] }[] = [];
    const moves: SyncMove[] = [];
    let unrelated = 0;
    const host: SyncHost = {
      video,
      hears: () => hears,
      sound: (from, to): HeardPiece[] => [{ samples: new Float32Array(Math.round(((to - from) / rate / 1000) * 1000)), sampleRate: 1000, startMs: from, playbackRate: rate }],
      speech: async (samples) => [{ startMs: 400, endMs: samples.length * 0.8 }],
      lines: () => [{ startMs: 0, endMs: 1000, text: 'Ja.' }],
      check: async (_lines, heard, speech) => (asked.push({ heard, speech }), answers[Math.min(asked.length, answers.length) - 1]!),
      move: (m) => void moves.push(m),
      unrelated: () => void unrelated++,
    };
    const sync = new SyncWatch(host);
    const play = async (seconds: number) => {
      for (let i = 0; i < seconds; i++) {
        video.currentTime += rate;
        await vi.advanceTimersByTimeAsync(1000);
      }
    };
    return { sync, video, asked, moves, play, unrelated: () => unrelated };
  }

  it('asks once enough speech was heard, and moves the lines once', async () => {
    const w = watch([check({ offsetMs: 2300, shiftMs: 2300 }), check()]);
    await w.play(30);
    expect(w.asked).toHaveLength(0);
    await w.play(60);
    expect(w.asked.length).toBeGreaterThan(1);
    expect(w.moves).toEqual([{ offsetMs: 2300, ratio: 1, shiftMs: 2300 }]);
    w.sync.stop();
  });

  it('puts what it heard on the video’s clock at another speed, without holes between two looks', async () => {
    const w = watch([check()], { rate: 2 });
    await w.play(40);
    const heard = w.asked[0]!.heard;
    for (let i = 1; i < heard.length; i++) expect(Math.abs(heard[i]!.startMs - heard[i - 1]!.endMs)).toBeLessThanOrEqual(WARM_UP_MS + 5);
    for (const s of w.asked[0]!.speech) expect(heard.some((p) => s.startMs >= p.startMs && s.endMs <= p.endMs)).toBe(true);
    w.sync.stop();
  });

  it('starts again after a jump, and hears nothing across it', async () => {
    const w = watch([check()]);
    await w.play(20);
    w.video.currentTime = 600;
    await w.play(40);
    const across = w.asked[0]!.heard.some((p) => p.startMs < 300_000 && p.endMs > 300_000);
    expect(across).toBe(false);
    w.sync.stop();
  });

  it('says once that a file does not belong, after eight minutes, and stops', async () => {
    const no = check({ sure: false, unrelated: true, heardMs: 100_000 });
    const w = watch([no, no, { ...no, heardMs: 470_000 }]);
    await w.play(200);
    expect(w.unrelated()).toBe(1);
    expect(w.sync.running).toBe(false);
    expect(w.moves).toEqual([]);
  });

  it('does nothing where the sound cannot be read', async () => {
    const w = watch([check({ shiftMs: 5000 })], { hears: false });
    await w.play(120);
    expect(w.asked).toHaveLength(0);
    w.sync.stop();
  });
});
