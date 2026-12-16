/**
 * Finds where burned-in lines change in frames decoded ahead of playback (W39). Pure: frames in,
 * segments out.
 *
 * Each frame's subtitle band becomes a text mask (change.ts). Consecutive frames whose masks agree
 * form a segment: one line on screen, or none. A segment's edges fall halfway between the last frame
 * of one segment and the first frame of the next, so with frames 0.2 s apart an edge is within 0.1 s.
 * For each segment with text, one stable frame is kept for the recogniser: the second frame of the
 * segment when there is one (the first may still be fading in), so a line is read once, not every
 * time it is sampled.
 *
 * A segment that runs longer than `recheck` seconds is closed and a new one started on the next
 * frame, so a change the mask missed (two lines of the same length and place) is still read; the cue
 * builder joins the pieces when they read the same.
 */
import { compareMasks, textMask, type ChangeOptions, type MaskOptions, type TextMask } from '../change.ts';
import { clampRect, crop } from '../image.ts';
import type { Frame, Rect, RgbaImage } from '../types.ts';

export interface Segment {
  /** Seconds: where the segment starts and ends on the video's clock. */
  start: number;
  end: number;
  /** Times of the frames in it. */
  times: number[];
  /** The band of the stable frame (to read), or undefined when the band held no text. */
  image?: RgbaImage;
  /** Time of that frame. */
  imageTime?: number;
  /** Where the band read sits in the frame (frame pixels). */
  rect?: Rect;
  /** Text that never changes (a logo), in the picture's pixels: what is read there is not the line. */
  logo?: Rect;
  /** W41: the segment began because the one before had lasted `recheck` seconds, not at a change. */
  cont?: boolean;
  /** W41: the text mask of the frame pictured (logo removed), over the band (`band`), for the lines' boxes. */
  mask?: TextMask;
  /** W41: where the band the mask covers sits in the frame (frame pixels), when the picture is wider. */
  band?: Rect;
}

export interface SegmenterOptions {
  /** The band in frame pixels; the whole frame when not given. */
  band?: Rect;
  /** Longest segment before it is cut and read again, in seconds. */
  recheck?: number;
  /** Frames further apart than this (seconds) are not neighbours: the run is cut there. */
  maxGap?: number;
  mask?: MaskOptions;
  change?: ChangeOptions;
}

/**
 * Text pixels that stay put: a channel's logo or a permanent caption in the band. A pixel counts as
 * static once it has been a text pixel in nearly every frame for a while (an average over the last
 * `frames` frames); subtitles change every few seconds, so they never do. Static pixels are left out
 * when masks are compared and when a band is judged empty, so a logo neither splits a line nor
 * makes a gap between lines look like text.
 */
export class StaticPixels {
  private level: Uint16Array | undefined;
  private width = 0;
  private height = 0;
  private seen = 0;

  constructor(
    private readonly frames = 50,
    private readonly share = 0.9,
  ) {}

  /** Learns from `mask` and returns it without the static pixels, with where they are (mask pixels). */
  clean(mask: TextMask): { mask: TextMask; box?: Rect } {
    if (!this.level || mask.width !== this.width || mask.height !== this.height) {
      this.level = new Uint16Array(mask.width * mask.height);
      this.width = mask.width;
      this.height = mask.height;
      this.seen = 0;
    }
    this.seen++;
    const level = this.level;
    // An average in fixed point: 1000 is "always a text pixel".
    const keep = 1 - 1 / this.frames;
    const ready = this.seen >= this.frames / 2;
    const limit = 1000 * this.share;
    const bits = new Uint8Array(mask.bits.length);
    let count = 0;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -1;
    let y1 = -1;
    for (let i = 0; i < bits.length; i++) {
      const on = mask.bits[i]!;
      const l = (level[i] = Math.round(level[i]! * keep + (on ? 1000 / this.frames : 0)));
      if (ready && l >= limit) {
        const x = i % mask.width;
        const y = (i - x) / mask.width;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        continue;
      }
      if (on) {
        bits[i] = 1;
        count++;
      }
    }
    return { mask: { width: mask.width, height: mask.height, bits, count }, ...(x1 >= 0 ? { box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } } : {}) };
  }
}

interface Open {
  start: number;
  times: number[];
  mask: TextMask;
  empty: boolean;
  image?: RgbaImage;
  imageTime?: number;
  rect?: Rect;
  logo?: Rect;
  cont?: boolean;
  band?: Rect;
}

/**
 * Change thresholds for reading ahead, stricter than live reading's (change.ts `CHANGE_DEFAULTS`):
 * measured on fast Chinese lines (docs/burned-in-subtitles.md, section 11), two different lines in a
 * row were 0.25–0.63 apart while one line stayed 0.00–0.01 from itself, and a four-character line
 * covered only 0.16 % of the bottom 40 % of the picture. A wrong "changed" costs one more read; a
 * wrong "same" loses a line.
 */
export const AHEAD_CHANGE: Required<ChangeOptions> = { threshold: 0.15, emptyCoverage: 0.0006 };

export class Segmenter {
  private band: Rect | undefined;
  /** W41: the part of the frame pictured for the recogniser, when wider than the band (engine.ts `BAND_ROOM`). */
  private picture: Rect | undefined;
  private readonly recheck: number;
  private readonly maxGap: number;
  private open: Open | undefined;
  private lastTime = NaN;
  private readonly still = new StaticPixels();
  private logo: Rect | undefined;
  readonly stats = { frames: 0, segments: 0, withText: 0, ms: 0 };

