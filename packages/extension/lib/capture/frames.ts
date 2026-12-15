/**
 * A card's picture, taken from the middle of its line and not right at a scene cut (MINE-05),
 * without seeking.
 *
 * While a line is on screen, the picker looks at a tiny greyscale copy of the video about ten
 * times a second; a big change between two looks is a cut. At 35 %, 50 % and 65 % of the line
 * (and shortly after any cut inside it) it keeps a full-size copy on a canvas. When the line is
 * mined, the kept copy nearest the middle that is not within 250 ms of a cut becomes the JPEG.
 * Only that one is encoded, so mining stays fast.
 *
 * Subtitles are not in the picture: mitaii's overlay is drawn above the video, not into it, and
 * the canvas copies only the video's own frames.
 */

export interface LineRange {
  /** On the video's clock, milliseconds. */
  startMs: number;
  endMs: number;
}

/** Reads pixels from the video. The default draws it to canvases; tests use a fake. */
export interface FrameSource<Snapshot = unknown> {
  /** Greyscale thumbnail (row-major bytes), or undefined when the video cannot be read. */
  thumbnail(): Uint8Array | undefined;
  /** A full-size copy of the current frame, kept until encoded or dropped. */
  snapshot(): Snapshot | undefined;
  isBlack(snapshot: Snapshot): boolean;
  encode(snapshot: Snapshot): string | undefined;
  release?(snapshot: Snapshot): void;
}

/** Mean absolute difference of two thumbnails, 0 (same) to 1. */
export function frameDifference(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || !a.length) return 1;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / (a.length * 255);
}

interface Candidate<S> {
  atMs: number;
  snapshot: S;
}

