/**
 * Reads a hidden copy of the video ahead of playback (W39): drives the copy, samples its frames,
 * finds where lines change and hands on one picture per line. It runs where the copy can be drawn:
 * in the content script (or the player page) for a plain video file, in the page's own world for a
 * Media Source Extensions copy (page.ts). It talks to the reading side (ahead.ts) only through plain
 * messages, so the same code serves both.
 *
 * - **Driving.** On every `state` (the real playhead and what is read) it asks `plan` where to read.
 *   The copy plays at `rate` (muted, never shown) and a frame is taken every `step` seconds of video
 *   on a timer.
 * - **Pacing.** At most `credit` pictures may wait to be read; the copy pauses until the reading
 *   side catches up (`ack`), so it never runs away from the recogniser.
 * - **Speed.** When the copy cannot keep up (frames further apart than planned), the rate comes down.
 */
import { resize } from '../image.ts';
import { dropFaint, linesFromMask, scaleRect, tooTall, unionRect } from '../layout.ts';
import { packPixels, regionFor, type BandGrabber, type PackedPixels } from '../sampler.ts';
import type { OcrBandChoice } from '../settings.ts';
import type { Rect, RgbaImage } from '../types.ts';
import { plan, type Span } from './plan.ts';
import { Segmenter, type Segment } from './segmenter.ts';

/** From the reading side to the engine. */
export type ToEngine =
  | { type: 'state'; now: number; covered: Span[]; window: number; paused?: boolean; band?: Rect }
  | { type: 'ack' }
  | { type: 'stop' };

/** A line's picture as it travels: the band as a JPEG data URL, with where it sits in the frame drawn. */
export interface WireSegment {
  start: number;
  end: number;
  times: number[];
  jpeg?: string;
  /** The band read, in pixels of the frame drawn (the region). */
  rect?: Rect;
  frameWidth?: number;
  frameHeight?: number;
  /** Text that never changes (a logo) in the picture's pixels: lines read there are left out. */
  logo?: Rect;
  /** W41: pictured again because the line lasted (segmenter.ts `Segment.cont`), not at a change. */
  cont?: boolean;
  /**
   * W41: instead of `jpeg`, the lines' rows as raw pixels with their boxes from the text mask (in
   * `pixels`' own coordinates), read without the detector as live reading does; `offset` is where
   * `pixels` sits in the picture (`rect`).
   */
  pixels?: PackedPixels;
  lines?: Rect[];
  offset?: { x: number; y: number };
}

export interface EngineStats {
  frames: number;
  segments: number;
  pictures: number;
  /** W41: pictures sent as raw rows with boxes (the rest as JPEGs for the detector). */
  rows?: number;
  rate: number;
  position: number;
  state: string;
  /** Video seconds read and the wall-clock milliseconds it took. */
  readSeconds: number;
  wallMs: number;
  /** Milliseconds spent drawing, masking and encoding. */
  workMs: number;
  /** Times the copy went back over a hole left by late timers. */
  rewinds?: number;
  /** The last few decisions, for diagnostics. */
  decisions?: string[];
  /** The copy's own state (what it holds, errors), for diagnostics. */
  copy?: Record<string, unknown>;
  /**
   * W41: how far the copy's clock was ahead of the last frame it presented (frame callbacks) when a
   * frame was taken, in seconds: frames taken, the mean and the largest, and frames taken too far behind.
   */
  lag?: { n: number; mean: number; max: number; behind: number };
}

/** From the engine to the reading side. */
export type FromEngine =
  | { type: 'segment'; segment: WireSegment }
  | { type: 'jump' }
  | { type: 'stats'; stats: EngineStats }
  | { type: 'failed'; why: 'unreadable' | 'protected' | 'error'; detail?: string };

