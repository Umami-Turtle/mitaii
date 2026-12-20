/**
 * MINE-09 (W51): a few seconds of video with sound instead of a still, as an option.
 *
 * WebM cannot be cut at any point (a piece must start at a key frame with its header), so rather than one
 * rolling recording this keeps one recording per line: when a line is shown, the video is drawn to a small
 * canvas (at most `width` pixels wide) and `MediaRecorder` records that canvas's stream together with the
 * sound mitaii already taps (AudioTap.outputTrack, so Firefox's element is never muted by a second
 * capture). The recording stops a little after the line ends, pauses while the video pauses, and is
 * dropped when the video jumps away. The last few recordings are kept in memory; mining a line takes its
 * recording, so nothing is replayed (principle 1).
 *
 * What cannot be recorded says why (`ClipMissing`): copy-protected video (`protected`), a video from
 * another site that refuses copying (`crossOrigin`, the canvas is tainted), a browser without canvas
 * streams or WebM recording (`unsupported`), a line not played from its start while recording
 * (`notHeard`), or a recording over the size cap (`tooLarge`). The card then keeps its still.
 */
import type { ClipMissing } from '../cards.ts';
import type { LineRange } from './frames.ts';
import { dataUrl } from './encode.ts';

export interface VideoClipOptions {
  /** The tapped sound, when there is any (a clip without sound is still a clip). */
  audioTrack?: () => MediaStreamTrack | undefined;
  /** Widest picture recorded. */
  width?: number;
  /** Longest clip; a longer line is recorded from its start for this long. */
  maxSeconds?: number;
  /** Largest clip kept, in bytes. */
  maxBytes?: number;
  /** Recorded past the line's end, in milliseconds. */
  tailMs?: number;
  videoBitsPerSecond?: number;
  /** For tests. */
  createRecorder?: (stream: MediaStream, options: MediaRecorderOptions) => MediaRecorder;
  isTypeSupported?: (type: string) => boolean;
  now?: () => number;
}

export interface ClipOutcome {
  /** The clip as a data URL (messages in Chromium cannot carry files). */
  data?: string;
  mime?: string;
  bytes?: number;
  /** Length of the recording, in milliseconds. */
  durationMs?: number;
  /** Where the line starts in the clip, in milliseconds (the recording may start a little before it). */
  lineStartMs?: number;
  missing?: ClipMissing;
}

export const CLIP_DEFAULTS = { width: 480, maxSeconds: 12, maxBytes: 3_000_000, tailMs: 600, videoBitsPerSecond: 700_000 } as const;

const TYPES = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8', 'video/webm'];

/** The first WebM type the browser records. */
export function clipType(isTypeSupported: (type: string) => boolean): string | undefined {
  return TYPES.find((t) => {
    try {
      return isTypeSupported(t);
    } catch {
      return false;
    }
  });
}

interface Recording {
  range: LineRange;
  /** Video time the recording started at. */
  fromMs: number;
  /** Video time to stop at. */
  untilMs: number;
  recorder: MediaRecorder;
  parts: Blob[];
  state: 'recording' | 'paused' | 'done' | 'dropped';
  done: Promise<Blob | undefined>;
  stop: (keep: boolean) => void;
  startedWall: number;
  recordedMs: number;
}

const KEEP = 4;
const MAX_RUNNING = 2;

/** Whether drawing this video gives readable pixels (false: another site's video, the canvas is tainted). */
/**
 * A Blob as a data URL. FileReader rather than `arrayBuffer()`: in a Firefox content script the recorder's
 * Blob belongs to the page, and a typed array over its buffer is refused ("Permission denied to access
 * property 'constructor'", found by packages/e2e/wave10-mining.mjs).
 */
