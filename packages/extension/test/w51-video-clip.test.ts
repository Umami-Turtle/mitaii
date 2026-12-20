/**
 * W51: short video clips (MINE-09): one recording per line, kept when the line plays through, within the
 * size cap; otherwise the card keeps its picture and says why.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clipType, VideoClipRecorder, type VideoClipOptions } from '../lib/capture/video-clip.ts';

class FakeStream {
  constructor(readonly tracks: { kind: string; readyState: string }[] = [{ kind: 'video', readyState: 'live' }]) {}
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video').map((t) => Object.assign(t, { stop() {} }));
  }
  getTracks() {
    return this.tracks;
  }
}
(globalThis as { MediaStream?: unknown }).MediaStream = FakeStream;

class FakeRecorder {
  static made: FakeRecorder[] = [];
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  calls: string[] = [];
  constructor(
    readonly stream: FakeStream,
    readonly options: MediaRecorderOptions,
    private readonly bytes: number,
  ) {
    FakeRecorder.made.push(this);
  }
  start() {
    this.state = 'recording';
    this.calls.push('start');
  }
  pause() {
    this.state = 'paused';
    this.calls.push('pause');
  }
  resume() {
    this.state = 'recording';
    this.calls.push('resume');
  }
  stop() {
    this.state = 'inactive';
    this.calls.push('stop');
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob([new Uint8Array(this.bytes)], { type: 'video/webm;codecs=vp8,opus' }) });
      this.onstop?.();
    });
  }
}

interface Setup {
  bytes?: number;
  tainted?: boolean;
  noCapture?: boolean;
  options?: VideoClipOptions;
}

function setUp({ bytes = 40_000, tainted = false, noCapture = false, options = {} }: Setup = {}) {
  let wall = 0;
  const context = {
    drawImage: vi.fn(),
    getImageData: vi.fn(() => {
      if (tainted) throw new DOMException('tainted', 'SecurityError');
      return {};
    }),
  };
  const canvas = { width: 0, height: 0, getContext: () => context, ...(!noCapture && { captureStream: () => new FakeStream() }) };
  const video = { currentTime: 0, videoWidth: 1280, videoHeight: 720, ownerDocument: { createElement: () => canvas } } as unknown as HTMLVideoElement & { currentTime: number };
  const recorder = new VideoClipRecorder(video, {
    createRecorder: (stream, o) => new FakeRecorder(stream as unknown as FakeStream, o, bytes) as unknown as MediaRecorder,
    isTypeSupported: (t) => t.startsWith('video/webm'),
    audioTrack: () => ({ kind: 'audio', readyState: 'live' }) as MediaStreamTrack,
    now: () => wall,
    ...options,
  });
  /** Play the video from `fromMs` to `toMs`, ticking every 250 ms of video and wall time. */
  const play = (fromMs: number, toMs: number) => {
    for (let at = fromMs; at <= toMs; at += 250) {
      video.currentTime = at / 1000;
      wall += 250;
      recorder.tick(at, true);
    }
  };
  return { recorder, video, canvas, context, play, setWall: (ms: number) => (wall = ms) };
}

beforeEach(() => {
  FakeRecorder.made = [];
});

