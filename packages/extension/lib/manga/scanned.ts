/**
 * W59 (READ-24): a scanned PDF (pages that are only pictures, no text layer) opened in the text
 * reader goes to the manga reader instead, as a book volume: its pages are read by the same page
 * reader (horizontal or vertical by language, lines as long as a page), in the background, while the
 * learner reads.
 *
 * Why the manga reader, not the text reader: the page stays as it was scanned (layout, pictures,
 * tables) with the text laid invisibly over it, so a reading error can be seen against the page and
 * corrected in place (MANGA-09); pages are read one by one while the learner reads, where the text
 * reader would have to wait for every page before it could make chapters; and its word lists,
 * cards with the page's picture and progress already work page by page.
 */
import { importManga } from './import.ts';
import type { MangaVolume } from './library.ts';
import { jobFor } from './reading.ts';
import { putJob } from './store.ts';

/** Imports the PDF as a book volume in `lang`, with its pages to be read; returns the volume. */
export async function openScannedPdf(file: Blob & { name?: string }, lang: string): Promise<MangaVolume> {
  const result = await importManga([{ file, path: file.name || 'scan.pdf' }], { lang, chosenLang: lang, document: true });
  const volume = result.volumes[0];
  if (!volume) throw new Error(result.problems[0]?.detail || result.problems[0]?.reason || 'pdf');
  // the manga page starts reading it when it opens (once the page reader is downloaded)
  await putJob({ ...(await jobFor(volume)), state: 'running', at: Date.now() });
  return volume;
}
