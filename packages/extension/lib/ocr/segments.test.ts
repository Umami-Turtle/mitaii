import { describe, expect, it } from 'vitest';
import { textMask } from './change.ts';
import { ChangeTracker, type BandEvent } from './segments.ts';
import { background, drawText } from './synthetic.ts';
import type { RgbaImage } from './types.ts';

const W = 480;
const H = 100;
const FPS = 30;

/** A frame at `t` with `text` drawn (or nothing), on a slowly moving noisy background; `fade` 0–1 dims the letters. */
function frame(t: number, text: string, fade = 1): RgbaImage {
  const img = background(W, H, t, Math.round(t * FPS));
  if (text) drawText(img, text, 150, 40, 24, [Math.round(110 + 145 * fade), Math.round(100 + 155 * fade), Math.round(90 + 165 * fade)]);
  return img;
}

/** Runs the tracker over `seconds` of video whose text at t is `script(t)`. */
function run(script: (t: number) => string | [string, number], seconds: number, tracker = new ChangeTracker()): BandEvent[] {
  const events: BandEvent[] = [];
  for (let i = 0; i < seconds * FPS; i++) {
    const t = i / FPS;
    const s = script(t);
    const [text, fade] = Array.isArray(s) ? s : [s, 1];
    const e = tracker.push(t, textMask(frame(t, text, fade)));
    if (e) events.push(e);
  }
  return events;
}

const at = (e: BandEvent) => [e.kind, Math.round(e.start * FPS), Math.round(e.time * FPS)];

describe('change detection at frame rate', () => {
  it('starts each line at the frame it appeared and reads it a frame later', () => {
    const events = run((t) => (t >= 0.5 && t < 1.5 ? '你今天怎么来得这么早' : t >= 1.5 && t < 2.2 ? '别担心一切都会好起来' : ''), 3);
    expect(events.map(at)).toEqual([
      ['clear', 0, 1],
      ['text', 15, 16],
      ['text', 45, 46],
      ['clear', 66, 67],
    ]);
  });

  it('waits for a fade to finish before reading, and dates the line from its first visible frame', () => {
    // Fades in over 6 frames from 1.0 s, out over 6 frames from 2.0 s.
    const events = run((t) => {
      const f = Math.round(t * FPS);
      if (f >= 30 && f < 36) return ['他做事总是马马虎虎', (f - 29) / 7];
      if (f >= 36 && f < 60) return '他做事总是马马虎虎';
      if (f >= 60 && f < 66) return ['他做事总是马马虎虎', (66 - f) / 7];
      return '';
    }, 3);
    const text = events.filter((e) => e.kind === 'text');
    expect(text).toHaveLength(1);
    // The first frame with enough of the letters, not the dim start…
    expect(Math.round(text[0]!.start * FPS)).toBeGreaterThanOrEqual(30);
    expect(Math.round(text[0]!.start * FPS)).toBeLessThanOrEqual(33);
    // …and read only once the letters stopped changing: drawn at least 70 % bright (the mask is
    // the same from there on), never in the faint first frames.
    expect(Math.round(text[0]!.time * FPS)).toBeGreaterThanOrEqual(34);
    const clear = events.filter((e) => e.kind === 'clear').pop()!;
    expect(Math.round(clear.start * FPS)).toBeGreaterThanOrEqual(60);
    expect(Math.round(clear.start * FPS)).toBeLessThanOrEqual(64);
  });

  it('ignores a one-frame flash', () => {
    const events = run((t) => (Math.round(t * FPS) === 40 ? '' : '我今天不想去上班'), 2);
    expect(events.map((e) => e.kind)).toEqual(['text']);
  });

  it('notices a line that grows by a few words', () => {
    const events = run((t) => (t < 1 ? '我们明天' : '我们明天一起去'), 2);
    expect(events.filter((e) => e.kind === 'text').map((e) => Math.round(e.start * FPS))).toEqual([0, 30]);
  });

  it('reads a busy picture that never settles after a moment', () => {
    // The text changes every frame (a scrolling caption): read anyway, `maxSettle` after it began.
    const tracker = new ChangeTracker({ maxSettle: 0.2 });
    const events = run((t) => '一二三四五六七八九十'.slice(0, 2 + (Math.round(t * FPS) % 8)), 1, tracker);
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]!.time - events[0]!.start).toBeLessThanOrEqual(0.2 + 1e-9);
  });

  it('starts afresh after a reset', () => {
    const tracker = new ChangeTracker();
    run(() => '你好世界', 0.5, tracker);
    tracker.reset();
    expect(tracker.current).toBeUndefined();
    expect(run(() => '你好世界', 0.2, tracker).map((e) => e.kind)).toEqual(['text']);
  });
  it('dates text appearing on an empty band to the earlier of the two frames its mask was made from', () => {
    const tracker = new ChangeTracker();
    const blank = textMask(frame(0, ''));
    const line = textMask(frame(1, '你今天怎么来得这么早'));
    tracker.push(0.967, blank);
    tracker.push(1.0, blank);
    // The line showed at 1.0; the mask of what 1.0 and 1.033 share is the first to hold it.
    tracker.push(1.033, line, 1.0);
    const event = tracker.push(1.067, line, 1.033);
    expect(event?.kind).toBe('text');
    expect(event?.start).toBe(1.0);
  });
});
