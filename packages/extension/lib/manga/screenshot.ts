/**
 * W65 (OCR-08): a picture pasted on the manga page (a screenshot of a game, a chat, a sign, a page) is
 * kept as a page of the day's "Screenshots" volume and read as a page of text, not as a comic. One
 * volume a day and language, so ten screenshots of an evening are ten pages, not ten volumes.
 */
import { imageSize } from './image-size.ts';
import type { MangaVolume } from './library.ts';
import { getPage, getSeries, getVolume, listVolumes, newMangaId, putJob, putPage, putVolume, seriesFor, takeOutPage, updateMangaReading, updateVolume } from './store.ts';

/** The pictures in a paste (a copied picture, or picture files). */
export function picturesIn(data: Pick<DataTransfer, 'files'> | null | undefined): File[] {
  return [...(data?.files ?? [])].filter((f) => /^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(f.type));
}

/** Whether a file's name is one the system gives a screenshot. */
export function looksLikeScreenshot(name: string): boolean {
  return /screen ?shot|bildschirmfoto|bildschirmaufnahme|スクリーンショット|屏幕截图|螢幕截圖|截屏|截图/i.test(name);
}

const dayOf = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Adds pictures to today's volume of screenshots; returns it with the first page added. */
export async function addScreenshots(pictures: readonly Blob[], options: { lang: string; series: string; now?: number }): Promise<{ volume: MangaVolume; page: number }> {
  const now = options.now ?? Date.now();
  const title = dayOf(now);
  const series = await seriesFor(options.series);
  let volume = (await listVolumes()).find((v) => v.series === series.id && v.title === title && v.lang === options.lang && v.document && !v.missing);
  volume ??= { id: newMangaId(), series: series.id, title, lang: options.lang, direction: 'ltr', source: 'images', pages: 0, bytes: 0, textPages: 0, created: now, opened: now, document: true, screenshots: true };
  const first = volume.pages;
  for (const [i, blob] of pictures.entries()) {
    const size = await imageSize(blob).catch(() => ({ width: 1000, height: 1000 }));
    const type = (blob.type || 'image/png').split('/')[1]!;
    await putPage({ volume: volume.id, index: first + i, name: `${String(first + i + 1).padStart(3, '0')}.${type === 'jpeg' ? 'jpg' : type}`, blob, ...size });
  }
  const added = pictures.reduce((n, b) => n + b.size, 0);
  if (first === 0) await putVolume({ ...volume, pages: pictures.length, bytes: added });
  else await updateVolume(volume.id, (v) => ({ ...v, pages: v.pages + pictures.length, bytes: v.bytes + added, opened: now }));
  // its place is the new page, and a finished job is counted anew
  await updateMangaReading(volume.id, (s) => ({ ...s, page: first }));
  await putJob({ volume: volume.id, state: 'done', done: 0, total: 0, next: 0, at: now });
  return { volume: (await getVolume(volume.id))!, page: first };
}

/**
 * A screenshot pasted in another language than the one being read goes to that day's pictures of its own
 * language; the others of the day stay. `undefined` when it is the only one: then its volume just changes.
 */
export async function moveScreenshot(volume: MangaVolume, page: number, lang: string): Promise<{ volume: MangaVolume; page: number } | undefined> {
  if (!volume.screenshots || volume.pages < 2) return undefined;
  const picture = await getPage(volume.id, page);
  const series = await getSeries(volume.series);
  if (!picture || !series) return undefined;
  const moved = await addScreenshots([picture.blob], { lang, series: series.title, now: volume.created });
  await takeOutPage(volume.id, page);
  const up = (pages: readonly number[]) => pages.filter((p) => p !== page).map((p) => (p > page ? p - 1 : p));
  await updateMangaReading(volume.id, (s) => ({ ...s, page: Math.max(0, Math.min(s.page, volume.pages - 2)), read: up(s.read), marked: up(s.marked) }));
  return moved;
}
