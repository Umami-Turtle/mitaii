/**
 * Furigana to the characters it reads (MANGA-04): a run of small kana beside a column covers the
 * kanji it sits next to. Positions are along the line's axis (page pixels: y for a vertical column,
 * x for a horizontal line).
 */
import type { MangaRuby } from '../../manga/types.ts';

const KANJI = /[\p{Script=Han}々〆ヶ]/u;
const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー・゛゜]+$/u;

/** Whether a reading looks like furigana: kana only (what else the recogniser read there is not a reading). */
export function isReading(text: string): boolean {
  return KANA.test(text);
}

export interface PlacedChar {
  /** The character as read (one code point, sometimes more). */
  char: string;
  /** Its centre along the line. */
  at: number;
}

/**
 * The span of `chars` a furigana run from `from` to `to` belongs to, as UTF-16 offsets into the line's
 * text: the kanji whose centres lie beside the run (a little beyond its ends allowed, since furigana
 * over one kanji often overhangs it), joined into one stretch; when none, the character nearest the
 * run's middle if it is within one character. Undefined when nothing fits.
 */
export function rubySpan(chars: readonly PlacedChar[], from: number, to: number, em: number): { start: number; end: number } | undefined {
  if (!chars.length) return undefined;
  const middle = (from + to) / 2;
  const slack = em * 0.3;
  const beside = chars.map((c, i) => ({ c, i })).filter(({ c }) => c.at >= from - slack && c.at <= to + slack && KANJI.test(c.char));
  let first: number;
  let last: number;
  if (beside.length) {
    // the stretch of consecutive kanji nearest the middle
    const nearest = beside.reduce((a, b) => (Math.abs(b.c.at - middle) < Math.abs(a.c.at - middle) ? b : a));
    first = last = nearest.i;
    const inside = new Set(beside.map((b) => b.i));
    while (inside.has(first - 1)) first--;
    while (inside.has(last + 1)) last++;
  } else {
    let best = -1;
    let distance = Infinity;
    for (const [i, c] of chars.entries()) {
      const d = Math.abs(c.at - middle);
      if (d < distance) {
        distance = d;
        best = i;
      }
    }
    if (distance > em) return undefined;
    first = last = best;
  }
  const offset = (i: number) => chars.slice(0, i).reduce((n, c) => n + c.char.length, 0);
  return { start: offset(first), end: offset(last + 1) };
}

/** Adds a reading to a line's furigana unless one already covers an overlapping span (the first read wins). */
export function addRuby(list: MangaRuby[], ruby: MangaRuby): void {
  if (list.some((r) => r.line === ruby.line && r.start < ruby.end && ruby.start < r.end)) return;
  list.push(ruby);
  list.sort((a, b) => a.line - b.line || a.start - b.start);
}
