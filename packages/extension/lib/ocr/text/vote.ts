/**
 * Voting across several frames of the same line (W40). One frame can misread a character that the
 * next frame reads right (a passing bright object, compression), so with three or more readings of
 * a line each character is decided by the readings together:
 *
 * 1. the reading closest to all the others (least total edit distance; the more confident one on a
 *    tie) is the pivot;
 * 2. every reading is aligned to the pivot character by character (Levenshtein);
 * 3. at each place the weighted majority wins: a character, a missing character, or characters
 *    inserted between two of the pivot's. Weights are the recogniser's confidence.
 *
 * With one or two readings there is no majority to find: the more frequent, then more confident,
 * reading is kept as it is.
 */

export interface Hypothesis {
  text: string;
  /** 0–1. */
  score: number;
}

function distance(x: readonly string[], y: readonly string[]): number {
  if (!x.length) return y.length;
  if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length]!;
}

/**
 * Aligns `hyp` to `pivot`: for each of the pivot's characters, what `hyp` has there ('' when it has
 * nothing), and for each gap between them (before the first … after the last), what `hyp` inserts.
 */
export function align(pivot: readonly string[], hyp: readonly string[]): { at: string[]; inserted: string[] } {
  const n = pivot.length;
  const m = hyp.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (pivot[i - 1] === hyp[j - 1] ? 0 : 1));
  const at: string[] = Array.from({ length: n }, () => '');
  const inserted: string[] = Array.from({ length: n + 1 }, () => '');
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i]![j] === d[i - 1]![j - 1]! + (pivot[i - 1] === hyp[j - 1] ? 0 : 1)) {
      at[i - 1] = hyp[j - 1]!;
      i--;
      j--;
    } else if (i > 0 && d[i]![j] === d[i - 1]![j]! + 1) {
      at[i - 1] = '';
      i--;
    } else {
      inserted[i] = hyp[j - 1]! + inserted[i];
      j--;
    }
  }
  return { at, inserted };
}

function heaviest(tally: Map<string, number>, fallback: string): string {
  let best = fallback;
  let weight = tally.get(fallback) ?? -1;
  for (const [k, w] of tally) if (w > weight + 1e-9) [best, weight] = [k, w];
  return best;
}

/** The line the readings agree on, with their mean confidence. */
export function voteText(readings: readonly Hypothesis[]): Hypothesis {
  const hyps = readings.filter((r) => r.text);
  if (!hyps.length) return { text: '', score: readings.length ? readings.reduce((s, r) => s + r.score, 0) / readings.length : 0 };
  const score = hyps.reduce((s, r) => s + r.score, 0) / hyps.length;
  const chars = hyps.map((h) => [...h.text]);
  const weight = (i: number) => Math.max(0.05, hyps[i]!.score);
  if (new Set(hyps.map((h) => h.text)).size === 1) return { text: hyps[0]!.text, score };
  if (hyps.length < 3) {
    const tally = new Map<string, number>();
    hyps.forEach((h, i) => tally.set(h.text, (tally.get(h.text) ?? 0) + weight(i)));
    return { text: heaviest(tally, hyps[0]!.text), score };
  }
  let pivot = 0;
  let pivotCost = Infinity;
  chars.forEach((c, i) => {
    const cost = chars.reduce((s, o, j) => s + (i === j ? 0 : distance(c, o) * weight(j)), 0);
    if (cost < pivotCost - 1e-9 || (Math.abs(cost - pivotCost) <= 1e-9 && weight(i) > weight(pivot))) [pivot, pivotCost] = [i, cost];
  });
  const base = chars[pivot]!;
  const at = base.map(() => new Map<string, number>());
  const gaps = Array.from({ length: base.length + 1 }, () => new Map<string, number>());
  chars.forEach((c, k) => {
    const a = align(base, c);
    a.at.forEach((ch, i) => at[i]!.set(ch, (at[i]!.get(ch) ?? 0) + weight(k)));
    a.inserted.forEach((s, i) => gaps[i]!.set(s, (gaps[i]!.get(s) ?? 0) + weight(k)));
  });
  let text = '';
  for (let i = 0; i <= base.length; i++) {
    text += heaviest(gaps[i]!, '');
    if (i < base.length) text += heaviest(at[i]!, base[i]!);
  }
  return { text: text.replace(/\s+/gu, ' ').trim(), score };
}
