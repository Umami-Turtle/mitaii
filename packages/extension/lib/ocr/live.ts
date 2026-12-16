/**
 * Reads a playing video's burned-in subtitles into a live track (SUB-44, W31; real time, W38).
 *
 * Every frame the video presents (sampler.ts `watchFrames`), the subtitle part of the picture is drawn
 * small and reduced to a text mask (change.ts); the frame-rate change tracker (segments.ts) says when
 * its text changed (the change's media time is the new line's start and the old line's end) and when
 * the new text has settled. Only then is it read: the line boxes come from the mask itself
 * (layout.ts), so the recogniser in the extension's own page reads them straight away, without its
 * detector, from raw pixels (`readPixels`); it falls back to the detector when unsure. Reads run one
 * at a time, newest first (schedule.ts); the lines become cues (timeline.ts), each shown the moment it
 * is read, with its true start; the line before stays up until the next one is known.
 *
 * - **Band.** With "find them by themselves" the whole bottom part is looked at until a dozen
 *   confident lines were read, and the band is then narrowed to where they were (band.ts
 *   `bandFromLines`); the band found is kept for the video. "Bottom" and "top" use that part whole.
 * - **Kept.** Cues and the stretches already read are saved for the video (`ocr:saveReading`), so
 *   seeking back into a stretch read before, or watching again, reads nothing: frames are ignored
 *   until playback leaves the stretch. Cues read ahead of playback (W39, `addAhead`) count the same.
 * - **Seeking** ends the current run of readings (its cues are final) and starts a new one there.
 * - **Still text** costs only the mask check; a line on screen is read again every few seconds in case
 *   the mask missed a change.
 * - **Stops** with a message when the picture cannot be read (another site's video, a protected one),
 *   and, when it started by itself, after a minute of playback in which no line was found.
 */
import { bandFromLines } from './band.ts';
import { maskAnd, maskChange, textMask, type MaskOptions, type TextMask } from './change.ts';
import { toEngineCues } from './cues.ts';
import { crop } from './image.ts';
import { dropFaint, focusOf, linesFromMask, scaleRect, tooTall, unionRect } from './layout.ts';
import { regionFor, type BandGrabber, type FrameVia, type PackedPixels, type VideoLike, packPixels } from './sampler.ts';
import { ReadQueue, type ReadJob } from './schedule.ts';
import { ChangeTracker, type BandEvent } from './segments.ts';
import type { OcrBandChoice } from './settings.ts';
import type { Span, VideoReading } from './store.ts';
import { cleanLines } from './text/index.ts';
import { Timeline } from './timeline.ts';
import { addSpan, cueSignature, mergeCues, spanAt } from './track.ts';
import { aheadCueFor, withLive } from './ahead/handover.ts'; // W41
import type { Cue } from '@mitaii/engine';
import type { OcrCue, OcrLine, Rect, RgbaImage } from './types.ts';

export type PictureNote = 'finding' | 'nothing' | 'unreadable' | 'protected' | 'failed' | '';

/** A band to read from raw pixels, with the line boxes found in its mask (in its own pixels). */
export interface PixelRead {
  pixels: PackedPixels;
  lines: Rect[];
  /** For measuring (`ocr:trace`): when the change began, the frame read, the video's time when sent, and the page's counts. */
  trace?: ReadTrace;
}

export interface ReadTrace {
  start: number;
  time: number;
  sent: number;
  recheck?: boolean;
  samples: number;
  pageMs: number;
  waiting: number;
  dropped: number;
  reused: number;
  /** Frames handed on so far, by what handed them on (sampler.ts `FrameVia`), and those skipped. */
  via?: Record<string, number>;
  grabMs?: number;
}

export interface PictureDeps {
  grabber: BandGrabber;
  /** Reads one band given as an image (a JPEG data URL): the detector finds its lines. */
  recognize: (image: string) => Promise<OcrLine[]>;
  /** W38: reads a band from raw pixels, the lines' boxes known; the host falls back to its detector when unsure. */
  readPixels?: (read: PixelRead) => Promise<OcrLine[]>;
  /** W38: loads the recogniser now, so the first line does not wait for it. */
  warm?: () => Promise<unknown>;
  /** W38: calls back with the media time of every frame presented (sampler.ts `watchFrames`); returns a stop function. */
  frames?: (onFrame: (time: number, via?: FrameVia) => void) => () => void;
  load: () => Promise<VideoReading | null | undefined>;
  save: (reading: Omit<VideoReading, 'savedAt' | 'key'>) => Promise<void>;
  /** Without `frames`: a timer looks at the video (`interval` / 2 apart). */
  setInterval?: (run: () => void, ms: number) => unknown;
  clearInterval?: (timer: unknown) => void;
}

