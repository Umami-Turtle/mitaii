/**
 * The shape of written strokes, as points (LANG-35, SRS-19): reads the stroke file's SVG paths,
 * and measures how alike two strokes are. Coordinates are shares of the
 * character’s square, 0 to 1. Pure functions, no DOM: writing practice checks what the learner draws
 * with them. (Look-alike characters are compared the same way when the pack is built, `lookalikes.rs`.)
 */
export type Point = readonly [x: number, y: number];

const NUMBERS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, Z: 0 };

function curve(p0: Point, p1: Point, p2: Point, p3: Point, out: Point[]): void {
  for (let i = 1; i <= 8; i++) {
    const t = i / 8;
    const u = 1 - t;
    const at = (k: 0 | 1) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k];
    out.push([at(0), at(1)]);
  }
}

/** Points along an SVG path of moves, lines and curves, in the path's own units. */
export function pathPoints(d: string): Point[] {
  const out: Point[] = [];
  let at: Point = [0, 0];
  let control: Point | undefined;
  for (const [, letter, rest] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const numbers = [...rest!.matchAll(/-?(?:\d+\.?\d*|\.\d+)/g)].map((m) => Number(m[0]));
    const kind = letter!.toUpperCase();
    const relative = letter !== kind;
    const size = NUMBERS[kind] ?? 0;
    for (let i = 0; size && i + size <= numbers.length; i += size) {
      const from = at;
      const point = (k: number): Point => (relative ? [from[0] + numbers[i + k]!, from[1] + numbers[i + k + 1]!] : [numbers[i + k]!, numbers[i + k + 1]!]);
      if (kind === 'H') at = [(relative ? from[0] : 0) + numbers[i]!, from[1]];
      else if (kind === 'V') at = [from[0], (relative ? from[1] : 0) + numbers[i]!];
      else at = point(size - 2);
      if (kind === 'C' || kind === 'S') {
        const first: Point = kind === 'C' ? point(0) : control ? [2 * from[0] - control[0], 2 * from[1] - control[1]] : from;
        const second = point(size - 4);
        curve(from, first, second, at, out);
        control = second;
      } else {
        if (kind === 'Q') out.push(point(0));
        out.push(at);
        control = undefined;
      }
    }
  }
  return out;
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** `count` points at even steps along a line. */
export function resample(points: readonly Point[], count: number): Point[] {
  if (!points.length) return [];
  const steps = points.slice(1).map((p, i) => distance(points[i]!, p));
  const total = steps.reduce((a, b) => a + b, 0);
  if (!total) return Array.from({ length: count }, () => points[0]!);
  const out: Point[] = [];
  let i = 0;
  let passed = 0;
  for (let n = 0; n < count; n++) {
    const want = (total * n) / (count - 1);
    while (i < steps.length - 1 && passed + steps[i]! < want) passed += steps[i++]!;
    const part = steps[i] ? Math.min(1, (want - passed) / steps[i]!) : 0;
    const [a, b] = [points[i]!, points[i + 1]!];
    out.push([a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part]);
  }
  return out;
}

/** Points kept per stroke. */
export const POINTS = 12;

/** A character's strokes as evenly spaced points, in shares of its square. */
export function shapeOf(strokes: readonly string[], viewBox: string): Point[][] {
  const [x = 0, y = 0, width = 109, height = 109] = viewBox.split(/\s+/).map(Number);
  return strokes.map((d) => resample(pathPoints(d).map(([px, py]): Point => [(px - x) / (width || 1), (py - y) / (height || 1)]), POINTS));
}

/** How far apart two strokes run on average, start to start and end to end. */
export function strokeDistance(a: readonly Point[], b: readonly Point[]): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 1;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += distance(a[i]!, b[i]!);
  return sum / n;
}
