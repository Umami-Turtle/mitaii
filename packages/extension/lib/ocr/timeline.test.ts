import { describe, expect, it } from 'vitest';
import { Timeline } from './timeline.ts';

const texts = (t: Timeline, now?: number) => t.cues(now).cues.map((c) => [c.start, c.end ?? null, c.text]);

describe('lines from changes and reads', () => {
  it('shows a line once read, with the time its change began; the next change ends it', () => {
    const t = new Timeline();
    const a = t.open(1);
    expect(texts(t)).toEqual([]); // not read yet: nothing to show
    t.read(a, '你好', 0.9, 1.1);
    expect(texts(t)).toEqual([[1, null, '你好']]);
    t.clear(2.5);
    expect(texts(t)).toEqual([[1, 2.5, '你好']]);
  });

  it('keeps the line up while the next one is being read, then replaces it at its true start', () => {
    const t = new Timeline();
    t.read(t.open(1), '第一句', 0.9, 1.1);
    const b = t.open(2);
    expect(texts(t)).toEqual([[1, null, '第一句']]);
    t.read(b, '第二句话', 0.9, 2.2);
    expect(texts(t)).toEqual([
      [1, 2, '第一句'],
      [2, null, '第二句话'],
    ]);
  });

  it('continues a line when a change turns out to hold the same text', () => {
    const t = new Timeline();
    t.read(t.open(1), '我们明天一起去看电影吧', 0.9, 1.1);
    t.read(t.open(2), '我们明天一起去看电影吧', 0.95, 2.1);
    expect(texts(t)).toEqual([[1, null, '我们明天一起去看电影吧']]);
  });

  it('bridges a short gap between two readings of one line, not a long one', () => {
    const t = new Timeline();
    t.read(t.open(1), '一样的话', 0.9, 1.1);
    t.clear(2);
    t.read(t.open(2.2), '一样的话', 0.9, 2.3);
    t.clear(3);
    t.read(t.open(4), '一样的话', 0.9, 4.1);
    expect(texts(t)).toEqual([
      [1, 3, '一样的话'],
      [4, null, '一样的话'],
    ]);
  });

  it('a line not read (dropped) leaves a gap, and a check that reads something else splits the line', () => {
    const t = new Timeline();
    const a = t.open(1);
    t.drop(a);
    t.read(t.open(2), '后来的', 0.9, 2.1);
    expect(texts(t)).toEqual([[2, null, '后来的']]);
    t.recheck(t.last!.id, '完全不同的一句', 0.9, 4);
    expect(texts(t)).toEqual([
      [2, 4, '后来的'],
      [4, null, '完全不同的一句'],
    ]);
    // A check that reads the same line keeps it.
    t.recheck(t.last!.id, '完全不同的一句', 0.99, 6);
    expect(texts(t)).toHaveLength(2);
  });

  it('a band read as nothing that a later check reads as text starts a line then', () => {
    const t = new Timeline();
    t.read(t.open(1), '', 1, 1.1); // a busy picture, no line
    t.recheck(t.last!.id, '', 1, 2.1); // still nothing
    expect(texts(t)).toEqual([]);
    t.recheck(t.last!.id, '不要怕哦', 0.95, 3.1);
    expect(texts(t)).toEqual([[3.1, null, '不要怕哦']]);
  });

  it('says which cues can no longer change', () => {
    const t = new Timeline();
    t.read(t.open(1), '第一句', 0.9, 1.1);
    t.clear(2);
    expect(t.cues(2.1).final).toBe(0); // the same line could still come back
    expect(t.cues(3).final).toBe(1);
    const b = t.open(3);
    t.close(5);
    expect(t.cues(6).final).toBe(1); // b was never read
    t.read(b, '第二句', 0.9, 3.1);
    expect(t.cues(6).final).toBe(2);
  });
});

describe('W40: voting across readings of one line', () => {
  it('decides by vote once a line is read three times: one misread character loses', () => {
    const t = new Timeline();
    const id = t.open(1);
    t.read(id, '我说我饿了。', 0.9, 1.1);
    t.recheck(id, '我说我俄了。', 0.95, 2.1);
    t.recheck(id, '我说我饿了。', 0.85, 3.1);
    expect(t.cues(Infinity).cues).toEqual([expect.objectContaining({ text: '我说我饿了。', score: 0.95 })]);
  });

  it('keeps the surest of two readings, as before', () => {
    const t = new Timeline();
    const id = t.open(1);
    t.read(id, '我说我俄了。', 0.95, 1.1);
    t.recheck(id, '我说我饿了。', 0.9, 2.1);
    expect(t.cues(Infinity).cues[0]!.text).toBe('我说我俄了。');
  });

  it('votes across segments joined into one line (a change behind the line)', () => {
    const t = new Timeline();
    for (const [start, text] of [[1, '你再说一遍。'], [1.5, '你再说一遍'], [2, '你再说一遍。']] as const) t.read(t.open(start), text, 0.9, start + 0.1);
    t.clear(3);
    const { cues } = t.cues(Infinity);
    expect(cues).toHaveLength(1);
    expect(cues[0]).toMatchObject({ start: 1, end: 3, text: '你再说一遍。' });
  });
});