export interface PictureOptions {
  band: OcrBandChoice;
  /** Without `frames`: seconds of video between looks (the tests; 1/30 s by default). */
  interval?: number;
  /** Stop after this many seconds of reading without any line found (when reading started by itself). */
  giveUpAfter?: number;
  /** Confident lines read before the band is narrowed. */
  bandLines?: number;
  /** A line on screen is read again after this many seconds without a change. */
  recheck?: number;
  /**
   * W38: a band read as nothing, though its mask is not empty (a busy picture), is read again after
   * this many seconds: a line over a drawn picture can be too small a part of the mask to count as a
   * change.
   */
  recheckEmpty?: number;
  /**
   * W38: while the band has not changed for a moment, only every this-many-th frame is looked at
   * (2: half the work; a change is then seen at most one frame later). 1 looks at every frame.
   */
  idleStride?: number;
  /**
   * W40: the subtitles' language. With it, what is read is cleaned up before it becomes a cue
   * (lib/ocr/text: lines in reading order, logos and the other language's line set aside, punctuation).
   */
  lang?: string;
}

export interface PictureStats {
  /** Frames looked at. */
  samples: number;
  /** Bands read. */
  recognised: number;
  /** Milliseconds the page spent on frames (drawing, mask, comparing), and waiting for reads. */
  pageMs: number;
  ocrMs: number;
  /** W38: reads that were not needed (the same mask read a moment before), and reads dropped (stale). */
  reused: number;
  dropped: number;
  /** W38: seconds from a change beginning to its line being known, summed (divide by `recognised`). */
  delay: number;
  /** W38: frames handed on, by what handed them on, and frames skipped (`covered`: read before). */
  via: Record<string, number>;
  /** W38: of `pageMs`, the milliseconds spent drawing frames and taking their pixels. */
  grabMs: number;
}

/** The mask looked at on every frame: the band drawn this wide (the cost is fixed: about 1.5 ms). */
export const MASK_WIDTH = 640;
/** Small subtitles (360p–480p video) drawn 640 wide lose contrast: a lower brightness keeps their letters. */
export const LIVE_MASK: MaskOptions = { width: MASK_WIDTH, bright: 140, contrast: 80 };
/** The band read: at most this wide. */
export const READ_WIDTH = 960;
/** Masks (pixel by pixel) closer than this hold the same text: a line that comes back is not read again. */
const SAME_TEXT = 0.25;
/** Seconds without a change after which frames are looked at less often (`idleStride`). */
const IDLE_AFTER = 0.25;

interface Run {
  tracker: ChangeTracker;
  timeline: Timeline;
  queue: ReadQueue<Job>;
  start: number;
  last: number;
  /** The masks read lately and their text: a line that comes back (after a flash) is not read again. */
  recent: { mask: TextMask; text: string; score: number }[];
  /** The last frame's own mask and its time (the next frame keeps only what both have). */
  lastMask?: { mask: TextMask; time: number };
  /** W41: segments whose line reading ahead had (not read live), and their masks while that line is on. */
  ahead?: Set<number>;
  aheadMasks?: { mask: TextMask; end: number }[];
}

interface Job extends ReadJob {
  read: PixelRead | { image: string; offset: { x: number; y: number } };
  /** Mask pixels to read pixels, and where the band sits in the frame read (for band finding). */
  mask: TextMask;
  /** W40: the band's width in the pixels read, for telling a centred subtitle from a logo at the side. */
  width?: number;
}

/** How the band is kept: shares of the part of the picture read, so it survives a change of video size. */
const toShare = (r: Rect, w: number, h: number): Rect => ({ x: r.x / w, y: r.y / h, width: r.width / w, height: r.height / h });
const fromShare = (r: Rect, w: number, h: number): Rect => ({ x: Math.round(r.x * w), y: Math.round(r.y * h), width: Math.round(r.width * w), height: Math.round(r.height * h) });

