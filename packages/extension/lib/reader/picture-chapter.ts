/**
 * W65 (READ-24): a chapter of a book that is only a picture (a letter shown as a scan, a poem set as an
 * image) among chapters with text: its text is read by the page reader when the learner asks, and put
 * under the picture as paragraphs, kept with the chapter. A book of nothing but pictures opens on the
 * manga page instead (lib/manga/scanned.ts).
 */
import type { MangaPageText } from '../manga/types.ts';
import { getChapter, getFiles, readerDb, updateDoc, done } from './store.ts';
import type { ReaderDoc } from './types.ts';
import { countChars } from './dom-text.ts';

/** The pictures of a chapter, by their path in the book. */
export function picturesOf(html: string): string[] {
  return [...html.matchAll(/<img\b[^>]*\bdata-res="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&').replace(/&quot;/g, '"'));
}

/** Text read from a picture as paragraphs; words cut at a line's end in Latin script are joined. */
export function paragraphsOf(text: Pick<MangaPageText, 'blocks'>, lang: string): string[] {
  const spaced = !/^(ja|zh|th|lo|km|my)/i.test(lang);
  return text.blocks
    .filter((b) => !b.side)
    .map((b) => {
      const lines = b.corrected ?? b.lines;
      if (!spaced) return lines.join('');
      return lines.reduce((out, line) => (/\p{L}-$/u.test(out) && /^\p{Ll}/u.test(line) ? out.slice(0, -1) + line : out ? `${out} ${line}` : line), '');
    })
    .filter((p) => p.trim());
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Reads the pictures of a chapter; returns the book as changed, or undefined when no text was found. */
export async function readPictureChapter(doc: ReaderDoc, chapter: number, read: (picture: Blob, lang: string) => Promise<MangaPageText>): Promise<ReaderDoc | undefined> {
  const html = (await getChapter(doc.id, chapter)) ?? '';
  const files = await getFiles(doc.id);
  const paragraphs: string[] = [];
  for (const path of picturesOf(html)) {
    const blob = files.get(path);
    if (blob) paragraphs.push(...paragraphsOf(await read(blob, doc.lang), doc.lang));
  }
  if (!paragraphs.length) return undefined;
  const d = await readerDb();
  const tx = d.transaction(['chapters', 'analysis'], 'readwrite');
  tx.objectStore('chapters').put({ doc: doc.id, index: chapter, html: html + paragraphs.map((p) => `<p>${escape(p)}</p>`).join('') });
  // what is in the book is worked out again with the new text
  tx.objectStore('analysis').delete(doc.id);
  await done(tx);
  const chars = paragraphs.reduce((n, p) => n + countChars(p), 0);
  return updateDoc(doc.id, (x) => ({ ...x, edited: Date.now(), chars: x.chars + chars, chapters: x.chapters.map((c, i) => (i === chapter ? { ...c, chars: c.chars + chars } : c)) }));
}
