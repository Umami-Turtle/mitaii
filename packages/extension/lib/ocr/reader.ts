/**
 * The burned-in subtitle reader: frames in, cues out.
 *
 * For each sampled frame: cut out the subtitle band, reduce it to a text mask (change.ts), and run
 * the recogniser only when the mask says the text changed. Unchanged frames repeat the last reading;
 * frames with no text pixels read as "no subtitle" without running it. Readings go to a `CueTracker`,
 * which merges them into cues. A forced re-read every `recheck` seconds guards against a change the
 * mask missed.
 */
import { compareMasks, textMask, type ChangeOptions, type MaskOptions, type TextMask } from './change.ts';
import { CueTracker, type CueOptions } from './cues.ts';
import { crop } from './image.ts';
import type { Frame, OcrCue, OcrEngine, OcrLine, Rect, Reading } from './types.ts';

/**
 * The part of the mask to compare next time: the lines just read, widened by two line heights each
 * side (a longer next line still overlaps it). With nothing read, the middle third of the band:
 * subtitles are centred, so any new one covers it.
 */
export function focusArea(lines: readonly OcrLine[], bandWidth: number, mask: TextMask): Rect {
  const s = mask.width / bandWidth;
  if (!lines.length) return { x: mask.width / 3, y: 0, width: mask.width / 3, height: mask.height };
  const x0 = Math.min(...lines.map((l) => l.box.x));
  const x1 = Math.max(...lines.map((l) => l.box.x + l.box.width));
  const h = Math.max(...lines.map((l) => l.box.height));
  return { x: Math.max(0, (x0 - 2 * h) * s), y: 0, width: Math.min(mask.width, (x1 - x0 + 4 * h) * s), height: mask.height };
}

export interface ReaderOptions {
  /** The subtitle band in frame pixels (band.ts `findBand` or `defaultBand`). */
  band: Rect;
  /** Seconds between the frames you push (0.25 for four a second). */
  interval: number;
  /** Re-read at least this often while text stays on screen, in seconds. */
  recheck?: number;
  mask?: MaskOptions;
  change?: ChangeOptions;
  cues?: Omit<CueOptions, 'interval'>;
  /** Joins the lines of one reading (two-line subtitles). */
  lineSeparator?: string;
}

export interface ReaderStats {
  frames: number;
  /** Frames the recogniser ran on. */
  recognised: number;
  /** Frames skipped because the band held no text pixels. */
  empty: number;
  /** Frames that repeated the previous reading. */
  reused: number;
  /** Milliseconds in the recogniser, and in everything else (cutting, masks, merging). */
  ocrMs: number;
  otherMs: number;
}

export class BurnedInReader {
  private readonly engine: OcrEngine;
  private options: ReaderOptions & { recheck: number; lineSeparator: string };
  private readonly tracker: CueTracker;
  private lastMask: TextMask | undefined;
  private lastText = '';
  private lastScore = 0;
  private lastOcrTime = -Infinity;
  /** Where to compare masks (mask pixels): around the lines last read, or the band's centre. */
  private focus: Rect | undefined;
  readonly stats: ReaderStats = { frames: 0, recognised: 0, empty: 0, reused: 0, ocrMs: 0, otherMs: 0 };

  constructor(engine: OcrEngine, options: ReaderOptions) {
    this.engine = engine;
    this.options = { recheck: 2, lineSeparator: '\n', ...options };
    this.tracker = new CueTracker({ ...options.cues, interval: options.interval });
  }

  /** Reads one frame. Push frames in time order. Returns what was read. */
  async push(frame: Frame): Promise<Reading> {
    const t0 = performance.now();
    this.stats.frames++;
    const band = crop(frame, this.options.band);
    const mask = textMask(band, this.options.mask);
    const state = compareMasks(this.lastMask, mask, this.options.change, this.focus);
    let reading: Reading;
    let ocrMs = 0;
    if (state === 'empty') {
      this.stats.empty++;
      this.lastMask = mask;
      this.lastText = '';
      this.lastScore = 1;
      this.focus = undefined;
      reading = { time: frame.time, text: '', score: 1 };
    } else if (state === 'same' && frame.time - this.lastOcrTime < this.options.recheck) {
      this.stats.reused++;
      reading = { time: frame.time, text: this.lastText, score: this.lastScore };
    } else {
      const o0 = performance.now();
      const lines: OcrLine[] = await this.engine.recognize(band);
      ocrMs = performance.now() - o0;
      this.stats.ocrMs += ocrMs;
      this.stats.recognised++;
      this.lastMask = mask;
      this.lastOcrTime = frame.time;
      this.focus = focusArea(lines, band.width, mask);
      this.lastText = lines.map((l) => l.text).join(this.options.lineSeparator);
      this.lastScore = lines.length ? Math.min(...lines.map((l) => l.score)) : 1;
      reading = { time: frame.time, text: this.lastText, score: this.lastScore };
    }
    this.tracker.add(reading);
    this.stats.otherMs += performance.now() - t0 - ocrMs;
    return reading;
  }

  /** The band in use. */
  get band(): Rect {
    return this.options.band;
  }

  /** Moves the band (W31: once it was found from the first lines read). The next frame is read afresh. */
  setBand(band: Rect): void {
    this.options.band = band;
    this.lastMask = undefined;
    this.focus = undefined;
  }

  /** Cues that will not change any more (safe to show). */
  finished(): OcrCue[] {
    return this.tracker.finished();
  }

  /** Every cue so far, the last ones provisional. */
  cues(): OcrCue[] {
    return this.tracker.all();
  }
}
