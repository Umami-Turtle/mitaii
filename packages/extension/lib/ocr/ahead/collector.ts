/**
 * Segments found ahead of playback (segmenter.ts) to cues (W39). Pure apart from the recogniser it
 * is given.
 *
 * Each segment with text is read once (one stable frame); every frame of the segment then counts as
 * a reading of that text, so the cue builder (cues.ts `CueTracker`) bridges misreadings, drops
 * one-frame flicker and joins the pieces of a long line exactly as for live reading. Segments are
 * read one at a time, in order. A run ends at a jump (a seek of the copy) and its cues are then final.
 *
 * What it hands on: cues that will not change any more, and the stretch of the video they account for
 * (`covered`), so the live reader rests there and the line is on screen the moment it appears.
 */
import { CueTracker, type CueOptions } from '../cues.ts';
import type { OcrCue, OcrLine, RgbaImage } from '../types.ts';

/** A line read in one frame only is kept when read at least this surely. */
export const AHEAD_SURE_ONE = 0.95;
/** Two readings at least this alike (0–1, cues.ts `textSimilarity`) are the same line. */
export const AHEAD_SAME = 0.8;

export interface Covered {
  start: number;
  end: number;
}

export interface CollectorOptions {
  /** Seconds between the frames sampled (sets the cue builder's flicker and bridge rules). */
  interval: number;
  cues?: Omit<CueOptions, 'interval'>;
  lineSeparator?: string;
}

export interface CollectorStats {
  segments: number;
  read: number;
  ocrMs: number;
}

/** A segment as the collector needs it: its picture may be pixels or an encoded image. */
export interface SegmentOf<I> {
  start: number;
  end: number;
  times: readonly number[];
  image?: I;
  /** W41: not read: the line read last goes on (a picture taken only because the line lasted). */
  repeat?: boolean;
}

/** Reads one band; box coordinates in its pixels. */
export type Recognise<I> = (image: I, segment: SegmentOf<I>) => Promise<OcrLine[]>;

export class AheadCollector<I = RgbaImage> {
  private tracker: CueTracker;
  private runStart = NaN;
  /** End of the last segment added: how far the run has been read. */
  private runEnd = NaN;
  private emitted = 0;
  /** What the last picture read said (W41: `repeat`). */
  private last = { text: '', score: 1 };
  readonly stats: CollectorStats = { segments: 0, read: 0, ocrMs: 0 };

  constructor(
    private readonly recognise: Recognise<I>,
    private readonly options: CollectorOptions,
    /** Final cues and the stretch they cover, whenever more of the video is done. */
    private readonly onFinal: (cues: OcrCue[], covered: Covered) => void,
  ) {
    this.tracker = this.newTracker();
  }

  private newTracker(): CueTracker {
    // W41: a line seen in one frame only is kept when the recogniser was sure of it. The segmenter
    // gives such a frame a segment of its own only when the band changed before and after it, and
    // fast speech has lines that short: on the owner's test video "对" (0.26 s) and "你不要忘记"
    // (0.33 s) were read right from their one frame and dropped as flicker (wave 8, sure 1.01).
    // W41: and two pictures are one line only when they read nearly alike. A line is pictured again
    // every second (engine.ts `AHEAD_RECHECK`) and read from clean pictures, so the same line reads
    // the same; at 0.7 two different lines in a row were one ("它的舌头是蓝色的呢", then
    // "猫的舌头是蓝色的么？", on Bilibili's ep32374).
    return new CueTracker({ sureScore: AHEAD_SURE_ONE, similarity: AHEAD_SAME, ...this.options.cues, interval: this.options.interval });
  }

  /** Reads a segment and adds it. Call in order, one at a time. */
  async add(segment: SegmentOf<I>): Promise<void> {
    this.stats.segments++;
    let text = '';
    let score = 1;
    if (segment.image) {
      const t0 = performance.now();
      const lines = await this.recognise(segment.image, segment);
      this.stats.ocrMs += performance.now() - t0;
      this.stats.read++;
      text = lines.map((l) => l.text).join(this.options.lineSeparator ?? '\n');
      score = lines.length ? Math.min(...lines.map((l) => l.score)) : 1;
      this.last = { text, score };
    } else if (segment.repeat) ({ text, score } = this.last);
    if (!Number.isFinite(this.runStart)) this.runStart = segment.start;
    for (const time of segment.times) this.tracker.add({ time, text, score });
    this.runEnd = segment.end;
    this.flush(false);
  }

  /** The run ended (the copy jumped, or reading stopped): everything read so far is final. */
  endRun(): void {
    this.flush(true);
    this.tracker = this.newTracker();
    this.runStart = NaN;
    this.runEnd = NaN;
    this.emitted = 0;
    this.last = { text: '', score: 1 };
  }

  /** What the last picture read in this run said (W41). */
  get lastText(): string {
    return this.last.text;
  }

  /** How far the current run has been read (NaN when none). */
  get position(): number {
    return this.runEnd;
  }

  private flush(final: boolean): void {
    if (!Number.isFinite(this.runStart)) return;
    const cues = final ? this.tracker.all() : this.tracker.finished();
    const fresh = cues.slice(this.emitted);
    // The stretch accounted for: up to the last final cue's end, or, with none open, up to where
    // reading got (a stretch without lines counts too). A provisional line keeps its stretch open.
    const open = final ? [] : this.tracker.all().slice(cues.length);
    const end = final ? this.runEnd : open.length ? Math.min(open[0]!.start, this.runEnd) : this.settled();
    if (!(end > this.runStart) && !fresh.length) return;
    this.emitted = cues.length;
    this.onFinal(fresh, { start: this.runStart, end: Math.max(this.runStart, end) });
  }

  /** With no line open, the part of the run that later frames cannot change any more. */
  private settled(): number {
    const bridge = this.options.cues?.bridge ?? 0.6;
    return this.runEnd - bridge - this.options.interval * 2;
  }
}