export interface EngineOptions {
  band: OcrBandChoice;
  /** Playback rate of the copy. */
  rate?: number;
  /** Seconds of video between frames taken. */
  step?: number;
  /** Pictures that may wait for the recogniser before the copy pauses. */
  credit?: number;
  lead?: number;
  /** W41: the reading side can read raw pixels with boxes (`WireSegment.pixels`). */
  pixels?: boolean;
}

export interface EngineVideo {
  currentTime: number;
  playbackRate: number;
  defaultPlaybackRate: number;
  readonly paused: boolean;
  readonly seeking: boolean;
  readonly readyState: number;
  readonly duration: number;
  play(): Promise<void>;
  pause(): void;
  requestVideoFrameCallback?(callback: (now: number, meta: { mediaTime: number }) => void): number;
}

export interface EngineDeps {
  video: EngineVideo;
  grabber: BandGrabber;
  /** What the copy can decode now. */
  available: () => Span[];
  send: (message: FromEngine) => void;
  /** What was read before `time` may be dropped from the copy. */
  trimBefore?: (time: number) => void;
  /** The copy's state, for the statistics. */
  describe?: () => Record<string, unknown>;
  /** W41: encodes a picture scaled to `width` × `height` (picture.ts); without it, scaled here. */
  encodeScaled?: (img: RgbaImage, width: number, height: number) => string;
  setTimeout?: (run: () => void, ms: number) => unknown;
  clearTimeout?: (timer: unknown) => void;
  now?: () => number;
}

/**
 * `lead`: how far past the playhead the copy starts when playback overtook it (or at the start).
 * W41: 4 s (was 1.5): live reading has the lines in between, and the copy needs a head start to get
 * ahead: in Firefox on a busy machine a picture took 450–500 ms to read and the copy, starting 1.5 s
 * ahead, read nothing in time for the first 15 s of the 38 s benchmark clip (`ocr-bench.mjs`) while
 * its reads slowed live reading down.
 */
export const ENGINE_DEFAULTS = { rate: 8, step: 0.2, credit: 6, lead: 4 };
/**
 * W41: a line on screen longer than this (seconds) is pictured again. Over a busy drawn picture
 * (Bilibili's cartoons) the band's mask hardly changes from one line to the next, so a segment can
 * hold several lines: on ep32374 one picture stood for 3 s and three lines. Live reading and the
 * benchmark's reference look again every second for the same reason. Pieces that read the same are
 * one cue again (cues.ts).
 */
export const AHEAD_RECHECK = 1;
/**
 * W41: pictures narrower than this are scaled up to it before they are read. The detector misses or
 * cuts lines of a small video drawn at its own size: Bilibili's ep32374 is 640 px wide, and its lines
 * (about 24 px high) were read as nothing or in part ("我是一" for 我是一个被诅咒的王子) in a band
 * 640 px wide, and whole at 960 px (Tested offline on the frames of docs/burned-in-subtitles.md
 * section 10, PP-OCRv6 tiny detector). At most doubled.
 */
export const PICTURE_WIDTH = 960;
const MIN_RATE = 1.5;

const scaled = (r: Rect, k: number): Rect => (k === 1 ? r : { x: Math.round(r.x * k), y: Math.round(r.y * k), width: Math.round(r.width * k), height: Math.round(r.height * k) });

/**
 * W41: a line's picture as live reading sends it (live.ts `job`): the rows the text mask shows, as raw
 * pixels with their boxes, read without the detector (about 200 ms a picture in Firefox on the
 * benchmark machine against 450–500 ms with it, so reading ahead keeps ahead and live reading does
 * not wait behind it). Undefined, and the picture goes to the detector as a JPEG, when the mask has no
 * box that can be a line (a drawn picture fills it) or a box touches the band's edge (a line partly
 * outside the band: the detector, on the wider picture, finds all of it). The host also falls back
 * to the detector when the boxes read as nothing or in another language (host.ts).
 */
