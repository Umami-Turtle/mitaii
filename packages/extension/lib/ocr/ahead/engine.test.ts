import { describe, expect, it } from 'vitest';
import { background, drawText } from '../synthetic.ts';
import type { RgbaImage } from '../types.ts';
import { AheadEngine, ENGINE_DEFAULTS, type EngineVideo, type FromEngine } from './engine.ts';

/** A hidden copy on a fake clock: plays at its rate while not paused, 25 frames a second of video. */
class FakeVideo implements EngineVideo {
  currentTimeValue = 0;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  paused = true;
  seeking = false;
  readyState = 4;
  duration = 60;
  plays = 0;
  get currentTime() {
    return this.currentTimeValue;
  }
  set currentTime(t: number) {
    this.currentTimeValue = Math.min(this.duration, Math.max(0, t));
  }
  async play() {
    this.plays++;
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
  advance(wallSeconds: number) {
    if (!this.paused) this.currentTime = this.currentTimeValue + wallSeconds * this.playbackRate;
  }
}

/** Lines on screen: [start, end, text]. */
const SCRIPT: [number, number, string][] = [
  [2, 4.5, 'abcdefgh'],
  [5, 6.2, 'zyxwv'],
  [6.2, 9, 'mnopqrs'],
];
const textAt = (t: number) => SCRIPT.find(([s, e]) => t >= s && t < e)?.[2] ?? '';

function setUp(options: { credit?: number; rate?: number; lead?: number; pixels?: boolean } = {}) {
  const video = new FakeVideo();
  const sent: FromEngine[] = [];
  const timers: { at: number; run: () => void }[] = [];
  let clock = 0;
  const grabber = {
    grab: () => {
      const img = background(320, 80, video.currentTime, 3);
      const text = textAt(video.currentTime);
      if (text) drawText(img, text, 40, 30, 24);
      return { frame: img };
    },
    encode: (img: RgbaImage) => `jpeg:${img.width}x${img.height}`,
  };
  const engine = new AheadEngine(
    {
      video,
      grabber,
      available: () => [{ start: 0, end: video.duration }],
      send: (m) => sent.push(m),
      setTimeout: (run, ms) => {
        const t = { at: clock + ms, run };
        timers.push(t);
        return t;
      },
      clearTimeout: (t) => {
        const i = timers.indexOf(t as (typeof timers)[number]);
        if (i >= 0) timers.splice(i, 1);
      },
      now: () => clock,
    },
    { band: 'bottom', rate: 4, step: 0.2, ...options },
  );
  /** Runs the fake world for `ms` of wall time in 10 ms steps. */
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 10) {
      clock += 10;
      video.advance(0.01);
      for (const timer of timers.filter((x) => x.at <= clock)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    }
  };
  return { video, sent, engine, run };
}

