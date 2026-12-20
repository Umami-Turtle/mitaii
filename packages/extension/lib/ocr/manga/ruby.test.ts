import { describe, expect, it } from 'vitest';
import type { MangaRuby } from '../../manga/types.ts';
import { charCentres, ctcChars } from './ctc.ts';
import { addRuby, isReading, rubySpan, type PlacedChar } from './ruby.ts';

/** One-hot CTC output: `best[t]` is the class that wins step t (0 = blank). */
function probs(best: number[], classes: number, p = 0.9): Float32Array {
  const out = new Float32Array(best.length * classes).fill((1 - p) / (classes - 1));
  best.forEach((c, t) => (out[t * classes + c] = p));
  return out;
}

describe('ctcChars', () => {
  const dict = ['今', '日', 'は', 'き', 'ょ', 'う'];
  const classes = dict.length + 2;

  it('collapses repeats, drops blanks and keeps the steps each character held', () => {
    const read = ctcChars(probs([0, 1, 1, 0, 2, 0, 0, 3, 3, 3, 0], classes), 11, classes, dict);
    expect(read.text).toBe('今日は');
    expect(read.chars.map((c) => [c.from, c.to])).toEqual([
      [1, 2],
      [4, 4],
      [7, 9],
    ]);
    expect(read.score).toBeCloseTo(0.9);
    expect(read.steps).toBe(11);
  });

  it('reads the same character twice when a blank separates it', () => {
    expect(ctcChars(probs([1, 0, 1], classes), 3, classes, dict).text).toBe('今今');
  });

  it('trims spaces (the class after the dictionary) at either end', () => {
    const space = dict.length + 1;
    expect(ctcChars(probs([space, 1, space, 2, space], classes), 5, classes, dict).text).toBe('今 日');
  });

  it('scores nothing read as 0', () => {
    const read = ctcChars(probs([0, 0, 0], classes), 3, classes, dict);
    expect(read).toMatchObject({ text: '', chars: [], score: 0 });
  });
});

describe('charCentres', () => {
  it('maps the middle of each character’s steps back to the line’s own pixels', () => {
    // 40 steps over a 320 px input, of which the line filled 160 px; the line is 80 px long
    const read = ctcChars(probs([0, 1, 1, 0, ...Array(15).fill(0), 2, ...Array(20).fill(0)], 8), 40, 8, ['a', 'b', 'c', 'd', 'e', 'f']);
    const centres = charCentres(read, 320, 160, 80);
    // step 1–2: middle 2 → 16 px in the scaled line → 8 px in the line
    expect(centres[0]).toBeCloseTo(8);
    // step 19: middle 19.5 → 156 px → 78 px
    expect(centres[1]).toBeCloseTo(78);
  });
});

describe('isReading', () => {
  it('accepts kana only', () => {
    expect(isReading('きょう')).toBe(true);
    expect(isReading('コーヒー')).toBe(true);
    expect(isReading('今日')).toBe(false);
    expect(isReading('き1')).toBe(false);
    expect(isReading('')).toBe(false);
  });
});

describe('rubySpan', () => {
  const at = (text: string, start = 10, step = 20): PlacedChar[] => [...text].map((char, i) => ({ char, at: start + i * step }));

  it('gives the reading to the kanji beside it', () => {
    // 今日は本当に: furigana from 0 to 40 sits beside 今日 (centres 10, 30)
    expect(rubySpan(at('今日は本当に'), 0, 40, 20)).toEqual({ start: 0, end: 2 });
    // beside 本当 (centres 70, 90)
    expect(rubySpan(at('今日は本当に'), 62, 98, 20)).toEqual({ start: 3, end: 5 });
  });

  it('does not give it to the kana next to the kanji', () => {
    // a run overhanging は (centre 50) still reads 今日 only
    expect(rubySpan(at('今日は'), 0, 52, 20)).toEqual({ start: 0, end: 2 });
  });

  it('takes the stretch of kanji nearest the run’s middle', () => {
    // 私の名前: a run beside 名前 (centres 50, 70)
    expect(rubySpan(at('私の名前'), 44, 80, 20)).toEqual({ start: 2, end: 4 });
  });

  it('falls back to the nearest character within one character', () => {
    expect(rubySpan(at('ねこ'), 25, 35, 20)).toEqual({ start: 1, end: 2 });
    expect(rubySpan(at('ねこ'), 200, 220, 20)).toBeUndefined();
  });

  it('counts offsets in UTF-16 units (characters outside the BMP take two)', () => {
    const chars: PlacedChar[] = [
      { char: '𠮷', at: 10 },
      { char: '野', at: 30 },
      { char: '家', at: 50 },
    ];
    expect(rubySpan(chars, 22, 58, 20)).toEqual({ start: 2, end: 4 });
  });

  it('is undefined for an empty line', () => {
    expect(rubySpan([], 0, 10, 20)).toBeUndefined();
  });
});

describe('addRuby', () => {
  it('keeps the first reading of a span and sorts by line and start', () => {
    const list: MangaRuby[] = [];
    addRuby(list, { line: 1, start: 0, end: 2, reading: 'ほんとう' });
    addRuby(list, { line: 0, start: 2, end: 3, reading: 'た' });
    addRuby(list, { line: 1, start: 1, end: 2, reading: 'とう' });
    addRuby(list, { line: 0, start: 0, end: 2, reading: 'きょう' });
    expect(list).toEqual([
      { line: 0, start: 0, end: 2, reading: 'きょう' },
      { line: 0, start: 2, end: 3, reading: 'た' },
      { line: 1, start: 0, end: 2, reading: 'ほんとう' },
    ]);
  });
});
