// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { chooseCandidate, FramePicker, frameDifference, type FrameSource } from '../lib/capture/frames.ts';
import { posterUrl } from '../lib/capture/poster.ts';

/** A video whose "picture" is a shot number that changes at given media times. */
function fakeVideo(cuts: number[], options: { black?: boolean; unreadable?: boolean; protected?: boolean } = {}) {
  // A protected video (Encrypted Media Extensions) has media keys.
  const video = { currentTime: 0, paused: false, mediaKeys: options.protected ? {} : null } as unknown as HTMLVideoElement & { currentTime: number; paused: boolean };
  const shotAt = (ms: number) => cuts.filter((c) => ms >= c).length;
  const snapshots: { atMs: number; shot: number }[] = [];
  const released: unknown[] = [];
  const source: FrameSource<{ atMs: number; shot: number }> = {
    thumbnail: () => new Uint8Array(576).fill((shotAt(video.currentTime * 1000) * 90) % 256),
    snapshot: () => {
      const s = { atMs: video.currentTime * 1000, shot: shotAt(video.currentTime * 1000) };
      snapshots.push(s);
      return s;
    },
    isBlack: () => Boolean(options.black),
    // A tainted canvas (a video from another site without CORS) cannot be encoded.
    encode: (s) => (options.unreadable ? undefined : `frame@${Math.round(s.atMs)}#${s.shot}`),
    release: (s) => released.push(s),
  };
  const play = (picker: FramePicker<{ atMs: number; shot: number }>, fromMs: number, toMs: number, stepMs = 40) => {
    for (let t = fromMs; t <= toMs; t += stepMs) {
      video.currentTime = t / 1000;
      picker.tick(t);
    }
  };
  return { video, source, snapshots, released, play };
}