  private readonly change: Required<ChangeOptions>;

  constructor(private readonly options: SegmenterOptions = {}) {
    this.band = options.band;
    this.change = { ...AHEAD_CHANGE, ...options.change };
    this.recheck = options.recheck ?? 3;
    this.maxGap = options.maxGap ?? 1.5;
  }

  /** The band the masks look at and, W41, the part of the frame pictured (the band when not given). */
  setBand(band: Rect | undefined, picture?: Rect): void {
    this.band = band;
    this.picture = band ? picture : undefined;
  }

  /** Adds a frame (in time order); returns the segments it closed. */
  push(frame: Frame): Segment[] {
    const t0 = performance.now();
    this.stats.frames++;
    const out: Segment[] = [];
    const time = frame.time;
    if (Number.isFinite(this.lastTime) && (time <= this.lastTime || time - this.lastTime > this.maxGap)) out.push(...this.cut());
    const band = this.band ? crop(frame, this.band) : { width: frame.width, height: frame.height, data: frame.data };
    const raw = textMask(band, this.options.mask);
    const cleaned = this.still.clean(raw);
    const mask = cleaned.mask;
    // The logo's place in the band's pixels, for the reader to leave out what it reads there: only a
    // small one off to a side (scattered static pixels must never hide the line).
    const box = cleaned.box;
    const side = box && box.width < 0.35 * raw.width && (box.x > 0.55 * raw.width || box.x + box.width < 0.45 * raw.width);
    this.logo = side ? scaleRect(box, band.width / raw.width) : undefined;
    const open = this.open;
    if (!open) {
      this.begin(time, (this.lastTime + time) / 2, mask, band, frame, false);
    } else {
      const state = compareMasks(open.mask, mask, this.change);
      const same = state === 'empty' ? open.empty : state === 'same' && !open.empty;
      const tooLong = time - open.start > this.recheck;
      if (same && !tooLong) {
        open.times.push(time);
        // The second frame of a line is the one read: the first may be mid-fade.
        if (!open.empty && open.times.length === 2) {
          Object.assign(open, this.shot(band, frame));
          open.imageTime = time;
          open.mask = mask;
        }
      } else {
        const edge = (this.lastTime + time) / 2;
        out.push(this.close(edge));
        this.begin(time, edge, mask, band, frame, same && tooLong);
      }
    }
    this.lastTime = time;
    this.stats.ms += performance.now() - t0;
    return out;
  }

  /** Ends the run (a jump in the frames: a seek, a gap): the open segment closes at its last frame. */
  cut(): Segment[] {
    if (!this.open) {
      this.lastTime = NaN;
      return [];
    }
    const last = this.open.times[this.open.times.length - 1]!;
    const step = this.open.times.length > 1 ? (last - this.open.times[0]!) / (this.open.times.length - 1) : 0.1;
    const segment = this.close(last + Math.min(step, 0.25) / 2);
    this.lastTime = NaN;
    return [segment];
  }

  /** Time of the last frame seen (NaN at the start of a run). */
  get last(): number {
    return this.lastTime;
  }

  private rectFor(frame: RgbaImage): Rect {
    return this.band ? clampRect(this.band, frame.width, frame.height) : { x: 0, y: 0, width: frame.width, height: frame.height };
  }

  /** The picture to read (the band, or W41 the wider part pictured), where it is in the frame, and the logo in it. */
  private shot(band: RgbaImage, frame: RgbaImage): { image: RgbaImage; rect: Rect; logo?: Rect; band?: Rect } {
    if (!this.picture || !this.band) return { image: copy(band), rect: this.rectFor(frame), ...(this.logo ? { logo: this.logo } : {}) };
    const rect = clampRect(this.picture, frame.width, frame.height);
    const inBand = this.rectFor(frame);
    const logo = this.logo && { ...this.logo, x: this.logo.x + inBand.x - rect.x, y: this.logo.y + inBand.y - rect.y };
    return { image: crop(frame, rect), rect, band: inBand, ...(logo ? { logo } : {}) };
  }

  private begin(time: number, edge: number, mask: TextMask, band: RgbaImage, frame: RgbaImage, cont: boolean): void {
    const empty = compareMasks(undefined, mask, this.change) === 'empty';
    this.open = {
      start: Number.isFinite(edge) ? edge : time,
      times: [time],
      mask,
      empty,
      ...(cont ? { cont } : {}),
      ...(empty ? {} : { ...this.shot(band, frame), imageTime: time }),
    };
  }

  private close(end: number): Segment {
    const o = this.open!;
    this.open = undefined;
    this.stats.segments++;
    if (o.image) this.stats.withText++;
    return {
      start: o.start,
      end,
      times: o.times,
      ...(o.cont ? { cont: true } : {}),
      ...(o.image ? { image: o.image, imageTime: o.imageTime!, mask: o.mask, ...(o.rect ? { rect: o.rect } : {}), ...(o.band ? { band: o.band } : {}), ...(o.logo ? { logo: o.logo } : {}) } : {}),
    };
  }
}

function scaleRect(r: Rect, k: number): Rect {
  return { x: Math.floor(r.x * k), y: Math.floor(r.y * k), width: Math.ceil(r.width * k), height: Math.ceil(r.height * k) };
}

function copy(img: RgbaImage): RgbaImage {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
}
