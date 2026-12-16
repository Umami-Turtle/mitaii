/**
 * The lines of one stretch of playback, from the band's changes (segments.ts) and what the
 * recogniser read in them (W38). Pure: tested without a browser.
 *
 * Each change opens a segment at the moment it began; the segment before ends there. A segment's text
 * comes when its read returns, so:
 * - the line shows as soon as it is read, with its true start;
 * - while the next change is being read, the line before stays up (it is replaced the moment the
 *   new text is known, never blanked in between: no flicker);
 * - a change that turns out to hold the same text (a background change behind the line, a read
 *   checked again) continues the line;
 * - a gap of no text, or of something not read, shorter than `bridge` between two readings of the
 *   same line is part of the line;
 * - a band that emptied ends the line at once;
 * - W40: a line read three times or more (checked again, or a background change behind it) gets its
 *   text by vote, character by character (text/vote.ts): one frame's misread loses to the others.
 */
import { textSimilarity } from './cues.ts';
import { voteText, type Hypothesis } from './text/index.ts';
import type { OcrCue } from './types.ts';

export type SegmentState = 'pending' | 'read' | 'empty' | 'dropped';

export interface Segment {
  id: number;
  start: number;
  /** The start of the next segment; undefined for the last one (still on screen). */
  end?: number;
  state: SegmentState;
  text: string;
  score: number;
  /** When it was last read (seconds of video). */
  readAt?: number;
  /** Every reading of the same line in this segment (W40: voted on from three). */
  readings?: Hypothesis[];
}

export interface TimelineOptions {
  /** Readings at least this similar are the same line. */
  similarity?: number;
  /** Seconds of nothing (or of something not read) between two readings of a line that are bridged. */
  bridge?: number;
}

const DEFAULTS: Required<TimelineOptions> = { similarity: 0.7, bridge: 0.35 };

export class Timeline {
  private readonly o: Required<TimelineOptions>;
  private segments: Segment[] = [];
  private nextId = 1;

  constructor(options: TimelineOptions = {}) {
    this.o = { ...DEFAULTS, ...options };
  }

  private push(segment: Omit<Segment, 'id'>): Segment {
    const last = this.segments[this.segments.length - 1];
    if (last && last.end === undefined) last.end = Math.max(last.start, segment.start);
    const s = { ...segment, id: this.nextId++ };
    this.segments.push(s);
    return s;
  }

  /** New text settled; it began at `start`. Returns the segment's id, to give its reading to. */
  open(start: number): number {
    return this.push({ start, state: 'pending', text: '', score: 0 }).id;
  }

  /** The band emptied at `start`. */
  clear(start: number): void {
    const last = this.segments[this.segments.length - 1];
    if (last?.state === 'empty' && last.end === undefined) return;
    this.push({ start, state: 'empty', text: '', score: 1 });
  }

  get(id: number): Segment | undefined {
    return this.segments.find((s) => s.id === id);
  }

  /** The segment on screen now (the last one). */
  get last(): Segment | undefined {
    return this.segments[this.segments.length - 1];
  }

  /** What was read in a segment ('' = no text). A segment read again keeps the surer reading of the same line. */
  read(id: number, text: string, score: number, at: number): void {
    const s = this.get(id);
    if (!s) return;
    s.readAt = at;
    if (s.state === 'read' && textSimilarity(s.text, text) >= this.o.similarity) {
      s.readings = [...(s.readings ?? [{ text: s.text, score: s.score }]), { text, score }];
      Object.assign(s, decide(s.readings));
      return;
    }
    s.state = text ? 'read' : 'empty';
    s.text = text;
    s.score = text ? score : 1;
    s.readings = text ? [{ text, score }] : undefined;
  }

  /**
   * A segment checked again (nothing in the band's mask changed) reads differently: the text changed
   * unnoticed between its last reading and `at`, so a new segment begins at `at`. The same for a
   * segment read as nothing that now reads as text (a line appearing over a busy drawn picture, too
   * small a part of the mask to count as a change).
   */
  recheck(id: number, text: string, score: number, at: number): void {
    const s = this.get(id);
    if (!s) return;
    if (s.state === 'empty' && text && s.end === undefined) {
      s.readAt = at;
      this.push({ start: Math.max(s.start, at), state: 'read', text, score, readAt: at, readings: [{ text, score }] });
      return;
    }
    if (s.state !== 'read' || textSimilarity(s.text, text) >= this.o.similarity || s.end !== undefined) {
      this.read(id, text, score, at);
      return;
    }
    this.push({ start: at, state: text ? 'read' : 'empty', text, score: text ? score : 1, readAt: at, ...(text ? { readings: [{ text, score }] } : {}) });
  }

  /** A segment that will not be read (it went by while others were read first). */
  drop(id: number): void {
    const s = this.get(id);
    if (s?.state === 'pending') s.state = 'dropped';
  }

  /** Playback left this stretch at `at`: the last segment ends there. */
  close(at: number): void {
    const last = this.segments[this.segments.length - 1];
    if (last && last.end === undefined) last.end = Math.max(last.start, at);
  }

  /** Every segment, oldest first (for tests and the scheduler). */
  all(): readonly Segment[] {
    return this.segments;
  }

  /**
   * The cues so far. The last one has `end` undefined while it may still be on screen (also while the
   * change after it is being read). The first `final` cues can no longer change once playback is at
   * `now`: closed more than `bridge` ago, with nothing still being read that could continue them.
   */
  cues(now = Infinity): { cues: (Omit<OcrCue, 'end'> & { end?: number })[]; final: number } {
    const out: (Omit<OcrCue, 'end'> & { end?: number; lastSeg: number; readings: Hypothesis[] })[] = [];
    const segs = this.segments;
    // Segments still being read at the end keep the line before them up.
    let pendingTail = segs.length;
    while (pendingTail > 0 && segs[pendingTail - 1]!.state === 'pending') pendingTail--;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i]!;
      if (s.state !== 'read') continue;
      const last = out[out.length - 1];
      const lastEnd = last ? (last.end ?? Infinity) : -Infinity;
      if (last && textSimilarity(last.text, s.text) >= this.o.similarity && s.start - lastEnd <= this.o.bridge + 1e-9) {
        last.end = s.end;
        last.lastSeg = i;
        last.readings.push(...readingsOf(s));
        Object.assign(last, decide(last.readings));
        continue;
      }
      out.push({ start: s.start, end: s.end, text: s.text, score: s.score, lastSeg: i, readings: [...readingsOf(s)] });
    }
    const tail = out[out.length - 1];
    if (tail && tail.lastSeg === pendingTail - 1 && pendingTail < segs.length) tail.end = undefined;
    let final = 0;
    for (const c of out) {
      const end = c.end;
      if (end === undefined || now <= end + this.o.bridge) break;
      if (segs.some((s, i) => i > c.lastSeg && s.state === 'pending' && s.start <= end + this.o.bridge)) break;
      final++;
    }
    return { cues: out.map(({ lastSeg: _, readings: __, ...c }) => c), final };
  }
}

const readingsOf = (s: Segment): Hypothesis[] => s.readings ?? [{ text: s.text, score: s.score }];

/**
 * The text of a line read several times: by vote from three readings (text/vote.ts); with fewer, the
 * surest reading, as before. The score is the surest reading's: a vote does not make a line less sure.
 */
function decide(readings: readonly Hypothesis[]): Hypothesis {
  const surest = readings.reduce((a, b) => (b.score > a.score ? b : a));
  if (readings.length < 3) return surest;
  const voted = voteText(readings);
  return voted.text ? { text: voted.text, score: surest.score } : surest;
}