describe('mid-line frames', () => {
  it('measures how different two thumbnails are', () => {
    expect(frameDifference(new Uint8Array([10, 10]), new Uint8Array([10, 10]))).toBe(0);
    expect(frameDifference(new Uint8Array([0, 0]), new Uint8Array([255, 255]))).toBe(1);
    expect(frameDifference(new Uint8Array(2), new Uint8Array(3))).toBe(1);
  });

  it('chooses the copy nearest mid-line that is not at a cut', () => {
    expect(chooseCandidate([1000, 1500, 2000], [], 1500)).toBe(1);
    expect(chooseCandidate([1000, 1500, 1900], [1450], 1500)).toBe(2);
    expect(chooseCandidate([1000, 1500], [1000, 1500], 1500)).toBe(1); // all near cuts: still the middle
    expect(chooseCandidate([], [], 1500)).toBe(-1);
  });

  it('takes the frame from the middle of the line, not from when the key is pressed', () => {
    const { video, source, play } = fakeVideo([]);
    const picker = new FramePicker(video, source);
    picker.lineShown({ startMs: 10_000, endMs: 14_000 });
    play(picker, 9_900, 14_500);
    video.currentTime = 14.5; // mined just after the line
    const picked = picker.pick({ startMs: 10_000, endMs: 14_000 });
    expect(picked.black).toBe(false);
    expect(Math.abs(picked.atMs! - 12_000)).toBeLessThan(150);
  });

  it('avoids a scene cut at mid-line', () => {
    const { video, source, play } = fakeVideo([12_000]);
    const picker = new FramePicker(video, source);
    picker.lineShown({ startMs: 10_000, endMs: 14_000 });
    play(picker, 9_900, 14_000);
    expect(picker.sceneCuts.length).toBe(1);
    expect(Math.abs(picker.sceneCuts[0]! - 12_000)).toBeLessThan(150);
    const picked = picker.pick({ startMs: 10_000, endMs: 14_000 });
    expect(Math.abs(picked.atMs! - 12_000)).toBeGreaterThanOrEqual(250);
  });

  it('uses the frame showing now when the line was not watched, e.g. paused on it', () => {
    const { video, source } = fakeVideo([]);
    const picker = new FramePicker(video, source);
    video.currentTime = 3.2;
    video.paused = true;
    expect(picker.pick({ startMs: 3000, endMs: 4000 }).frame).toBe('frame@3200#0');
  });

  it('reports black frames of a protected video so the poster can be used', () => {
    const { video, source, play } = fakeVideo([], { black: true, protected: true });
    const picker = new FramePicker(video, source);
    picker.lineShown({ startMs: 0, endMs: 2000 });
    play(picker, 0, 2000);
    expect(picker.pick({ startMs: 0, endMs: 2000 })).toEqual({ black: true });
  });

  it('keeps a black frame of an unprotected video: the scene is dark', () => {
    // W29, Bilibili: burned-in text over a black screen, on a video without media keys.
    const { video, source, play } = fakeVideo([], { black: true });
    const picker = new FramePicker(video, source);
    picker.lineShown({ startMs: 0, endMs: 2000 });
    play(picker, 0, 2000);
    const picked = picker.pick({ startMs: 0, endMs: 2000 });
    expect(picked.black).toBe(false);
    expect(picked.frame).toMatch(/^frame@\d+#0$/);
  });

  it('reports frames it cannot read (a video from another site) so the poster can be used', () => {
    const { video, source, play } = fakeVideo([], { unreadable: true });
    const picker = new FramePicker(video, source);
    picker.lineShown({ startMs: 0, endMs: 2000 });
    play(picker, 0, 2000);
    expect(picker.pick({ startMs: 0, endMs: 2000 })).toEqual({ black: false, unreadable: true });
  });

  it('keeps copies for the last three lines only and releases the rest', () => {
    const { video, source, play, released } = fakeVideo([]);
    const picker = new FramePicker(video, source);
    for (let i = 0; i < 5; i++) {
      picker.lineShown({ startMs: i * 3000, endMs: i * 3000 + 2000 });
      play(picker, i * 3000, i * 3000 + 2000);
    }
    expect(released.length).toBe(6); // two lines × three copies
    picker.dispose();
    expect(released.length).toBe(15);
  });

  it('stops looking when the video cannot be read (cross-origin)', () => {
    const { video, source } = fakeVideo([]);
    let calls = 0;
    const picker = new FramePicker(video, { ...source, thumbnail: () => (calls++, undefined) });
    picker.lineShown({ startMs: 0, endMs: 2000 });
    picker.tick(500);
    picker.tick(700);
    expect(calls).toBe(1);
  });
});

describe('poster fallback', () => {
  it('prefers the video poster, then the page preview image', () => {
    document.head.innerHTML = '<meta property="og:image" content="/img/show.jpg">';
    const video = document.createElement('video');
    expect(posterUrl(video)).toBe(new URL('/img/show.jpg', document.baseURI).href);
    video.setAttribute('poster', 'https://cdn.example/poster.jpg');
    expect(posterUrl(video)).toBe('https://cdn.example/poster.jpg');
    document.head.innerHTML = '';
    expect(posterUrl(document.createElement('video'))).toBeUndefined();
  });
});

describe('clip playback', async () => {
  const { playClip } = await import('../lib/capture/player.ts');
  it('plays only the chosen part of the recording', async () => {
    vi.useFakeTimers();
    const audio = document.createElement('audio');
    let time = 0;
    Object.defineProperty(audio, 'readyState', { value: 4 });
    Object.defineProperty(audio, 'currentTime', { get: () => time, set: (v) => (time = v) });
    audio.play = vi.fn(async () => void audio.dispatchEvent(new Event('playing')));
    audio.pause = vi.fn();
    const clip = { data: 'data:audio/ogg;base64,AA==', clipStartMs: 1000, clipEndMs: 2500 } as Parameters<typeof playClip>[0];
    const playback = playClip(clip, {}, audio);
    expect(time).toBe(1);
    await vi.advanceTimersByTimeAsync(1499);
    expect(audio.pause).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(audio.pause).toHaveBeenCalled();
    await playback.done;
    vi.useRealTimers();
  });
});
