import { describe, expect, it, vi } from 'vitest';
import { PictureReading, type PictureDeps, type PixelRead } from '../live.ts';
import { background, drawText } from '../synthetic.ts';
import type { Region } from '../sampler.ts';
import type { OcrCue, OcrLine } from '../types.ts';
import type { Cue } from '@mitaii/engine';
import { aheadCueFor, withLive } from './handover.ts';

const cue = (start: number, end: number, text: string, score = 0.99): OcrCue => ({ start, end, text, score });

describe('aheadCueFor', () => {
  const kept = [cue(1, 2.5, '第一句'), cue(2.5, 4, '第二句', 0.5), cue(4, 6, '第三句')];
  it('finds the line read ahead that starts where live reading saw the change', () => {
    expect(aheadCueFor(kept, 1.2, 1.3)?.text).toBe('第一句');
    expect(aheadCueFor(kept, 3.75, 4.1)?.text).toBe('第三句');
  });
  it('not one that starts elsewhere, was read unsurely or is over', () => {
    expect(aheadCueFor(kept, 1.5, 1.6)).toBeUndefined();
    expect(aheadCueFor(kept, 2.5, 2.6)).toBeUndefined();
    expect(aheadCueFor(kept, 1, 2.6)).toBeUndefined();
  });
  it('not the next line when reading ahead missed a short one before it (W41)', () => {
    // "才女" 18.83–19.2 s was missed ahead; the next line was read ahead from 19.13 s.
    const next = [cue(19.13, 21.7, '他们说叫互联网界的才女')];
    expect(aheadCueFor(next, 18.83, 18.9)).toBeUndefined();
    expect(aheadCueFor(next, 19.2, 19.27)?.text).toBe('他们说叫互联网界的才女');
  });
});

describe('withLive', () => {
  it('merges as before when nothing was read ahead', () => {
    expect(withLive([cue(5, 6, 'b')], [cue(1, 9, 'a', 0.5)], [])).toEqual([cue(5, 6, 'b')]);
  });

  it('ends a live line held open where the next line read ahead begins, so it is not lost to it', () => {
    // Live reading read "a" before the stretch read ahead; its end is held 4 s past the last frame.
    const out = withLive([cue(2.1, 2.7, 'b', 1), cue(2.7, 4, 'c', 1)], [cue(0.8, 4.8, 'a', 0.99)], [{ start: 2.1, end: 30 }]);
    expect(out.map((c) => [c.start, c.end, c.text])).toEqual([
      [0.8, 2.1, 'a'],
      [2.1, 2.7, 'b'],
      [2.7, 4, 'c'],
    ]);
  });

  it('lets a line read live win over the different one read ahead there, cutting that one back', () => {
    // Reading ahead saw no change at 12: its line runs on over the next one.
    const out = withLive([cue(10, 14, '第一句话'), cue(14, 15, '第三句话')], [cue(12, 16, '另外一句', 0.9)], [{ start: 0, end: 30 }]);
    expect(out.map((c) => [c.start, c.end, c.text])).toEqual([
      [10, 12, '第一句话'],
      [12, 14, '另外一句'],
      [14, 15, '第三句话'],
    ]);
  });

  it('ends a live line that is a line read ahead where reading ahead saw it end', () => {
    const out = withLive([cue(4.1, 5.2, '介绍一下吧'), cue(6.3, 7.9, '我都不知道')], [cue(4.9, 9, '介绍一下吧')], [{ start: 0, end: 30 }]);
    expect(out.map((c) => [c.start, c.end, c.text])).toEqual([
      [4.1, 5.2, '介绍一下吧'],
      [6.3, 7.9, '我都不知道'],
    ]);
  });

  it('leaves out a live line that is only a piece of the line read ahead', () => {
    const out = withLive([cue(213.7, 215.6, '我是一个被诅咒的王子')], [cue(214, 215, '我是一')], [{ start: 0, end: 300 }]);
    expect(out.map((c) => c.text)).toEqual(['我是一个被诅咒的王子']);
  });
});

/**
 * Live reading of a scripted video (as live.test.ts): `lines(t)` is on screen at t, 30 frames a
 * second; the recogniser reads what is on screen and answers 4 frames later.
 */
