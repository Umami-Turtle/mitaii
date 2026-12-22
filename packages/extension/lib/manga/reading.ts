/**
 * Reading a page's text from its picture (MANGA-02, through the page reader in lib/ocr/manga): one
 * page when asked, or the whole volume in the background while the learner reads. A volume's job is
 * stored after every page, so it can be paused and goes on after a reload where it stopped. Pages that
 * already have text (imported from Mokuro, or read before) are not read again, unless the job asks
 * for it (W59: `better` re-reads pages read before manga-ocr was downloaded, `all` every page read
 * from its picture, after the volume's language changed); Mokuro's text and corrected pages never.
 *
 * W59 (MANGA-12): pages are always read with their sound effects and side notes, marked `side`; the
 * manga page shows them only while its switch is on.
 */
import { readByAi } from '../ai/read-page.ts'; // W72
import { MANGA_ENGINE_MOCR } from '../ocr/manga/engine.ts';
import { mangaOcr, type MangaOcrStatus } from '../ocr/manga/index.ts';
import type { MangaVolume, ReadJob, ReadJobMode } from './library.ts';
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

/** Whether a job of this mode reads a page that has `text` (or none). */
export function wantsPage(mode: ReadJobMode, text: MangaPageText | undefined): boolean {
  if (!text) return true;
  if (mode === 'missing' || text.source !== 'ocr' || text.blocks.some((b) => b.corrected)) return false;
  if (mode !== 'all' && readByAi(text)) return false; // W72 (AI-16): paid for, and read because this reader could not
  return mode === 'all' || text.engine !== MANGA_ENGINE_MOCR;
}

type ReadableVolume = Pick<MangaVolume, 'id' | 'lang'> & Partial<Pick<MangaVolume, 'direction' | 'document'>>;

/** Reads one page's picture and stores its text. */
export async function readPageText(volume: ReadableVolume, index: number, signal?: AbortSignal): Promise<MangaPageText> {
  const page = await getPage(volume.id, index);
  if (!page) throw new Error('missing page');
  // The volume's page order tells the page reader the blocks' order (lead: a left-to-right volume of a
  // right-to-left language, e.g. a flipped Western edition).
  const leftToRight = volume.direction ? volume.direction === 'ltr' : undefined;
  const text = await mangaOcr().readPage(page.blob, { lang: volume.lang, signal, leftToRight, sideText: true, ...(volume.document && { document: true }) });
  const stored: MangaPageText = { ...text, source: 'ocr', at: text.at ?? Date.now() };
  await putText(volume.id, index, stored);
  return stored;
}

/** Pages a job of this mode would read now. */
export async function pagesFor(volume: Pick<MangaVolume, 'id' | 'pages'>, mode: ReadJobMode): Promise<number> {
  const texts = await textsOf(volume.id);
  return Array.from({ length: volume.pages }, (_, i) => i).filter((i) => wantsPage(mode, texts.get(i))).length;
}

/**
 * A job for a volume: the stored one (unless done, or of another mode than `mode` asks), or a new one
 * counting the pages it would read.
 */
export async function jobFor(volume: Pick<MangaVolume, 'id' | 'pages'>, mode?: ReadJobMode): Promise<ReadJob> {
  const stored = await getJob(volume.id);
  if (stored && stored.state !== 'done' && (!mode || (stored.mode ?? 'missing') === mode)) return stored;
  const m = mode ?? 'missing';
  return { volume: volume.id, state: 'paused', ...(m !== 'missing' && { mode: m }), done: 0, total: await pagesFor(volume, m), next: 0, at: Date.now() };
}

/**
 * Reads the volume's pages without text, from the job's next page on, storing the job after each page.
 * Stops (paused) when `signal` aborts; a page that cannot be read stops the job with its reason.
 */
export async function runVolumeJob(volume: ReadableVolume & Pick<MangaVolume, 'pages'>, options: { signal: AbortSignal; mode?: ReadJobMode; onPage?: (job: ReadJob, page: number, text: MangaPageText) => void; onJob?: (job: ReadJob) => void }): Promise<ReadJob> {
  let job: ReadJob = { ...(await jobFor(volume, options.mode)), state: 'running', at: Date.now() };
  const mode = job.mode ?? 'missing';
  delete job.error;
  await putJob(job);
  options.onJob?.(job);
  const texts = await textsOf(volume.id);
  for (let i = job.next; i < volume.pages; i++) {
    if (options.signal.aborted) break;
    if (!wantsPage(mode, texts.get(i))) {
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
