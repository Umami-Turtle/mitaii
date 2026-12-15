/**
 * Reads a playing video's burned-in subtitles into a live track (SUB-44, W31).
 *
 * About twice a second of playback it draws the subtitle part of the picture (sampler.ts) and gives it
 * to a `BurnedInReader` (reader.ts): the cheap text-mask comparison runs here, in the page, and only a
 * band whose text changed goes to the recogniser in the extension's own page (`ocr:read`, about once
 * a second while lines change). Readings become cues (cues.ts); the line on screen shows as soon as
 * it is read, a moment after it appears in the video.
 *
 * - **Band.** With "find them by themselves" the bottom part is read whole until a dozen confident
 *   lines were read, and the band is then narrowed to where they were (band.ts `bandFromLines`); the
 *   band found is kept for the video. "Bottom" and "top" read that part whole.
 * - **Kept.** Cues and the stretches already read are saved for the video (`ocr:saveReading`), so
 *   seeking back into a stretch read before, or watching again, reads nothing: the sampler rests
 *   until playback leaves the stretch.
 * - **Seeking** ends the current run of readings (its cues are final) and starts a new one there.
 * - **Stops** with a message when the picture cannot be read (another site's video, a protected one),
 *   and, when it started by itself, after a minute of playback in which no line was found.
 */
import { bandFromLines } from './band.ts';
import { toEngineCues } from './cues.ts';
import { BurnedInReader } from './reader.ts';
import { regionFor, type BandGrabber, type VideoLike } from './sampler.ts';
import type { OcrBandChoice } from './settings.ts';
import type { Span, VideoReading } from './store.ts';
import { addSpan, cueSignature, mergeCues, showable, spanAt } from './track.ts';
import type { Cue } from '@mitaii/engine';
import type { OcrCue, OcrLine, Rect, RgbaImage } from './types.ts';

export type PictureNote = 'finding' | 'nothing' | 'unreadable' | 'protected' | 'failed' | '';

export interface PictureDeps {
  grabber: BandGrabber;
  /** Reads one band (box coordinates in its pixels). */
  recognize: (image: string) => Promise<OcrLine[]>;
  load: () => Promise<VideoReading | null | undefined>;
  save: (reading: Omit<VideoReading, 'savedAt' | 'key'>) => Promise<void>;
  setInterval?: (run: () => void, ms: number) => unknown;
  clearInterval?: (timer: unknown) => void;
}

export interface PictureOptions {
  band: OcrBandChoice;
  /** Seconds of video between samples. */
  interval?: number;
  /** Stop after this many seconds of reading without any line found (when reading started by itself). */
  giveUpAfter?: number;
  /** Confident lines read before the band is narrowed. */
  bandLines?: number;
}

export interface PictureStats {
  samples: number;
  recognised: number;
  /** Milliseconds the page spent per sample (drawing, mask, comparing), and waiting for the recogniser. */
  pageMs: number;
  ocrMs: number;
}

interface Run {
  reader: BurnedInReader;
  start: number;
  last: number;
}

/** How the band is kept: shares of the part of the picture read, so it survives a change of video size. */
const toShare = (r: Rect, w: number, h: number): Rect => ({ x: r.x / w, y: r.y / h, width: r.width / w, height: r.height / h });
const fromShare = (r: Rect, w: number, h: number): Rect => ({ x: Math.round(r.x * w), y: Math.round(r.y * h), width: Math.round(r.width * w), height: Math.round(r.height * h) });

export class PictureReading {
  private readonly interval: number;
  private kept: OcrCue[] = [];
  private covered: Span[] = [];
  private bandShare: Rect | undefined;
  private run: Run | undefined;
  private busy = false;
  private stopped = false;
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
  readonly stats: PictureStats = { samples: 0, recognised: 0, pageMs: 0, ocrMs: 0 };

  constructor(
    private readonly video: VideoLike,
    private readonly deps: PictureDeps,
    private readonly options: PictureOptions,
    private readonly show: (cues: Cue[]) => void,
    private readonly say: (note: PictureNote, detail?: string) => void,
  ) {
    this.interval = options.interval ?? 0.5;
  }

  async start(): Promise<void> {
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
    const every = this.deps.setInterval ?? ((run, ms) => setInterval(run, ms));
    this.timer = every(() => void this.tick(), Math.round((this.interval * 1000) / 2));
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer !== undefined) (this.deps.clearInterval ?? ((t) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer);
    this.endRun();
    void this.persist(true);
  }

  /** Cues read so far, in seconds (for tests and diagnostics). */
  cues(): OcrCue[] {
    return this.current();
  }

