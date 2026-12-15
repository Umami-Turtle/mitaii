import { describe, expect, it } from 'vitest';
import { CueTracker, editDistance, readingsToCues, textSimilarity, toEngineCues } from './cues.ts';
import type { Reading } from './types.ts';

/** Readings every `step` seconds from a list of texts ('' = nothing on screen). */
function sample(texts: string[], step = 0.25, score = 0.95): Reading[] {
  return texts.map((text, i) => ({ time: i * step, text, score }));
}

describe('text similarity', () => {
  it('measures edits over characters', () => {
    expect(editDistance('你知道这意味着什么吗', '你知道这意味着件么吗')).toBe(1);
    expect(editDistance('', 'abc')).toBe(3);
    expect(textSimilarity('Schließ die Tür', 'Schließ  die Tür')).toBe(1);
    expect(textSimilarity('你知道这意味着什么吗', '你知道这意味着件么吗')).toBeCloseTo(0.9);
    expect(textSimilarity('别担心', '快走吧')).toBe(0);
  });
});

describe('readings to cues', () => {
  it('merges identical readings and puts edges halfway between samples', () => {
    const cues = readingsToCues(sample(['', 'A line', 'A line', 'A line', '', '', 'Next', 'Next', '']), { interval: 0.25 });
    expect(cues.map((c) => ({ ...c, score: Math.round(c.score * 100) / 100 }))).toEqual([
      { start: 0.125, end: 0.875, text: 'A line', score: 0.95 },
      { start: 1.375, end: 1.875, text: 'Next', score: 0.95 },
    ]);
  });

  it('treats small misreadings as the same line and keeps the most frequent reading', () => {
    const cues = readingsToCues(sample(['你知道这意味着什么吗', '你知道这意味着件么吗', '你知道这意味着什么吗', '你知道这意味着什么吗']), { interval: 0.25 });
    expect(cues).toHaveLength(1);
    expect(cues[0]!.text).toBe('你知道这意味着什么吗');
  });

  it('bridges a short dropout inside a line', () => {
    const cues = readingsToCues(sample(['Hello there', 'Hello there', '', 'Hello there', 'Hello there']), { interval: 0.25 });
    expect(cues).toHaveLength(1);
    expect(cues[0]).toMatchObject({ start: 0, end: 1.125 });
  });

  it('bridges a one-sample misread of other text', () => {
    const cues = readingsToCues(sample(['Hello there', 'Hello there', 'Hxllq thqrx zz', 'Hello there', 'Hello there']), { interval: 0.25 });
    expect(cues.map((c) => c.text)).toEqual(['Hello there']);
  });

  it('does not bridge a real gap between two cues of the same text', () => {
    const cues = readingsToCues(sample(['Yes', 'Yes', '', '', '', '', 'Yes', 'Yes']), { interval: 0.25 });
    expect(cues).toHaveLength(2);
  });

  it('drops a one-sample flicker unless the recogniser was sure', () => {
    const unsure: Reading[] = [...sample(['', '']), { time: 0.5, text: 'blip', score: 0.6 }, ...sample(['', ''], 0.25).map((r) => ({ ...r, time: r.time + 0.75 }))];
    expect(readingsToCues(unsure, { interval: 0.25 })).toEqual([]);
    const sure = unsure.map((r) => (r.text ? { ...r, score: 0.97 } : r));
    expect(readingsToCues(sure, { interval: 0.25 })).toHaveLength(1);
  });

  it('keeps two-line readings as one cue', () => {
    const cues = readingsToCues(sample(['他们在等我们，\n可是我们不能回去', '他们在等我们，\n可是我们不能回去']), { interval: 0.5 });
    expect(cues[0]!.text).toBe('他们在等我们，\n可是我们不能回去');
  });

  it('converts to the engine cue shape', () => {
    expect(toEngineCues([{ start: 1.125, end: 2.5, text: 'x', score: 1 }])).toEqual([{ startMs: 1125, endMs: 2500, text: 'x' }]);
  });
});

describe('streaming tracker', () => {
  it('finishes cues once later readings cannot change them, and agrees with the batch result', () => {
    const texts = ['', 'One', 'One', 'One', '', '', 'Two', 'Two', 'Twx', 'Two', '', '', '', '', 'Three', 'Three', '', '', '', '', '', ''];
    const readings = sample(texts);
    const tracker = new CueTracker({ interval: 0.25 });
    const finishedAt: number[] = [];
    readings.forEach((r, i) => {
      const before = tracker.finished().length;
      tracker.add(r);
      if (tracker.finished().length > before) finishedAt.push(i);
    });
    expect(tracker.all()).toEqual(readingsToCues(readings, { interval: 0.25 }));
    expect(tracker.finished().map((c) => c.text)).toEqual(['One', 'Two', 'Three']);
    // "One" ends at 0.875 s; it is final about a second later, not at the end of the video.
    expect(finishedAt[0]).toBeLessThan(12);
  });
});
