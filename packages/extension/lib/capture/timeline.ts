/**
 * When each part of the video played, on the wall clock.
 *
 * Audio is buffered by the time it was heard (wall clock), but lines are timed on the video's
 * clock. The timeline links the two: it is fed the video's position every few hundred
 * milliseconds and on every play/pause/seek, and answers "when was media time A..B heard?",
 * possibly in several pieces (the learner paused mid-line, then resumed).
 *
 * Wall time everywhere in capture is `wallNow()`: epoch milliseconds with sub-millisecond
 * precision, the same in every extension context (content script, background, offscreen
 * document), so a content script's timeline can address an offscreen document's buffer.
 */

export const wallNow = (): number => performance.timeOrigin + performance.now();

export interface PlaybackSegment {
  wallStart: number;
  wallEnd: number;
  mediaStart: number;
  rate: number;
  /** Re-anchored after clock drift: playback ran on without a break from the segment before. */
  continues?: boolean;
}

/** A stretch of media time and when it was heard. */
export interface PlayedPiece {
  mediaFrom: number;
  mediaTo: number;
  wallFrom: number;
  wallTo: number;
  rate: number;
}

export interface TimelineOptions {
  /** How far the reported position may stray from the predicted one before a new segment starts. */
  toleranceMs?: number;
  /** Beyond this the position jumped (seek, stall): the segment ends without joining the next. */
  jumpMs?: number;
  /** Segments that ended longer ago than this are forgotten. */
  keepMs?: number;
}

export class Timeline {
  readonly segments: PlaybackSegment[] = [];
  private open: PlaybackSegment | undefined;
  /** Where the last segment ended when playback paused (not when it jumped). */
  private stopped: { media: number; wall: number } | undefined;
  private readonly tolerance: number;
  private readonly jump: number;
  private readonly keep: number;

  constructor(options: TimelineOptions = {}) {
    this.tolerance = options.toleranceMs ?? 40;
    this.jump = options.jumpMs ?? 250;
    this.keep = options.keepMs ?? 180_000;
  }

  /** Reports the video's state at wall time `wall`. */
  observe(wall: number, mediaMs: number, rate: number, playing: boolean): void {
    const open = this.open;
    if (!playing) {
      if (!open) return;
      // Paused: the segment ends when the video reached the reported position, if it did so on
      // its own (between the last report and now); otherwise it jumped (a seek) and ends as it was.
      const reached = open.mediaStart + (open.wallEnd - open.wallStart) * open.rate;
      const predicted = open.mediaStart + (wall - open.wallStart) * open.rate;
      if (open.rate === rate && mediaMs >= reached - this.tolerance && mediaMs <= predicted + this.tolerance) {
        open.wallEnd = Math.max(open.wallEnd, Math.min(wall, open.wallStart + (mediaMs - open.mediaStart) / open.rate));
        this.stopped = this.endOf(open);
      } else {
        this.stopped = undefined;
      }
      this.open = undefined;
      return;
    }
    if (open) {
      const drift = mediaMs - (open.mediaStart + (wall - open.wallStart) * open.rate);
      if (Math.abs(drift) <= this.tolerance && open.rate === rate) {
        open.wallEnd = wall;
        return;
      }
      this.open = undefined;
      this.stopped = undefined;
      if (Math.abs(drift) <= this.jump && open.rate === rate) {
        // Clock drift: end here and continue from the reported position.
        open.wallEnd = wall;
        this.begin(wall, mediaMs, rate, true);
        return;
      }
      // A jump (seek, stall, speed change): the segment ended at its last good report.
    }
    // Resumed where it paused, noticed a little late: the first report after a pause comes up to a
    // poll interval after playback restarted. Start the segment from the pause point instead.
    const stopped = this.stopped;
    this.stopped = undefined;
    const ahead = stopped ? mediaMs - stopped.media : -1;
    if (stopped && ahead > 0 && ahead <= this.jump * rate && wall - ahead / rate >= stopped.wall) this.begin(wall - ahead / rate, stopped.media, rate);
    else this.begin(wall, mediaMs, rate);
    this.open!.wallEnd = wall;
  }

  /** The video stopped advancing (pause, seek, stall) at its last reported position. */
  interrupt(): void {
    this.open = undefined;
    this.stopped = undefined;
  }

  private endOf(s: PlaybackSegment): { media: number; wall: number } {
    return { media: s.mediaStart + (s.wallEnd - s.wallStart) * s.rate, wall: s.wallEnd };
  }

  get playing(): boolean {
    return this.open !== undefined;
  }

  /** Media time at `wall` during the open segment. */
  mediaAt(wall: number): number | undefined {
    const open = this.open;
    return open && open.mediaStart + (wall - open.wallStart) * open.rate;
  }

  /**
   * When media time `from..to` was most recently heard: pieces in media order, the newest
   * playthrough winning where several overlap. `coveredMs` is how much of the range they span.
   */
  cover(from: number, to: number): { pieces: PlayedPiece[]; coveredMs: number } {
    let gaps: [number, number][] = [[from, to]];
    const found: (PlayedPiece & { segment: number })[] = [];
    for (let i = this.segments.length - 1; i >= 0 && gaps.length; i--) {
      const s = this.segments[i]!;
      const segFrom = s.mediaStart;
      const segTo = s.mediaStart + (s.wallEnd - s.wallStart) * s.rate;
      if (segTo <= segFrom) continue;
      const next: [number, number][] = [];
      for (const [a, b] of gaps) {
        const lo = Math.max(a, segFrom);
        const hi = Math.min(b, segTo);
        if (hi <= lo) {
          next.push([a, b]);
          continue;
        }
        found.push({ segment: i, mediaFrom: lo, mediaTo: hi, wallFrom: s.wallStart + (lo - segFrom) / s.rate, wallTo: s.wallStart + (hi - segFrom) / s.rate, rate: s.rate });
        if (lo > a) next.push([a, lo]);
        if (hi < b) next.push([hi, b]);
      }
      gaps = next;
    }
    found.sort((x, y) => x.mediaFrom - y.mediaFrom);
    // Segments split only by drift are one continuous stretch of sound: join them in wall time,
    // which also closes the few milliseconds of media the re-anchoring skipped or repeated.
    const pieces: PlayedPiece[] = [];
    let last: (PlayedPiece & { segment: number }) | undefined;
    for (const piece of found) {
      if (last && piece.segment === last.segment + 1 && this.segments[piece.segment]!.continues && Math.abs(piece.wallFrom - last.wallTo) < 1) {
        last.mediaTo = piece.mediaTo;
        last.wallTo = piece.wallTo;
        last.segment = piece.segment;
        continue;
      }
      last = { ...piece };
      pieces.push(last);
    }
    for (const p of pieces) delete (p as { segment?: number }).segment;
    return { pieces, coveredMs: pieces.reduce((sum, p) => sum + (p.mediaTo - p.mediaFrom), 0) };
  }

  private begin(wall: number, mediaMs: number, rate: number, continues = false): void {
    this.open = { wallStart: wall, wallEnd: wall, mediaStart: mediaMs, rate, ...(continues && { continues }) };
    this.segments.push(this.open);
    const cutoff = wall - this.keep;
    while (this.segments.length > 1 && this.segments[0]!.wallEnd < cutoff) this.segments.shift();
  }
}
