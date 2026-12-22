/**
 * Writing practice (SRS-19): is the stroke just drawn the one that comes next? Checked roughly, as a
 * teacher looking over a shoulder would: the right stroke, begun at the right end, in about the right
 * place. Neatness is not judged. Pure functions on points in shares of the character's square.
 */
import { POINTS, resample, strokeDistance, type Point } from './stroke-shape.ts';

/** What was wrong with a stroke: begun at the wrong end, another stroke's turn, far off, another shape, only a touch. */
export type Miss = 'direction' | 'order' | 'place' | 'shape' | 'short';

/** How far off a stroke may run on average, and at its two ends, in shares of the square. */
const APART = 0.16;
const START = 0.24;
const END = 0.27;
/** The same without its place: how far the shape alone may be off. */
const SHAPE = 0.1;
/** Strokes shorter than this are dots: which end was first can't be told from a hand-drawn one. */
const DOT = 0.1;

const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lengthOf = (points: readonly Point[]) => points.slice(1).reduce((sum, p, i) => sum + apart(points[i]!, p), 0);

function centred(points: readonly Point[]): Point[] {
  const x = points.reduce((s, p) => s + p[0], 0) / points.length;
  const y = points.reduce((s, p) => s + p[1], 0) / points.length;
  return points.map((p): Point => [p[0] - x, p[1] - y]);
}

function fits(drawn: readonly Point[], target: readonly Point[]): boolean {
  const [long, want] = [lengthOf(drawn), lengthOf(target)];
  if (long < want * 0.45 - 0.03 || long > want * 1.9 + 0.12) return false;
  return strokeDistance(drawn, target) <= APART && apart(drawn[0]!, target[0]!) <= START && apart(drawn.at(-1)!, target.at(-1)!) <= END;
}

/**
 * Checks one drawn stroke against the character's strokes (`shapeOf`), of which `next` is due.
 * Undefined when it is right.
 */
export function checkStroke(drawn: readonly Point[], strokes: readonly (readonly Point[])[], next: number): Miss | undefined {
  const target = strokes[next];
  if (!target || drawn.length < 2) return 'short';
  const want = lengthOf(target);
  if (lengthOf(drawn) < Math.min(0.03, want / 2)) return 'short';
  const line = resample(drawn, POINTS);
  const back = [...line].reverse();
  const off = strokeDistance(line, target);
  // Drawn right on another stroke, and clearly nearer to it than to the one that is due.
  const other = strokes.some((s, i) => i !== next && fits(line, s) && strokeDistance(line, s) < Math.min(off - 0.04, off * 0.6));
  if (other) return 'order';
  if (want > DOT && strokeDistance(back, target) < off * 0.8 && fits(back, target)) return 'direction';
  if (fits(line, target)) return undefined;
  if (want <= DOT && fits(back, target)) return undefined;
  return strokeDistance(centred(line), centred(target)) <= SHAPE ? 'place' : 'shape';
}

/** Where a stroke begins, on a three by three grid, and which way it goes, for words that describe it. */
export interface StrokeWords {
  from: 'topLeft' | 'top' | 'topRight' | 'left' | 'middle' | 'right' | 'bottomLeft' | 'bottom' | 'bottomRight';
  to: 'right' | 'downRight' | 'down' | 'downLeft' | 'left' | 'upLeft' | 'up' | 'upRight';
  /** It changes direction on the way (a corner or a hook). */
  bends: boolean;
}

const PLACES = [
  ['topLeft', 'top', 'topRight'],
  ['left', 'middle', 'right'],
  ['bottomLeft', 'bottom', 'bottomRight'],
] as const;
const WAYS = ['right', 'downRight', 'down', 'downLeft', 'left', 'upLeft', 'up', 'upRight'] as const;
const third = (n: number) => (n < 0.36 ? 0 : n < 0.64 ? 1 : 2);

/** A stroke in words: "from the top left, to the right". For learners who step through without drawing. */
export function describeStroke(points: readonly Point[]): StrokeWords {
  const a = points[0]!;
  const b = points.at(-1)!;
  const turn = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 4));
  return { from: PLACES[third(a[1])]![third(a[0])]!, to: WAYS[(turn + 8) % 8]!, bends: lengthOf(points) > apart(a, b) * 1.25 };
}

/** How one go at a character went: what a review card would grade by. */
export interface WritingResult {
  strokes: number;
  /** Strokes drawn wrong, all tries counted. */
  misses: number;
  /** Strokes shown instead of drawn. */
  shown: number;
}