  /** One look at the video: called on a timer, does nothing while a band is being read. */
  async tick(): Promise<void> {
    if (this.stopped || this.busy) return;
    const video = this.video;
    if (video.paused && this.run && Math.abs(video.currentTime - this.run.last) < this.interval) return;
    const time = video.currentTime;
    const run = this.run;
    if (run && (time < run.last - 0.05 || time > run.last + 3)) this.endRun(); // seeked
    if (spanAt(this.covered, time)) {
      // Read before: nothing to do until playback leaves this stretch.
      if (this.run) this.endRun();
      return;
    }
    if (this.run && time - this.run.last < this.interval * 0.9) return;
    if (!this.run && video.paused && this.stats.samples > 0 && this.lastPausedAt === time) return;
    const t0 = performance.now();
    const grabbed = this.deps.grabber.grab(regionFor(this.options.band));
    if (!grabbed) return;
    if ('error' in grabbed) {
      this.fail(grabbed.error);
      return;
    }
    const frame = grabbed.frame;
    this.stats.samples++;
    if (video.paused) this.lastPausedAt = time;
    if (!this.run) this.run = { reader: this.newReader(frame), start: time, last: time };
    const current = this.run;
    this.placeBand(current.reader, frame);
    this.busy = true;
    let ocrMs = 0;
    try {
      const before = current.reader.stats.ocrMs;
      await current.reader.push({ ...frame, time });
      ocrMs = current.reader.stats.ocrMs - before;
    } catch (error) {
      this.busy = false;
      this.fail('failed', error instanceof Error ? error.message : String(error));
      return;
    }
    this.busy = false;
    if (this.pendingBand) {
      current.reader.setBand(this.pendingBand);
      this.pendingBand = undefined;
    }
    this.stats.ocrMs += ocrMs;
    this.stats.pageMs += performance.now() - t0 - ocrMs;
    if (this.stopped || this.run !== current) return;
    this.readSeconds += Math.min(this.interval * 2, Math.max(0, time - current.last));
    current.last = time;
    this.emit();
    if (!this.foundAny && this.options.giveUpAfter && this.readSeconds >= this.options.giveUpAfter) {
      this.fail('nothing');
      return;
    }
    if (Date.now() - this.lastSave > 10_000 && this.dirty) void this.persist();
  }

  private lastPausedAt = -1;
  private pendingBand: Rect | undefined;

  private newReader(frame: RgbaImage): BurnedInReader {
    const engine = {
      recognize: async (band: RgbaImage): Promise<OcrLine[]> => {
        this.stats.recognised++;
        const lines = await this.deps.recognize(this.deps.grabber.encode(band));
        this.collectBand(lines);
        return lines;
      },
    };
    const band = this.bandShare ? fromShare(this.bandShare, frame.width, frame.height) : { x: 0, y: 0, width: frame.width, height: frame.height };
    return new BurnedInReader(engine, { band, interval: this.interval });
  }

  /** Keeps the band in frame pixels when the video's size changes (a quality switch). */
  private placeBand(reader: BurnedInReader, frame: RgbaImage): void {
    if (frame.width === this.frameSize.width && frame.height === this.frameSize.height) return;
    const old = this.frameSize;
    this.frameSize = { width: frame.width, height: frame.height };
    if (!old.width) return;
    reader.setBand(this.bandShare ? fromShare(this.bandShare, frame.width, frame.height) : { x: 0, y: 0, width: frame.width, height: frame.height });
  }

  /** While the band is not known: remember where confident lines were, then narrow the band to them. */
  private collectBand(lines: OcrLine[]): void {
    if (this.options.band !== 'auto' || this.bandShare || !this.run) return;
    const band = this.run.reader.band;
    const placed = lines.filter((l) => l.text.trim() && l.score >= 0.8).map((l) => ({ ...l, box: { ...l.box, x: l.box.x + band.x, y: l.box.y + band.y } }));
    if (!placed.length) return;
    this.bandSamples.push(placed);
    if (this.bandSamples.length < (this.options.bandLines ?? 12)) return;
    const { width, height } = this.frameSize;
    const found = bandFromLines(this.bandSamples, { x: 0, y: 0, width, height }, width);
    this.bandShare = toShare(found, width, height);
    this.bandSamples = [];
    // Applied from the next frame: the reading in progress used the whole part.
    this.pendingBand = found;
    this.dirty = true;
  }

  private endRun(): void {
    const run = this.run;
    if (!run) return;
    this.run = undefined;
    const cues = run.reader.cues();
    this.kept = mergeCues(this.kept, cues);
    if (run.last > run.start) this.covered = addSpan(this.covered, { start: run.start, end: run.last + this.interval / 2 });
    this.dirty = true;
    this.emit();
  }

  private current(): OcrCue[] {
    const run = this.run;
    if (!run) return this.kept;
    return mergeCues(this.kept, showable(run.reader.cues(), run.last, this.interval));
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
    const cues = final || !run ? this.kept : mergeCues(this.kept, run.reader.finished());
    await this.deps.save({ cues, covered: this.covered, ...(this.bandShare ? { band: this.bandShare } : {}) }).catch(() => (this.dirty = true));
  }
}