function world(lines: (t: number) => string) {
  const video = { videoWidth: 1280, videoHeight: 720, readyState: 4, currentTime: 0, paused: false, mediaKeys: null as unknown };
  let frame = 0;
  let onFrame: ((t: number) => void) | undefined;
  const waiting: { at: number; done: () => void }[] = [];
  const shown: Cue[][] = [];
  const read: number[] = [];
  const answer = async (given?: PixelRead['lines']): Promise<OcrLine[]> => {
    const text = lines(video.currentTime);
    read.push(video.currentTime);
    await new Promise<void>((done) => waiting.push({ at: frame + 4, done }));
    const g = given?.[0];
    const box = g ? { x: g.x + g.height * 0.2, y: g.y + g.height * 0.2, width: g.width - g.height * 0.4, height: g.height * 0.6 } : { x: 330, y: 120, width: 300, height: 34 };
    return text ? [{ text, score: 0.97, box }] : [];
  };
  const deps: PictureDeps = {
    grabber: {
      grab: (region: Region, width = 960) => {
        const w = Math.min(width, video.videoWidth);
        const h = Math.round(((region.bottom - region.top) * video.videoHeight * w) / video.videoWidth);
        const img = background(w, h, video.currentTime, 7);
        const text = lines(video.currentTime);
        const scale = w / 640;
        if (text) drawText(img, text, Math.round(220 * scale), Math.round(h * 0.6), Math.round(24 * scale));
        return { frame: img };
      },
      encode: () => 'data:image/jpeg;base64,',
    },
    recognize: vi.fn(async () => answer()),
    readPixels: vi.fn(async (r: PixelRead) => answer(r.lines)),
    frames: (cb) => {
      onFrame = cb;
      return () => (onFrame = undefined);
    },
    load: async () => null,
    save: async () => {},
  };
  const reading = new PictureReading(video, deps, { band: 'bottom', idleStride: 1 }, (c) => shown.push(c), () => {});
  const visible: { t: number; text: string }[] = [];
  const play = async (until: number) => {
    while (video.currentTime < until - 1e-9) {
      onFrame?.(video.currentTime);
      for (const w of waiting.filter((x) => x.at <= frame)) {
        waiting.splice(waiting.indexOf(w), 1);
        w.done();
      }
      for (let i = 0; i < 5; i++) await Promise.resolve();
      const cues = shown[shown.length - 1] ?? [];
      const ms = video.currentTime * 1000;
      visible.push({ t: video.currentTime, text: cues.find((c) => c.startMs <= ms && ms < c.endMs)?.text ?? '' });
      frame++;
      video.currentTime = frame / 30;
    }
  };
  /** The first time each text showed. */
  const firstShown = () => {
    const out = new Map<string, number>();
    for (const v of visible) if (v.text && !out.has(v.text)) out.set(v.text, v.t);
    return out;
  };
  const seek = (t: number) => {
    frame = Math.round(t * 30);
    video.currentTime = t;
  };
  return { reading, read, play, seek, firstShown };
}

// These play ten seconds of frames one by one: seconds each, longer on a busy machine.
describe('live reading in a stretch read ahead (W41)', { timeout: 30_000 }, () => {
  const script = (t: number) => (t >= 1 && t < 3 ? 'Guten Morgen' : t >= 4 && t < 6.5 ? 'Wie geht es dir' : t >= 7 && t < 9 ? 'Bis bald' : '');

  it('reads nothing where reading ahead has the line, and shows it from its first frame', async () => {
    const w = world(script);
    await w.reading.start();
    w.reading.addAhead([cue(1, 3, 'Guten Morgen'), cue(4, 6.5, 'Wie geht es dir'), cue(7, 9, 'Bis bald')], { start: 0, end: 10 });
    await w.play(10);
    expect(w.read).toEqual([]);
    expect([...w.firstShown()]).toEqual([
      ['Guten Morgen', 1],
      ['Wie geht es dir', 4],
      ['Bis bald', 7],
    ]);
  });

  it('reads a line live where reading ahead missed it, and shows it', async () => {
    const w = world(script);
    await w.reading.start();
    // Reading ahead missed "Wie geht es dir" (it read nothing there).
    w.reading.addAhead([cue(1, 3, 'Guten Morgen'), cue(7, 9, 'Bis bald')], { start: 0, end: 10 });
    await w.play(10);
    expect(w.read.length).toBe(1);
    expect(w.read[0]).toBeGreaterThanOrEqual(4);
    expect(w.read[0]).toBeLessThan(4.2);
    const first = w.firstShown();
    expect(first.get('Wie geht es dir')).toBeGreaterThan(4);
    expect(first.get('Wie geht es dir')).toBeLessThan(4.4);
    expect(first.get('Guten Morgen')).toBe(1);
    expect(first.get('Bis bald')).toBe(7);
  });

  it('reads a line live where reading ahead had another, and that one gives way', async () => {
    const w = world(script);
    await w.reading.start();
    // Reading ahead saw no change at 4: its first line runs on.
    w.reading.addAhead([cue(1, 6.5, 'Guten Morgen'), cue(7, 9, 'Bis bald')], { start: 0, end: 10 });
    await w.play(10);
    expect(w.read.length).toBe(1);
    const at5 = w.reading.cues().find((c) => c.start <= 5 && c.end > 5);
    expect(at5?.text).toBe('Wie geht es dir');
    expect(w.reading.cues().find((c) => c.text === 'Guten Morgen')?.end).toBeLessThanOrEqual(4.1);
  });

  it('reads nothing again after seeking back into a stretch it has played through', async () => {
    const w = world(script);
    await w.reading.start();
    w.reading.addAhead([cue(1, 3, 'Guten Morgen'), cue(7, 9, 'Bis bald')], { start: 0, end: 10 });
    await w.play(10);
    expect(w.read.length).toBe(1);
    // Back into the middle of the line read live: it is on screen at once, and nothing is read.
    w.seek(4.5);
    await w.play(10);
    expect(w.read.length).toBe(1);
  });
});
