/**
 * W63 (ACQ-23): whether the subtitles shown fit what is said, found out while the video plays.
 *
 * A file loaded by the learner is compared with the site's own track where there is one (`session.ts`,
 * `alignIfNeeded`). Without one, `SyncWatch` listens: every few seconds it takes the sound just played
 * (the buffer card clips come from), has the background find the speech in it (a small voice detector in
 * the engine, no download), and asks how the lines fall on it (`checkHeard`). Nothing is recorded or sent
 * anywhere. It says something only when the answer is clear:
 *
 * - `move`: every line belongs somewhere else (an offset, a frame rate). After a first good answer it goes
 *   on with the last minutes only, so a file for a different cut is noticed at the cut and only the lines
 *   from there on move.
 * - `unrelated`: eight minutes, and no offset fits: probably a file for something else. Once.
 *
 * It never seeks, pauses or replays anything, and needs the sound to be readable (not on protected videos).
 */
import type { Cue, HeardCheck } from '@mitaii/engine/view';
import { errorText } from '../errors.ts';

export interface Stretch {
  startMs: number;
  endMs: number;
}

/** Sound just played, one piece per uninterrupted stretch: samples, and when on the video's clock they start. */
export interface HeardPiece {
  samples: Float32Array;
  sampleRate: number;
  startMs: number;
  playbackRate: number;
}

export interface SyncMove {
  offsetMs: number;
  ratio: number;
  /** Only lines from here on move; without it, all of them. */
  fromMs?: number;
  /** How far the lines around now move, for the message. */
  shiftMs: number;
}

export interface SyncHost {
  video: HTMLVideoElement;
  /** Whether the sound can be read at the moment. */
  hears(): boolean;
  /** The sound of a stretch just played; undefined while it is not all there. */
  sound(from: number, to: number): HeardPiece[] | undefined;
  speech(samples: Float32Array, sampleRate: number): Promise<Stretch[]>;
  /** The lines as they are shown now, on the video's clock. */
  lines(): Cue[];
  check(lines: Cue[], heard: Stretch[], speech: Stretch[]): Promise<HeardCheck>;
  move(move: SyncMove): void;
  unrelated(): void;
}

/** One look at the sound covers this much of the video, and the next one starts where it ended. */
const STEP_MS = 6_000;
/** The detector says nothing about the first 320 ms it hears: that much is heard twice. */
export const WARM_UP_MS = 320;
/** The newest sound may not have reached the buffer yet. */
const BEHIND_MS = 500;
/** Speech needed before asking, and time heard between two questions. */
const ENOUGH_SPEECH_MS = 30_000;
const ASK_EVERY_MS = 12_000;
/** What is looked at before the first good answer, and afterwards (a later cut stands out sooner in less). */
const FIRST_WINDOW_MS = 480_000;
const LATER_WINDOW_MS = 150_000;
/** Less than this is not worth moving lines for; after a first fix, what may be a different cut has to be clearer. */
export const MOVE_MS = 400;
export const CUT_MS = 700;

const length = (spans: readonly Stretch[]) => spans.reduce((n, s) => n + s.endMs - s.startMs, 0);

interface Listened {
  span: Stretch;
  speech: Stretch[];
}

const cut = (s: Stretch, to: Stretch): Stretch => ({ startMs: Math.max(s.startMs, to.startMs), endMs: Math.min(s.endMs, to.endMs) });

/** The part of a piece inside `limits`, if there is any. */
function within(p: Listened, limits: Stretch): Listened[] {
  const span = cut(p.span, limits);
  return span.endMs > span.startMs ? [{ span, speech: p.speech.map((s) => cut(s, limits)).filter((s) => s.endMs > s.startMs) }] : [];
}

/** What was heard, in the order it was heard, no more than a window of it. */
export class Heard {
  private pieces: Listened[] = [];

  add(span: Stretch, speech: Stretch[]): void {
    // Heard again (the learner went back): the newer one counts, for as long as it is. Two looks in a row
    // often overlap by a few milliseconds, since the sound's clock is not quite the video's.
    this.pieces = this.pieces.flatMap((p) => [
      ...within(p, { startMs: -Infinity, endMs: span.startMs }),
      ...within(p, { startMs: span.endMs, endMs: Infinity }),
    ]);
    this.pieces.push({ span, speech });
  }

  keep(ms: number): void {
    let total = this.heardMs;
    while (this.pieces.length > 1 && total > ms) total -= length([this.pieces.shift()!.span]);
  }

  clear(): void {
    this.pieces = [];
  }

  get heardMs(): number {
    return length(this.pieces.map((p) => p.span));
  }

  get speechMs(): number {
    return length(this.speech);
  }

  get heard(): Stretch[] {
    return this.pieces.map((p) => p.span).sort((a, b) => a.startMs - b.startMs);
  }

  get speech(): Stretch[] {
    return this.pieces.flatMap((p) => p.speech).sort((a, b) => a.startMs - b.startMs);
  }
}

