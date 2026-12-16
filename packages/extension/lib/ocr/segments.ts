/**
 * Change detection at frame rate (W38): the subtitle band's text mask (change.ts) of every frame the
 * video presents, turned into the moments its text changes.
 *
 * - **When.** A change starts at the first frame whose mask departs from the text last settled on:
 *   that frame's media time is the new line's start (and the old line's end), exact to one frame.
 * - **Settled.** The new text is read only once two frames in a row agree, so a fade or a cross-fade
 *   is never read half-drawn. A busy picture whose masks never agree is read anyway a moment
 *   (`maxSettle`) after the change began.
 * - **Flashes.** A departure that comes back to the settled text before it settles (a flash, a bright
 *   object passing behind the line) is no change at all.
 * - **Empty.** A band with almost no text pixels (where the text was) holds no subtitle: the line
 *   ends there, and nothing is read.
 *
 * Pure: frames in, events out; tested without a browser.
 */
import { maskChange, maskCount, type TextMask } from './change.ts';
import type { Rect } from './types.ts';

export interface TrackerOptions {
  /** Masks that changed more than this (maskChange) hold different text. */
  change?: number;
  /** Two frames in a row closer than this have settled. */
  still?: number;
  /** Frames after the first that must agree before the new text is read. */
  settleFrames?: number;
  /** Seconds after a change began when it is read even if the frames never agree. */
  maxSettle?: number;
  /** Below this share of text pixels (of the area compared) the band holds no subtitle… */
  emptyCoverage?: number;
  /** …and below this many: a one-character line ("好") has about twice as many at 480 px wide. */
  emptyPixels?: number;
  /** `maskChange` tolerance: 0 compares pixel by pixel (burned-in text does not move). */
  tolerance?: 0 | 1;
}

// Pixel by pixel (W38, benchmark fixture): one line's frames differ by at most 0.06, two lines by at
// least 0.70; the thresholds leave room for video coding noise on either side.
export const TRACKER_DEFAULTS: Required<TrackerOptions> = { change: 0.35, still: 0.15, settleFrames: 1, maxSettle: 0.3, emptyCoverage: 0.002, emptyPixels: 30, tolerance: 0 };

/** The band settled on new text (read the frame now) or emptied; `start` is when the change began. */
export type BandEvent = { kind: 'text'; start: number; time: number; mask: TextMask } | { kind: 'clear'; start: number; time: number };

interface Settled {
  mask: TextMask;
  empty: boolean;
  start: number;
  /** When `mask` was last taken (it follows slow changes behind the line, see `push`). */
  taken: number;
}

export class ChangeTracker {
  private readonly o: Required<TrackerOptions>;
  private settled: Settled | undefined;
  private previous: { mask: TextMask; empty: boolean } | undefined;
  private departedAt: number | undefined;
  private agree = 0;
  /** Where to compare (mask pixels): around the line last read; the whole band without one. */
  focus: Rect | undefined;

  constructor(options: TrackerOptions = {}) {
    this.o = { ...TRACKER_DEFAULTS, ...options };
  }

  /** Forgets everything (a seek): the next frame starts afresh. */
  reset(): void {
    this.settled = undefined;
    this.previous = undefined;
    this.departedAt = undefined;
    this.agree = 0;
    this.focus = undefined;
  }

  /** The text the band settled on last, and since when (undefined before the first event). */
  get current(): Readonly<Settled> | undefined {
    return this.settled;
  }

  /** Whether a change has begun and not settled yet. */
  get changing(): boolean {
    return this.departedAt !== undefined;
  }

  private isEmpty(mask: TextMask): boolean {
    const area = this.focus;
    const pixels = area ? Math.max(1, Math.min(area.width, mask.width) * Math.min(area.height, mask.height)) : mask.width * mask.height;
    return maskCount(mask, area) < Math.min(this.o.emptyPixels, this.o.emptyCoverage * pixels);
  }

  /**
   * One frame, in time order. Returns an event when the band settled on something new.
   * `appeared` (W38): when `mask` holds only pixels that were also there a frame earlier, that
   * frame's time: text appearing on an empty band showed first then.
   */
  push(time: number, mask: TextMask, appeared?: number): BandEvent | undefined {
    const empty = this.isEmpty(mask);
    const settled = this.settled;
    const far = !settled || (settled.empty ? !empty : empty || maskChange(settled.mask, mask, this.focus, this.o.tolerance) > this.o.change);
    if (far) this.departedAt ??= settled?.empty && !empty && appeared !== undefined ? appeared : time;
    else this.departedAt = undefined; // back to the settled text: a flash, nothing changed
    const previous = this.previous;
    const still = previous !== undefined && (empty && previous.empty ? true : !empty && !previous.empty && maskChange(previous.mask, mask, this.focus, this.o.tolerance) < this.o.still);
    this.agree = still ? this.agree + 1 : 0;
    this.previous = { mask, empty };
    const start = this.departedAt;
    // The same text a while later: keep its mask current, so a slow change of the picture behind the
    // line (a pan, a fade of the scene) never adds up to a change of text. Not every frame: a slow
    // cross-fade to another line still differs by more than `change` within half a second.
    if (start === undefined && settled && !settled.empty && still && time - settled.taken >= 0.5 && maskChange(settled.mask, mask, this.focus, this.o.tolerance) < this.o.still) {
      settled.mask = mask;
      settled.taken = time;
    }
    if (start === undefined) return undefined;
    if (this.agree < this.o.settleFrames && time - start < this.o.maxSettle) return undefined;
    this.departedAt = undefined;
    this.settled = { mask, empty, start, taken: time };
    if (empty) {
      this.focus = undefined;
      return { kind: 'clear', start, time };
    }
    return { kind: 'text', start, time, mask };
  }
}