/** Index of the best candidate: nearest the middle, avoiding cuts; -1 when there are none. */
export function chooseCandidate(times: number[], cuts: number[], middleMs: number, nearCutMs = 250): number {
  let best = -1;
  let bestScore = Infinity;
  times.forEach((t, i) => {
    const nearCut = cuts.some((c) => Math.abs(c - t) < nearCutMs);
    const score = Math.abs(t - middleMs) + (nearCut ? 1e6 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

interface LineRecord<S> {
  range: LineRange;
  targets: number[];
  candidates: Candidate<S>[];
  /** The frame chosen and encoded ahead of a key press (MINE-02), and the state it was chosen in. */
  prepared?: { key: string; picked: PickedFrame };
}

export interface FramePickerOptions {
  /** How often to look while the line plays. */
  intervalMs?: number;
  /** Difference between two looks (0..1) that counts as a cut. */
  cutThreshold?: number;
  now?: () => number;
}

export interface PickedFrame {
  frame?: string;
  /**
   * The only frames available were black and the video is protected (it has media keys): the
   * browser hands extensions black pictures. A black frame from an unprotected video is kept.
   */
  black: boolean;
  /**
   * The frames could not be read at all: a video from another site that does not allow it (no CORS),
   * so the canvas is tainted (seen on Wikimedia Commons, W29). The poster can stand in, as for black frames.
   */
  unreadable?: boolean;
  /** Where the frame came from in the line, on the video's clock. */
  atMs?: number;
}

export class FramePicker<S = unknown> {
  private lines: LineRecord<S>[] = [];
  private cuts: number[] = [];
  private previous: { atMs: number; thumb: Uint8Array } | undefined;
  private readonly interval: number;
  private readonly threshold: number;
  private lastLook = -Infinity;
  private readable = true;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly source: FrameSource<S>,
    options: FramePickerOptions = {},
  ) {
    this.interval = options.intervalMs ?? 100;
    this.threshold = options.cutThreshold ?? 0.12;
  }

  /** The overlay shows a new line. Keeps the last three lines' copies (a line can be mined just after it ends). */
  lineShown(range: LineRange): void {
    if (this.lines.some((l) => l.range.startMs === range.startMs && l.range.endMs === range.endMs)) return;
    const length = range.endMs - range.startMs;
    const fractions = length < 1200 ? [0.5] : [0.35, 0.5, 0.65];
    this.lines.push({ range, targets: fractions.map((f) => range.startMs + f * length), candidates: [] });
    while (this.lines.length > 3) this.drop(this.lines.shift()!);
  }

  /** Called often while the video plays (every animation or video frame is fine; it throttles itself). */
  tick(mediaMs = this.video.currentTime * 1000): void {
    if (!this.readable) return;
    if (Math.abs(mediaMs - this.lastLook) < this.interval) return;
    this.lastLook = mediaMs;
    const active = this.lines.filter((l) => mediaMs >= l.range.startMs - 500 && mediaMs <= l.range.endMs);
    if (!active.length) {
      this.previous = undefined;
      return;
    }
    const thumb = this.source.thumbnail();
    if (!thumb) {
      this.readable = false; // cross-origin video: the canvas refuses every read
      return;
    }
    if (!thumb.length) return; // no picture yet
    const previous = this.previous;
    if (previous && mediaMs > previous.atMs && mediaMs - previous.atMs < 600 && frameDifference(previous.thumb, thumb) > this.threshold) {
      this.cuts.push(mediaMs);
      this.cuts = this.cuts.filter((c) => Math.abs(c - mediaMs) < 120_000);
      // A steady picture shortly after the cut, if the line goes on that long.
      for (const line of active) if (mediaMs + 300 < line.range.endMs) line.targets.push(mediaMs + 300);
    }
    this.previous = { atMs: mediaMs, thumb };
    for (const line of active) {
      const due = line.targets.filter((t) => mediaMs >= t && mediaMs <= line.range.endMs);
      if (!due.length) continue;
      line.targets = line.targets.filter((t) => !due.includes(t));
      const snapshot = this.source.snapshot();
      if (snapshot !== undefined) line.candidates.push({ atMs: mediaMs, snapshot });
    }
  }

  /** The picture for a line being mined; falls back to the frame showing now. Instant when `prepare` ran since anything changed. */
  pick(range: LineRange): PickedFrame {
    const line = this.find(range);
    if (line?.prepared && line.prepared.key === this.stateKey(line, range)) return line.prepared.picked;
    return this.choose(line, range);
  }

  /**
   * Choose and encode the line's picture now, so a key press later only hands it over (MINE-02): encoding
   * a frame is the slowest part of saving a card on the page. Kept until the line gets another candidate,
   * or (paused inside the line, where the frame showing counts) the video moves.
   */
  prepare(range: LineRange): void {
    const line = this.find(range);
    // With nothing stored and the video playing, the frame showing now would be stale at once.
    if (!line || (!line.candidates.length && !this.video.paused)) return;
    const key = this.stateKey(line, range);
    if (line.prepared?.key === key) return;
    line.prepared = { key, picked: this.choose(line, range) };
  }

  private find(range: LineRange): LineRecord<S> | undefined {
    return this.lines.find((l) => Math.abs(l.range.startMs - range.startMs) < 5 && Math.abs(l.range.endMs - range.endMs) < 5);
  }

  /** Whether the frame showing now joins the candidates: there are none, or the learner paused inside the line. */
  private usesCurrent(line: LineRecord<S> | undefined, range: LineRange): boolean {
    const nowMs = this.video.currentTime * 1000;
    return !line?.candidates.length || (this.video.paused && nowMs >= range.startMs && nowMs <= range.endMs);
  }

  private stateKey(line: LineRecord<S>, range: LineRange): string {
    return `${line.candidates.length}|${this.usesCurrent(line, range) ? Math.round(this.video.currentTime * 1000) : ''}|${this.cuts.length}`;
  }

  private choose(line: LineRecord<S> | undefined, range: LineRange): PickedFrame {
    const candidates: Candidate<S>[] = [...(line?.candidates ?? [])];
    const nowMs = this.video.currentTime * 1000;
    let current: S | undefined;
    if (this.usesCurrent(line, range)) {
      current = this.source.snapshot();
      if (current !== undefined) candidates.push({ atMs: nowMs, snapshot: current });
    }
    const middle = (range.startMs + range.endMs) / 2;
    let sawBlack = false;
    let sawUnreadable = false;
    let picked: PickedFrame | undefined;
    let firstBlack: Candidate<S> | undefined;
    const remaining = [...candidates];
    while (remaining.length && !picked) {
      const index = chooseCandidate(
        remaining.map((c) => c.atMs),
        this.cuts,
        middle,
      );
      const [chosen] = remaining.splice(index, 1);
      if (!chosen) break;
      if (this.source.isBlack(chosen.snapshot)) {
        sawBlack = true;
        firstBlack ??= chosen;
        continue;
      }
      const frame = this.source.encode(chosen.snapshot);
      if (frame) picked = { frame, black: false, atMs: Math.round(chosen.atMs) };
      else sawUnreadable = true;
    }
    if (!picked && firstBlack && !this.video.mediaKeys) {
      // Nothing protects this video (no Encrypted Media Extensions), so the scene itself is dark: a
      // fade, or burned-in text on black (W29, Bilibili). The black frame is the true picture.
      const frame = this.source.encode(firstBlack.snapshot);
      if (frame) picked = { frame, black: false, atMs: Math.round(firstBlack.atMs) };
    }
    if (current !== undefined) this.source.release?.(current);
    return picked ?? (sawUnreadable && !sawBlack ? { black: false, unreadable: true } : { black: sawBlack });
  }

  /** Cuts seen so far, on the video's clock (for tests and diagnostics). */
  get sceneCuts(): readonly number[] {
    return this.cuts;
  }

  dispose(): void {
    for (const line of this.lines) this.drop(line);
    this.lines = [];
  }

  private drop(line: LineRecord<S>): void {
    for (const c of line.candidates) this.source.release?.(c.snapshot);
  }
}

// ---------------------------------------------------------------- the canvas source

/** True when a grid of sample points is all (nearly) black: what protected streams hand back. */
export function isBlackImage(context: CanvasRenderingContext2D, width: number, height: number): boolean {
  for (let y = 1; y < 6; y++) {
    for (let x = 1; x < 8; x++) {
      const [r = 0, g = 0, b = 0] = context.getImageData(Math.floor((width * x) / 8), Math.floor((height * y) / 6), 1, 1).data;
      if (r > 12 || g > 12 || b > 12) return false;
    }
  }
  return true;
}

/** Draws the video to canvases: a 32×18 greyscale thumbnail and full copies at most `maxWidth` wide. */
export function canvasSource(video: HTMLVideoElement, maxWidth = 640, doc: Document = video.ownerDocument): FrameSource<HTMLCanvasElement> {
  const thumbCanvas = doc.createElement('canvas');
  thumbCanvas.width = 32;
  thumbCanvas.height = 18;
  const thumbContext = thumbCanvas.getContext('2d', { willReadFrequently: true });
  const spare: HTMLCanvasElement[] = [];
  const ready = () => video.videoWidth > 0 && video.readyState >= 2;
  return {
    thumbnail() {
      if (!thumbContext || !ready()) return ready() ? undefined : new Uint8Array(0);
      try {
        thumbContext.drawImage(video, 0, 0, 32, 18);
        const rgba = thumbContext.getImageData(0, 0, 32, 18).data;
        const grey = new Uint8Array(32 * 18);
        for (let i = 0; i < grey.length; i++) grey[i] = (rgba[i * 4]! * 3 + rgba[i * 4 + 1]! * 6 + rgba[i * 4 + 2]!) / 10;
        return grey;
      } catch {
        return undefined;
      }
    },
    snapshot() {
      if (!ready()) return undefined;
      const scale = Math.min(1, maxWidth / video.videoWidth);
      const canvas = spare.pop() ?? doc.createElement('canvas');
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return undefined;
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        return canvas;
      } catch {
        return undefined;
      }
    },
    isBlack(canvas) {
      const context = canvas.getContext('2d', { willReadFrequently: true });
      try {
        return !context || isBlackImage(context, canvas.width, canvas.height);
      } catch {
        return false; // unreadable: encode will fail and say so
      }
    },
    encode(canvas) {
      try {
        return canvas.toDataURL('image/jpeg', 0.82);
      } catch {
        return undefined;
      }
    },
    release(canvas) {
      if (spare.length < 4) spare.push(canvas);
    },
  };
}
