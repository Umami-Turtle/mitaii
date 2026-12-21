/**
 * The text of one manga page, shared by the manga reader (`lib/manga`, `entrypoints/manga`) and the
 * page reader that finds and reads the text in a scan (`lib/ocr/manga`). The shape follows Mokuro's
 * `.mokuro` files (pages → blocks with a box, a direction, line boxes and line texts), so an imported
 * Mokuro volume and a page mitaii read itself are stored and shown the same way (MANGA-02, MANGA-14).
 *
 * All coordinates are in the page image's own pixels, origin top left.
 */

/** A point `[x, y]`. */
export type MangaPoint = [number, number];

/** A line's outline: four corners, clockwise from top left of the text as read. */
export type MangaQuad = [MangaPoint, MangaPoint, MangaPoint, MangaPoint];

/** Furigana read apart from the main text (MANGA-04): the reading over `[start, end)` of one line. */
export interface MangaRuby {
  /** Index into `lines`. */
  line: number;
  /** UTF-16 offsets into that line's text. */
  start: number;
  end: number;
  reading: string;
}

/** One text block: usually a speech bubble or a caption box. */
export interface MangaBlock {
  /** `[x1, y1, x2, y2]`: left, top, right, bottom. */
  box: [number, number, number, number];
  /** Vertical columns (read top to bottom, columns right to left) rather than horizontal lines. */
  vertical: boolean;
  /** Typical character size in pixels, as Mokuro gives it; 0 when unknown. */
  fontSize: number;
  /** One outline per entry of `lines`, in reading order. */
  linesCoords: MangaQuad[];
  /** The text as read, one entry per column or line, in reading order. */
  lines: string[];
  /** Furigana found beside the main text, when it was read separately. */
  ruby?: MangaRuby[];
  /**
   * The learner's correction (MANGA-09), replacing `lines` for lookup, cards and word lists. The
   * original reading stays in `lines` so the correction can be undone.
   */
  corrected?: string[];
  /** 0–1, when the reader gives one: low values are shown as doubtful (like ACQ-08). */
  confidence?: number;
  /**
   * W59 (MANGA-12): a sound effect or a side note over the art, not dialogue. Read with a low
   * `confidence`; shown only while "Sound effects and side notes" is on, marked as unsure.
   */
  side?: boolean;
}

export interface MangaPageText {
  /** The image size the coordinates refer to. */
  width: number;
  height: number;
  blocks: MangaBlock[];
  /** Where the text came from. */
  source: 'mokuro' | 'ocr';
  /** Which reader and model produced it (e.g. `"mokuro 0.2.1"`, `"ppocr-v6-small"`), for re-reading later. */
  engine?: string;
  /** When it was read, ms since the epoch. */
  at?: number;
  /** W59 (MANGA-12): sound effects and side notes were looked for (blocks with `side`). */
  sideText?: boolean;
}

/** The text of a block as the learner should see it: their correction if any, joined for tokenising. */
export function blockLines(block: MangaBlock): string[] {
  return block.corrected ?? block.lines;
}
