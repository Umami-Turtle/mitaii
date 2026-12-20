/**
 * Reading progress (READ-07, part): where the learner is, how far through the text, and the
 * characters and words read; and which paragraphs "Mark page as read" already counted (READ-16).
 * Pure functions over `ReadingState`, so the stored record only changes through them.
 */
import type { Position, ReadingState } from './types.ts';

/** How far through the whole text a position is, 0–1: the chapters before it, then the part of its chapter. */
export function progressOf(chapterChars: readonly number[], chapter: number, inChapter: number): number {
  const total = chapterChars.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  const before = chapterChars.slice(0, chapter).reduce((a, b) => a + b, 0);
  const here = (chapterChars[chapter] ?? 0) * Math.min(1, Math.max(0, inChapter));
  return Math.min(1, (before + here) / total);
}

/** The share of a chapter before a paragraph, by characters. */
export function shareBefore(blockChars: readonly number[], block: number): number {
  const total = blockChars.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  return blockChars.slice(0, Math.max(0, block)).reduce((a, b) => a + b, 0) / total;
}

/** Paragraphs scrolled past count as read, each once: adds them and their characters and words. */
export function addRead(state: ReadingState, chapter: number, blocks: readonly { index: number; chars: number; words: number }[]): { state: ReadingState; chars: number; words: number } {
  const done = new Set(state.read[chapter] ?? []);
  const fresh = blocks.filter((b) => !done.has(b.index));
  if (!fresh.length) return { state, chars: 0, words: 0 };
  for (const b of fresh) done.add(b.index);
  const chars = fresh.reduce((n, b) => n + b.chars, 0);
  const words = fresh.reduce((n, b) => n + b.words, 0);
  return {
    state: { ...state, read: { ...state.read, [chapter]: [...done].sort((a, b) => a - b) }, readChars: state.readChars + chars, readWords: (state.readWords ?? 0) + words },
    chars,
    words,
  };
}

/** Of these paragraphs, those "Mark page as read" has not counted yet; and the state with them counted. */
export function markOnce(state: ReadingState, chapter: number, blocks: readonly number[], words: number): { fresh: number[]; state: ReadingState } {
  const done = new Set(state.marked[chapter] ?? []);
  const fresh = [...new Set(blocks)].filter((b) => !done.has(b)).sort((a, b) => a - b);
  if (!fresh.length) return { fresh, state };
  for (const b of fresh) done.add(b);
  return { fresh, state: { ...state, marked: { ...state.marked, [chapter]: [...done].sort((a, b) => a - b) }, markedWords: state.markedWords + words } };
}

/**
 * The remembered position, kept inside the text's chapters, with its first character (READ-05) and
 * the share of the chapter before it, which belong only to the chapter they were taken in.
 */
export function startPosition(position: Position | undefined, chapters: number): Position {
  if (!position || !chapters) return { chapter: 0, block: 0 };
  const chapter = Math.min(Math.max(0, Math.floor(position.chapter)), chapters - 1);
  const at: Position = { chapter, block: Math.max(0, Math.floor(position.block)) };
  if (chapter !== position.chapter) return at;
  if (position.offset !== undefined && Number.isFinite(position.offset) && position.offset > 0) at.offset = Math.floor(position.offset);
  if (position.share !== undefined && Number.isFinite(position.share)) at.share = Math.min(1, Math.max(0, position.share));
  return at;
}
