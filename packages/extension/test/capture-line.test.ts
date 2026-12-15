// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioTap } from '../lib/capture/audio-tap.ts';
import type { FrameSource } from '../lib/capture/frames.ts';
import { LineCapture } from '../lib/capture/line-capture.ts';
import type { CaptureMessage } from '../lib/capture/messages.ts';
import { SampleRing } from '../lib/capture/ring.ts';
import type { SettingsStore } from '../lib/capture/settings.ts';
import { CAPTURE_TEXT } from '../lib/capture/strings.ts';

const RATE = 8000;

/** A video that plays in 100 ms steps, with its sound going into a ring like the real tap's. */
function setup(options: { black?: boolean; unreadable?: boolean; protectedVideo?: boolean; poster?: string; send?: (m: CaptureMessage) => unknown } = {}) {
  const video = document.createElement('video');
  // The video's clock runs with the (fake) wall clock while playing.
  const clock = { media: 0, wall: Date.now(), paused: true };
  const mediaNow = () => (clock.paused ? clock.media : clock.media + (Date.now() - clock.wall) * state.playbackRate);
  const state = {
    get currentTime() {
      return mediaNow() / 1000;
    },
    set currentTime(seconds: number) {
      Object.assign(clock, { media: seconds * 1000, wall: Date.now() });
    },
    get paused() {
      return clock.paused;
    },
    set paused(value: boolean) {
      Object.assign(clock, { media: mediaNow(), wall: Date.now(), paused: value });
    },
    readyState: 4,
    seeking: false,
    playbackRate: 1,
  };
  for (const key of ['currentTime', 'paused', 'readyState', 'seeking', 'playbackRate'] as const) {
    Object.defineProperty(video, key, { get: () => state[key], set: (v) => ((state as Record<string, unknown>)[key] = v), configurable: true });
  }
  video.play = vi.fn(async () => {
    state.paused = false;
  });
  video.pause = vi.fn(() => {
    state.paused = true;
  });
  if (options.protectedVideo) Object.defineProperty(video, 'mediaKeys', { value: {} });
  if (options.poster) video.setAttribute('poster', options.poster);
  const ring = new SampleRing(RATE, 60);
  const tap = { state: 'running', ring, start: vi.fn(async () => {}), dispose: vi.fn() } as unknown as AudioTap;
  const frameSource: FrameSource<{ atMs: number }> = {
    thumbnail: () => new Uint8Array(576).fill(50),
    snapshot: () => ({ atMs: state.currentTime * 1000 }),
    isBlack: () => Boolean(options.black),
    encode: (s) => (options.unreadable ? undefined : `data:image/jpeg;base64,${Math.round(s.atMs)}`),
  };
  const saved: Record<string, unknown> = {};
  const settingsStore: SettingsStore = { get: async (k) => ({ [k]: saved[k] }), set: async (items) => void Object.assign(saved, items) };
  const sent: CaptureMessage[] = [];
  const send = vi.fn(async (message: CaptureMessage) => {
    sent.push(message);
    if (options.send) return options.send(message);
    if (message.type === 'capture:speech') return [];
    if (message.type === 'capture:saveAudio') return true;
    return null;
  });
  const encode = vi.fn(async (samples: Float32Array) => ({ data: `data:audio/ogg;base64,${samples.length}`, mime: 'audio/ogg' }));
  const capture = new LineCapture(video, { send: send as never, settingsStore, frameSource: frameSource as FrameSource, encode, tap, now: () => Date.now() });

  /** Advances wall time by `ms` in 100 ms steps; a playing video moves on and its sound is buffered. */
  const run = async (ms: number) => {
    for (let t = 0; t < ms; t += 100) {
      const playing = !state.paused;
      await vi.advanceTimersByTimeAsync(100);
      if (playing && !state.paused) ring.push(new Float32Array(RATE / 10).fill(0.1), Date.now());
    }
  };
  return { video, state, capture, run, sent, send, encode, saved };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => vi.useRealTimers());

