/** W63 (SUB-23, ACQ-09): signs and songs, several lines at once, and times inside a line. */
import type { Cue } from '@mitaii/engine/view';
import { describe, expect, it } from 'vitest';
import { anchor, LineTimes, matchingCue, pictureBox, settle, splitAside } from '../lib/overlay/aside.ts';
import { currentWord, spokenSpan, wordSpans } from '../lib/overlay/spoken.ts';

const cue = (startMs: number, endMs: number, text: string, more: Partial<Cue> = {}): Cue => ({ startMs, endMs, text, ...more });

describe('signs and songs', () => {
  it('are taken out of the spoken lines', () => {
    const cues = [cue(0, 1000, 'Hallo'), cue(500, 2000, 'Bahnhof', { role: 'sign' }), cue(0, 9000, 'La la', { role: 'song' })];
    const { lines, aside } = splitAside(cues);
    expect(lines.map((c) => c.text)).toEqual(['Hallo']);
    expect(aside.map((c) => c.text)).toEqual(['Bahnhof', 'La la']);
  });

  it('are the lines of a file with nothing else, and an ordinary track is not copied', () => {
    const songs = [cue(0, 1000, 'La', { role: 'song' })];
    expect(splitAside(songs)).toEqual({ lines: songs, aside: [] });
    const plain = [cue(0, 1000, 'Hallo')];
    expect(splitAside(plain).lines).toBe(plain);
  });

  it('go where the file puts them, inside the picture and not on its bars', () => {
    expect(pictureBox(1000, 1000, 1600, 900)).toEqual({ left: 0, top: 218.75, width: 1000, height: 562.5 });
    expect(anchor({ an: 8 })).toEqual({ x: 0.5, y: 0.05, left: 0.5, up: 0 });
    expect(anchor({ an: 7, x: 0.2, y: 0.3 })).toEqual({ x: 0.2, y: 0.3, left: 0, up: 0 });
    expect(anchor(undefined)).toMatchObject({ x: 0.5, up: 1 });
  });

  it('never cover the spoken line and stay inside the player', () => {
    const frame = { width: 1000, height: 500 };
    const line = { left: 300, top: 420, width: 400, height: 50 };
    expect(settle({ left: 400, top: 440, width: 200, height: 40 }, frame, line)).toEqual({ left: 400, top: 374 });
    expect(settle({ left: 0, top: 440, width: 200, height: 40 }, frame, line)).toEqual({ left: 0, top: 440 });
    expect(settle({ left: 950, top: -20, width: 200, height: 40 }, frame, line)).toEqual({ left: 800, top: 0 });
    // The line dragged to the top: the sign goes under it.
    expect(settle({ left: 400, top: 5, width: 200, height: 40 }, frame, { left: 300, top: 0, width: 400, height: 50 })).toEqual({ left: 400, top: 56 });
  });
});

describe('several lines at once', () => {
  const cues = [cue(0, 5000, 'A: lang'), cue(1000, 2000, 'B: kurz'), cue(3000, 4000, '[Tür]'), cue(6000, 7000, 'C'), cue(6900, 8000, 'D')];
  const times = new LineTimes(cues);

  it('finds every line of a moment, also a long one under a short one', () => {
    expect(times.playing(1500)).toEqual([0, 1]);
    expect(times.playing(2500)).toEqual([0]);
    expect(times.playing(5000)).toEqual([]);
    expect(times.playing(-1)).toEqual([]);
  });

  it('takes the one that started last as the line, a sound only when nobody speaks', () => {
    expect(times.at(1500)).toBe(1);
    expect(times.at(2500)).toBe(0);
    expect(times.at(3500)).toBe(0);
    expect(times.at(5500)).toBe(-1);
  });

  it('shows the others with it, but not lines that only touch', () => {
    expect(times.together).toBe(true);
    expect(times.beside(1, 1500)).toEqual([0]);
    expect(times.beside(0, 3500)).toEqual([]);
    expect(times.beside(4, 6950)).toEqual([]);
    expect(new LineTimes([cue(0, 1000, 'a'), cue(1000, 2000, 'b'), cue(1900, 3000, 'c')]).together).toBe(false);
  });

  it('matches each with its own translation', () => {
    const en = [cue(0, 5000, 'long'), cue(1000, 2000, 'short')];
    const t = new LineTimes(en);
    expect(matchingCue(en, t, 0, 3000)?.text).toBe('long');
    expect(matchingCue(en, t, 1000, 2100)?.text).toBe('short');
    expect(matchingCue(en, t, 9000, 9500)).toBeUndefined();
  });
});

describe('times inside a line', () => {
  const words = [{ text: 'Guten', startMs: 1000 }, { text: ' Abend', startMs: 1400 }];

  it('finds each word in the text, skipping words a clean-up took out', () => {
    expect(wordSpans('Guten Abend', words)).toEqual([{ start: 0, end: 5, startMs: 1000 }, { start: 6, end: 11, startMs: 1400 }]);
    expect(wordSpans('Abend', words)).toEqual([{ start: 0, end: 5, startMs: 1400 }]);
    expect(wordSpans('Guten', undefined)).toEqual([]);
  });

  it('says which word is being said', () => {
    const spans = wordSpans('Guten Abend', words);
    expect(currentWord(spans, 900)).toBe(-1);
    expect(currentWord(spans, 1300)).toBe(0);
    expect(currentWord(spans, 9000)).toBe(1);
  });

  it('ends a line with its last word, not when the caption goes', () => {
    expect(spokenSpan(cue(900, 8000, 'Guten Abend', { words }))).toEqual({ startMs: 1000, endMs: 1400 + 350 + 5 * 90 });
    // Never longer than the caption; and words without a time keep the caption's own times.
    expect(spokenSpan(cue(1000, 1600, 'Guten Abend', { words }))).toEqual({ startMs: 1000, endMs: 1600 });
    expect(spokenSpan(cue(900, 8000, 'Guten Abend zusammen', { words })).endMs).toBe(8000);
    expect(spokenSpan(cue(900, 8000, 'Guten Abend'))).toEqual({ startMs: 900, endMs: 8000 });
  });
});
