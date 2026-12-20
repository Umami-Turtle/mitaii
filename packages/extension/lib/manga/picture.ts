/**
 * The picture on a card mined from manga (MINE-17): the panel around the bubble (crop.ts), with the
 * bubble outlined, as a JPEG data URL the card stores like a video frame.
 */
import { cardSize, cropAround } from './crop.ts';
import type { Rect } from './text.ts';

/** Draws the crop around `box` (page pixels of a `page`-sized picture) from `source`, the bubble outlined. */
export async function bubblePicture(source: HTMLImageElement | Blob, page: { width: number; height: number }, box: Rect): Promise<string | undefined> {
  let image: CanvasImageSource;
  let natural: { width: number; height: number };
  let bitmap: ImageBitmap | undefined;
  if (source instanceof Blob) {
    bitmap = await createImageBitmap(source);
    image = bitmap;
    natural = { width: bitmap.width, height: bitmap.height };
  } else {
    if (!source.complete || !source.naturalWidth) await source.decode().catch(() => {});
    if (!source.naturalWidth) return undefined;
    image = source;
    natural = { width: source.naturalWidth, height: source.naturalHeight };
  }
  try {
    // The text's coordinates are in the size the page was read at; the picture may be another size.
    const sx = natural.width / (page.width || natural.width);
    const sy = natural.height / (page.height || natural.height);
    const scaled: Rect = { x1: box.x1 * sx, y1: box.y1 * sy, x2: box.x2 * sx, y2: box.y2 * sy };
    const crop = cropAround(scaled, natural);
    const size = cardSize(crop);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, size.width, size.height);
    // The bubble: a white halo under an orange line, so it shows on dark and light art alike.
    const pad = 6 * size.scale + 4;
    const x = (scaled.x1 - crop.x) * size.scale - pad;
    const y = (scaled.y1 - crop.y) * size.scale - pad;
    const w = (scaled.x2 - scaled.x1) * size.scale + 2 * pad;
    const h = (scaled.y2 - scaled.y1) * size.scale + 2 * pad;
    const r = Math.min(14, w / 4, h / 4);
    const outline = () => {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.stroke();
    };
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 7;
    outline();
    ctx.strokeStyle = '#e8590c';
    ctx.lineWidth = 3.5;
    outline();
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    return undefined;
  } finally {
    bitmap?.close();
  }
}
