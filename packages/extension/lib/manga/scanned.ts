/**
 * W59, W65 (READ-24): a book whose pages are only pictures (a scanned PDF, an EPUB of page pictures)
 * opened in the text reader goes to the manga reader instead, as a book volume: its pages are read by
 * the same page reader, as pages of text (lib/ocr/manga/text-layout.ts), in the background, while the
 * learner reads. The text reader asks for the language first (`describeScan` makes the guess), as such
 * a file seldom says it.
 *
 * Why the manga reader, not the text reader: the page stays as it was scanned (layout, pictures,
 * tables) with the text laid invisibly over it, so a reading error can be seen against the page and
 * corrected in place (MANGA-09); pages are read one by one while the learner reads, where the text
 * reader would have to wait for every page before it could make chapters; and its word lists,
 * cards with the page's picture and progress already work page by page.
 */
import { guessLanguage, normalizeLanguage } from '../language-guess.ts';
import { readEpubComic } from './epub-comic.ts';
import { importManga } from './import.ts';
import type { MangaVolume } from './library.ts';
import { cleanTitle } from './names.ts';
import { jobFor } from './reading.ts';
import { putJob } from './store.ts';
import { readZipDirectory } from './zip.ts';

export interface ScanFacts {
  title: string;
  /** The language to offer first: the file's own, else what its title is written in, else the learned one. */
  lang: string;
  /** Speech bubbles rather than lines of text, as far as the file says. */
  comic: boolean;
}

type NamedFile = Blob & { name?: string };

/** The language a short title is written in, when its letters alone settle it (kana, hanzi, umlauts). */
export function titleLanguage(title: string, learning: string): string | undefined {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(title)) return 'ja';
  // kanji or hanzi alone: whichever of the two is learned, else Chinese
  if (/\p{Script=Han}/u.test(title)) return /^(ja|zh)/i.test(learning) ? learning : 'zh';
  if (/\p{Script=Hangul}/u.test(title)) return 'ko';
  return guessLanguage(title) ?? (/[äöüß]/i.test(title) ? 'de' : undefined);
}

/** What a scan says about itself, for the question asked before it opens. */
export async function describeScan(file: NamedFile, learning: string): Promise<ScanFacts> {
  let title = cleanTitle(file.name ?? '') || (file.name ?? '');
  let stated: string | undefined;
  let comic = false;
  if (/\.epub$/i.test(file.name ?? '') || file.type === 'application/epub+zip') {
    try {
      const book = await readEpubComic(file, await readZipDirectory(file));
      title = book.title || title;
      stated = normalizeLanguage(book.lang);
      comic = book.comic === true;
    } catch {
      // The import says what is wrong with it.
    }
  }
  return { title, lang: stated ?? titleLanguage(title, learning) ?? learning, comic };
}

/** Imports a PDF or EPUB of page pictures in `lang`, with its pages to be read; returns the volume. */
export async function openScan(file: NamedFile, options: { lang: string; comic?: boolean }): Promise<MangaVolume> {
  const result = await importManga([{ file, path: file.name || 'scan.pdf' }], { lang: options.lang, chosenLang: options.lang, document: !options.comic });
  const volume = result.volumes[0];
  if (!volume) throw new Error(result.problems[0]?.detail || result.problems[0]?.reason || 'pdf');
  // the manga page starts reading it when it opens (once the page reader is downloaded)
  await putJob({ ...(await jobFor(volume)), state: 'running', at: Date.now() });
  return volume;
}