/** The line on screen stays up this long after the last frame looked at (it is closed by the next change). */
const HOLD = 4;

export class PictureReading {
  private kept: OcrCue[] = [];
  private covered: Span[] = [];
  /** W41: the stretches read ahead in this session: still watched, and read live where reading ahead missed a line. */
  private aheadSpans: Span[] = [];
  /** The stretches live reading has played through in this session: nothing left to check there, read ahead or not. */
  private liveSpans: Span[] = [];
  private bandShare: Rect | undefined;
  private run: Run | undefined;
  private stopped = false;
  private stopFrames: (() => void) | undefined;
  private timer: unknown;
  private signature = '';
  private dirty = false;
  private lastSave = 0;
  private foundAny = false;
  private readSeconds = 0;
  private note: PictureNote = '';
  /** Lines read while the band is being found, in the coordinates of the part read. */
  private bandSamples: OcrLine[][] = [];
  private frameSize = { width: 0, height: 0 };
  /** The size of the frames read (the band's lines are found in their pixels). */
  private readSize = { width: 0, height: 0 };
  private readonly recheck: number;
  private readonly recheckEmpty: number;
  /** The time of the last frame looked at. */
  private lastLook = -1;
  private idleCount = 0;
  /** W38: the last reads, for measuring: the lines as read (boxes in the band) and the text kept. */
  readonly readLog: { start: number; time: number; sent: number; done: number; recheck: boolean; width: number; read: OcrLine[]; text: string }[] = [];
  readonly stats: PictureStats = { samples: 0, recognised: 0, pageMs: 0, ocrMs: 0, reused: 0, dropped: 0, delay: 0, via: {}, grabMs: 0 };

  constructor(
    private readonly video: VideoLike,
    private readonly deps: PictureDeps,
    private readonly options: PictureOptions,
    private readonly show: (cues: Cue[]) => void,
    private readonly say: (note: PictureNote, detail?: string) => void,
  ) {
    this.recheck = options.recheck ?? 2.5;
    this.recheckEmpty = options.recheckEmpty ?? 1;
  }

