/**
 * W41: a line's picture scaled up and encoded with the page's canvas (engine.ts `PICTURE_WIDTH`):
 * the browser scales it, not a loop in JavaScript on the page's main thread.
 */
import type { RgbaImage } from '../types.ts';

export type ScaledEncoder = (img: RgbaImage, width: number, height: number) => string;

export function scaledEncoder(doc: Document): ScaledEncoder {
  const source = doc.createElement('canvas');
  const target = doc.createElement('canvas');
  return (img, width, height) => {
    source.width = img.width;
    source.height = img.height;
    const s = source.getContext('2d');
    target.width = Math.max(1, Math.round(width));
    target.height = Math.max(1, Math.round(height));
    const t = target.getContext('2d');
    if (!s || !t) throw new Error('no canvas');
    // Firefox content scripts: the canvas belongs to the page, and putImageData refuses pixels the
    // content script owns; copy them into the page first (as sampler.ts `canvasGrabber` does).
    const pixels = new Uint8ClampedArray(img.data);
    const view = doc.defaultView;
    const cloneInto = (globalThis as { cloneInto?: <T>(value: T, target: object) => T }).cloneInto;
    s.putImageData(new ImageData(cloneInto && view ? cloneInto(pixels, view) : pixels, img.width, img.height), 0, 0);
    t.drawImage(source, 0, 0, target.width, target.height);
    return target.toDataURL('image/jpeg', 0.92);
  };
}
