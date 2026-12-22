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

// ------------------------------------------------------------------ small kana (W59)

/** Kana with a small form, and that form (ゃ in きょう, っ in ちょっと). */
export const SMALL_KANA: Readonly<Record<string, string>> = {
  あ: 'ぁ', い: 'ぃ', う: 'ぅ', え: 'ぇ', お: 'ぉ', つ: 'っ', や: 'ゃ', ゆ: 'ゅ', よ: 'ょ',
  ア: 'ァ', イ: 'ィ', ウ: 'ゥ', エ: 'ェ', オ: 'ォ', ツ: 'ッ', ヤ: 'ャ', ユ: 'ュ', ヨ: 'ョ',
};

/** Marks and small kana the recogniser leaves out of a column turned sideways (W65). */
export const LOST_MARKS = /^[、。，．・っゃゅょぁぃぅぇぉッャュョァィゥェォ]$/u;

/**
 * W65 (READ-24): the places in a column where a character is missing from the reading: two characters
 * read lie clearly more than one character apart, or the last one ends before the column does. Each is
 * given with the index it would have in the text and the stretch of the column to look at.
 */
export function holes(chars: readonly PlacedChar[], end: number, em: number): { index: number; from: number; to: number }[] {
  const out: { index: number; from: number; to: number }[] = [];
  for (let i = 1; i < chars.length; i++) {
    const [a, b] = [chars[i - 1]!.at, chars[i]!.at];
    if (b - a >= em * 1.55 && b - a <= em * 2.6) out.push({ index: i, from: a + em * 0.45, to: b - em * 0.45 });
  }
  const last = chars.at(-1);
  if (last && end - last.at >= em * 0.85 && end - last.at <= em * 2.2) out.push({ index: chars.length, from: last.at + em * 0.45, to: end });
  return out;
}

/** One glyph along a line: `[a, b)` along its axis, and its ink's extent across. */
export interface GlyphCell {
  a: number;
  b: number;
  across: number;
}

/**
 * The glyphs along a line of `length` pixels, from where its ink is: `inked(i)` gives the ink's extent
 * across at position `i` (`[lo, hi]`, or undefined when the position holds no ink). Pieces are joined
 * back while they fit in about one square glyph of size `em` (こ, ニ and ミ have gaps between their
 * strokes); a small mark (a dakuten beside its kana, not a stroke across it) goes with the nearer
 * neighbour. W49's `stackUpright` cut furigana the same way.
 */
export function glyphCells(length: number, inked: (i: number) => [number, number] | undefined, em: number): GlyphCell[] {
  const pieces: { a: number; b: number; lo: number; hi: number }[] = [];
  for (let i = 0; i < length; i++) {
    const span = inked(i);
    if (!span) continue;
    const last = pieces.at(-1);
    if (last && last.b === i) {
      last.b = i + 1;
      last.lo = Math.min(last.lo, span[0]);
      last.hi = Math.max(last.hi, span[1]);
    } else pieces.push({ a: i, b: i + 1, lo: span[0], hi: span[1] });
  }
  for (let i = 0; i < pieces.length && pieces.length > 1; i++) {
    const p = pieces[i]!;
    if (p.b - p.a >= em * 0.35 || p.hi - p.lo + 1 >= em * 0.5) continue;
    const before = i > 0 ? p.a - pieces[i - 1]!.b : Infinity;
    const after = i < pieces.length - 1 ? pieces[i + 1]!.a - p.b : Infinity;
    const into = after < before ? pieces[i + 1]! : pieces[i - 1]!;
    into.a = Math.min(into.a, p.a);
    into.b = Math.max(into.b, p.b);
    into.lo = Math.min(into.lo, p.lo);
    into.hi = Math.max(into.hi, p.hi);
    pieces.splice(i--, 1);
  }
  const cells: { a: number; b: number; lo: number; hi: number }[] = [];
  for (const p of pieces) {
    const last = cells.at(-1);
    if (last && p.b - last.a <= em * 1.15) {
      last.b = p.b;
      last.lo = Math.min(last.lo, p.lo);
      last.hi = Math.max(last.hi, p.hi);
    } else cells.push({ ...p });
  }
  return cells.map((c) => ({ a: c.a, b: c.b, across: c.hi - c.lo + 1 }));
}

/**
 * Small kana told by their size (MANGA-04, W59): the recogniser reads ょ as よ and っ as つ, which
 * changes the word (きよう is not きょう). A kana that has a small form and whose glyph is clearly
 * smaller than the line's characters (`small` of `em` or less, both ways) is written small. `at` is each
 * character's centre along the line, or undefined to pair characters and glyphs in order (when they
 * are as many). Characters already small, and every other character, are kept.
 */
export function smallKana(chars: readonly { char: string; at?: number }[], cells: readonly GlyphCell[], em: number, small = 0.7): string[] {
  const inOrder = chars.length === cells.length;
  return chars.map((c, i) => {
    const smallForm = SMALL_KANA[c.char];
    if (!smallForm) return c.char;
    let cell: GlyphCell | undefined;
    if (c.at !== undefined) {
      cell = cells.find((g) => c.at! >= g.a - em * 0.1 && c.at! < g.b + em * 0.1);
      if (!cell && inOrder) cell = cells[i];
    } else if (inOrder) cell = cells[i];
    if (!cell) return c.char;
    return cell.b - cell.a <= em * small && cell.across <= em * small ? smallForm : c.char;
  });
}
