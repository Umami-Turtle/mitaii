import { describe, expect, it } from 'vitest';
import { packPixels, unpackPixels, watchFrames, type FrameTimers, type FrameVideo } from './sampler.ts';

/** A video and timers the test moves by hand. */
function fakes(withRvfc: boolean) {
  let rvfc: ((now: number, m: { mediaTime: number }) => void) | undefined;
  let raf: (() => void) | undefined;
  let tick: (() => void) | undefined;
  let seeked: (() => void) | undefined;
  let clock = 0;
  const video: FrameVideo & { currentTime: number; paused: boolean } = {
    videoWidth: 640,
    videoHeight: 360,
    readyState: 4,
    currentTime: 0,
    paused: false,
    ...(withRvfc ? { requestVideoFrameCallback: (cb: typeof rvfc) => ((rvfc = cb), 1), cancelVideoFrameCallback: () => (rvfc = undefined) } : {}),
    addEventListener: (_: 'seeked', l: () => void) => (seeked = l),
    removeEventListener: () => (seeked = undefined),
  };
  const timers: FrameTimers = {
    requestAnimationFrame: (run) => ((raf = run), 1),
    cancelAnimationFrame: () => (raf = undefined),
    setInterval: (run) => ((tick = run), 1),
    clearInterval: () => (tick = undefined),
    now: () => clock,
  };
  return {
    video,
    timers,
    present: (t: number) => {
      clock += 33;
      video.currentTime = t;
      const cb = rvfc;
      rvfc = undefined;
      cb?.(clock, { mediaTime: t });
      const r = raf;
      raf = undefined;
      r?.();
    },
    idle: (ms: number) => {
      clock += ms;
      tick?.();
    },
    seek: (t: number) => {
      video.currentTime = t;
      seeked?.();
    },
    hooks: () => ({ rvfc: !!rvfc, raf: !!raf, tick: !!tick, seeked: !!seeked }),
    drop: () => {
      rvfc = undefined;
    },
  };
}

describe('every frame the video shows', () => {
  it('hands on each presented frame with its own media time (requestVideoFrameCallback)', () => {
    const f = fakes(true);
    const seen: number[] = [];
    const stop = watchFrames(f.video, (t) => seen.push(t), f.timers);
    f.present(0.5);
    f.present(0.533);
    f.present(0.567);
    expect(seen).toEqual([0.5, 0.533, 0.567]);
    stop();
    expect(f.hooks()).toEqual({ rvfc: false, raf: false, tick: false, seeked: false });
  });

  it('keeps watching after a frame that could not be looked at', () => {
    const f = fakes(true);
    const seen: number[] = [];
    const warn = console.warn;
    console.warn = () => {};
    try {
      watchFrames(f.video, (t) => {
        seen.push(t);
        if (t === 0.5) throw new Error('bad frame');
      }, f.timers);
      f.present(0.5);
      f.present(0.533);
    } finally {
      console.warn = warn;
    }
    expect(seen).toEqual([0.5, 0.533]);
  });

  it('skips frames above the rate asked for (a 60 fps video)', () => {
    const f = fakes(true);
    const seen: number[] = [];
    watchFrames(f.video, (t) => seen.push(t), f.timers, { maxRate: 30 });
    for (let i = 0; i < 6; i++) f.present(i / 60);
    expect(seen.length).toBe(3);
  });

  it('falls back to animation frames when the time moved, and to a timer in a hidden tab', () => {
    const f = fakes(false);
    const seen: number[] = [];
    watchFrames(f.video, (t) => seen.push(t), f.timers);
    f.present(1);
    f.present(1); // drawn again, same frame
    f.present(1.04);
    expect(seen).toEqual([1, 1.04]);
    // No frames drawn (the tab is in the background) while the video plays on.
    f.video.currentTime = 3;
    f.idle(300);
    expect(seen).toEqual([1, 1.04, 3]);
  });

  it('asks for frame callbacks again when they stop while the video plays (a swapped stream)', () => {
    const f = fakes(true);
    const seen: number[] = [];
    watchFrames(f.video, (t) => seen.push(t), f.timers);
    f.present(1);
    // The player drops the callback asked for: nothing comes for a while, though the video plays.
    f.drop();
    f.video.currentTime = 2;
    f.idle(300);
    f.idle(300);
    expect(f.hooks().rvfc).toBe(true);
    f.present(2.5);
    expect(seen).toContain(2.5);
  });

  it('looks at the frame a seek shows, also while paused', () => {
    const f = fakes(true);
    const seen: number[] = [];
    watchFrames(f.video, (t) => seen.push(t), f.timers);
    f.video.paused = true;
    f.seek(42);
    expect(seen).toEqual([42]);
    f.idle(1000); // paused on the same frame: nothing new
    expect(seen).toEqual([42]);
  });
});

describe('raw pixels for the recogniser', () => {
  it('packs a part of an image as RGB and unpacks it to RGBA', () => {
    const img = { width: 4, height: 3, data: new Uint8ClampedArray(4 * 3 * 4).map((_, i) => (i * 7) % 256) };
    const packed = packPixels(img, { x: 1, y: 1, width: 2, height: 2 });
    expect(packed).toMatchObject({ width: 2, height: 2 });
    const back = unpackPixels(packed);
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        const p = ((y + 1) * 4 + x + 1) * 4;
        const q = (y * 2 + x) * 4;
        expect([...back.data.slice(q, q + 4)]).toEqual([img.data[p], img.data[p + 1], img.data[p + 2], 255]);
      }
    }
  });

  it('refuses a band that arrived cut short', () => {
    expect(() => unpackPixels({ width: 10, height: 10, rgb: 'AAAA' })).toThrow();
  });
});
