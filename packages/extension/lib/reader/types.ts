/**
 * The reader (wave 9, W46): texts and books read on mitaii's own reader page, with the same word
 * colouring, popup and mining as subtitles. What is stored for each one.
 */

/** Where a text came from: pasted or a `.txt` file, an `.html` file, a `.md` file, an `.epub` book. */
export type DocKind = 'text' | 'html' | 'markdown' | 'epub';

/** One entry of a book's table of contents. */
export interface TocEntry {
  title: string;
  /** Index of the chapter (spine item) it points into. */
  chapter: number;
  /** The place inside the chapter (`id` of an element, stored as `data-anchor`), when the entry has one. */
  anchor?: string;
  /** 0 for the top level. */
  depth: number;
}

/** What the start screen lists, and what the reader needs before the first chapter. */
export interface ReaderDoc {
  id: string;
  kind: DocKind;
  title: string;
  author?: string;
  /** The language the text is read in (the learner can change it). */
  lang: string;
  created: number;
  /** Last opened. */
  opened: number;
  /** Per chapter: its title (empty when it has none) and its number of characters. */
  chapters: { title: string; chars: number }[];
  toc: TocEntry[];
  /** Characters in the whole text, without spaces. */
  chars: number;
  /** The book's page progression (EPUB spine); right-to-left books default to vertical text. */
  direction?: 'ltr' | 'rtl';
  /** Pictures from the web in the text, which are only loaded when the learner asks. */
  remoteImages?: number;
  /** Size of what is stored, in bytes, for the list. */
  bytes?: number;
}

export type ReaderTheme = 'light' | 'dark' | 'sepia';
export type ReaderFont = 'serif' | 'sans';

/** Typography (READ-06), remembered per book and text. */
export interface Look {
  /** Text size in CSS pixels. */
  fontSize: number;
  lineHeight: number;
  /** Line length, in characters (em). */
  width: number;
  theme: ReaderTheme;
  font: ReaderFont;
  /** Top-to-bottom, right-to-left columns (READ-05); only offered for Japanese and Chinese. */
  vertical: boolean;
  /** Load pictures from the web in this text (off unless asked). */
  remoteImages: boolean;
}

/** Where the learner is in a text (READ-07). */
export interface Position {
  chapter: number;
  /** Index of the first paragraph on screen. */
  block: number;
  /** The share of the chapter before it (for the progress shown in the list). */
  share?: number;
}

/** What is remembered while reading a text, kept apart from the text itself. */
export interface ReadingState {
  id: string;
  position?: Position;
  look?: Look;
  /** Paragraphs read (scrolled past), by chapter. */
  read: Record<number, number[]>;
  /** Characters in the paragraphs read. */
  readChars: number;
  /** Words in the paragraphs read (for Japanese and Chinese, characters without punctuation). */
  readWords?: number;
  /** Paragraphs already counted by "Mark page as read" (READ-16), by chapter: each counts once. */
  marked: Record<number, number[]>;
  /** Words counted by "Mark page as read" so far. */
  markedWords: number;
}

export const emptyReadingState = (id: string): ReadingState => ({ id, read: {}, readChars: 0, marked: {}, markedWords: 0 });