  async start(): Promise<void> {
    void this.deps.warm?.().catch(() => {});
    const saved = await this.deps.load().catch(() => undefined);
    if (this.stopped) return;
    if (saved) {
      this.kept = saved.cues;
      this.covered = saved.covered;
      this.bandShare = saved.band;
      this.foundAny = saved.cues.length > 0;
    }
    if (this.options.band !== 'auto') this.bandShare = undefined;
    this.emit(true);
    if (!this.foundAny) this.setNote('finding');
    if (this.deps.frames) {
      this.stopFrames = this.deps.frames((time, via) => this.frame(time, via));
    } else {
      const every = this.deps.setInterval ?? ((run, ms) => setInterval(run, ms));
      const interval = this.options.interval ?? 1 / 30;
      this.timer = every(() => this.frame(this.video.currentTime), Math.round((interval * 1000) / 2));
    }
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stopFrames?.();
    if (this.timer !== undefined) (this.deps.clearInterval ?? ((t) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer);
    this.endRun();
    void this.persist(true);
  }

  /** Cues read so far, in seconds (for tests and diagnostics). */
  cues(): OcrCue[] {
    return this.current();
  }

  /** Whether reads are under way or waiting (for tests). */
  get reading(): boolean {
    return (this.run?.queue.size ?? 0) > 0;
  }

  /**
   * W39 (`AheadTarget`, types.ts): final cues read ahead of playback and the stretch they account
   * for. They are kept and shown like cues read live, and the sampler rests in that stretch.
   */
  addAhead(cues: readonly OcrCue[], covered: Span): void {
    if (this.stopped) return;
    const before = this.covered.reduce((s, c) => s + c.end - c.start, 0);
    if (cues.length) this.kept = mergeCues(this.kept, cues);
    this.covered = addSpan(this.covered, covered, 0.3);
    this.aheadSpans = addSpan(this.aheadSpans, covered, 0.3);
    this.dirty = true;
    this.emit();
    // Video read ahead without a line counts towards giving up, as reading it live would.
    this.readSeconds += Math.max(0, this.covered.reduce((s, c) => s + c.end - c.start, 0) - before);
    if (!this.foundAny && this.options.giveUpAfter && this.readSeconds >= this.options.giveUpAfter) this.fail('nothing');
    else if (Date.now() - this.lastSave > 10_000) void this.persist();
  }

  /** W39 (`AheadTarget`): the stretches already read and the band found. */
  aheadState(): { covered: readonly Span[]; band?: Rect; stopped: boolean; busy?: boolean } {
    return { covered: this.covered, ...(this.bandShare ? { band: this.bandShare } : {}), stopped: this.stopped, busy: this.reading /* W41 */ };
  }

  /** One frame of the video, at `time` (seconds of video). Cheap unless the text changed. */
  frame(time: number, via: FrameVia | 'tick' = 'tick'): void {
    if (this.stopped) return;
    const counts = this.stats.via;
    counts[via] = (counts[via] ?? 0) + 1;
    const t0 = performance.now();
    const run = this.run;
    if (run && (time < run.last - 0.05 || time > run.last + 3)) this.endRun(); // seeked
    // W41: a stretch read ahead is still watched (`fromAhead`); one read live before is not.
    // Once live reading has played through it too (seeking back), a stretch is covered like any other.
    const checking = this.aheadSpans.length > 0 && spanAt(this.aheadSpans, time, 0) !== undefined && !spanAt(this.liveSpans, time, 0);
    if (checking) counts.checked = (counts.checked ?? 0) + 1;
    else if (spanAt(this.covered, time)) {
      // Read before: nothing to do until playback leaves this stretch.
      counts.covered = (counts.covered ?? 0) + 1;
      if (this.run) this.endRun();
      return;
    }
    // Paused on a frame already looked at: nothing new to see.
    if (this.video.paused && time === this.lastLook) return;
    this.lastLook = time;
    // Nothing changed for a while: every other frame is enough to see the next change begin.
    const stride = this.options.idleStride ?? 2;
    const quiet = this.run && !this.run.tracker.changing && time - (this.run.tracker.current?.start ?? Infinity) > IDLE_AFTER && time - this.run.last < 0.2;
    if (quiet && stride > 1 && ++this.idleCount % stride !== 0) {
      counts.idle = (counts.idle ?? 0) + 1;
      return;
    }
    const region = regionFor(this.options.band);
    const g0 = performance.now();
    const grabbed = this.deps.grabber.grab(region, MASK_WIDTH);
    this.stats.grabMs += performance.now() - g0;
    if (!grabbed) return;
    if ('error' in grabbed) {
      this.fail(grabbed.error);
      return;
    }
    const small = grabbed.frame;
    this.stats.samples++;
    this.placeBand(small);
    if (!this.run) this.run = this.newRun(time);
    const current = this.run;
    const band = this.bandIn(small);
    const raw = textMask(crop(small, band), LIVE_MASK);
    // Only what stayed put since the frame before counts: moving scenery drops out, the text stays.
    // Paused, the frame does not move at all.
    const prev = current.lastMask;
    current.lastMask = { mask: raw, time };
    const steady = !this.video.paused && prev !== undefined && time > prev.time && time - prev.time < 0.2;
    const mask = steady ? maskAnd(raw, prev.mask) : raw;
    const before = current.tracker.current;
    // Paused (a seek while paused): this frame is all there is, and it does not change: it is settled.
    const event = current.tracker.push(time, mask, steady ? prev.time : undefined) ?? (this.video.paused ? current.tracker.push(time, mask) : undefined);
    // The line just left, as its mask looked last: if it comes back, it is not read again.
    const left = current.timeline.last;
    if (event && before && !before.empty && left?.state === 'read') this.remember(current, before.mask, left.text, left.score);
    if (time > current.last) this.readSeconds += Math.min(1, time - current.last);
    current.last = Math.max(current.last, time);
    if (event) this.onEvent(current, event, region, small);
    else this.maybeRecheck(current, time, region, small);
    this.stats.pageMs += performance.now() - t0;
    this.emit();
    if (!this.foundAny && this.options.giveUpAfter && this.readSeconds >= this.options.giveUpAfter) {
      this.fail('nothing');
      return;
    }
    if (Date.now() - this.lastSave > 10_000 && this.dirty) void this.persist();
  }

  /** The old name of `frame`, looking at the frame shown now (tests, callers on a timer). */
  async tick(): Promise<void> {
    this.frame(this.video.currentTime);
  }

  private newRun(time: number): Run {
    const run: Run = {
      tracker: new ChangeTracker(),
      timeline: new Timeline(),
      queue: undefined as unknown as ReadQueue<Job>,
      start: time,
      last: time,
      recent: [],
    };
    run.queue = new ReadQueue<Job>(
      (job) => this.read(run, job),
      (segment) => {
        const s = run.timeline.get(segment);
        return s?.end === undefined ? undefined : s.end - s.start;
      },
      (job) => {
        this.stats.dropped++;
        if (!job.recheck) run.timeline.drop(job.segment);
      },
    );
    return run;
  }

  /** The band in a frame's pixels: the band found, or the whole part read. */
  private bandIn(frame: RgbaImage): Rect {
    return this.bandShare ? fromShare(this.bandShare, frame.width, frame.height) : { x: 0, y: 0, width: frame.width, height: frame.height };
  }

  /** A new video size (a quality switch): the masks no longer compare. */
  private placeBand(frame: RgbaImage): void {
    if (frame.width === this.frameSize.width && frame.height === this.frameSize.height) return;
    const old = this.frameSize;
    this.frameSize = { width: frame.width, height: frame.height };
    if (old.width) this.run?.tracker.reset();
  }

  private onEvent(run: Run, event: BandEvent, region: { top: number; bottom: number }, small: RgbaImage): void {
    if (event.kind === 'clear') {
      run.timeline.clear(event.start);
      return;
    }
    const segment = run.timeline.open(event.start);
    const boxes = dropFaint(linesFromMask(event.mask), event.mask);
    run.tracker.focus = focusOf(boxes, event.mask);
    const ahead = this.fromAhead(run, segment, event.start, event.time, event.mask); // W41
    if (ahead === true) return;
    // The same text as a moment ago (it went and came back, or a flash in between): no read.
    // W41: in a stretch read ahead, only a mask read as nothing a moment ago is not read again (a
    // drawing that moves; read afresh, ep32374's cat at 100.8 s read as "嗨"); a line reading ahead
    // did not see is read (an earlier reading may be a piece of it: "我是一" of 我是一个被诅咒的王子).
    const again = run.recent.find((r) => (ahead !== 'read' || !r.text) && maskChange(r.mask, event.mask, run.tracker.focus, 0) < SAME_TEXT);
    if (again) {
      this.stats.reused++;
      run.timeline.read(segment, again.text, again.score, event.time);
      return;
    }
    const job = this.job(segment, event.start, event.time, event.mask, boxes, region, small);
    if (job) run.queue.add(job);
  }

  /** A line on screen with no change for a while is read again, in case the mask missed one. */
  private maybeRecheck(run: Run, time: number, region: { top: number; bottom: number }, small: RgbaImage): void {
    const last = run.timeline.last;
    if (last && run.ahead?.has(last.id)) return; // W41: reading ahead read this line
    const settled = run.tracker.current;
    if (!last || !settled || settled.empty || run.tracker.changing || run.queue.size > 0) return;
    const period = last.state === 'read' ? this.recheck : last.state === 'empty' && last.end === undefined ? this.recheckEmpty : Infinity;
    if (last.end !== undefined || time - (last.readAt ?? time) < period) return;
    last.readAt = time; // asked once per period, whatever the answer
    const job = this.job(last.id, last.start, time, settled.mask, dropFaint(linesFromMask(settled.mask), settled.mask), region, small);
    if (job) run.queue.add({ ...job, recheck: true });
  }

  /** The band read for a segment: the frame shown now, large, cut to the lines the mask shows. */
  private job(segment: number, start: number, time: number, mask: TextMask, boxes: Rect[], region: { top: number; bottom: number }, small: RgbaImage): Job | undefined {
    let large = small;
    if (small.width < Math.min(READ_WIDTH, this.video.videoWidth)) {
      const grabbed = this.deps.grabber.grab(region, READ_WIDTH);
      if (!grabbed || 'error' in grabbed) return undefined;
      large = grabbed.frame;
    }
    this.readSize = { width: large.width, height: large.height };
    const band = this.bandIn(large);
    const sx = band.width / mask.width;
    const sy = band.height / mask.height;
    const inBand = { x: 0, y: 0, width: band.width, height: band.height };
    // Boxes that cannot be lines (a drawn picture fills the mask): none sent, the detector finds them.
    const lines = tooTall(boxes, mask) ? [] : boxes.map((b) => scaleRect(b, sx, sy));
    const image = crop(large, band);
    if (!this.deps.readPixels) {
      // The detector reads the whole band (callers without the raw-pixel path).
      return { segment, start, time, mask, width: band.width, read: { image: this.deps.grabber.encode(image), offset: { x: 0, y: 0 } } };
    }
    // Only the part around the lines travels; with none found, the whole band (the detector looks).
    const h = Math.max(8, ...lines.map((l) => l.height));
    const part = unionRect(lines, h, inBand) ?? inBand;
    const read: PixelRead = {
      pixels: packPixels(image, part),
      lines: lines.map((l) => ({ x: l.x - part.x, y: l.y - part.y, width: l.width, height: l.height })),
    };
    return { segment, start, time, mask, width: band.width, read: Object.assign(read, { offset: { x: part.x, y: part.y } }) };
  }

  private async read(run: Run, job: Job): Promise<void> {
    if (this.stopped) return;
    const o0 = performance.now();
    const sent = this.video.currentTime;
    let lines: OcrLine[];
    try {
      if ('image' in job.read) lines = await this.deps.recognize(job.read.image);
      else {
        const { samples, pageMs, dropped, reused } = this.stats;
        const trace: ReadTrace = { start: job.start, time: job.time, sent: this.video.currentTime, ...(job.recheck ? { recheck: true } : {}), samples, pageMs: Math.round(pageMs), waiting: run.queue.size, dropped, reused, via: { ...this.stats.via }, grabMs: Math.round(this.stats.grabMs) };
        lines = await this.deps.readPixels!({ ...job.read, trace });
      }
    } catch (error) {
      this.fail('failed', error instanceof Error ? error.message : String(error));
      return;
    }
    this.stats.ocrMs += performance.now() - o0;
    this.stats.recognised++;
    if (this.stopped) return;
    const offset = (job.read as { offset?: { x: number; y: number } }).offset ?? { x: 0, y: 0 };
    const moved = lines.map((l) => ({ ...l, box: { ...l.box, x: l.box.x + offset.x, y: l.box.y + offset.y } }));
    const lang = this.options.lang;
    const placed = lang ? cleanLines(moved, lang, job.width ? { width: job.width } : {}) : moved;
    const text = placed.map((l) => l.text).join('\n');
    const score = placed.length ? Math.min(...placed.map((l) => l.score)) : 1;
    // For measuring (packages/e2e/ocr-bench.mjs): what was read, and what of it was kept.
    this.readLog.push({ start: job.start, time: job.time, sent, done: this.video.currentTime, recheck: Boolean(job.recheck), width: job.width ?? 0, read: moved, text });
    if (this.readLog.length > 400) this.readLog.splice(0, this.readLog.length - 400);
    if (!job.recheck) this.stats.delay += Math.max(0, run.last - job.start);
    if (job.recheck) run.timeline.recheck(job.segment, text, score, job.time);
    else run.timeline.read(job.segment, text, score, job.time);
    this.remember(run, job.mask, text, score);
    if (this.run === run) this.collectBand(placed);
    this.emit();
  }

  /**
   * W41: in a stretch read ahead, a change whose line reading ahead has (it starts there too, read
   * surely) is not read: the segment is left without text here, and the line read ahead is what
   * shows. The same mask coming back while that line is on (the picture behind it changed) is that
   * line too. Anything else is read live (ahead/handover.ts): 'read', not taken from a line read live
   * a moment ago whose mask looked alike (over a busy drawn picture the mask is mostly the picture).
   */
  private fromAhead(run: Run, segment: number, start: number, time: number, mask: TextMask): boolean | 'read' {
    if (!this.aheadSpans.length || !spanAt(this.aheadSpans, time, 0)) return false;
    const cue = aheadCueFor(this.kept, start, time);
    const masks = (run.aheadMasks ??= []);
    const same = !cue && masks.some((m) => time < m.end && maskChange(m.mask, mask, run.tracker.focus, 0) < SAME_TEXT);
    if (!cue && !same) return 'read';
    run.timeline.read(segment, '', 1, time);
    (run.ahead ??= new Set()).add(segment);
    if (cue) {
      masks.unshift({ mask, end: cue.end });
      masks.length = Math.min(masks.length, 4);
    }
    this.stats.via.fromAhead = (this.stats.via.fromAhead ?? 0) + 1;
    return true;
  }

  private remember(run: Run, mask: TextMask, text: string, score: number): void {
    run.recent.unshift({ mask, text, score });
    run.recent.length = Math.min(run.recent.length, 6);
  }

  /** While the band is not known: remember where confident lines were, then narrow the band to them. */
  private collectBand(lines: OcrLine[]): void {
    if (this.options.band !== 'auto' || this.bandShare || !this.run) return;
    const placed = lines.filter((l) => l.text.trim() && l.score >= 0.8);
    if (!placed.length) return;
    this.bandSamples.push(placed);
    if (this.bandSamples.length < (this.options.bandLines ?? 12)) return;
    // Lines are in the pixels of the part read (READ_WIDTH wide, or the video's own width if smaller).
    const { width, height } = this.readSize;
    const found = bandFromLines(this.bandSamples, { x: 0, y: 0, width, height }, width);
    this.bandShare = toShare(found, width, height);
    this.bandSamples = [];
    // The masks from now on are of the narrower band: start comparing afresh (the line on screen is read again).
    this.run.tracker.reset();
    this.run.recent = [];
    this.dirty = true;
  }

  private endRun(): void {
    const run = this.run;
    if (!run) return;
    this.run = undefined;
    run.queue.clear();
    run.timeline.close(run.last + 1 / 30);
    const cues = this.runCues(run, true);
    this.kept = withLive(this.kept, cues, this.aheadSpans);
    if (run.last > run.start) {
      this.covered = addSpan(this.covered, { start: run.start, end: run.last + 1 / 30 });
      this.liveSpans = addSpan(this.liveSpans, { start: run.start, end: run.last + 1 / 30 });
    }
    this.dirty = true;
    this.emit();
  }

  /** The run's cues: the line on screen held up for a while past the last frame looked at. */
  private runCues(run: Run, ended = false): OcrCue[] {
    return run.timeline.cues(run.last).cues.map((c) => ({ start: c.start, end: c.end ?? Math.max(run.last + (ended ? 0 : HOLD), c.start + 0.1), text: c.text, score: c.score }));
  }

  private current(): OcrCue[] {
    const run = this.run;
    if (!run) return this.kept;
    return withLive(this.kept, this.runCues(run), this.aheadSpans);
  }

  private emit(force = false): void {
    const cues = this.current();
    const signature = cueSignature(cues, this.run?.last ?? Infinity);
    if (!force && signature === this.signature) return;
    this.signature = signature;
    this.dirty = true;
    if (cues.length && !this.foundAny) {
      this.foundAny = true;
      if (this.note === 'finding') this.setNote('');
    }
    this.show(toEngineCues(cues));
  }

  private setNote(note: PictureNote, detail?: string): void {
    this.note = note;
    this.say(note, detail);
  }

  private fail(note: PictureNote, detail?: string): void {
    this.stop();
    this.setNote(note, detail);
  }

  private async persist(final = false): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    this.lastSave = Date.now();
    // Cues of the run under way are saved once they are final; its stretch counts once it ends.
    const run = this.run;
    let cues = this.kept;
    if (!final && run) {
      const { cues: all, final: n } = run.timeline.cues(run.last);
      cues = mergeCues(this.kept, all.slice(0, n).map((c) => ({ ...c, end: c.end! })));
    }
    await this.deps.save({ cues, covered: this.covered, ...(this.bandShare ? { band: this.bandShare } : {}) }).catch(() => (this.dirty = true));
  }
}
