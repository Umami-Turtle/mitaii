/**
 * W63 (SUB-23): lines that are not the one spoken line.
 *
 * - Styled files (ASS) hold signs and songs next to the dialogue. The engine says which lines those are
 *   and where the file puts them; `splitAside` takes them out of the spoken lines, and `SignsLayer` draws
 *   them at their place in the picture (or they are left out: one setting). A sign never takes clicks and
 *   never covers the line. A song with karaoke timing lights up the syllable being sung.
 * - Two people talking at once are two lines at the same time. `LineTimes` finds every line playing at a
 *   moment (a plain binary search loses the longer one), and which of them are worth showing together.
 *
 * Framework-free, like the overlay. The rules are pure functions, tested on their own.
 */
import type { Cue, CuePlace } from '@mitaii/engine/view';
import { h } from '../dom.ts';
import { soundOnly } from './lines.ts';
import { currentWord, wordSpans, type WordSpan } from './spoken.ts';

/** The spoken lines of a track, and its signs and songs. A file of nothing but songs or signs has them as its lines. */
export function splitAside(cues: Cue[]): { lines: Cue[]; aside: Cue[] } {
  if (!cues.some((c) => c.role) || cues.every((c) => c.role)) return { lines: cues, aside: [] };
  return { lines: cues.filter((c) => !c.role), aside: cues.filter((c) => c.role) };
}

// ---------------------------------------------------------------- several lines at once

/** Lines sharing less time than this only touch: the next one takes over, as always. */
export const TOGETHER_MS = 400;
/** At most this many lines are shown beside the main one. */
const MAX_BESIDE = 2;

/** Which lines of a track play at a moment. Made once per track; a look costs a binary search. */
export class LineTimes {
  /** The latest end of the lines up to each one. */
  private readonly latest: number[] = [];
  /** Whether two lines anywhere share enough time to be shown together. */
  readonly together: boolean = false;

  constructor(private readonly cues: readonly Cue[]) {
    let end = -Infinity;
    for (const c of cues) {
      if (end - c.startMs >= TOGETHER_MS) this.together = true;
      this.latest.push((end = Math.max(end, c.endMs)));
    }
  }

  /** Every line playing at `nowMs`, in the track's order. */
  playing(nowMs: number): number[] {
    let lo = 0;
    let hi = this.cues.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cues[mid]!.startMs <= nowMs) lo = mid + 1;
      else hi = mid;
    }
    const out: number[] = [];
    for (let i = lo - 1; i >= 0 && this.latest[i]! > nowMs; i--) if (this.cues[i]!.endMs > nowMs) out.unshift(i);
    return out;
  }

  /** The line of a moment: the one that started last, a note about a sound only when nothing is said. -1 for none. */
  at(nowMs: number): number {
    const playing = this.playing(nowMs);
    if (playing.length < 2) return playing[0] ?? -1;
    return playing.findLast((i) => !soundOnly(this.cues[i]!.text)) ?? playing[playing.length - 1]!;
  }

  /** The other lines said at the same time as line `main`, worth showing with it. */
  beside(main: number, nowMs: number): number[] {
    const line = this.cues[main];
    if (!line) return [];
    return this.playing(nowMs)
      .filter((i) => {
        const c = this.cues[i]!;
        return i !== main && c.text !== line.text && !soundOnly(c.text) && Math.min(c.endMs, line.endMs) - Math.max(c.startMs, line.startMs) >= TOGETHER_MS;
      })
      .slice(-MAX_BESIDE);
  }
}

/** The cue of another track that goes with a stretch of time: the one playing in its middle; of several, the one sharing most of it. */
export function matchingCue(cues: readonly Cue[], times: LineTimes, startMs: number, endMs: number): Cue | undefined {
  const playing = times.playing((startMs + endMs) / 2);
  if (playing.length < 2) return cues[playing[0] ?? -1];
  const share = (c: Cue) => (Math.min(c.endMs, endMs) - Math.max(c.startMs, startMs)) / (Math.max(c.endMs, endMs) - Math.min(c.startMs, startMs));
  return playing.map((i) => cues[i]!).reduce((best, c) => (share(c) > share(best) ? c : best));
}

// ---------------------------------------------------------------- where a sign goes

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the picture is inside the video's box: a picture of another shape has bars at two sides. */
export function pictureBox(width: number, height: number, videoWidth: number, videoHeight: number): Box {
  if (!(videoWidth > 0 && videoHeight > 0 && width > 0 && height > 0)) return { left: 0, top: 0, width, height };
  const scale = Math.min(width / videoWidth, height / videoHeight);
  const w = videoWidth * scale;
  const h = videoHeight * scale;
  return { left: (width - w) / 2, top: (height - h) / 2, width: w, height: h };
}

/** The point a place names, as shares of the picture, and how much of the text is left of and above it. */
export function anchor(place: CuePlace | undefined): { x: number; y: number; left: number; up: number } {
  const an = place?.an ?? 2;
  const column = (an - 1) % 3;
  const row = Math.floor((an - 1) / 3);
  return {
    x: place?.x ?? [0.03, 0.5, 0.97][column]!,
    y: place?.y ?? [0.94, 0.5, 0.05][row]!,
    left: [0, 0.5, 1][column]!,
    up: [1, 0.5, 0][row]!,
  };
}

