/**
 * Moving through a volume (MANGA-07) and what counts as read: the spreads of a double-page view, the
 * pages turned past (each once, with their characters), and the pages "Mark page as read" counted
 * (READ-16 for manga). Pure functions, so the stored record only changes through them.
 */
import { blockLines, type MangaPageText } from './types.ts';
import type { MangaReading } from './library.ts';

/**
 * The spreads of a volume: pairs of facing pages. With `coverAlone` the first page stands alone (a
 * cover), so pages 2–3, 4–5… face each other as printed. A wide page (a printed double page) always
 * stands alone, and the pairing goes on after it.
 */
export function spreadsOf(sizes: readonly { width: number; height: number }[], coverAlone: boolean): number[][] {
  const out: number[][] = [];
  let i = 0;
  if (coverAlone && sizes.length) out.push([i++]);
  while (i < sizes.length) {
    const wide = (k: number) => sizes[k]!.width > sizes[k]!.height * 1.1;
    if (wide(i) || i + 1 >= sizes.length || wide(i + 1)) out.push([i++]);
    else {
      out.push([i, i + 1]);
      i += 2;
    }
  }
  return out;
}

/** Index of the spread holding a page. */
export function spreadOf(spreads: readonly number[][], page: number): number {
  const i = spreads.findIndex((s) => s.includes(page));
  return i < 0 ? 0 : i;
}

export function clampPage(page: number, pages: number): number {
  if (!pages) return 0;
  return Math.min(Math.max(0, Math.floor(Number.isFinite(page) ? page : 0)), pages - 1);
}

/** Characters on a page (its text as the learner reads it, without spaces). */
export function pageChars(text: MangaPageText | undefined): number {
  if (!text) return 0;
  let n = 0;
  // W59 (MANGA-12): sound effects and side notes do not count
  for (const b of text.blocks) if (!b.side) for (const line of blockLines(b)) for (const ch of line) if (!/\s/.test(ch)) n++;
  return n;
}

/** Pages turned past count as read, each once: adds them and their characters. */
export function addReadPages(state: MangaReading, pages: readonly number[], charsOf: (page: number) => number): { state: MangaReading; chars: number } {
  const done = new Set(state.read);
  const fresh = [...new Set(pages)].filter((p) => p >= 0 && !done.has(p));
  if (!fresh.length) return { state, chars: 0 };
  for (const p of fresh) done.add(p);
  const chars = fresh.reduce((n, p) => n + charsOf(p), 0);
  return { state: { ...state, read: [...done].sort((a, b) => a - b), readChars: state.readChars + chars }, chars };
}

/** Of these pages, those "Mark page as read" has not counted yet; and the state with them counted. */
export function markPagesOnce(state: MangaReading, pages: readonly number[], words: number): { fresh: number[]; state: MangaReading } {
  const done = new Set(state.marked);
  const fresh = [...new Set(pages)].filter((p) => !done.has(p)).sort((a, b) => a - b);
  if (!fresh.length) return { fresh, state };
  for (const p of fresh) done.add(p);
  return { fresh, state: { ...state, marked: [...done].sort((a, b) => a - b), markedWords: state.markedWords + words } };
}

/** How far through the volume, 0–1: the pages read, or the place when nothing is read yet. */
export function volumeProgress(state: Pick<MangaReading, 'read' | 'page'>, pages: number): number {
  if (!pages) return 0;
  return Math.min(1, Math.max(state.read.length, state.page) / pages);
}
