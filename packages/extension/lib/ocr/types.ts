/**
 * Shared shapes of the burned-in subtitle reader (docs/burned-in-subtitles.md): video frames in,
 * subtitle cues out. Nothing here touches the browser, so the same code runs in an offscreen
 * document, a background page, a worker, or Node in the tests.
 */

/** Pixels as a canvas gives them (`getImageData`): RGBA, row by row, 4 bytes a pixel. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** One sampled video frame and where it sits on the video's clock, in seconds. */
export interface Frame extends RgbaImage {
  time: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One line of text an engine read, with where it is in the image it was given. */
export interface OcrLine {
  text: string;
  /** 0–1: the engine's confidence. */
  score: number;
  box: Rect;
}

/** Any text recogniser: the image is the subtitle band, already cut out of the frame. */
export interface OcrEngine {
  recognize(image: RgbaImage): Promise<OcrLine[]>;
}

/** What was read at one moment: `text` is empty when no subtitle was on screen. */
export interface Reading {
  time: number;
  text: string;
  score: number;
}

/** A subtitle line read from the picture, in seconds; `toEngineCues` (cues.ts) turns it into the engine's `Cue`. */
export interface OcrCue {
  start: number;
  end: number;
  text: string;
  /** Mean confidence of the readings the text came from. */
  score: number;
}

/**
 * W39 ↔ W38: how cues read ahead of playback (lib/ocr/ahead) reach the live track (live.ts
 * `PictureReading`). Cues handed in are final; the stretch they account for is not read again live,
 * so the line is on screen the moment it appears there. Times in seconds.
 */
export interface AheadTarget {
  /** Final cues read ahead, and the stretch of the video they account for (lines or none). */
  addAhead(cues: readonly OcrCue[], covered: { start: number; end: number }): void;
  /** Stretches already read (live or ahead), sorted, and the band found, as shares of the part drawn. */
  aheadState(): {
    covered: readonly { start: number; end: number }[];
    band?: Rect;
    stopped: boolean;
    /** W41: live reading has reads under way or waiting (the recogniser is shared: reading ahead waits then). */
    busy?: boolean;
  };
}
