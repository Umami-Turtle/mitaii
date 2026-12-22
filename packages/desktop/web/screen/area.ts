import type { MangaBlock } from '../../../extension/lib/manga/types.ts';

/** Left, top, right, bottom, in the picture's own pixels. */
export type Area = [number, number, number, number];

const clamp = (v: number, max: number) => Math.round(Math.min(Math.max(v, 0), max));

/** The part of a picture around a point: wide enough for a line of text, a few lines high. */
export function around(x: number, y: number, width: number, height: number): Area {
  const w = Math.min(width, 900);
  const h = Math.min(height, 340);
  const left = clamp(x - w / 2, width - w);
  const top = clamp(y - h / 2, height - h);
  return [left, top, left + w, top + h];
}

/** The part between two corners, whichever way it was drawn. */
export function between(a: readonly [number, number], b: readonly [number, number], width: number, height: number): Area {
  return [clamp(Math.min(a[0], b[0]), width), clamp(Math.min(a[1], b[1]), height), clamp(Math.max(a[0], b[0]), width), clamp(Math.max(a[1], b[1]), height)];
}

/**
 * What was read in an area, placed in the whole picture. `whole`: leaves out lines the area's edge runs
 * through, which are half words (not for an area the learner drew: that is what they wanted).
 */
export function placed(blocks: readonly MangaBlock[], area: Area, picture: { width: number; height: number }, whole: boolean): MangaBlock[] {
  const [left, top, right, bottom] = area;
  const cut = (quad: MangaBlock['linesCoords'][number]) => {
    const xs = quad.map((p) => p[0]);
    const ys = quad.map((p) => p[1]);
    return (
      (left > 0 && Math.min(...xs) <= 3) || (top > 0 && Math.min(...ys) <= 3) ||
      (right < picture.width && Math.max(...xs) >= right - left - 3) || (bottom < picture.height && Math.max(...ys) >= bottom - top - 3)
    );
  };
  return blocks.flatMap((b) => {
    const kept = b.lines.map((_, i) => i).filter((i) => /[\p{L}\p{N}]/u.test(b.lines[i]!) && !(whole && cut(b.linesCoords[i]!)));
    if (!kept.length) return [];
    return [{
      ...b,
      box: [b.box[0] + left, b.box[1] + top, b.box[2] + left, b.box[3] + top],
      lines: kept.map((i) => b.lines[i]!),
      linesCoords: kept.map((i) => b.linesCoords[i]!.map(([x, y]) => [x + left, y + top]) as unknown as MangaBlock['linesCoords'][number]),
    }];
  });
}

const meet = (a: MangaBlock['box'], b: Area | MangaBlock['box']) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** New text beside what was read before; where both have something, the new one counts. */
export function joined(before: readonly MangaBlock[], now: readonly MangaBlock[]): MangaBlock[] {
  return [...before.filter((b) => !now.some((n) => meet(b.box, n.box))), ...now];
}
