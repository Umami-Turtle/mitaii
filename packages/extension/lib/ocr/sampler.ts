/**
 * Draws the part of a `<video>` where subtitles are (the bottom or top part of the picture) into a
 * canvas, scaled to at most 960 pixels wide, and hands back its pixels for the reader. Runs in the
 * content script (or the player page); only the bands the reader decides to read leave the page, as a
 * JPEG (`encodeBand`).
 *
 * Two pictures cannot be read, and reading stops with a clear message:
 * - a video from another site that does not allow it (no CORS): the canvas is "tainted" and every
 *   read throws (W29 saw this on Wikimedia Commons);
 * - a protected video (Encrypted Media Extensions, `video.mediaKeys` set): browsers hand extensions
 *   black frames (docs/architecture.md, section 35).
 * A black frame from an unprotected video is a dark scene, and simply holds no subtitle (W29).
 */
import type { OcrBandChoice } from './settings.ts';
import type { Rect, RgbaImage } from './types.ts';

/** The part of the picture searched, as shares of its height. */
export interface Region {
  top: number;
  bottom: number;
}

export const REGIONS: Record<'bottom' | 'top', Region> = {
  // A little more than the prototype's bottom third (0.66–0.99): subtitles placed higher than usual
  // (two lines, players with their own bar) still fit; the band is narrowed from what is read.
  bottom: { top: 0.6, bottom: 1 },
  top: { top: 0, bottom: 0.38 },
};

export const regionFor = (choice: OcrBandChoice): Region => REGIONS[choice === 'top' ? 'top' : 'bottom'];

export type GrabResult = { frame: RgbaImage } | { error: 'unreadable' | 'protected' } | undefined;

/** The video as the sampler needs it (a fake in the tests). */
export interface VideoLike {
  readonly videoWidth: number;
  readonly videoHeight: number;
  readonly readyState: number;
  readonly currentTime: number;
  readonly paused: boolean;
  readonly mediaKeys?: unknown;
}

/** True when the band is (nearly) black everywhere: what a protected stream hands back. */
export function isBlack(img: RgbaImage, step = 97): boolean {
  const d = img.data;
  for (let p = 0; p < d.length; p += 4 * step) if (d[p]! > 12 || d[p + 1]! > 12 || d[p + 2]! > 12) return false;
  return true;
}

export interface BandGrabber {
  /** The region of the frame shown now, at most `width` pixels wide (W38: default 960). */
  grab(region: Region, width?: number): GrabResult;
  encode(img: RgbaImage): string;
}

/** Black frames in a row from a video with media keys before it counts as protected (a fade is shorter)… */
const PROTECTED_AFTER = 4;
/** …and for at least this long (W38: frames are looked at many times a second now). */
const PROTECTED_MS = 2000;

export function canvasGrabber(video: HTMLVideoElement, maxWidth = 960, doc: Document = video.ownerDocument): BandGrabber {
  // One canvas per width drawn (W38: a small one for every frame, a large one for the band read).
  const canvases = new Map<number, { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D | null }>();
  const canvasFor = (width: number) => {
    let c = canvases.get(width);
    if (!c) {
      const canvas = doc.createElement('canvas');
      c = { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) };
      canvases.set(width, c);
    }
    return c;
  };
  const scratch = doc.createElement('canvas');
  let black = 0;
  let blackSince = 0;
  return {
    grab(region, wanted = maxWidth) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh || video.readyState < 2) return undefined;
      const width = Math.min(wanted, vw);
      const { canvas, context } = canvasFor(width);
      if (!context) return undefined;
      const sy = Math.floor(region.top * vh);
      const sh = Math.max(1, Math.ceil(region.bottom * vh) - sy);
      const height = Math.max(1, Math.round((sh * width) / vw));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      let data: ImageData;
      try {
        context.drawImage(video, 0, sy, vw, sh, 0, 0, width, height);
        data = context.getImageData(0, 0, width, height);
      } catch {
        return { error: video.mediaKeys ? 'protected' : 'unreadable' };
      }
      const frame = { width, height, data: data.data };
      if (video.mediaKeys && isBlack(frame)) {
        const now = performance.now();
        if (black++ === 0) blackSince = now;
        if (black >= PROTECTED_AFTER && now - blackSince >= PROTECTED_MS) return { error: 'protected' };
      } else {
        black = 0;
      }
      return { frame };
    },
    encode(img) {
      scratch.width = img.width;
      scratch.height = img.height;
      const c = scratch.getContext('2d');
      if (!c) throw new Error('no canvas');
      // Firefox content scripts: the canvas belongs to the page, and putImageData refuses pixels the
      // content script owns ("security check failed"); copy them into the page first.
      const pixels = new Uint8ClampedArray(img.data);
      const view = doc.defaultView;
      const cloneInto = (globalThis as { cloneInto?: <T>(value: T, target: object) => T }).cloneInto;
      c.putImageData(new ImageData(cloneInto && view ? cloneInto(pixels, view) : pixels, img.width, img.height), 0, 0);
      return scratch.toDataURL('image/jpeg', 0.92);
    },
  };
}

