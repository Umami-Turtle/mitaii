import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioTap } from '../lib/capture/audio-tap.ts';
import { Timeline } from '../lib/capture/timeline.ts';

class FakeTrack {
  readyState = 'live';
  constructor(readonly id: string) {}
}

class FakeStream extends EventTarget {
  tracks: FakeTrack[] = [];
  getAudioTracks() {
    return this.tracks;
  }
}

class FakeContext {
  state: AudioContextState = 'running';
  sampleRate = 1000;
  destination = { name: 'speakers' };
  processor: { onaudioprocess: ((e: unknown) => void) | null; connect: () => void } | undefined;
  sources: { stream?: { tracks: FakeTrack[] }; element?: unknown; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
  createScriptProcessor() {
    this.processor = { onaudioprocess: null, connect: () => {} };
    return this.processor;
  }
  createGain() {
    return { gain: { value: 1 }, connect: () => {} };
  }
  createMediaStreamSource(stream: { tracks: FakeTrack[] }) {
    const source = { stream, connect: vi.fn(), disconnect: vi.fn() };
    this.sources.push(source);
    return source;
  }
  createMediaElementSource(element: unknown) {
    const source = { element, connect: vi.fn(), disconnect: vi.fn() };
    this.sources.push(source);
    return source;
  }
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  /** Delivers one block of samples to the tap. */
  play(samples: Float32Array) {
    this.processor!.onaudioprocess!({ inputBuffer: { numberOfChannels: 1, getChannelData: () => samples } });
  }
}

function fakeVideo(stream: FakeStream | (() => never)) {
  return {
    paused: false,
    seeking: false,
    readyState: 4,
    currentTime: 0,
    playbackRate: 1,
    captureStream: typeof stream === 'function' ? stream : () => stream,
  } as unknown as HTMLVideoElement & { paused: boolean; currentTime: number };
}

beforeEach(() => {
  (globalThis as { MediaStream?: unknown }).MediaStream = class {
    constructor(readonly tracks: FakeTrack[]) {}
  };
});
afterEach(() => {
  delete (globalThis as { MediaStream?: unknown }).MediaStream;
});

describe('audio tap', () => {
  it('copies the sound while the video plays, without touching the speakers', async () => {
    const stream = new FakeStream();
    stream.tracks = [new FakeTrack('a')];
    const context = new FakeContext();
    const video = fakeVideo(stream);
    let wall = 10_000;
    const tap = new AudioTap(video, new Timeline(), { createContext: () => context as unknown as AudioContext, now: () => wall });
    await tap.start();
    expect(tap.state).toBe('running');
    expect(context.sources[0]!.connect).toHaveBeenCalledTimes(1);
    expect(context.sources[0]!.connect.mock.calls[0]![0]).toBe(context.processor); // not context.destination
    video.currentTime = 1;
    context.play(new Float32Array(100).fill(0.3));
    wall += 100;
    video.paused = true;
    context.play(new Float32Array(100).fill(0.9)); // paused: not kept
    expect(tap.ring!.read(9_900, 10_100).samples[50]).toBeCloseTo(0.3);
    expect(tap.ring!.latest).toBe(10_000);
    tap.dispose();
    expect(context.close).toHaveBeenCalled();
  });

  it('waits for a sound track and follows track changes (an ad, the next episode)', async () => {
    const stream = new FakeStream();
    const context = new FakeContext();
    const tap = new AudioTap(fakeVideo(stream), new Timeline(), { createContext: () => context as unknown as AudioContext });
    await tap.start();
    expect(tap.state).toBe('waiting');
    stream.tracks = [new FakeTrack('a')];
    stream.dispatchEvent(new Event('addtrack'));
    expect(tap.state).toBe('running');
    stream.tracks = [new FakeTrack('a'), new FakeTrack('b')];
    stream.dispatchEvent(new Event('addtrack'));
    expect(context.sources[0]!.disconnect).toHaveBeenCalled();
    expect(context.sources[1]!.stream!.tracks[0]!.id).toBe('b');
  });

  it('stays suspended until the page has been interacted with', async () => {
    const stream = new FakeStream();
    stream.tracks = [new FakeTrack('a')];
    const context = new FakeContext();
    context.state = 'suspended';
    const tap = new AudioTap(fakeVideo(stream), new Timeline(), { createContext: () => context as unknown as AudioContext });
    await tap.start();
    expect(tap.state).toBe('suspended');
    expect(context.sources).toHaveLength(0);
    context.resume.mockImplementation(async () => {
      context.state = 'running';
    });
    await tap.start();
    expect(tap.state).toBe('running');
  });

  it('says why a video cannot be tapped', async () => {
    const crossOrigin = new AudioTap(
      fakeVideo(() => {
        throw new DOMException('Cannot capture from element with cross-origin data', 'SecurityError');
      }),
      new Timeline(),
      { createContext: () => new FakeContext() as unknown as AudioContext },
    );
    await crossOrigin.start();
    expect([crossOrigin.state, crossOrigin.problem]).toEqual(['unavailable', 'crossOrigin']);

    const protectedVideo = Object.assign(fakeVideo(new FakeStream()), { mediaKeys: {} });
    const drm = new AudioTap(protectedVideo, new Timeline(), { createContext: () => new FakeContext() as unknown as AudioContext });
    await drm.start();
    expect(drm.problem).toBe('protected');
  });

  it('notices when only silence arrives (cross-origin media in Firefox)', async () => {
    const stream = new FakeStream();
    stream.tracks = [new FakeTrack('a')];
    const context = new FakeContext();
    let wall = 0;
    const tap = new AudioTap(fakeVideo(stream), new Timeline(), { createContext: () => context as unknown as AudioContext, now: () => wall });
    await tap.start();
    for (; wall < 4000; wall += 100) context.play(new Float32Array(100));
    expect(tap.silent).toBe(true);
    context.play(new Float32Array(100).fill(0.2));
    expect(tap.silent).toBe(false);
  });

  it('can route the element itself, keeping it audible', async () => {
    const context = new FakeContext();
    const video = fakeVideo(new FakeStream());
    const tap = new AudioTap(video, new Timeline(), { mode: 'element', createContext: () => context as unknown as AudioContext });
    await tap.start();
    expect(tap.state).toBe('running');
    const targets = context.sources[0]!.connect.mock.calls.map((c) => c[0]);
    expect(targets).toContain(context.destination);
    expect(targets).toContain(context.processor);
    tap.dispose();
    expect(context.close).not.toHaveBeenCalled(); // closing would silence the video
  });
});