/** Where to put a box so that it stays inside the frame and off the box `keep` (the subtitle line). */
export function settle(sign: Box, frame: { width: number; height: number }, keep: Box | undefined, gap = 6): { left: number; top: number } {
  const left = Math.max(0, Math.min(sign.left, frame.width - sign.width));
  let top = Math.max(0, Math.min(sign.top, frame.height - sign.height));
  if (keep && left < keep.left + keep.width && left + sign.width > keep.left && top < keep.top + keep.height && top + sign.height > keep.top) {
    const above = keep.top - gap - sign.height;
    const below = keep.top + keep.height + gap;
    // Above the line where there is room (the usual case, the line being low), else under it.
    if (above >= 0) top = above;
    else if (below + sign.height <= frame.height) top = below;
  }
  return { left, top };
}

// ---------------------------------------------------------------- drawing them

/** No more signs than this at a time: beyond it a file is drawing, not writing. */
const MAX_SIGNS = 6;
/** The layer looks again this often for a line that moved or a player that changed size. */
const RESETTLE_MS = 500;

interface Drawn {
  cue: Cue;
  el: HTMLElement;
  /** The syllables of a karaoke line: when each is sung, and its element. */
  sung?: { span: WordSpan; el: HTMLElement }[];
  singing?: number;
}

export class SignsLayer {
  readonly el = h('div', 'signs');
  private cues: readonly Cue[] = [];
  private times = new LineTimes([]);
  private on = true;
  private drawn: Drawn[] = [];
  private key = '';
  private settledAt = 0;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly lang: string,
    /** The subtitle line's box, to stay off. */
    private readonly line: HTMLElement,
  ) {
    this.el.lang = lang;
  }

  setCues(cues: readonly Cue[]): void {
    this.cues = cues;
    this.times = new LineTimes(cues);
    this.clear();
  }

  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.clear();
  }

  private clear(): void {
    this.key = '';
    this.drawn = [];
    this.el.replaceChildren();
  }

  /** Every frame: the signs and songs of the moment, and the syllable being sung. */
  tick(nowMs: number): void {
    if (!this.on || !this.cues.length) return;
    const showing = this.times.playing(nowMs).slice(0, MAX_SIGNS);
    const key = showing.join(',');
    const now = performance.now();
    if (key !== this.key) {
      this.key = key;
      this.drawn = showing.map((i) => this.draw(this.cues[i]!));
      this.el.replaceChildren(...this.drawn.map((d) => d.el));
      this.settledAt = 0;
    }
    if (!this.drawn.length) return;
    if (now - this.settledAt > RESETTLE_MS) {
      this.settledAt = now;
      this.place();
    }
    for (const d of this.drawn) this.sing(d, nowMs);
  }

  private draw(cue: Cue): Drawn {
    const el = h('div', cue.role === 'song' ? 'sign song' : 'sign');
    const spans = wordSpans(cue.text, cue.words);
    if (cue.role !== 'song' || !spans.length) {
      el.textContent = cue.text;
      return { cue, el };
    }
    let at = 0;
    const sung = spans.map((span) => {
      if (span.start > at) el.append(cue.text.slice(at, span.start));
      const part = h('span', 'syllable', cue.text.slice(span.start, span.end));
      el.append(part);
      at = span.end;
      return { span, el: part };
    });
    el.append(cue.text.slice(at));
    return { cue, el, sung };
  }

  private sing(d: Drawn, nowMs: number): void {
    if (!d.sung) return;
    const i = currentWord(d.sung.map((s) => s.span), nowMs);
    if (i === d.singing) return;
    d.singing = i;
    d.sung.forEach((s, n) => {
      s.el.classList.toggle('sung', n < i);
      s.el.classList.toggle('singing', n === i);
    });
  }

  /** Puts each sign where the file wants it in the picture, off the subtitle line and inside the player. */
  private place(): void {
    const frame = this.el.getBoundingClientRect();
    if (!frame.width || !frame.height) return;
    const picture = pictureBox(frame.width, frame.height, this.video.videoWidth, this.video.videoHeight);
    const own = this.line.getBoundingClientRect();
    const keep = own.width && own.height ? { left: own.left - frame.left, top: own.top - frame.top, width: own.width, height: own.height } : undefined;
    // Lines at the same edge without a point of their own go one under the other.
    const used = new Map<number, number>();
    for (const { cue, el } of this.drawn) {
      const a = anchor(cue.place);
      const { width, height } = el.getBoundingClientRect();
      const edge = cue.place?.y === undefined ? (cue.place?.an ?? 2) : 0;
      const pushed = edge ? (used.get(edge) ?? 0) : 0;
      if (edge) used.set(edge, pushed + height + 2);
      const wanted = {
        left: picture.left + a.x * picture.width - a.left * width,
        top: picture.top + a.y * picture.height - a.up * height + (a.up === 1 ? -pushed : pushed),
        width,
        height,
      };
      const at = settle(wanted, frame, keep);
      el.style.left = `${at.left.toFixed(1)}px`;
      el.style.top = `${at.top.toFixed(1)}px`;
    }
  }
}
