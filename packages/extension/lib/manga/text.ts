/**
 * A block's text as the analyser reads it (MANGA-05): the columns (or lines) of one bubble are one
 * sentence, so they are joined before tokenising, without a space in Japanese and Chinese, with one in
 * spaced languages (a word hyphenated at a line end is joined back). Each line keeps where its text
 * went, so the words found in the joined text can be drawn over the right line.
 *
 * Furigana read beside the text (MANGA-04) become spans of the joined text, as the reader's `<ruby>`
 * does (lib/reader/words.ts `rubyReading`), to choose the word's reading.
 */
import type { RubySpan } from '../reader/dom-text.ts';
import { evenLines } from './mokuro.ts';
import { blockLines, type MangaBlock } from './types.ts';

/** Where a line's text sits in the joined text. */
export interface LinePart {
  line: number;
  /** Offsets in the line's own text (what is shown). */
  from: number;
  to: number;
  /** Offset of `from` in the joined text. */
  start: number;
}

export interface JoinedText {
  text: string;
  parts: LinePart[];
}

/** Languages written without spaces between words. */
export const UNSPACED = /^(ja|zh|yue|th|lo|km|my)(-|$)/i;

/** Joins a block's lines (its correction if any) into one text for the analyser. */
export function joinBlock(block: Pick<MangaBlock, 'lines' | 'corrected'>, lang: string): JoinedText {
  return joinLines(blockLines(block as MangaBlock), lang);
}

export function joinLines(lines: readonly string[], lang: string): JoinedText {
  const spaced = !UNSPACED.test(lang);
  let text = '';
  const parts: LinePart[] = [];
  lines.forEach((raw, line) => {
    let from = 0;
    let to = raw.length;
    while (from < to && /\s/.test(raw[from]!)) from++;
    while (to > from && /\s/.test(raw[to - 1]!)) to--;
    if (from >= to) return;
    if (spaced && text) {
      // "Wort-" + "ende": a hyphen at the end of a line before a lower-case letter joins the word.
      const next = raw[from]!;
      if (text.endsWith('-') && /\p{Ll}/u.test(next) && /\p{L}-$/u.test(text)) {
        text = text.slice(0, -1);
        const prev = parts.at(-1);
        if (prev) prev.to = Math.max(prev.from, prev.to - 1);
      } else text += ' ';
    }
    parts.push({ line, from, to, start: text.length });
    text += raw.slice(from, to);
  });
  return { text, parts };
}

/** A joined-text offset's line and offset in that line, or undefined in a joining space. */
export function lineAt(joined: JoinedText, offset: number): { line: number; at: number } | undefined {
  for (const p of joined.parts) {
    if (offset >= p.start && offset < p.start + (p.to - p.from)) return { line: p.line, at: p.from + offset - p.start };
  }
  return undefined;
}

/**
 * The block's furigana as spans of the joined text (READ-18's rule then picks the reading). Furigana
 * belong to the text as read: a line the learner corrected keeps them only if it is unchanged.
 */
export function rubySpansOf(block: Pick<MangaBlock, 'lines' | 'corrected' | 'ruby'>, joined: JoinedText): RubySpan[] {
  const out: RubySpan[] = [];
  for (const r of block.ruby ?? []) {
    if (block.corrected && block.corrected[r.line] !== block.lines[r.line]) continue;
    const part = joined.parts.find((p) => p.line === r.line);
    if (!part || !r.reading.trim()) continue;
    const from = Math.max(r.start, part.from);
    const to = Math.min(r.end, part.to);
    if (to <= from) continue;
    out.push({ start: part.start + from - part.from, end: part.start + to - part.from, reading: r.reading.trim() });
  }
  return out.sort((a, b) => a.start - b.start);
}

export interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** A line's outline as an upright rectangle (any corner order). */
export function quadRect(quad: readonly (readonly [number, number])[]): Rect {
  const xs = quad.map((p) => p[0]);
  const ys = quad.map((p) => p[1]);
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}

/**
 * Where each line shown is drawn, in page pixels: from the line outlines, or (for a correction with
 * another number of lines) by dividing the block evenly.
 */
export function lineRects(block: MangaBlock): Rect[] {
  const lines = blockLines(block);
  const coords = block.linesCoords.length === lines.length ? block.linesCoords : evenLines(block.box, lines.length, block.vertical);
  return coords.map(quadRect);
}

/** The text size that fits `chars` characters along a line drawn in `rect` (vertical: down the column). */
export function fitFontSize(rect: Rect, chars: number, vertical: boolean): number {
  const along = vertical ? rect.y2 - rect.y1 : rect.x2 - rect.x1;
  const across = vertical ? rect.x2 - rect.x1 : rect.y2 - rect.y1;
  const n = Math.max(1, chars);
  return Math.max(4, Math.min(along / n, across * 1.15));
}
