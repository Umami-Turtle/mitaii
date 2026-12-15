import { describe, expect, it, vi } from 'vitest';
import { PictureReading, type PictureDeps, type PictureNote } from './live.ts';
import type { VideoReading } from './store.ts';
import { background, drawText } from './synthetic.ts';
import type { GrabResult } from './sampler.ts';
import type { RgbaImage } from './types.ts';
import type { Cue } from '@mitaii/engine';

const W = 480;
const H = 140;

/** A playing video whose subtitles the test scripts: `lines(t)` is the text on screen at t. */
function world(lines: (t: number) => string, options: { saved?: Omit<VideoReading, 'key' | 'savedAt'>; grab?: () => GrabResult; band?: 'auto' | 'bottom' | 'top'; giveUpAfter?: number; boxY?: number } = {}) {
  const video = { videoWidth: 1280, videoHeight: 720, readyState: 4, currentTime: 0, paused: false, mediaKeys: null as unknown };
  let grabs = 0;
  const shown: Cue[][] = [];
  const notes: PictureNote[] = [];
  const saves: Omit<VideoReading, 'key' | 'savedAt'>[] = [];
  const recognize = vi.fn(async (image: string) => {
    const text = image.slice('text:'.length);
    return text ? [{ text, score: 0.97, box: { x: 120, y: options.boxY ?? 60, width: 240, height: 30 } }] : [];
  });
  const deps: PictureDeps = {
    grabber: {
      grab: () => {
        grabs++;
        if (options.grab) return options.grab();
        const img = background(W, H, video.currentTime, 7);
        const text = lines(video.currentTime);
        if (text) drawText(img, text, 120, options.boxY ?? 60, 24);
        return { frame: Object.assign(img, { text }) };
      },
      // The fake recogniser "reads" the text drawn on the frame the band was cut from.
      encode: (img: RgbaImage) => `text:${lines(video.currentTime)}${img.width < 0 ? '' : ''}`,
    },
    recognize,
    load: async () => (options.saved ? { ...options.saved, key: 'k', savedAt: 0 } : null),
    save: async (r) => void saves.push(structuredClone(r)),
    setInterval: () => 1,
    clearInterval: () => {},
  };
  const reading = new PictureReading(video, deps, { band: options.band ?? 'bottom', bandLines: 4, ...(options.giveUpAfter ? { giveUpAfter: options.giveUpAfter } : {}) }, (c) => shown.push(c), (n) => notes.push(n));
  /** Plays from the current time to `until`, looking every half second. */
  const play = async (until: number) => {
    while (video.currentTime < until - 1e-9) {
      await reading.tick();
      video.currentTime = Math.round((video.currentTime + 0.5) * 1000) / 1000;
    }
  };
  return { video, reading, shown, notes, saves, recognize, play, grabs: () => grabs, last: () => shown[shown.length - 1] ?? [] };
}

const script = (t: number) => (t >= 1 && t < 3 ? 'Guten Morgen' : t >= 4 && t < 6.5 ? 'Wie geht es dir' : '');

describe('reading a playing video', () => {
  it('shows each line as it is read, and the line on screen stays until it goes', async () => {
    const w = world(script);
    await w.reading.start();
    expect(w.notes).toEqual(['finding']);
    await w.play(2);
    expect(w.last().map((c) => c.text)).toEqual(['Guten Morgen']);
    expect(w.last()[0]!.endMs).toBeGreaterThan(4000); // held open while it is on screen
    expect(w.notes).toEqual(['finding', '']);
    await w.play(8);
    expect(w.last()).toEqual([
      { startMs: 750, endMs: 2750, text: 'Guten Morgen' },
      { startMs: 3750, endMs: 6250, text: 'Wie geht es dir' },
    ]);
    // The recogniser ran only when the text changed (and the 2 s re-check), not on every sample.
    expect(w.recognize.mock.calls.length).toBeLessThan(10);
    expect(w.reading.stats.samples).toBe(16);
  });

  it('reads nothing again in a stretch read before, and keeps it for next time', async () => {
    const w = world(script);
    await w.reading.start();
    await w.play(8);
    w.video.currentTime = 1; // seek back
    const before = w.grabs();
    await w.play(7);
    expect(w.grabs()).toBe(before);
    expect(w.last().map((c) => c.text)).toEqual(['Guten Morgen', 'Wie geht es dir']);
    w.reading.stop();
    const saved = w.saves[w.saves.length - 1]!;
    expect(saved.cues.map((c) => c.text)).toEqual(['Guten Morgen', 'Wie geht es dir']);
    expect(saved.covered).toEqual([{ start: 0, end: 7.75 }]);

    // Watching again: the cues are there at once, and nothing is read until the stretch ends.
    const again = world(script, { saved });
    await again.reading.start();
    expect(again.last().map((c) => c.text)).toEqual(['Guten Morgen', 'Wie geht es dir']);
    expect(again.notes).toEqual([]);
    await again.play(7);
    expect(again.grabs()).toBe(0);
  });

  it('ends a run on seeking forward and reads on from there', async () => {
    const w = world((t) => (t >= 20 && t < 22 ? '第二十秒的字幕' : script(t)));
    await w.reading.start();
    await w.play(3);
    w.video.currentTime = 19;
    await w.play(24);
    expect(w.last().map((c) => c.text)).toEqual(['Guten Morgen', '第二十秒的字幕']);
    w.reading.stop();
    expect(w.saves[w.saves.length - 1]!.covered).toEqual([
      { start: 0, end: 2.75 },
      { start: 19, end: 23.75 },
    ]);
  });

  it('narrows the band to where the first lines were read, and keeps it', async () => {
    const w = world((t) => (Math.floor(t) % 2 ? `Zeile ${Math.floor(t)}` : ''), { band: 'auto', boxY: 90 });
    await w.reading.start();
    await w.play(12);
    w.reading.stop();
    const band = w.saves[w.saves.length - 1]!.band!;
    expect(band).toBeDefined();
    expect(band.y).toBeGreaterThan(0.3);
    expect(band.y + band.height).toBeLessThanOrEqual(1);
    expect(band.height).toBeLessThan(0.7);
  });

  it('stops with a clear note when the picture cannot be read', async () => {
    const w = world(script, { grab: () => ({ error: 'unreadable' }) });
    await w.reading.start();
    await w.play(2);
    expect(w.notes).toEqual(['finding', 'unreadable']);
    expect(w.grabs()).toBe(1);
    const p = world(script, { grab: () => ({ error: 'protected' }) });
    await p.reading.start();
    await p.play(2);
    expect(p.notes[p.notes.length - 1]).toBe('protected');
  });

  it('gives up after a minute without any line when it started by itself', async () => {
    const w = world(() => '', { giveUpAfter: 60 });
    await w.reading.start();
    await w.play(70);
    expect(w.notes).toEqual(['finding', 'nothing']);
    expect(w.reading.stats.samples).toBeLessThanOrEqual(122);
    const grabs = w.grabs();
    await w.play(75);
    expect(w.grabs()).toBe(grabs);
  });

  it('reads the frame showing when paused, once', async () => {
    const w = world(script);
    w.video.paused = true;
    w.video.currentTime = 1.5;
    await w.reading.start();
    await w.reading.tick();
    await w.reading.tick();
    expect(w.grabs()).toBe(1);
    expect(w.last().map((c) => c.text)).toEqual(['Guten Morgen']);
  });
});
