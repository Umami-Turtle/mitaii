import { describe, expect, it } from 'vitest';
import { pathPoints, resample, shapeOf, type Point } from './stroke-shape.ts';
import { checkStroke, describeStroke } from './writing.ts';

/** 木 from KanjiVG, and 三 and 目 as plain lines. */
const tree = shapeOf(
  [
    'M19.5,39.9c2.5,0.6,5.2,0.8,8,0.6C40.8,39.4,63,36.5,79.8,36.2c2.8-0.1,4.5,0.1,7.3,0.5',
    'M51.8,10.5c1.2,1.2,2,3,2,5c0,8.7,0,55.2-0.1,74.8c0,4.2-0.1,7.2-0.1,8.3',
    'M50.8,39.5c0,1.1-0.6,2.4-1.4,4C41.8,57.5,26.7,73.9,15.8,80.3',
    'M54.5,39c4.6,6,23,25.8,31.8,34.6c2.3,2.3,4.6,4.4,7.5,5.6',
  ],
  '0 0 109 109',
);
const eye = shapeOf(['M30,15L30,95', 'M30,15L78,15L78,95', 'M30,40L78,40', 'M30,65L78,65', 'M30,90L78,90'], '0 0 109 109');

/** A hand's version of a stroke: moved, shaken a little, and with uneven points. */
const byHand = (s: readonly Point[], dx = 0.04, dy = -0.03): Point[] => s.map((p, i): Point => [p[0] + dx + 0.012 * Math.sin(i * 2.1), p[1] + dy + 0.012 * Math.cos(i * 1.7)]);

describe('the shape of strokes', () => {
  it('reads curves, smooth curves and lines, absolute and relative', () => {
    expect(pathPoints('M10,10L20,10l0,5h5v-5').map((p) => p.join())).toEqual(['10,10', '20,10', '20,15', '25,15', '25,10']);
    const last = pathPoints('M0,0c1,1,2,1,3,0s2-1,3,0').at(-1)!;
    expect(last[0]).toBeCloseTo(6);
    expect(last[1]).toBeCloseTo(0);
  });
  it('spreads points evenly', () => {
    expect(resample([[0, 0], [1, 0]], 5).map((p) => p[0])).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});

describe('writing practice', () => {
  it('takes every stroke of a character drawn by hand, in order', () => {
    for (const strokes of [tree, eye]) strokes.forEach((s, i) => expect(checkStroke(byHand(s), strokes, i), `stroke ${i + 1}`).toBeUndefined());
  });
  it('says when a stroke was begun at the wrong end', () => {
    expect(checkStroke(byHand([...tree[0]!].reverse()), tree, 0)).toBe('direction');
    expect(checkStroke(byHand([...tree[2]!].reverse()), tree, 2)).toBe('direction');
  });
  it('says when it is another stroke’s turn', () => {
    expect(checkStroke(byHand(tree[1]!), tree, 0)).toBe('order');
    expect(checkStroke(byHand(tree[3]!), tree, 2)).toBe('order');
    // The third line of 目 where the second is due: near, but clearly the other one.
    expect(checkStroke(byHand(eye[3]!, 0, 0), eye, 2)).toBe('order');
  });
  it('tells a stroke in the wrong place from one of another shape', () => {
    expect(checkStroke(tree[0]!.map((p): Point => [p[0], p[1] + 0.45]), tree, 0)).toBe('place');
    expect(checkStroke([[0.2, 0.2], [0.8, 0.2], [0.2, 0.7], [0.8, 0.7]], tree, 0)).toBe('shape');
  });
  it('does not count a touch as a stroke', () => {
    expect(checkStroke([[0.2, 0.4]], tree, 0)).toBe('short');
    expect(checkStroke([[0.2, 0.4], [0.205, 0.4]], tree, 0)).toBe('short');
  });
  it('describes a stroke for learners who step through', () => {
    expect(describeStroke(tree[0]!)).toEqual({ from: 'left', to: 'right', bends: false });
    expect(describeStroke(tree[1]!)).toEqual({ from: 'top', to: 'down', bends: false });
    expect(describeStroke(eye[1]!)).toMatchObject({ from: 'topLeft', bends: true });
  });
});
