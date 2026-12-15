import { sitePoster } from '../site-player.ts';

/**
 * The title's poster, for cards whose video frame came out black (MINE-06): the video's own
 * `poster`, else the page's preview image (Open Graph, Twitter card, `image_src`).
 */
export function posterUrl(video: HTMLVideoElement, doc: Document = video.ownerDocument): string | undefined {
  const candidates = [
    sitePoster(video), // W33 (SUB-41): the site adapter's artwork (Netflix has no poster or og:image on its player)
    video.getAttribute('poster'),
    doc.querySelector<HTMLMetaElement>('meta[property="og:image"], meta[property="og:image:url"]')?.content,
    doc.querySelector<HTMLMetaElement>('meta[name="twitter:image"], meta[name="twitter:image:src"]')?.content,
    doc.querySelector<HTMLLinkElement>('link[rel="image_src"]')?.getAttribute('href'),
  ];
  for (const candidate of candidates) {
    if (!candidate?.trim()) continue;
    try {
      const url = new URL(candidate.trim(), doc.baseURI);
      if (url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'data:') return url.href;
    } catch {
      // not a usable address
    }
  }
  return undefined;
}

/**
 * Fetches an image and returns it as a JPEG data URL at most `maxWidth` wide (runs in the
 * background, which can fetch hosts the learner granted). Undefined when it cannot be fetched or
 * is not an image; the original bytes when it cannot be redrawn but is small enough.
 */
export async function fetchImage(url: string, maxWidth = 640, fetcher: typeof fetch = fetch): Promise<string | undefined> {
  if (url.startsWith('data:image/')) return url;
  const response = await fetcher(url, { credentials: 'omit' }).catch(() => undefined);
  if (!response?.ok) return undefined;
  const blob = await response.blob();
  if (!blob.type.startsWith('image/') || blob.size > 8_000_000) return undefined;
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxWidth / bitmap.width);
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
    return await blobToDataUrl(jpeg);
  } catch {
    return blob.size <= 400_000 ? blobToDataUrl(blob) : undefined;
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || 'image/jpeg'};base64,${btoa(text)}`;
}