export function rowsOf(segment: Segment): Pick<WireSegment, 'pixels' | 'lines' | 'offset'> | undefined {
  const { image, mask, rect } = segment;
  if (!image || !mask || !rect) return undefined;
  const boxes = dropFaint(linesFromMask(mask), mask);
  if (!boxes.length || tooTall(boxes, mask) || boxes.some((b) => b.y <= 0 || b.y + b.height >= mask.height)) return undefined;
  const band = segment.band ?? rect;
  const lines = boxes.map((b) => scaleRect(b, band.width / mask.width, band.height / mask.height, band.x - rect.x, band.y - rect.y));
  const whole = { x: 0, y: 0, width: image.width, height: image.height };
  const part = unionRect(lines, Math.max(8, ...lines.map((l) => l.height)), whole) ?? whole;
  return { pixels: packPixels(image, part), lines: lines.map((l) => ({ x: l.x - part.x, y: l.y - part.y, width: l.width, height: l.height })), offset: { x: part.x, y: part.y } };
}

/**
 * W41: the part of the frame pictured for the recogniser: the band with room above and below, as
 * shares of the band's height. The band is found from a dozen lines (band.ts `bandFromLines`) and
 * fits them closely; a line placed a little lower (on Bilibili's ep32374 a scene put its lines 10 px
 * lower in a 144 px region, a band 55 px high) was cut in half and misread, or left out. The band
 * already leaves room for a second line above (`bandFromLines`). Kept small: the detector's time grows
 * with the picture (at 0.35/0.6 a read took half as long again on YouTube). The masks still look at
 * the band alone.
 */
export const BAND_ROOM = { above: 0.1, below: 0.3 };
/** The band (frame pixels) from its shares of the frame drawn, with `room` around it. */
export const bandPixels = (share: Rect, w: number, h: number, room = { above: 0, below: 0 }): Rect => {
  const top = Math.max(0, Math.round((share.y - share.height * room.above) * h));
  const bottom = Math.min(h, Math.round((share.y + share.height * (1 + room.below)) * h));
  return { x: Math.round(share.x * w), y: top, width: Math.round(share.width * w), height: Math.max(1, bottom - top) };
};

export class AheadEngine {
  private readonly o: Required<EngineOptions>;
  private readonly segmenter = new Segmenter({ recheck: AHEAD_RECHECK });
  private waiting = 0;
  private stopped = false;
  private state: { now: number; covered: Span[]; window: number; paused?: boolean; band?: Rect } | undefined;
  private wantPlay = false;
  private seekingTo: number | undefined;
  private timer: unknown;
  private lastSample = NaN;
  private bandShare: Rect | undefined;
  private rate: number;
  /** Gaps between frames taken that were much longer than planned, recently. */
  private slow = 0;
  private playStartedAt = NaN;
  private atEnd = false;
  private playStartedTime = NaN;
  readonly stats: EngineStats = { frames: 0, segments: 0, pictures: 0, rate: 0, position: 0, state: 'new', readSeconds: 0, wallMs: 0, workMs: 0 };

  constructor(
    private readonly deps: EngineDeps,
    options: EngineOptions,
  ) {
    this.o = { ...ENGINE_DEFAULTS, ...options } as Required<EngineOptions>;
    this.rate = this.o.rate;
    this.stats.rate = this.rate;
  }

  private get clock(): number {
    return (this.deps.now ?? (() => performance.now()))();
  }

  handle(message: ToEngine): void {
    if (this.stopped) return;
    if (message.type === 'stop') return this.stop();
    if (message.type === 'ack') {
      this.waiting = Math.max(0, this.waiting - 1);
      this.drive();
      return;
    }
    this.state = message;
    if (message.band) this.bandShare = message.band;
    this.drive();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.halt();
    this.stats.state = 'stopped';
  }