describe('capturing a line', () => {
  it('saves the mid-line frame and the line’s sound from the rolling buffer, with no replay', async () => {
    const { state, capture, run, sent, encode } = setup({
      send: (m) => (m.type === 'capture:speech' ? [{ startMs: 750, endMs: 1650 }] : m.type === 'capture:saveAudio' ? true : null),
    });
    await vi.advanceTimersByTimeAsync(0);
    state.paused = false;
    await run(2000);
    capture.lineShown({ startMs: 2000, endMs: 3000 });
    await run(600); // mined at 2.6 s, during the line
    const result = await capture.captureLine({ startMs: 2000, endMs: 3000 });
    expect(result.frameSource).toBe('video');
    expect(Number(result.frame!.split(',')[1])).toBeGreaterThanOrEqual(2400);
    expect(Number(result.frame!.split(',')[1])).toBeLessThanOrEqual(2600);
    let outcome: Awaited<typeof result.audio> | undefined;
    void result.audio.then((o) => (outcome = o));
    await run(500);
    expect(outcome).toBeUndefined(); // the line's tail has not been heard yet
    await run(1000);
    expect(outcome?.clip).toBeDefined();
    const clip = outcome!.clip!;
    expect(clip.speech).toBe(true);
    // Recording runs from 1.3 s (700 ms lead-in); speech 2.05..2.95 s → clip 1.9..3.2 s.
    expect(clip.clipEndMs - clip.clipStartMs).toBe(1300);
    expect(clip.lineEndMs - clip.lineStartMs).toBe(1000);
    expect(encode).toHaveBeenCalledTimes(1);
    expect(sent.some((m) => m.type === 'capture:speech')).toBe(true);
    expect(await capture.saveAudio(Promise.resolve(outcome!), 'card', 'scene')).toBeUndefined();
    expect(sent[sent.length - 1]).toMatchObject({ type: 'capture:saveAudio', cardId: 'card', sceneId: 'scene' });
    expect(state.currentTime).toBeGreaterThan(3.5); // never seeked back
    capture.dispose();
  });

  it('joins the line’s sound around a pause to look a word up', async () => {
    const { state, capture, run, encode } = setup();
    await vi.advanceTimersByTimeAsync(0);
    state.paused = false;
    await run(2500);
    state.paused = true; // hover pause mid-line
    const result = await capture.captureLine({ startMs: 2000, endMs: 3000 });
    await run(30_000);
    state.paused = false;
    await run(1500);
    const outcome = await result.audio;
    expect(outcome.clip).toBeDefined();
    // 1.3..3.7 s of media, the 30 s pause left out.
    expect(encode.mock.calls[0]![0].length).toBeLessThan(RATE * 2.5);
    capture.dispose();
  });

  it('keeps the black frame of an unprotected video: the scene is dark, nothing to explain', async () => {
    const { state, capture, run, sent } = setup({ black: true, poster: 'https://img.example/p.jpg', send: (m) => (m.type === 'capture:image' ? 'data:image/jpeg;base64,POSTER' : null) });
    await vi.advanceTimersByTimeAsync(0);
    state.paused = false;
    capture.lineShown({ startMs: 0, endMs: 1000 });
    await run(1000);
    const line = await capture.captureLine({ startMs: 0, endMs: 1000 });
    expect(line.frameSource).toBe('video');
    expect(line.frame).toMatch(/^data:image\/jpeg;base64,\d+$/);
    expect(line.notes).toEqual([]);
    expect(sent.filter((m) => m.type === 'capture:image')).toHaveLength(0);
    capture.dispose();
  });

  it('uses the poster for black frames of a protected video and explains it once', async () => {
    const { state, capture, run, sent, saved } = setup({ black: true, protectedVideo: true, poster: 'https://img.example/p.jpg', send: (m) => (m.type === 'capture:image' ? 'data:image/jpeg;base64,POSTER' : m.type === 'capture:tabStatus' ? { supported: false, running: false } : null) });
    await vi.advanceTimersByTimeAsync(0);
    state.paused = false;
    capture.lineShown({ startMs: 0, endMs: 1000 });
    await run(1000);
    const first = await capture.captureLine({ startMs: 0, endMs: 1000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(first.frame).toBe('data:image/jpeg;base64,POSTER');
    expect(first.frameSource).toBe('poster');
    expect(first.notes).toEqual([CAPTURE_TEXT.blackFrame]);
    expect(saved.capture).toMatchObject({ explainedBlackFrames: true });
    const second = await capture.captureLine({ startMs: 0, endMs: 1000 });
    expect(second.notes).toEqual([]);
    expect(sent.filter((m) => m.type === 'capture:image')).toHaveLength(1); // fetched once
    capture.dispose();
  });

  it('uses the poster when a video from another site cannot be read, and explains it once', async () => {
    const { state, capture, run, sent, saved } = setup({ unreadable: true, poster: 'https://img.example/p.jpg', send: (m) => (m.type === 'capture:image' ? 'data:image/jpeg;base64,POSTER' : null) });
    await vi.advanceTimersByTimeAsync(0);
    state.paused = false;
    capture.lineShown({ startMs: 0, endMs: 1000 });
    await run(1000);
    const first = await capture.captureLine({ startMs: 0, endMs: 1000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(first.frame).toBe('data:image/jpeg;base64,POSTER');
    expect(first.frameSource).toBe('poster');
    expect(first.notes).toEqual([CAPTURE_TEXT.crossSiteFrame]);
    expect(saved.capture).toMatchObject({ explainedCrossSiteFrames: true });
    expect((saved.capture as { explainedBlackFrames?: boolean }).explainedBlackFrames).toBeFalsy();
    expect((await capture.captureLine({ startMs: 0, endMs: 1000 })).notes).toEqual([]);
    expect(sent.filter((m) => m.type === 'capture:image')).toHaveLength(1);
    capture.dispose();

    // Without a poster the card has no picture, and the note says so.
    const bare = setup({ unreadable: true });
    await vi.advanceTimersByTimeAsync(0);
    bare.state.paused = false;
    bare.capture.lineShown({ startMs: 0, endMs: 1000 });
    await bare.run(1000);
    const none = await bare.capture.captureLine({ startMs: 0, endMs: 1000 });
    expect(none.frame).toBeUndefined();
    expect(none.notes).toEqual([CAPTURE_TEXT.crossSiteNoFrame]);
    bare.capture.dispose();
  });

  it('records protected videos through the tab’s sound, or says it cannot', async () => {
    const firefox = setup({ protectedVideo: true, send: (m) => (m.type === 'capture:tabStatus' ? { supported: false, running: false } : null) });
    await vi.advanceTimersByTimeAsync(0);
    expect(await (await firefox.capture.captureLine({ startMs: 0, endMs: 1000 })).audio).toEqual({ note: CAPTURE_TEXT.protectedFirefox, missing: 'protectedFirefox' });
    expect(CAPTURE_TEXT.protectedFirefox).toMatch(/Firefox cannot record the sound of protected videos/);
    expect(CAPTURE_TEXT.protectedNeedsTab).toMatch(/toolbar.*Record this tab’s sound for cards/);
    firefox.capture.dispose();

    const notStarted = setup({ protectedVideo: true, send: (m) => (m.type === 'capture:tabStatus' ? { supported: true, running: false } : null) });
    await vi.advanceTimersByTimeAsync(0);
    const missing = await (await notStarted.capture.captureLine({ startMs: 0, endMs: 1000 })).audio;
    expect(missing).toMatchObject({ note: CAPTURE_TEXT.protectedNeedsTab, missing: 'protectedNeedsTab' });
    // The card keeps the reason, for the review inbox.
    expect(await notStarted.capture.saveAudio(Promise.resolve(missing), 'card', 'scene')).toBe(CAPTURE_TEXT.protectedNeedsTab);
    expect(notStarted.sent.at(-1)).toEqual({ type: 'capture:audioMissing', cardId: 'card', sceneId: 'scene', reason: 'protectedNeedsTab' });
    // Playing, the protected video is reported once, so the toolbar button can offer recording.
    notStarted.state.paused = false;
    await notStarted.run(1000);
    expect(notStarted.sent.filter((m) => m.type === 'capture:protectedSeen')).toHaveLength(1);
    notStarted.capture.dispose();

    const tabClip = { data: 'data:audio/ogg;base64,', origin: 'tab' };
    const chromium = setup({ protectedVideo: true, send: (m) => (m.type === 'capture:tabStatus' ? { supported: true, running: true } : m.type === 'capture:tabClip' ? tabClip : null) });
    await vi.advanceTimersByTimeAsync(0);
    chromium.state.paused = false;
    await chromium.run(1500);
    const result = await chromium.capture.captureLine({ startMs: 1000, endMs: 1400 });
    void result.audio;
    await chromium.run(1200);
    expect((await result.audio).clip).toBe(tabClip);
    const request = chromium.sent.find((m) => m.type === 'capture:tabClip') as Extract<CaptureMessage, { type: 'capture:tabClip' }>;
    expect(request.pieces.length).toBeGreaterThan(0);
    expect(request.pieces[0]!.mediaFrom).toBeCloseTo(300, -1);
    chromium.capture.dispose();
  });

  it('gives up on a line that was never heard, unless asked to replay it', async () => {
    const plain = setup();
    await vi.advanceTimersByTimeAsync(0);
    plain.state.currentTime = 60; // the line at 10 s played before recording started
    plain.state.paused = false;
    const result = await plain.capture.captureLine({ startMs: 10_000, endMs: 11_000 });
    await plain.run(500);
    expect((await result.audio).note).toBe(CAPTURE_TEXT.noAudioYet);
    plain.capture.dispose();

    const replay = setup();
    await vi.advanceTimersByTimeAsync(0);
    replay.state.currentTime = 60;
    const replayed = await replay.capture.captureLine({ startMs: 10_000, endMs: 11_000 }, { replay: true });
    await replay.run(100);
    expect(replay.state.currentTime).toBeLessThan(10); // jumped back to the line's lead-in
    expect(replay.state.paused).toBe(false);
    await replay.run(2600);
    await replay.run(1200); // the last block of sound arrives after the line
    expect((await replayed.audio).clip).toBeDefined();
    expect(replay.state.currentTime).toBe(60); // back where the learner was
    expect(replay.state.paused).toBe(true); // and paused again, as before
    replay.capture.dispose();
  });

  it('replays a line jumped into partway once the video is paused on it, and leaves a playing one alone', async () => {
    const jumped = setup();
    await vi.advanceTimersByTimeAsync(0);
    jumped.state.currentTime = 10.5; // seeked into the middle of the 10–11 s line, then paused by the hover
    jumped.state.paused = true;
    const result = await jumped.capture.captureLine({ startMs: 10_000, endMs: 11_000 }, { replay: true });
    await jumped.run(100);
    expect(jumped.state.currentTime).toBeLessThan(10); // back to the lead-in
    await jumped.run(2600);
    await jumped.run(1200);
    expect((await result.audio).clip).toBeDefined();
    expect(jumped.state.currentTime).toBe(10.5);
    expect(jumped.state.paused).toBe(true);
    jumped.capture.dispose();

    // Heard from the start and paused mid-line by the hover: no replay, the clip finishes on resume.
    const heard = setup();
    await vi.advanceTimersByTimeAsync(0);
    heard.state.currentTime = 9;
    heard.state.paused = false;
    await heard.run(1500);
    heard.state.paused = true;
    const at = heard.state.currentTime;
    await heard.capture.captureLine({ startMs: 10_000, endMs: 11_000 }, { replay: true });
    await heard.run(300);
    expect(heard.state.currentTime).toBe(at);
    heard.capture.dispose();

    const playing = setup();
    await vi.advanceTimersByTimeAsync(0);
    playing.state.currentTime = 10.5;
    playing.state.paused = false;
    await playing.capture.captureLine({ startMs: 10_000, endMs: 11_000 }, { replay: true });
    await playing.run(100);
    expect(playing.state.currentTime).toBeGreaterThan(10.5); // never seeked back while playing
    playing.capture.dispose();
  });

  it('asks for a replay of a line jumped into, and finishes the clip when the learner replays it', async () => {
    const { state, capture, run } = setup();
    await vi.advanceTimersByTimeAsync(0);
    state.currentTime = 10.5; // jumped into the 10–11 s line, paused by the hover
    state.paused = true;
    const result = await capture.captureLine({ startMs: 10_000, endMs: 11_000 });
    expect(result.needsReplay).toBe(true);
    await run(300);
    expect(state.currentTime).toBe(10.5); // nothing moved on its own
    // The learner presses the replay key: the line plays from its start.
    state.currentTime = 10;
    state.paused = false;
    await run(2600);
    await run(1200);
    expect((await result.audio).clip).toBeDefined();
    capture.dispose();
  });

  it('does nothing with sound when recording is turned off', async () => {
    const { capture, saved } = setup();
    saved.capture = { audio: false };
    const off = new LineCapture(document.createElement('video'), {
      settingsStore: { get: async (k) => ({ [k]: saved[k] }), set: async () => {} },
      frameSource: { thumbnail: () => undefined, snapshot: () => undefined, isBlack: () => false, encode: () => undefined },
      send: vi.fn() as never,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(await (await off.captureLine({ startMs: 0, endMs: 1000 })).audio).toEqual({});
    expect(off.audioState.state).toBe('off');
    off.dispose();
    capture.dispose();
  });
});