// ---------------------------------------------------------------- W38: every frame, and raw pixels

/** What `watchFrames` needs of the video (a fake in the tests). */
export interface FrameVideo extends VideoLike {
  requestVideoFrameCallback?(callback: (now: number, metadata: { mediaTime: number }) => void): number;
  cancelVideoFrameCallback?(handle: number): void;
  addEventListener(type: 'seeked', listener: () => void): void;
  removeEventListener(type: 'seeked', listener: () => void): void;
}

export interface FrameTimers {
  requestAnimationFrame(run: () => void): number;
  cancelAnimationFrame(handle: number): void;
  setInterval(run: () => void, ms: number): unknown;
  clearInterval(timer: unknown): void;
  now(): number;
}

export interface WatchOptions {
  /** At most this many frames a second are handed on (a 60 fps video: every second frame). */
  maxRate?: number;
  /** Without a frame for this long while playing (a hidden tab), the frame shown is looked at anyway (ms). */
  idleMs?: number;
}

/**
 * Calls `onFrame(mediaTime)` for the frames the video presents: `requestVideoFrameCallback` where the
 * browser has it (the media time is the frame's own), else animation frames whenever the video's
 * time moved. A timer covers what neither delivers: a tab in the background (no frames are drawn)
 * and a seek while paused. Returns a function that stops it.
 */
/** What handed a frame on: a presented video frame, an animation frame, the watchdog timer, a seek. */
export type FrameVia = 'video' | 'animation' | 'timer' | 'seek';