  /** Decides what the copy does now. */
  private drive(): void {
    const s = this.state;
    if (!s || this.stopped) return;
    const v = this.deps.video;
    if (this.seekingTo !== undefined) {
      if (v.seeking || Math.abs(v.currentTime - this.seekingTo) > 0.5) return;
      this.seekingTo = undefined;
    }
    // While the video is paused nothing reads the moment ahead of the playhead: start right there.
    const p = plan({ now: s.now, position: v.currentTime, covered: s.covered, available: this.deps.available(), window: s.window, lead: s.paused ? 0.1 : this.o.lead });
    this.stats.position = v.currentTime;
    if (p.action !== 'continue') {
      const d = (this.stats.decisions ??= []);
      d.push(`${p.action}${p.action === 'seek' ? ` ${p.to.toFixed(2)}` : p.action === 'rest' ? ` ${p.why}` : ''} now ${s.now.toFixed(2)} at ${v.currentTime.toFixed(2)} covered ${s.covered.map((c) => `${c.start.toFixed(1)}-${c.end.toFixed(1)}`).join(',')}`);
      if (d.length > 8) d.shift();
    }
    if (p.action === 'rest') {
      this.stats.state = p.why;
      this.halt();
      // The end of the video: the last line is complete.
      if (!this.atEnd && Number.isFinite(v.duration) && v.currentTime >= v.duration - 0.1) {
        this.atEnd = true;
        this.jump();
      }
      return;
    }
    this.atEnd = false;
    if (p.action === 'seek') {
      this.halt();
      this.jump();
      this.stats.state = 'seeking';
      this.seekingTo = p.to;
      v.currentTime = p.to;
      return;
    }
    if (this.waiting >= this.o.credit) {
      this.stats.state = 'pacing';
      this.halt();
      return;
    }
    this.stats.state = 'reading';
    this.go();
  }

  /** The copy jumps: the run of frames ends. */
  private jump(): void {
    for (const segment of this.segmenter.cut()) this.emit(segment);
    this.lastSample = NaN;
    this.deps.send({ type: 'jump' });
  }

  private go(): void {
    const v = this.deps.video;
    if (v.playbackRate !== this.rate) {
      v.defaultPlaybackRate = this.rate;
      v.playbackRate = this.rate;
    }
    if (!this.wantPlay) {
      this.wantPlay = true;
      this.playStartedAt = this.clock;
      this.playStartedTime = v.currentTime;
      this.unsettle(v.currentTime);
      this.watchFrames();
    }
    if (v.paused) void v.play().catch((error: unknown) => this.deps.send({ type: 'failed', why: 'error', detail: error instanceof Error ? error.message : String(error) }));
  }