export async function readDataUrl(blob: Blob): Promise<string> {
  // No FileReader (the unit tests' Node): the bytes, which is fine outside a content script.
  if (typeof FileReader === 'undefined') return dataUrl(new Uint8Array(await blob.arrayBuffer()), blob.type || 'video/webm');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

export function readable(context: CanvasRenderingContext2D): boolean {
  try {
    context.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

export class VideoClipRecorder {
  private readonly recordings: Recording[] = [];
  private canvas: HTMLCanvasElement | undefined;
  private context: CanvasRenderingContext2D | null = null;
  private stream: MediaStream | undefined;
  private drawing = 0;
  private problem: ClipMissing | undefined;
  private readonly options: Required<Omit<VideoClipOptions, 'audioTrack' | 'createRecorder' | 'isTypeSupported' | 'now'>> & VideoClipOptions;

  constructor(
    private readonly video: HTMLVideoElement,
    options: VideoClipOptions = {},
  ) {
    this.options = { ...CLIP_DEFAULTS, ...options };
  }

  /** Why no clip can be made on this video, when that is already known. */
  get unavailable(): ClipMissing | undefined {
    return this.problem;
  }

  /** A line was shown: start recording it (when the video plays it from about its start). */
  lineShown(range: LineRange, protectedVideo: boolean): void {
    if (protectedVideo) {
      this.problem = 'protected';
      return;
    }
    if (this.problem) return;
    const position = this.video.currentTime * 1000;
    // Shown because the video jumped into the middle of it: a clip would miss its start.
    if (position > range.startMs + 700) return;
    if (this.recordings.some((r) => r.range.startMs === range.startMs && (r.state === 'recording' || r.state === 'paused'))) return;
    const running = this.recordings.filter((r) => r.state === 'recording' || r.state === 'paused');
    // Never more than two encoders at once: the oldest stops where it is.
    for (const r of running.slice(0, Math.max(0, running.length - MAX_RUNNING + 1))) r.stop(true);
    this.start(range, position);
  }

  /** Every poll of the video clock: stop recordings whose line is over, follow pauses and jumps. */
  tick(positionMs: number, playing: boolean): void {
    for (const r of this.recordings) {
      if (r.state !== 'recording' && r.state !== 'paused') continue;
      if (positionMs < r.fromMs - 1500 || positionMs > r.untilMs + 3000) {
        // The video jumped away: what was recorded is not this line.
        r.stop(positionMs > r.range.endMs);
        continue;
      }
      if (positionMs >= r.untilMs) {
        r.stop(true);
        continue;
      }
      try {
        if (!playing && r.state === 'recording') {
          r.recorder.pause();
          r.state = 'paused';
        } else if (playing && r.state === 'paused') {
          r.recorder.resume();
          r.state = 'recording';
        }
      } catch {
        r.stop(false);
      }
    }
    this.keepDrawing();
  }

  /**
   * The line's clip: waits for its recording to finish (the line plays to its end), or says why there is
   * none. Never seeks or replays.
   */
  async take(range: LineRange, maxWaitMs = 30_000): Promise<ClipOutcome> {
    if (this.problem) return { missing: this.problem };
    const r = this.recordings.find((x) => Math.abs(x.range.startMs - range.startMs) < 50 && x.state !== 'dropped');
    if (!r) return { missing: 'notHeard' };
    const blob = await Promise.race([r.done, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), maxWaitMs))]);
    if (!blob || !blob.size) return { missing: r.state === 'dropped' ? 'notHeard' : this.problem ?? 'notHeard' };
    if (blob.size > this.options.maxBytes) return { missing: 'tooLarge', bytes: blob.size };
    const mime = blob.type.split(';')[0] || 'video/webm';
    return {
      data: await readDataUrl(new Blob([blob], { type: mime })),
      mime,
      bytes: blob.size,
      durationMs: Math.round(r.recordedMs),
      lineStartMs: Math.max(0, Math.round(range.startMs - r.fromMs)),
    };
  }

  dispose(): void {
    for (const r of this.recordings) if (r.state === 'recording' || r.state === 'paused') r.stop(false);
    this.recordings.length = 0;
    clearTimeout(this.drawing);
    this.drawing = 0;
    for (const track of this.stream?.getVideoTracks() ?? []) track.stop();
    this.stream = undefined;
  }

  // ---------------------------------------------------------------- internals

  private setUp(): MediaStream | undefined {
    if (this.stream) return this.stream;
    const doc = this.video.ownerDocument;
    const canvas = doc.createElement('canvas') as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream; mozCaptureStream?: (fps?: number) => MediaStream };
    const capture = canvas.captureStream ?? canvas.mozCaptureStream;
    const Recorder = globalThis.MediaRecorder;
    const supported = this.options.isTypeSupported ?? ((t: string) => Recorder?.isTypeSupported(t) ?? false);
    if (!capture || (!Recorder && !this.options.createRecorder) || !clipType(supported)) {
      this.problem = 'unsupported';
      return undefined;
    }
    if (!this.video.videoWidth) return undefined; // no picture yet: try again with the next line
    const scale = Math.min(1, this.options.width / this.video.videoWidth);
    canvas.width = Math.max(2, Math.round((this.video.videoWidth * scale) / 2) * 2);
    canvas.height = Math.max(2, Math.round((this.video.videoHeight * scale) / 2) * 2);
    const context = canvas.getContext('2d');
    if (!context) {
      this.problem = 'unsupported';
      return undefined;
    }
    try {
      context.drawImage(this.video, 0, 0, canvas.width, canvas.height);
    } catch {
      this.problem = 'crossOrigin';
      return undefined;
    }
    if (!readable(context)) {
      this.problem = 'crossOrigin';
      return undefined;
    }
    try {
      this.stream = capture.call(canvas, 25);
    } catch {
      this.problem = 'unsupported';
      return undefined;
    }
    this.canvas = canvas;
    this.context = context;
    return this.stream;
  }

  private start(range: LineRange, position: number): void {
    const stream = this.setUp();
    if (!stream) return;
    const supported = this.options.isTypeSupported ?? ((t: string) => MediaRecorder.isTypeSupported(t));
    const mimeType = clipType(supported)!;
    const tracks = [...stream.getVideoTracks()];
    const audio = this.options.audioTrack?.();
    if (audio && audio.readyState === 'live') tracks.push(audio);
    const recordStream = new MediaStream(tracks);
    let recorder: MediaRecorder;
    try {
      const options: MediaRecorderOptions = { mimeType: audio ? mimeType : mimeType.replace(/,opus/, ''), videoBitsPerSecond: this.options.videoBitsPerSecond, audioBitsPerSecond: 64_000 };
      recorder = this.options.createRecorder?.(recordStream, options) ?? new MediaRecorder(recordStream, options);
    } catch {
      this.problem = 'unsupported';
      return;
    }
    const now = this.options.now ?? (() => performance.now());
    const parts: Blob[] = [];
    let settle!: (blob: Blob | undefined) => void;
    const done = new Promise<Blob | undefined>((resolve) => (settle = resolve));
    const fromMs = Math.min(position, range.startMs);
    const length = Math.min(range.endMs + this.options.tailMs, fromMs + this.options.maxSeconds * 1000) - fromMs;
    const rec: Recording = {
      range,
      fromMs,
      untilMs: fromMs + length,
      recorder,
      parts,
      state: 'recording',
      done,
      startedWall: now(),
      recordedMs: 0,
      stop: (keep) => {
        if (rec.state === 'done' || rec.state === 'dropped') return;
        rec.recordedMs = now() - rec.startedWall;
        rec.state = keep ? 'done' : 'dropped';
        if (!keep) settle(undefined);
        try {
          if (recorder.state !== 'inactive') recorder.stop();
          else settle(keep ? new Blob(parts, { type: mimeType }) : undefined);
        } catch {
          settle(undefined);
        }
      },
    };
    recorder.ondataavailable = (event) => {
      if (event.data?.size) parts.push(event.data);
    };
    recorder.onstop = () => settle(rec.state === 'done' && parts.length ? new Blob(parts, { type: parts[0]!.type || mimeType }) : undefined);
    recorder.onerror = () => rec.stop(false);
    try {
      recorder.start(1000);
    } catch {
      this.problem = 'unsupported';
      return;
    }
    this.recordings.push(rec);
    while (this.recordings.length > KEEP) this.recordings.shift();
    this.keepDrawing();
  }

  /**
   * Copies the video to the canvas about 25 times a second while anything records. A timer rather than
   * animation frames, which stop in a tab drawn in the background (and in the hidden test browser).
   */
  private keepDrawing(): void {
    if (this.drawing || !this.canvas || !this.context) return;
    if (!this.recordings.some((r) => r.state === 'recording')) return;
    const draw = () => {
      this.drawing = 0;
      if (!this.canvas || !this.context) return;
      try {
        this.context.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
      } catch {
        // The video went away for a moment; the next frame tries again.
      }
      if (this.recordings.some((r) => r.state === 'recording')) this.drawing = setTimeout(draw, 40) as unknown as number;
    };
    this.drawing = setTimeout(draw, 0) as unknown as number;
  }
}
