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
import type { RgbaImage } from './types.ts';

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
  grab(region: Region): GrabResult;
  encode(img: RgbaImage): string;
}

/** Black frames in a row from a video with media keys before it counts as protected (a fade is shorter). */
const PROTECTED_AFTER = 4;

export function canvasGrabber(video: HTMLVideoElement, maxWidth = 960, doc: Document = video.ownerDocument): BandGrabber {
  const canvas = doc.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const scratch = doc.createElement('canvas');
  let black = 0;
  return {
    grab(region) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!context || !vw || !vh || video.readyState < 2) return undefined;
      const width = Math.min(maxWidth, vw);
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
        if (++black >= PROTECTED_AFTER) return { error: 'protected' };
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
