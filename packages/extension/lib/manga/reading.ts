/**
 * Reading a page's text from its picture (MANGA-02, through the page reader in lib/ocr/manga): one
 * page when asked, or the whole volume in the background while the learner reads. A volume's job is
 * stored after every page, so it can be paused and goes on after a reload where it stopped. Pages that
 * already have text (imported from Mokuro, or read before) are never read again.
 */
import { mangaOcr, type MangaOcrStatus } from '../ocr/manga/index.ts';
import type { MangaVolume, ReadJob } from './library.ts';
import { getJob, getPage, putJob, putText, textsOf } from './store.ts';
import type { MangaPageText } from './types.ts';

/** What the page reader can do for this language now. */
export type OcrAvailability = { kind: 'unavailable' } | { kind: 'download'; status: MangaOcrStatus } | { kind: 'ready'; status: MangaOcrStatus };

export async function ocrAvailability(lang: string): Promise<OcrAvailability> {
  let status: MangaOcrStatus | undefined;
  try {
    status = await mangaOcr().status(lang);
  } catch {
    status = undefined;
  }
  if (!status) return { kind: 'unavailable' };
  return status.ready ? { kind: 'ready', status } : { kind: 'download', status };
}

/** Reads one page's picture and stores its text. */
export async function readPageText(volume: Pick<MangaVolume, 'id' | 'lang'> & Partial<Pick<MangaVolume, 'direction'>>, index: number, signal?: AbortSignal): Promise<MangaPageText> {
  const page = await getPage(volume.id, index);
  if (!page) throw new Error('missing page');
  // The volume's page order tells the page reader the blocks' order (lead: a left-to-right volume of a
  // right-to-left language, e.g. a flipped Western edition).
  const leftToRight = volume.direction ? volume.direction === 'ltr' : undefined;
  const text = await mangaOcr().readPage(page.blob, { lang: volume.lang, signal, leftToRight });
  const stored: MangaPageText = { ...text, source: 'ocr', at: text.at ?? Date.now() };
  await putText(volume.id, index, stored);
  return stored;
}

/** A job for a volume: the stored one, or a new one counting the pages without text. */
export async function jobFor(volume: Pick<MangaVolume, 'id' | 'pages'>): Promise<ReadJob> {
  const stored = await getJob(volume.id);
  if (stored && stored.state !== 'done') return stored;
  const texts = await textsOf(volume.id);
  const missing = Array.from({ length: volume.pages }, (_, i) => i).filter((i) => !texts.has(i)).length;
  return { volume: volume.id, state: 'paused', done: 0, total: missing, next: 0, at: Date.now() };
}

/**
 * Reads the volume's pages without text, from the job's next page on, storing the job after each page.
 * Stops (paused) when `signal` aborts; a page that cannot be read stops the job with its reason.
 */
export async function runVolumeJob(volume: Pick<MangaVolume, 'id' | 'pages' | 'lang'> & Partial<Pick<MangaVolume, 'direction'>>, options: { signal: AbortSignal; onPage?: (job: ReadJob, page: number, text: MangaPageText) => void; onJob?: (job: ReadJob) => void }): Promise<ReadJob> {
  let job: ReadJob = { ...(await jobFor(volume)), state: 'running', at: Date.now() };
  delete job.error;
  await putJob(job);
  options.onJob?.(job);
  const texts = await textsOf(volume.id);
  for (let i = job.next; i < volume.pages; i++) {
    if (options.signal.aborted) break;
    if (texts.has(i)) {
      job = { ...job, next: i + 1 };
      continue;
    }
    try {
      const text = await readPageText(volume, i, options.signal);
      job = { ...job, done: job.done + 1, next: i + 1, at: Date.now() };
      await putJob(job);
      options.onPage?.(job, i, text);
      options.onJob?.(job);
    } catch (error) {
      if (options.signal.aborted) break;
      job = { ...job, state: 'failed', next: i, error: error instanceof Error ? error.message : String(error), at: Date.now() };
      await putJob(job);
      options.onJob?.(job);
      return job;
    }
  }
  job = { ...job, state: options.signal.aborted && job.next < volume.pages ? 'paused' : 'done', at: Date.now() };
  await putJob(job);
  options.onJob?.(job);
  return job;
}
