/**
 * The manga library (MANGA-01): what is kept for each series, volume and page, and what is remembered
 * while reading (MANGA-07, progress). The page text itself is `MangaPageText` (types.ts, shared with
 * the page reader in lib/ocr/manga).
 */
import type { Direction } from './order.ts';
import type { MangaPageText } from './types.ts';

export type { Direction };

/** Where a volume came from. */
export type VolumeSource = 'cbz' | 'cbr' | 'folder' | 'images' | 'epub' | 'pdf';

export interface MangaSeries {
  id: string;
  title: string;
  created: number;
}

export interface MangaVolume {
  id: string;
  series: string;
  /** The volume's own title (the file or folder name, tidied); the series title is on the series. */
  title: string;
  /** The volume number, guessed from the name and editable. */
  number?: number;
  lang: string;
  /** Page order: right to left (Japanese manga) or left to right (MANGA-13). */
  direction: Direction;
  source: VolumeSource;
  pages: number;
  /** Size of the pictures kept, in bytes. */
  bytes: number;
  /** Pages with text (imported from Mokuro or read from the picture). */
  textPages: number;
  created: number;
  opened: number;
  /** Mokuro's own name for the volume, when its text came from Mokuro. */
  mokuro?: string;
  /** Restored from a backup in a browser without its pictures: the files are to be added again. */
  missing?: boolean;
  /** W59 (READ-24), W65 (OCR-08): pages of text rather than a comic (a scanned book, a screenshot, a sign). */
  document?: boolean;
  /** W65 (OCR-08): the pictures pasted on one day, each a page. */
  screenshots?: boolean;
}

export interface MangaPage {
  volume: string;
  index: number;
  /** The picture's path in what was imported (for matching Mokuro text). */
  name: string;
  blob: Blob;
  width: number;
  height: number;
}

/** A page's text as stored: by volume and page. */
export interface StoredPageText {
  volume: string;
  index: number;
  text: MangaPageText;
}

export type PageView = 'single' | 'spread' | 'scroll';
export type PageFit = 'width' | 'height' | 'original';

/** What is remembered while reading a volume. */
export interface MangaReading {
  id: string;
  /** The page shown first (in spread view, the first page of the spread). */
  page: number;
  view: PageView;
  fit: PageFit;
  /** Spreads start with the first page alone (a cover), so facing pages stay together. */
  coverAlone: boolean;
  /** Pages read (turned past), each once. */
  read: number[];
  /** Characters in the text of the pages read. */
  readChars: number;
  /** Pages already counted by "Mark page as read". */
  marked: number[];
  markedWords: number;
}

export const emptyMangaReading = (id: string): MangaReading => ({ id, page: 0, view: 'single', fit: 'height', coverAlone: true, read: [], readChars: 0, marked: [], markedWords: 0 });

/**
 * Which pages a job reads (W59): those without text (`missing`, the default), those read from their
 * pictures before manga-ocr was downloaded (`better`), or every page read from its picture (`all`:
 * after the volume's language changed). Pages imported from Mokuro and pages with a correction are
 * never read again.
 */
export type ReadJobMode = 'missing' | 'better' | 'all';

/** Reading a whole volume's pictures in the background (MANGA-02 through lib/ocr/manga). */
export interface ReadJob {
  volume: string;
  state: 'running' | 'paused' | 'done' | 'failed';
  /** W59: which pages (default `missing`). */
  mode?: ReadJobMode;
  /** Pages read so far, and pages with no text when the job started. */
  done: number;
  total: number;
  /** The next page to try. */
  next: number;
  error?: string;
  at: number;
}

/** The learner's last choices, used for a new volume. */
export interface MangaPrefs {
  view: PageView;
  fit: PageFit;
  showText: boolean;
  /** W59 (MANGA-12): sound effects and side notes shown (marked as unsure). */
  sideText?: boolean;
}

export const DEFAULT_MANGA_PREFS: MangaPrefs = { view: 'single', fit: 'height', showText: false, sideText: false };