describe('video clips (MINE-09)', () => {
  it('picks a WebM type the browser records', () => {
    expect(clipType((t) => t === 'video/webm')).toBe('video/webm');
    expect(clipType(() => false)).toBeUndefined();
    expect(
      clipType(() => {
        throw new Error('no');
      }),
    ).toBeUndefined();
  });

  it('records a line played from its start, with its sound, at most 480 pixels wide, and stops after it', async () => {
    const { recorder, video, canvas, play } = setUp();
    video.currentTime = 9.9;
    recorder.lineShown({ startMs: 10_000, endMs: 12_000 }, false);
    expect(canvas.width).toBe(480);
    expect(canvas.height).toBe(270);
    const rec = FakeRecorder.made[0]!;
    expect(rec.stream.tracks.map((t) => t.kind)).toEqual(['video', 'audio']);
    expect(rec.options.mimeType).toBe('video/webm;codecs=vp8,opus');
    play(9900, 13_000);
    expect(rec.calls).toEqual(['start', 'stop']);
    const clip = await recorder.take({ startMs: 10_000, endMs: 12_000 });
    expect(clip).toMatchObject({ mime: 'video/webm', bytes: 40_000, lineStartMs: 100 });
    expect(clip.data).toMatch(/^data:video\/webm;base64,/);
    expect(clip.durationMs).toBeGreaterThan(2000);
    expect(clip.missing).toBeUndefined();
  });

  it('pauses with the video and goes on when it plays', () => {
    const { recorder, video } = setUp();
    video.currentTime = 10;
    recorder.lineShown({ startMs: 10_000, endMs: 12_000 }, false);
    recorder.tick(10_500, false);
    recorder.tick(10_500, true);
    expect(FakeRecorder.made[0]!.calls).toEqual(['start', 'pause', 'resume']);
  });

  it('keeps a picture instead when the clip is over the size cap', async () => {
    const { recorder, video, play } = setUp({ bytes: 5000, options: { maxBytes: 4000 } });
    video.currentTime = 10;
    recorder.lineShown({ startMs: 10_000, endMs: 11_000 }, false);
    play(10_000, 12_000);
    expect(await recorder.take({ startMs: 10_000, endMs: 11_000 })).toEqual({ missing: 'tooLarge', bytes: 5000 });
  });

  it('records a long line for at most the longest clip', () => {
    const { recorder, video, play } = setUp({ options: { maxSeconds: 3 } });
    video.currentTime = 10;
    recorder.lineShown({ startMs: 10_000, endMs: 30_000 }, false);
    play(10_000, 13_500);
    expect(FakeRecorder.made[0]!.calls).toEqual(['start', 'stop']);
  });

  it('says the video is copy-protected, from another site, or that the browser cannot record', async () => {
    const range = { startMs: 0, endMs: 1000 };
    const drm = setUp();
    drm.recorder.lineShown(range, true);
    expect(await drm.recorder.take(range)).toEqual({ missing: 'protected' });

    const tainted = setUp({ tainted: true });
    tainted.recorder.lineShown(range, false);
    expect(await tainted.recorder.take(range)).toEqual({ missing: 'crossOrigin' });
    expect(tainted.recorder.unavailable).toBe('crossOrigin');

    const old = setUp({ noCapture: true });
    old.recorder.lineShown(range, false);
    expect(await old.recorder.take(range)).toEqual({ missing: 'unsupported' });

    const noWebm = setUp({ options: { isTypeSupported: () => false } });
    noWebm.recorder.lineShown(range, false);
    expect(await noWebm.recorder.take(range)).toEqual({ missing: 'unsupported' });
    expect(FakeRecorder.made).toHaveLength(0);
  });

  it('has no clip for a line not played from its start, or left by a jump', async () => {
    const { recorder, video, play } = setUp();
    // Jumped into the middle of the line.
    video.currentTime = 11;
    recorder.lineShown({ startMs: 10_000, endMs: 12_000 }, false);
    expect(await recorder.take({ startMs: 10_000, endMs: 12_000 }, 10)).toEqual({ missing: 'notHeard' });
    // Started, then the learner jumped back before it ended.
    video.currentTime = 20;
    recorder.lineShown({ startMs: 20_000, endMs: 23_000 }, false);
    play(20_000, 21_000);
    recorder.tick(5000, true);
    expect(await recorder.take({ startMs: 20_000, endMs: 23_000 }, 10)).toEqual({ missing: 'notHeard' });
  });

  it('never runs more than two recordings at once', () => {
    const { recorder, video } = setUp();
    video.currentTime = 1;
    recorder.lineShown({ startMs: 1000, endMs: 9000 }, false);
    recorder.lineShown({ startMs: 1100, endMs: 9000 }, false);
    recorder.lineShown({ startMs: 1200, endMs: 9000 }, false);
    expect(FakeRecorder.made.map((r) => r.state)).toEqual(['inactive', 'recording', 'recording']);
    recorder.dispose();
    expect(FakeRecorder.made.every((r) => r.state === 'inactive')).toBe(true);
  });
});
