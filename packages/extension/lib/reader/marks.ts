/**
 * Bookmarks, highlights and notes (READ-07), and the time spent reading: pure functions over
 * `ReadingState`, so what is stored only changes through them (and is tested on its own).
 *
 * A mark points into the text the way a card's "where it was read" does: chapter, paragraph, and
 * characters of the paragraph's running text (without ruby readings, as the analyser reads it).
 * Paragraphs are numbered from the clean HTML kept for the text, which never changes once stored,
 * so a mark stays on its words through any change of look, view or language.
 */
import type { MarkColour, ReaderMark, ReadingState } from './types.ts';
import { MARK_COLOURS } from './types.ts';

/** Longest note kept; longer text is cut (a note is a few lines, not an essay). */
export const MAX_NOTE = 4000;
/** The words shown for a mark in the list. */
const QUOTE_CHARS = 140;

export const isMarkColour = (value: unknown): value is MarkColour => typeof value === 'string' && (MARK_COLOURS as readonly string[]).includes(value);

export function newMarkId(now = Date.now()): string {
  return `m${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** The text shown for a mark: its words, shortened, on one line. */
export function quote(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  const chars = [...one];
  return chars.length > QUOTE_CHARS ? `${chars.slice(0, QUOTE_CHARS - 1).join('')}…` : one;
}

/** Marks in reading order: by chapter, paragraph, then place in the paragraph. */
export function sortMarks(marks: readonly ReaderMark[]): ReaderMark[] {
  return [...marks].sort((a, b) => a.chapter - b.chapter || a.block - b.block || a.start - b.start || a.created - b.created);
}

export function marksOf(state: Pick<ReadingState, 'marks'>): ReaderMark[] {
  return sortMarks(state.marks ?? []);
}

/** A stored mark made whole and safe (from a backup or an older version). Undefined when unusable. */
export function normalizeMark(value: unknown): ReaderMark | undefined {
  const m = value as Partial<ReaderMark> | null;
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || (m.kind !== 'bookmark' && m.kind !== 'highlight')) return undefined;
  const int = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined);
  const chapter = int(m.chapter);
  const block = int(m.block);
  const start = int(m.start) ?? 0;
  const endBlock = int(m.endBlock);
  const across = endBlock !== undefined && block !== undefined && endBlock > block;
  const end = across ? (int(m.end) ?? 0) : Math.max(start, int(m.end) ?? start);
  if (chapter === undefined || block === undefined) return undefined;
  if (m.kind === 'highlight' && !across && end <= start) return undefined;
  return {
    id: m.id,
    kind: m.kind,
    chapter,
    block,
    start,
    end,
    ...(across && m.kind === 'highlight' && { endBlock }),
    ...(isMarkColour(m.colour) && { colour: m.colour }),
    ...(typeof m.note === 'string' && m.note.trim() && { note: m.note.slice(0, MAX_NOTE) }),
    text: typeof m.text === 'string' ? quote(m.text) : '',
    created: typeof m.created === 'number' ? m.created : 0,
    ...(typeof m.updated === 'number' && { updated: m.updated }),
  };
}

/** Adds a mark. A highlight over exactly the same words as another takes its place (new colour). */
export function addMark(state: ReadingState, mark: ReaderMark): ReadingState {
  const clean = normalizeMark(mark);
  if (!clean) return state;
  const sameSpan = (m: ReaderMark) => m.kind === 'highlight' && clean.kind === 'highlight' && m.chapter === clean.chapter && m.block === clean.block && m.start === clean.start && m.end === clean.end && (m.endBlock ?? m.block) === (clean.endBlock ?? clean.block);
  const others = (state.marks ?? []).filter((m) => !sameSpan(m));
  const same = (state.marks ?? []).find(sameSpan);
  const kept = same ? { ...clean, id: same.id, note: clean.note ?? same.note, created: same.created, updated: clean.created } : clean;
  return { ...state, marks: sortMarks([...others, kept]) };
}

/** Changes a mark's colour or note; an empty note removes it. */
export function updateMark(state: ReadingState, id: string, change: { colour?: MarkColour; note?: string }, now = Date.now()): ReadingState {
  const marks = (state.marks ?? []).map((m) => {
    if (m.id !== id) return m;
    const next: ReaderMark = { ...m, updated: now };
    if (change.colour !== undefined && isMarkColour(change.colour)) next.colour = change.colour;
    if (change.note !== undefined) {
      const note = change.note.slice(0, MAX_NOTE);
      if (note.trim()) next.note = note;
      else delete next.note;
    }
    return next;
  });
  return { ...state, marks };
}

export function removeMark(state: ReadingState, id: string): ReadingState {
  return { ...state, marks: (state.marks ?? []).filter((m) => m.id !== id) };
}

/** Whether a paragraph already has a bookmark (the bookmark button then takes it away). */
export function bookmarkAt(state: Pick<ReadingState, 'marks'>, chapter: number, block: number): ReaderMark | undefined {
  return (state.marks ?? []).find((m) => m.kind === 'bookmark' && m.chapter === chapter && m.block === block);
}

// ------------------------------------------------------------------ reading time

/** A gap longer than this between two signs of reading (scrolling, a key, a word) is not counted. */
export const IDLE_MS = 2 * 60_000;

/**
 * Time read, added from one tick to the next: only while the page is shown and the learner did
 * something within `IDLE_MS` (or the text is being read aloud). Never more than the tick itself.
 */
export function readingTimeToAdd(sinceLastTick: number, sinceActivity: number, visible: boolean, aloud = false): number {
  if (!visible || sinceLastTick <= 0) return 0;
  if (!aloud && sinceActivity > IDLE_MS) return 0;
  return Math.min(sinceLastTick, IDLE_MS);
}

export function addReadingTime(state: ReadingState, ms: number): ReadingState {
  if (!(ms > 0)) return state;
  return { ...state, readingMs: (state.readingMs ?? 0) + Math.round(ms) };
}

/** Totals over every text: time, characters and words read. */
export function readingTotals(states: readonly Pick<ReadingState, 'readingMs' | 'readChars' | 'readWords'>[]): { ms: number; chars: number; words: number } {
  return states.reduce((t, s) => ({ ms: t.ms + (s.readingMs ?? 0), chars: t.chars + (s.readChars ?? 0), words: t.words + (s.readWords ?? 0) }), { ms: 0, chars: 0, words: 0 });
}