/** What to do about an answer. `lastGoodMs`: up to where the lines were last found right. */
export function decide(check: HeardCheck, lastGoodMs: number | undefined): SyncMove | 'fits' | 'unrelated' | undefined {
  const plain = Math.abs(check.ratio - 1) < 0.0005;
  if (check.sure) {
    const first = lastGoodMs === undefined;
    if (plain && Math.abs(check.shiftMs) < (first ? MOVE_MS : CUT_MS)) return 'fits';
    // A frame rate does not change half way: later on only the offset does.
    if (!first && !plain) return undefined;
    return { offsetMs: check.offsetMs, ratio: check.ratio, shiftMs: check.shiftMs, ...(!first && { fromMs: lastGoodMs }) };
  }
  return check.unrelated && lastGoodMs === undefined ? 'unrelated' : undefined;
}

export interface SyncProgress {
  /** The sound can be read at the moment. */
  hears: boolean;
  /** Stretches looked at, and those whose sound was not there. */
  looks: number;
  missed: number;
  heardMs: number;
  speechMs: number;
  /** The engine's last answer, and what last went wrong. */
  last?: HeardCheck;
  error?: string;
}

export class SyncWatch {
  private readonly heard = new Heard();
  private readonly timer: ReturnType<typeof setInterval>;
  /** Up to where the video was listened to; undefined after a jump. */
  private at: number | undefined;
  private askedAt = 0;
  private listened = 0;
  private lastGood: number | undefined;
  private busy = false;
  private looks = 0;
  private missed = 0;
  private last: HeardCheck | undefined;
  private error: string | undefined;
  private alive = true;

  constructor(
    private readonly host: SyncHost,
    everyMs = 1000,
  ) {
    this.timer = setInterval(() => void this.tick(), everyMs);
  }

  stop(): void {
    this.alive = false;
    clearInterval(this.timer);
    this.heard.clear();
  }

  get running(): boolean {
    return this.alive;
  }

  /** How far the listening is, to look into when it finds nothing. */
  get progress(): SyncProgress {
    return { hears: this.host.hears(), looks: this.looks, missed: this.missed, heardMs: Math.round(this.heard.heardMs), speechMs: Math.round(this.heard.speechMs), last: this.last, ...(this.error && { error: this.error }) };
  }

  private async tick(): Promise<void> {
    if (this.busy || !this.alive) return;
    const now = this.host.video.currentTime * 1000 - BEHIND_MS;
    // A jump, or too far behind for the buffer: start again from here.
    if (this.at === undefined || now < this.at - 1000 || now > this.at + 4 * STEP_MS) {
      this.at = now;
      return;
    }
    if (now < this.at + STEP_MS || !this.host.hears()) return;
    const from = this.at;
    this.at = now;
    this.looks++;
    this.busy = true;
    try {
      await this.listen(from, now);
      if (this.alive && this.heard.speechMs >= ENOUGH_SPEECH_MS && this.listened - this.askedAt >= ASK_EVERY_MS) await this.ask();
    } catch (error) {
      this.error = errorText(error);
      // The background restarted or the sound was not there: the next stretch is a new chance.
    } finally {
      this.busy = false;
    }
  }

  private async listen(from: number, to: number): Promise<void> {
    // The detector's warm-up is as it was heard: twice as much of the video at double speed.
    const pieces = this.host.sound(from - WARM_UP_MS * (this.host.video.playbackRate || 1), to) ?? [];
    if (!pieces.length) this.missed++;
    for (const piece of pieces) {
      // The detector works at the speed the sound was heard at; times go back to the video's own.
      const at = (ms: number) => piece.startMs + ms * piece.playbackRate;
      const span = { startMs: at(WARM_UP_MS), endMs: at((piece.samples.length / piece.sampleRate) * 1000) };
      if (span.endMs - span.startMs < 1000) continue;
      const found = await this.host.speech(piece.samples, piece.sampleRate);
      if (!this.alive) return;
      const speech = found.map((s) => ({ startMs: Math.max(at(s.startMs), span.startMs), endMs: Math.min(at(s.endMs), span.endMs) })).filter((s) => s.endMs > s.startMs);
      this.heard.add(span, speech);
      this.listened += span.endMs - span.startMs;
    }
    this.heard.keep(this.lastGood === undefined ? FIRST_WINDOW_MS : LATER_WINDOW_MS);
  }

  private async ask(): Promise<void> {
    this.askedAt = this.listened;
    const { heard, speech } = this.heard;
    const end = heard[heard.length - 1]!.endMs;
    const lines = this.host.lines();
    if (!lines.length) return;
    const check = await this.host.check(lines, heard, speech);
    if (!this.alive) return;
    this.last = check;
    const what = decide(check, this.lastGood);
    if (what === undefined) return;
    if (what === 'unrelated') {
      // Eight minutes of it, not the first scene.
      if (check.heardMs < FIRST_WINDOW_MS * 0.9) return;
      this.stop();
      return this.host.unrelated();
    }
    this.lastGood = end;
    if (what === 'fits') return;
    // What was heard stays true; only the lines moved.
    this.host.move(what);
  }
}
