/**
 * The reader (wave 9, W46): texts and books read on mitaii's own reader page, with the same word
 * colouring, popup and mining as subtitles. What is stored for each one.
 */

/**
 * Where a text came from: pasted or a `.txt` file, an `.html` file, a `.md` file, an `.epub` book;
 * wave 10 (W52): a web page cleaned into an article (READ-02), a `.pdf` file's text (READ-04).
 */
export type DocKind = 'text' | 'html' | 'markdown' | 'epub' | 'article' | 'pdf';

/** The web page an article came from (READ-02). */
export interface DocSource {
  url: string;
  /** The site's own name, when the page gives it; else its host. */
  site?: string;
  byline?: string;
}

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
  /**
   * Per chapter: its title (empty when it has none) and its number of characters; for a PDF
   * (READ-04) also the pages it holds (first and last, counted from 1).
   */
  chapters: { title: string; chars: number; pages?: [number, number] }[];
  toc: TocEntry[];
  /** Characters in the whole text, without spaces. */
  chars: number;
  /** The book's page progression (EPUB spine); right-to-left books default to vertical text. */
  direction?: 'ltr' | 'rtl';
  /** Pictures from the web in the text, which are only loaded when the learner asks. */
  remoteImages?: number;
  /** Size of what is stored, in bytes, for the list. */
  bytes?: number;
  /** READ-02: the page an article was taken from. */
  source?: DocSource;
  /** W65 (READ-17): a web novel: its own address, each chapter's, and the next chapter's when there is one. */
  novel?: { work: string; urls: string[]; next?: string };
  /** W65: when its content last changed after it was opened (a chapter or a translation added), for backups. */
  edited?: number;
  /** W65 (READ-14): a translation shown beside the text. */
  parallel?: ParallelFacts;
}

/** W65 (READ-14): the translation of a text: whose it is, and in which language. */
export interface ParallelFacts {
  lang: string;
  /** From a file the learner chose, or made by machine translation, a chapter at a time. */
  from: 'file' | 'machine';
  title?: string;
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
  /** READ-05: pages turned one at a time instead of scrolling. */
  paged: boolean;
}

/** Where the learner is in a text (READ-07). */
export interface Position {
  chapter: number;
  /** Index of the first paragraph on screen. */
  block: number;
  /** The share of the chapter before it (for the progress shown in the list). */
  share?: number;
  /**
   * READ-05: the first character on screen, counted in the paragraph's text, so the same words come
   * back first after a change of view, size or orientation (not only the same paragraph).
   */
  offset?: number;
}

/** Highlight colours (READ-07): few, so each can mean something to the learner. */
export const MARK_COLOURS = ['yellow', 'green', 'blue', 'pink'] as const;
export type MarkColour = (typeof MARK_COLOURS)[number];

/**
 * A bookmark (a place) or a highlight (a span of text), either with a note (READ-07). Kept with the
 * text's reading state, so it goes wherever the text goes (backups, READ-21).
 */
export interface ReaderMark {
  id: string;
  kind: 'bookmark' | 'highlight';
  chapter: number;
  block: number;
  /** Where in the paragraph's text: a highlight's span, or a bookmark's first character. */
  start: number;
  /** In `endBlock` when the highlight runs on into later paragraphs, else in `block`. */
  end: number;
  /** The paragraph a highlight ends in, when not `block`. */
  endBlock?: number;
  colour?: MarkColour;
  note?: string;
  /** The words highlighted, or the beginning of the place bookmarked, as shown in the list. */
  text: string;
  created: number;
  updated?: number;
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
  /** READ-07: bookmarks, highlights and notes. */
  marks?: ReaderMark[];
  /** READ-07: time spent reading this text, in milliseconds (counted while the page is used). */
  readingMs?: number;
  /** READ-08: the share of the text's words known when last worked out, for the list of texts. */
  known?: number;
}

export const emptyReadingState = (id: string): ReadingState => ({ id, read: {}, readChars: 0, marked: {}, markedWords: 0 });