export function watchFrames(video: FrameVideo, onFrame: (time: number, via: FrameVia) => void, timers: FrameTimers, options: WatchOptions = {}): () => void {
  const minGap = 1 / (options.maxRate ?? 31);
  const idleMs = options.idleMs ?? 250;
  let stopped = false;
  let last = -Infinity;
  let lastAt = timers.now();
  let handle: number | undefined;
  let failed = false;
  const deliver = (time: number, via: FrameVia) => {
    if (stopped) return;
    lastAt = timers.now();
    if (Math.abs(time - last) < minGap && time >= last) return;
    last = time;
    try {
      onFrame(time, via);
    } catch (error) {
      // One bad frame must not stop the watching (the callbacks are asked for again before this).
      if (!failed) console.warn('mitaii: a video frame could not be looked at', error);
      failed = true;
    }
  };
  const rvfc = typeof video.requestVideoFrameCallback === 'function';
  let lastVideoFrame = timers.now();
  const onVideoFrame = (_now: number, metadata: { mediaTime: number }) => {
    if (stopped) return;
    lastVideoFrame = timers.now();
    handle = video.requestVideoFrameCallback!(onVideoFrame);
    deliver(metadata.mediaTime, 'video');
  };
  let lastTime = -1;
  const onAnimationFrame = () => {
    if (stopped) return;
    handle = timers.requestAnimationFrame(onAnimationFrame);
    const time = video.currentTime;
    if (time !== lastTime && video.readyState >= 2) {
      lastTime = time;
      deliver(time, 'animation');
    }
  };
  if (rvfc) handle = video.requestVideoFrameCallback!(onVideoFrame);
  else handle = timers.requestAnimationFrame(onAnimationFrame);
  const watchdog = timers.setInterval(() => {
    if (stopped) return;
    // Playing, yet no frame callback for a while: a player that swapped the stream on the same
    // element (YouTube after an advert) can drop the callback asked for. Ask again.
    if (rvfc && !video.paused && timers.now() - lastVideoFrame >= 2 * idleMs) {
      if (handle !== undefined) video.cancelVideoFrameCallback?.(handle);
      lastVideoFrame = timers.now();
      handle = video.requestVideoFrameCallback!(onVideoFrame);
    }
    if (timers.now() - lastAt < idleMs) return;
    if (!video.paused || video.currentTime !== last) deliver(video.currentTime, 'timer');
  }, idleMs);
  const onSeeked = () => deliver(video.currentTime, 'seek');
  video.addEventListener('seeked', onSeeked);
  return () => {
    stopped = true;
    timers.clearInterval(watchdog);
    video.removeEventListener('seeked', onSeeked);
    if (handle === undefined) return;
    if (rvfc) video.cancelVideoFrameCallback?.(handle);
    else timers.cancelAnimationFrame(handle);
  };
}

/** The page's own timers, for `watchFrames`. */
export function pageTimers(view: Window = window): FrameTimers {
  return {
    requestAnimationFrame: (run) => view.requestAnimationFrame(run),
    cancelAnimationFrame: (handle) => view.cancelAnimationFrame(handle),
    setInterval: (run, ms) => view.setInterval(run, ms),
    clearInterval: (timer) => view.clearInterval(timer as number),
    now: () => performance.now(),
  };
}

/** Pixels as they travel to the recogniser: RGB, 3 bytes a pixel, base64 (a string crosses every message channel cheaply). */
export interface PackedPixels {
  width: number;
  height: number;
  rgb: string;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function toBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === 'function') return native.call(bytes);
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk) as unknown as number[]);
  return typeof btoa === 'function' ? btoa(out) : manualBase64(bytes);
}

function manualBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    out += B64[a >> 2]! + B64[((a & 3) << 4) | (b >> 4)]! + (i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)]! : '=') + (i + 2 < bytes.length ? B64[c & 63]! : '=');
  }
  return out;
}

/** The part `rect` of an image, packed for the recogniser. */
export function packPixels(img: RgbaImage, rect: Rect): PackedPixels {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const width = Math.max(1, Math.min(img.width, Math.ceil(rect.x + rect.width)) - x0);
  const height = Math.max(1, Math.min(img.height, Math.ceil(rect.y + rect.height)) - y0);
  const out = new Uint8Array(width * height * 3);
  const d = img.data;
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0, p = ((y0 + y) * img.width + x0) * 4; x < width; x++, p += 4, o += 3) {
      out[o] = d[p]!;
      out[o + 1] = d[p + 1]!;
      out[o + 2] = d[p + 2]!;
    }
  }
  return { width, height, rgb: toBase64(out) };
}

/** Back to RGBA pixels (in the recogniser's page). */
export function unpackPixels(packed: PackedPixels): RgbaImage {
  const { width, height } = packed;
  const fromBase64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  let rgb: Uint8Array;
  if (typeof fromBase64 === 'function') rgb = fromBase64(packed.rgb);
  else {
    const bin = atob(packed.rgb);
    rgb = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) rgb[i] = bin.charCodeAt(i);
  }
  if (rgb.length < width * height * 3) throw new Error('the band arrived cut short');
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0, o = 0; i < width * height; i++, p += 3, o += 4) {
    data[o] = rgb[p]!;
    data[o + 1] = rgb[p + 1]!;
    data[o + 2] = rgb[p + 2]!;
    data[o + 3] = 255;
  }
  return { width, height, data };
}
