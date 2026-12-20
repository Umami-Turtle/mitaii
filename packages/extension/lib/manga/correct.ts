/**
 * Correcting a block's text in place (MANGA-09). The learner's text goes in `corrected`; the text as
 * read stays in `lines`, so a correction can always be taken back. One line per column (or line of
 * horizontal text): splitting a column is a new line, joining two is removing the line break.
 */
import { blockLines, type MangaBlock, type MangaPageText } from './types.ts';

/** The lines of an edited text: one per line typed, blank lines and outer spaces dropped. */
export function linesOf(edited: string): string[] {
  return edited
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The page with one block's text replaced. Returns the block's correction before the change (for undo),
 * and whether anything changed. Text equal to what was read removes the correction.
 */
export function correctBlock(text: MangaPageText, index: number, lines: readonly string[]): { text: MangaPageText; previous: string[] | undefined; changed: boolean } {
  const block = text.blocks[index];
  if (!block) return { text, previous: undefined, changed: false };
  const previous = block.corrected ? [...block.corrected] : undefined;
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  if (!clean.length || same(clean, blockLines(block))) return { text, previous, changed: false };
  const next: MangaBlock = { ...block };
  if (same(clean, block.lines)) delete next.corrected;
  else next.corrected = clean;
  return { text: { ...text, blocks: text.blocks.map((b, i) => (i === index ? next : b)) }, previous, changed: true };
}

/** Puts a block's earlier correction back (undefined: the text as read). */
export function restoreBlock(text: MangaPageText, index: number, previous: readonly string[] | undefined): MangaPageText {
  const block = text.blocks[index];
  if (!block) return text;
  const next: MangaBlock = { ...block };
  if (previous?.length) next.corrected = [...previous];
  else delete next.corrected;
  return { ...text, blocks: text.blocks.map((b, i) => (i === index ? next : b)) };
}

/** Splits line `line` at `at` into two lines (a column read as one that is two). */
export function splitLine(lines: readonly string[], line: number, at: number): string[] {
  const l = lines[line];
  if (l === undefined || at <= 0 || at >= l.length) return [...lines];
  return [...lines.slice(0, line), l.slice(0, at), l.slice(at), ...lines.slice(line + 1)];
}

/** Joins line `line` with the next one (one column read as two). */
export function joinWithNext(lines: readonly string[], line: number): string[] {
  if (line < 0 || line >= lines.length - 1) return [...lines];
  return [...lines.slice(0, line), lines[line]! + lines[line + 1]!, ...lines.slice(line + 2)];
}
