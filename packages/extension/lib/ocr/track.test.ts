import { describe, expect, it } from 'vitest';
import { addSpan, cueSignature, mergeCues, showable, spanAt } from './track.ts';

const cue = (start: number, end: number, text: string, score = 0.95) => ({ start, end, text, score });

describe('cues kept and cues read now', () => {
  it('keeps a line read twice once, spanning both readings', () => {
    const merged = mergeCues([cue(1, 3, '你好世界')], [cue(2.9, 4, '你好世界')]);
    expect(merged).toEqual([cue(1, 4, '你好世界')]);
  });

  it('takes the surer text of a line read twice', () => {
    const merged = mergeCues([cue(1, 3, 'Guten Tag, wie gehts', 0.8)], [cue(1.2, 3, 'Guten Tag, wie geht’s', 0.97)]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.text).toBe('Guten Tag, wie geht’s');
  });

  it('keeps different lines in time order and drops the less sure of two that clash', () => {
    const merged = mergeCues([cue(5, 7, '第二句'), cue(1, 3, '第一句')], [cue(8, 9, '第三句'), cue(5.1, 6.9, '乱码字', 0.6)]);
    expect(merged.map((c) => c.text)).toEqual(['第一句', '第二句', '第三句']);
  });
});

describe('stretches already read', () => {
  it('joins stretches that touch and finds the one a time lies in', () => {
    let spans = addSpan([], { start: 0, end: 10 });
    spans = addSpan(spans, { start: 30, end: 40 });
    spans = addSpan(spans, { start: 10.5, end: 20 });
    expect(spans).toEqual([
      { start: 0, end: 20 },
      { start: 30, end: 40 },
    ]);
    expect(spanAt(spans, 12)).toEqual({ start: 0, end: 20 });
    expect(spanAt(spans, 25)).toBeUndefined();
    expect(spanAt(spans, 19.9)).toBeUndefined(); // too close to its end: read on from there
    expect(addSpan(spans, { start: 5, end: 5 })).toEqual(spans);
  });
});

describe('cues as shown while reading', () => {
  it('holds the line still on screen open, and only its closing changes the signature', () => {
    const open = [cue(1, 2.25, 'eins'), cue(3, 4.25, 'zwei')];
    const shown = showable(open, 4, 0.5);
    expect(shown[1]!.end).toBe(8);
    expect(shown[0]!.end).toBe(2.25);
    const later = showable([cue(1, 2.25, 'eins'), cue(3, 4.75, 'zwei')], 4.5, 0.5);
    expect(cueSignature(later, 4.5)).toBe(cueSignature(shown, 4));
    const closed = [cue(1, 2.25, 'eins'), cue(3, 4.75, 'zwei')];
    expect(cueSignature(closed, 5)).not.toBe(cueSignature(shown, 4));
  });
});
