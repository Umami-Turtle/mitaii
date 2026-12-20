/**
 * Greedy CTC decoding that keeps where each character was read (MANGA-04): the step of the
 * recogniser's output it came from, so furigana can be matched to the characters it sits beside and
 * each character's confidence is known. Same rules as `ctcDecode` (lib/ocr/paddle.ts): best class
 * per step, repeats collapsed, blanks (class 0) dropped, class k is `dict[k − 1]`, the class after
 * the dictionary a space.
 */

export interface CtcChar {
  char: string;
  /** First and last output step the character held (inclusive). */
  from: number;
  to: number;
  /** Its probability (the best of its steps). */
  p: number;
}

export interface CtcRead {
  text: string;
  chars: CtcChar[];
  /** Mean probability of the characters kept (0 when none). */
  score: number;
  steps: number;
}

export function ctcChars(probs: Float32Array, steps: number, classes: number, dict: readonly string[]): CtcRead {
  const chars: CtcChar[] = [];
  let previous = -1;
  for (let t = 0; t < steps; t++) {
    let best = 0;
    let bestP = -Infinity;
    const base = t * classes;
    for (let c = 0; c < classes; c++) {
      const p = probs[base + c]!;
      if (p > bestP) {
        bestP = p;
        best = c;
      }
    }
    if (best !== 0) {
      if (best === previous) {
        const last = chars.at(-1)!;
        last.to = t;
        last.p = Math.max(last.p, bestP);
      } else chars.push({ char: best - 1 < dict.length ? dict[best - 1]! : ' ', from: t, to: t, p: bestP });
    }
    previous = best;
  }
  // spaces at either end carry nothing
  while (chars.length && chars[0]!.char === ' ') chars.shift();
  while (chars.length && chars.at(-1)!.char === ' ') chars.pop();
  const score = chars.length ? chars.reduce((s, c) => s + c.p, 0) / chars.length : 0;
  return { text: chars.map((c) => c.char).join(''), chars, score, steps };
}

/**
 * Where each character sits along the line, in the line image's own pixels before it was scaled to
 * the recogniser's height: the middle of its steps. `inputWidth` is the width the recogniser was
 * given (with padding), `scaledWidth` the part of it the line filled, `length` the line's length.
 */
export function charCentres(read: CtcRead, inputWidth: number, scaledWidth: number, length: number): number[] {
  const perStep = inputWidth / Math.max(1, read.steps);
  return read.chars.map((c) => Math.min(length, (((c.from + c.to + 1) / 2) * perStep * length) / Math.max(1, scaledWidth)));
}
