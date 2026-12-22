import { describe, expect, it, vi } from 'vitest';
import { PictureReading, type PictureDeps, type PictureNote, type PixelRead } from './live.ts';
import type { VideoReading } from './store.ts';
import { background, drawText } from './synthetic.ts';
import type { GrabResult, Region } from './sampler.ts';
import type { OcrLine } from './types.ts';
import type { Cue } from '@mitaii/engine';

const FPS = 30;
const frames = (s: number) => Math.round(s * FPS);

interface WorldOptions {
  saved?: Omit<VideoReading, 'key' | 'savedAt'>;
  grab?: () => GrabResult;
  band?: 'auto' | 'bottom' | 'top';
  giveUpAfter?: number;
  /** Frames a read takes. */
  latency?: number;
  /** Frames a second (30). */
  fps?: number;
  /** Frames looked at while nothing changes (1 here: every frame, for exact timings). */
  idleStride?: number;
}

/**
 * A playing video whose subtitles the test scripts (`lines(t)` is the text on screen at t), shown at
 * 30 frames a second; the recogniser "reads" the text on screen when it is asked, and answers
 * `latency` frames later.
 */
function world(lines: (t: number) => string, options: WorldOptions = {}) {
  const video = { videoWidth: 1280, videoHeight: 720, readyState: 4, currentTime: 0, paused: false, mediaKeys: null as unknown };
  let grabs = 0;
  let frame = 0;
  let onFrame: ((t: number) => void) | undefined;
  const waiting: { at: number; done: () => void }[] = [];
  const shown: Cue[][] = [];
  const notes: PictureNote[] = [];
  const saves: Omit<VideoReading, 'key' | 'savedAt'>[] = [];
  const latency = options.latency ?? 4;
  const fps = options.fps ?? FPS;
  const answer = async (given?: PixelRead['lines']): Promise<OcrLine[]> => {
    const text = lines(video.currentTime);
    reads.push(frame);
    await new Promise<void>((done) => waiting.push({ at: frame + latency, done }));
    // The line is where the page found it (box in the pixels sent); the whole band is 960 × 216.
    // A tight box around the letters, as the recogniser gives (the page's boxes are padded by 0.3 of the height).
    const g = given?.[0];
    const box = g ? { x: g.x + g.height * 0.2, y: g.y + g.height * 0.2, width: g.width - g.height * 0.4, height: g.height * 0.6 } : { x: 330, y: 120, width: 300, height: 34 };
    return text ? [{ text, score: 0.97, box }] : [];
  };
  const reads: number[] = [];
  const readPixels = vi.fn(async (read: PixelRead) => answer(read.lines));
  const recognize = vi.fn(async (_image: string) => answer());
  const deps: PictureDeps = {
    grabber: {
      grab: (region: Region, width = 960) => {
        grabs++;
        if (options.grab) return options.grab();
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
    recognize,
    readPixels,
    frames: (cb) => {
      onFrame = cb;
      return () => (onFrame = undefined);
    },
    warm: vi.fn(async () => true),
    load: async () => (options.saved ? { ...options.saved, key: 'k', savedAt: 0 } : null),
    save: async (r) => void saves.push(structuredClone(r)),
  };
  const reading = new PictureReading(video, deps, { band: options.band ?? 'bottom', bandLines: 4, idleStride: options.idleStride ?? 1, ...(options.giveUpAfter ? { giveUpAfter: options.giveUpAfter } : {}) }, (c) => shown.push(c), (n) => notes.push(n));
  /** What the overlay would show at each frame: the cue covering the time, from the last cues shown. */
  const visible: { t: number; text: string }[] = [];
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  /** Plays from the current time to `until`, one frame at a time. */
  const play = async (until: number) => {
    while (video.currentTime < until - 1e-9) {
      onFrame?.(video.currentTime);
      for (const w of waiting.filter((x) => x.at <= frame)) {
        waiting.splice(waiting.indexOf(w), 1);
        w.done();
      }
      await flush();
      const cues = shown[shown.length - 1] ?? [];
      const ms = video.currentTime * 1000;
      visible.push({ t: video.currentTime, text: cues.find((c) => c.startMs <= ms && ms < c.endMs)?.text ?? '' });
      frame++;
      video.currentTime = frame / fps;
    }
  };
  const seek = (t: number) => {
    frame = Math.round(t * fps);
    video.currentTime = t;
  };
  return { video, reading, deps, shown, notes, saves, readPixels, recognize, reads, play, seek, visible, grabs: () => grabs, last: () => shown[shown.length - 1] ?? [] };
}

const script = (t: number) => (t >= 1 && t < 3 ? 'Guten Morgen' : t >= 4 && t < 6.5 ? 'Wie geht es dir' : '');
/** Start and end of each cue, in frames. */
const inFrames = (cues: Cue[]) => cues.map((c) => [frames(c.startMs / 1000), frames(c.endMs / 1000), c.text]);

// (real pictures are compared frame by frame: seconds of work each, more on a busy computer)
describe('reading a playing video, frame by frame', { timeout: 60_000 }, () => {
  it('times each line to the frame it appeared and shows it as soon as it is read', async () => {
    const w = world(script);
    await w.reading.start();
    expect(w.notes).toEqual(['finding']);
    expect(w.deps.warm).toHaveBeenCalled();
    await w.play(8);
    expect(inFrames(w.last())).toEqual([
      [30, 90, 'Guten Morgen'],
      [120, 195, 'Wie geht es dir'],
    ]);
    expect(w.notes).toEqual(['finding', '']);
    // Shown two frames (settling) plus the read's four after the line appeared.
    const first = w.visible.find((v) => v.text === 'Guten Morgen')!;
    expect(frames(first.t)).toBeLessThanOrEqual(30 + 2 + 4 + 1);
    // Read once per line, two frames after it appeared (the mask keeps what two frames share, and
    // two such masks must agree): still text costs only the mask.
    expect(w.reads).toEqual([32, 122]);
    expect(w.recognize).not.toHaveBeenCalled();
    expect(w.reading.stats.samples).toBe(frames(8));
  });

  it('looks at every other frame while nothing changes, and sees a change within a frame', async () => {
    const w = world(script, { idleStride: 2 });
    await w.reading.start();
    await w.play(8);
    const cues = inFrames(w.last());
    expect(cues.map((c) => c[2])).toEqual(['Guten Morgen', 'Wie geht es dir']);
    const want = [[30, 90], [120, 195]];
    cues.forEach((got, i) => {
      expect(Math.abs(Number(got[0]) - want[i]![0]!)).toBeLessThanOrEqual(1);
      expect(Math.abs(Number(got[1]) - want[i]![1]!)).toBeLessThanOrEqual(1);
    });
    expect(w.reads).toHaveLength(2);
    expect(w.reading.stats.samples).toBeLessThan(frames(8) * 0.65);
  });

  it('catches lines on screen for under half a second, back to back, with no blank between them', async () => {
    const fast = (t: number) => (t >= 1 && t < 2 ? '你今天怎么来得这么早' : t >= 2 && t < 2.4 ? '真的吗' : t >= 2.4 && t < 4 ? '我们明天一起去看电影吧' : '');
    const w = world(fast);
    await w.reading.start();
    await w.play(5);
    expect(inFrames(w.last())).toEqual([
      [30, 60, '你今天怎么来得这么早'],
      [60, 72, '真的吗'],
      [72, 120, '我们明天一起去看电影吧'],
    ]);
    // From the first line to the last, the overlay never went blank while the next one was read.
    const shownTexts = w.visible.filter((v) => v.t >= 1.3 && v.t < 3.9).map((v) => v.text);
    expect(shownTexts).not.toContain('');
  });

  it('reads the newest line first when lines come faster than they are read', async () => {
    const quick = (t: number) => (t >= 1 && t < 1.5 ? '第一句话' : t >= 1.5 && t < 2 ? '第二句话很快' : t >= 2 && t < 4 ? '第三句话在屏幕上' : '');
    const w = world(quick, { latency: 25 });
    await w.reading.start();
    await w.play(5);
    expect(w.last().map((c) => c.text)).toContain('第三句话在屏幕上');
    expect(w.reading.stats.recognised).toBeGreaterThanOrEqual(2);
  });

  it('does not read a line again that comes back after a moment, and bridges the gap', async () => {
    const blink = (t: number) => (t >= 1 && t < 2 ? '我今天不想去上班' : t >= 2.2 && t < 3 ? '我今天不想去上班' : '');
    const w = world(blink);
    await w.reading.start();
    await w.play(4);
    expect(w.reads).toEqual([32]);
    expect(w.reading.stats.reused).toBe(1);
    expect(inFrames(w.last())).toEqual([[30, 90, '我今天不想去上班']]);
  });

  it('reads nothing again in a stretch read before, and keeps it for next time', async () => {
    const w = world(script);
    await w.reading.start();
    await w.play(8);
    w.seek(1); // seek back
    const before = w.grabs();
    await w.play(7);
    expect(w.grabs()).toBe(before);
    expect(w.last().map((c) => c.text)).toEqual(['Guten Morgen', 'Wie geht es dir']);
    w.reading.stop();
    const saved = w.saves[w.saves.length - 1]!;
    expect(saved.cues.map((c) => c.text)).toEqual(['Guten Morgen', 'Wie geht es dir']);
    expect(saved.covered).toHaveLength(1);
    expect(saved.covered[0]!.start).toBe(0);
    expect(saved.covered[0]!.end).toBeCloseTo(8, 1);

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
    await w.play(3.5);
    w.seek(19);
    await w.play(24);
    expect(w.last().map((c) => c.text)).toEqual(['Guten Morgen', '第二十秒的字幕']);
    w.reading.stop();
    const covered = w.saves[w.saves.length - 1]!.covered;
    expect(covered.map((s) => [Math.round(s.start), Math.round(s.end)])).toEqual([
      [0, 4],
      [19, 24],
    ]);
  });

  it('narrows the band to where the first lines were read, and keeps it', async () => {
    const said = ['Guten Morgen', 'Wie geht es dir', 'Danke sehr', 'Bis morgen früh', 'Schönes Wetter heute', 'Komm doch mit'];
    const w = world((t) => (Math.floor(t) % 2 ? said[Math.floor(t / 2)]! : ''), { band: 'auto' });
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
    const w = world(() => '', { giveUpAfter: 60, fps: 4 });
    await w.reading.start();
    await w.play(70);
    expect(w.notes).toEqual(['finding', 'nothing']);
    expect(w.readPixels).not.toHaveBeenCalled();
    const grabs = w.grabs();
    await w.play(75);
    expect(w.grabs()).toBe(grabs);
  });

  it('looks at the frame showing when paused once', async () => {
    const w = world(script);
    w.video.paused = true;
    w.seek(1.5);
    await w.reading.start();
    await w.reading.tick();
    // The one frame a paused seek shows is read at once: it will not change.
    expect(w.reads).toHaveLength(1);
    await w.reading.tick();
    await w.reading.tick();
    expect(w.grabs()).toBeLessThanOrEqual(2); // the small band, and the large one read
    await w.play(1.7);
    expect(w.last().map((c) => c.text)).toEqual(['Guten Morgen']);
  });

  it('reads a long line again now and then, and splits it if the mask missed a change', async () => {
    let swapped = false;
    const w = world((t) => (t >= 1 && t < 9 ? (swapped && t >= 5 ? 'Zweiter Satz' : 'Erster Satz') : ''));
    await w.reading.start();
    await w.play(5);
    // A change the mask cannot see (the test's reader answers what the script says).
    swapped = true;
    await w.play(10);
    expect(w.readPixels.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(w.last().map((c) => c.text)).toEqual(['Erster Satz', 'Zweiter Satz']);
  });

  it('uses the image path (detector) when it has no raw-pixel reader', async () => {
    const w = world(script);
    delete w.deps.readPixels;
    await w.reading.start();
    await w.play(3);
    expect(w.recognize).toHaveBeenCalledTimes(1);
    expect(w.last().map((c) => c.text)).toEqual(['Guten Morgen']);
  });
});