  private halt(): void {
    const v = this.deps.video;
    if (this.wantPlay) {
      this.wantPlay = false;
      if (Number.isFinite(this.playStartedAt)) {
        this.stats.wallMs += this.clock - this.playStartedAt;
        this.stats.readSeconds += Math.max(0, v.currentTime - this.playStartedTime);
      }
    }
    if (!v.paused) v.pause();
    if (this.timer !== undefined) (this.deps.clearTimeout ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = undefined;
  }

  /**
   * Takes frames while the copy plays, on a timer paced to `step` seconds of video, each stamped with
   * the copy's clock (`currentTime`) when it is drawn. Measured on a video with each frame's number in
   * its picture (`ocr-ahead.mjs --only lag`, docs/burned-in-subtitles.md section 11): a frame drawn
   * on a timer is the clock's frame in Firefox at 1–8× and at most 2 frames newer in Chromium at 4–8×;
   * a frame drawn inside a frame callback (`requestVideoFrameCallback`) is the callback's frame in
   * Chromium but 1–3 frames older in Firefox at 2–8×. So the clock, the same everywhere, stamps every
   * frame, and frame callbacks only tell when frames flow again after a start or a seek.
   */
  private watchFrames(): void {
    const v = this.deps.video;
    if (v.requestVideoFrameCallback) {
      const onFrame = (_now: number, meta: { mediaTime: number }) => {
        if (!this.wantPlay || this.stopped) return;
        v.requestVideoFrameCallback!(onFrame);
        if (!v.seeking && !v.paused && meta.mediaTime >= this.settleFrom - 0.01) this.settled = true;
        this.presented = meta.mediaTime;
      };
      v.requestVideoFrameCallback(onFrame);
    }
    const later = this.deps.setTimeout ?? ((run, ms) => setTimeout(run, ms));
    const tick = () => {
      this.timer = undefined;
      if (!this.wantPlay || this.stopped) return;
      // Right after the copy starts playing or lands from a seek its clock runs before its frames:
      // the timer waits for a frame callback (or 200 ms where there is none) before taking frames.
      if (!this.settled && this.clock - this.settleAt > 200) this.settled = true;
      if (!v.paused && !v.seeking && this.settled) this.sample(v.currentTime);
      this.drive();
      if (this.wantPlay) this.timer = later(tick, Math.max(8, Math.round((this.o.step * 1000) / this.rate / 2)));
    };
    this.timer = later(tick, 10);
  }

  /** W41: the media time of the last frame the copy presented (frame callbacks), for `stats.lag`. */
  private presented = NaN;
  /** Whether frames flow since the copy last started or landed (see `unsettle`). */
  private settled = false;
  private settleAt = 0;
  private settleFrom = 0;

  /** The copy starts playing or lands somewhere: frames taken wait until it shows frames from there. */
  private unsettle(from: number): void {
    this.settled = false;
    this.settleAt = this.clock;
    this.settleFrom = from;
  }


  private sample(time: number): void {
    if (Number.isFinite(this.lastSample) && time - this.lastSample < this.o.step * 0.9) return;
    const t0 = this.clock;
    const grabbed = this.deps.grabber.grab(regionFor(this.o.band));
    if (!grabbed) return;
    if ('error' in grabbed) {
      this.deps.send({ type: 'failed', why: grabbed.error });
      this.stop();
      return;
    }
    const gap = time - this.lastSample;
    if (gap > this.o.step * 3 && this.rate > MIN_RATE) {
      // A hole a short line could hide in (timers came late): slow down at once and go back over it.
      // The run goes on from the last frame taken; once at the slowest rate, holes are kept.
      this.setRate(Math.max(MIN_RATE, (this.rate * this.o.step) / gap));
      this.gap = 0;
      this.slow = 0;
      this.stats.rewinds = (this.stats.rewinds ?? 0) + 1;
      this.seekingTo = this.lastSample + this.o.step / 2;
      this.deps.video.currentTime = this.seekingTo;
      this.unsettle(this.seekingTo);
      return;
    }
    const frame = grabbed.frame;
    if (Number.isFinite(this.presented) && this.presented <= time + 0.05) {
      const lag = (this.stats.lag ??= { n: 0, mean: 0, max: 0, behind: 0 });
      const d = time - this.presented;
      lag.mean = (lag.mean * lag.n + d) / (lag.n + 1);
      lag.n++;
      lag.max = Math.max(lag.max, d);
      if (d > 0.15) lag.behind++;
    }
    // The masks look at the band; the pictures read show some room around it (W41).
    const share = this.bandShare;
    this.segmenter.setBand(share && bandPixels(share, frame.width, frame.height), share && bandPixels(share, frame.width, frame.height, BAND_ROOM));
    if (Number.isFinite(this.lastSample) && time > this.lastSample) this.adapt(time - this.lastSample);
    this.lastSample = time;
    this.stats.frames++;
    this.frameSize = { width: frame.width, height: frame.height };
    for (const segment of this.segmenter.push({ ...frame, time })) this.emit(segment);
    this.stats.workMs += this.clock - t0;
    // What lies well behind the playhead is never needed again.
    if (this.stats.frames % 50 === 0 && this.state) this.deps.trimBefore?.(Math.min(time, this.state.now) - 10);
  }

  private frameSize = { width: 0, height: 0 };

  /**
   * Keeps frames about `step` apart: the copy hands over frames only as often as the browser draws
   * (frame callbacks follow the display, about 30 a second, fewer in a busy or background tab), so a
   * faster copy only leaves wider gaps. The rate comes down when gaps are wide (or the decoder falls
   * behind) and goes back up when there is room.
   *
   * Timers are not a steady clock either: in a tab in the background they fire far less often than
   * asked (Tested, Chromium: `setTimeout(…, 20)` about 19 times a second idle and 7 while drawing,
   * against 46–49 in front). So a wide gap sets the rate straight to what the measured gap allows
   * instead of stepping down slowly, which a short run would never finish.
   */
  private adapt(gap: number): void {
    this.gap = this.gap ? this.gap * 0.6 + gap * 0.4 : gap;
    if (++this.slow < 3) return;
    this.slow = 0;
    const step = this.o.step;
    if (this.gap > step * 1.4 && this.rate > MIN_RATE) this.rate = Math.max(MIN_RATE, (this.rate * step) / this.gap);
    else if (this.gap < step * 1.1 && this.rate < this.o.rate) this.rate = Math.min(this.o.rate, this.rate * 1.15);
    else return;
    this.gap = 0;
    this.setRate(this.rate);
  }

  private setRate(rate: number): void {
    this.rate = rate;
    this.stats.rate = Math.round(rate * 100) / 100;
    const v = this.deps.video;
    v.defaultPlaybackRate = rate;
    v.playbackRate = rate;
  }

  /** Recent average gap between frames taken, in seconds of video. */
  private gap = 0;

  private emit(segment: Segment): void {
    this.stats.segments++;
    const wire: WireSegment = { start: segment.start, end: segment.end, times: segment.times, ...(segment.cont ? { cont: true } : {}) };
    const raw = segment.image && this.o.pixels ? rowsOf(segment) : undefined;
    if (segment.image && raw) {
      Object.assign(wire, raw);
      if (segment.rect) wire.rect = segment.rect;
      if (segment.logo) wire.logo = segment.logo;
      wire.frameWidth = this.frameSize.width;
      wire.frameHeight = this.frameSize.height;
      this.stats.pictures++;
      this.stats.rows = (this.stats.rows ?? 0) + 1;
      this.waiting++;
    } else if (segment.image) {
      const k = Math.min(2, Math.max(1, PICTURE_WIDTH / segment.image.width));
      const img = segment.image;
      const [w, h] = [Math.round(img.width * k), Math.round(img.height * k)];
      wire.jpeg = k === 1 ? this.deps.grabber.encode(img) : this.deps.encodeScaled ? this.deps.encodeScaled(img, w, h) : this.deps.grabber.encode(resize(img, w, h));
      if (segment.rect) wire.rect = scaled(segment.rect, k);
      if (segment.logo) wire.logo = scaled(segment.logo, k);
      wire.frameWidth = Math.round(this.frameSize.width * k);
      wire.frameHeight = Math.round(this.frameSize.height * k);
      this.stats.pictures++;
      this.waiting++;
    }
    this.deps.send({ type: 'segment', segment: wire });
    if (this.waiting >= this.o.credit) this.drive();
  }

  /** For the reading side's statistics. */
  report(): void {
    const v = this.deps.video as EngineVideo & { error?: { code: number; message: string } | null };
    const copy = { ...this.deps.describe?.(), readyState: v.readyState, paused: v.paused, time: Math.round(v.currentTime * 100) / 100, available: this.deps.available().map((s) => `${s.start.toFixed(1)}-${s.end.toFixed(1)}`).join(' '), ...(v.error ? { error: `${v.error.code} ${v.error.message}` } : {}) };
    this.deps.send({ type: 'stats', stats: { ...this.stats, copy } });
  }
}
