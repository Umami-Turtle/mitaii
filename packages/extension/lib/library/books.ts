/**
 * W55: a book's paragraphs for the corpus index, read by a page (only a page can parse the stored HTML;
 * the background of Chromium has no DOM). Numbered as the reader numbers them (`chapterTexts`), so a
 * found paragraph opens at its place (`reader.html?doc=…&ch=…&b=…`).
 */
import { chapterTexts } from '../reader/analysis.ts';
import { getChapter, getDoc } from '../reader/store.ts';
import { library } from './client.ts';
import { bookUnit, type Unit } from './corpus.ts';

export async function bookUnits(docId: string): Promise<Unit[] | undefined> {
  const doc = await getDoc(docId);
  if (!doc) return undefined;
  const units: Unit[] = [];
  for (let chapter = 0; chapter < doc.chapters.length; chapter++) {
    const html = await getChapter(docId, chapter);
    if (!html) continue;
    chapterTexts(html).forEach((text, block) => {
      if (text.trim()) units.push({ at: bookUnit(chapter, block), text });
    });
  }
  return units;
}

/**
 * Indexes what is new until nothing is left: the background's sources a few seconds at a time, and the
 * books listed for a page, one by one. `onStatus` hears what is left.
 */
export async function indexAll(onStatus?: (left: number, book?: string) => void): Promise<void> {
  for (let round = 0; round < 200; round++) {
    const status = await library.index();
    onStatus?.(status.pending + status.books.length);
    for (const book of status.books) {
      onStatus?.(status.pending + status.books.length, book.title);
      const units = await bookUnits(book.doc).catch(() => undefined);
      if (units) await library.indexBook(book.doc, units).catch(() => false);
    }
    if (!status.pending) {
      onStatus?.(0);
      return;
    }
  }
}