describe('AheadEngine', () => {
  it('jumps a little ahead of the playhead, plays the copy faster and sends a picture per line and per second of it', () => {
    // The script's first line starts at 2 s: start the copy before it (W41's default lead is 4 s).
    const { video, sent, engine, run } = setUp({ lead: 1.5 });
    engine.handle({ type: 'state', now: 0, covered: [], window: 30 });
    expect(sent[0]).toEqual({ type: 'jump' });
    expect(video.currentTime).toBe(1.5);
    const pictured: { start: number; end: number }[] = [];
    // Acknowledge pictures as they come, as the reading side does.
    for (let i = 0; i < 40; i++) {
      run(100);
      engine.handle({ type: 'state', now: 0, covered: [], window: 12 });
      for (const m of sent.splice(0)) {
        if (m.type !== 'segment' || !m.segment.jpeg) continue;
        pictured.push({ start: m.segment.start, end: m.segment.end });
        engine.handle({ type: 'ack' });
      }
    }
    expect(video.playbackRate).toBe(4);
    expect(engine.stats.frames).toBeGreaterThan(40);
    // W41: every line pictured, and again at least every second it stays (AHEAD_RECHECK).
    for (const [start, end] of SCRIPT) {
      const mine = pictured.filter((p) => p.start < end - 0.1 && p.end > start + 0.1);
      expect(mine.length).toBeGreaterThanOrEqual(Math.ceil((end - start) / 1.25));
      expect(mine.length).toBeLessThanOrEqual(Math.ceil((end - start) / 0.75) + 1);
    }
    expect(engine.stats.pictures).toBe(pictured.length);
    expect(engine.stats.state).toBe('full');
    expect(video.paused).toBe(true);
  });

  it('W41: sends a line as raw rows with their boxes when the reading side reads them, else as a JPEG', () => {
    for (const pixels of [true, false]) {
      const { sent, engine, run } = setUp({ lead: 1.5, pixels });
      engine.handle({ type: 'state', now: 0, covered: [], window: 12 });
      const pictures = [];
      for (let i = 0; i < 40; i++) {
        run(100);
        engine.handle({ type: 'state', now: 0, covered: [], window: 12 });
        for (const m of sent.splice(0)) {
          if (m.type !== 'segment' || !(m.segment.jpeg || m.segment.pixels)) continue;
          pictures.push(m.segment);
          engine.handle({ type: 'ack' });
        }
      }
      expect(pictures.length).toBeGreaterThan(3);
      for (const p of pictures) {
        if (!pixels) {
          expect(p.jpeg).toBeTruthy();
          expect(p.pixels).toBeUndefined();
          continue;
        }
        expect(p.jpeg).toBeUndefined();
        expect(p.lines!.length).toBeGreaterThan(0);
        // The boxes lie inside the rows sent, which lie inside the picture.
        for (const line of p.lines!) {
          expect(line.x).toBeGreaterThanOrEqual(0);
          expect(line.y).toBeGreaterThanOrEqual(0);
          expect(line.x + line.width).toBeLessThanOrEqual(p.pixels!.width + 1e-6);
          expect(line.y + line.height).toBeLessThanOrEqual(p.pixels!.height + 1e-6);
        }
        expect(p.offset!.x + p.pixels!.width).toBeLessThanOrEqual(p.rect!.width);
        expect(p.pixels!.rgb.length).toBeGreaterThan(0);
      }
      expect(engine.stats.rows ?? 0).toBe(pixels ? pictures.length : 0);
    }
  });

  it('W41: starts 4 s past the playhead by default, leaving the lines just ahead to live reading', () => {
    const { video, engine } = setUp();
    engine.handle({ type: 'state', now: 10, covered: [], window: 30 });
    expect(video.currentTime).toBe(10 + ENGINE_DEFAULTS.lead);
    expect(ENGINE_DEFAULTS.lead).toBe(4);
  });

  it('pauses the copy while too many pictures wait for the recogniser', () => {
    const { video, sent, engine, run } = setUp({ credit: 1 });
    engine.handle({ type: 'state', now: 0, covered: [], window: 30 });
    for (let i = 0; i < 20; i++) {
      run(100);
      engine.handle({ type: 'state', now: 0, covered: [], window: 30 });
    }
    expect(engine.stats.state).toBe('pacing');
    expect(video.paused).toBe(true);
    const pictures = sent.filter((m) => m.type === 'segment' && m.segment.jpeg).length;
    expect(pictures).toBe(1);
    engine.handle({ type: 'ack' });
    expect(video.paused).toBe(false);
  });

  it('slows the copy down at once when timers come rarely', () => {
    const { video, sent, engine, run } = setUp({ rate: 8 });
    // A tab in the background: every timer fires 140 ms late at the earliest.
    const deps = (engine as unknown as { deps: { setTimeout: (run: () => void, ms: number) => unknown } }).deps;
    const fast = deps.setTimeout;
    deps.setTimeout = (go, ms) => fast(go, Math.max(ms, 140));
    engine.handle({ type: 'state', now: 0, covered: [], window: 60 });
    const times: number[] = [];
    for (let i = 0; i < 30; i++) {
      run(100);
      engine.handle({ type: 'state', now: 0, covered: [], window: 60 });
      for (const m of sent.splice(0)) {
        if (m.type !== 'segment') continue;
        times.push(...m.segment.times);
        if (m.segment.jpeg) engine.handle({ type: 'ack' });
      }
    }
    // The first wide gap sent the copy back over it: no hole a short line could hide in.
    const gaps = times.slice(1).map((t, i) => t - times[i]!);
    expect(engine.stats.rewinds).toBeGreaterThan(0);
    expect(Math.max(...gaps)).toBeLessThan(0.6);
    // 140 ms between frames leaves room for about 0.2 / 0.14 ≈ 1.5× the normal speed.
    expect(video.playbackRate).toBeLessThan(2.2);
    expect(engine.stats.frames).toBeGreaterThan(15);
  });

  it('stops for good on a picture that cannot be read', () => {
    const { sent, engine, run, video } = setUp();
    (engine as unknown as { deps: { grabber: { grab: () => unknown } } }).deps.grabber.grab = () => ({ error: 'unreadable' });
    engine.handle({ type: 'state', now: 0, covered: [], window: 30 });
    run(100);
    engine.handle({ type: 'state', now: 0, covered: [], window: 30 });
    run(500);
    expect(sent.some((m) => m.type === 'failed' && m.why === 'unreadable')).toBe(true);
    expect(engine.stats.state).toBe('stopped');
    expect(video.paused).toBe(true);
  });
});
