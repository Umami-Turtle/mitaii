/**
 * W65 (READ-26, READ-17): a web address opened in the reader: a book or PDF it leads to, a chapter of a
 * web novel (added to that novel), or the article on the page. Nothing opens in a tab of its own.
 */
import { fromArticle, siteOf } from './article.ts';
import { fetchPage, type Fetched } from './fetch-page.ts';
import { fromFile, fromText, type Opened } from './import.ts';
import { keepChapter, novelPage } from './novel.ts';

export interface OpenedAddress {
  id: string;
  /** For a novel's chapter: which one it is there. */
  chapter?: number;
}

/** Keeps a page that was fetched or handed over by the right-click menu. */
export async function keepPage(page: { html: string; url: string; title?: string; lang?: string }, learning: string, keep: (opened: Opened) => Promise<void>): Promise<OpenedAddress> {
  const chapter = page.url ? novelPage(page.html, page.url) : undefined;
  if (chapter) {
    const kept = await keepChapter(chapter, learning, keep);
    return { id: kept.doc, chapter: kept.chapter };
  }
  const opened = await fromArticle(page, learning);
  await keep(opened);
  return { id: opened.doc.id };
}

/** Fetches an address and keeps what is there. Throws `FetchPageError` or `ReaderImportError`. */
export async function openAddress(url: string, learning: string, keep: (opened: Opened) => Promise<void>, fetcher: (url: string) => Promise<Fetched> = fetchPage): Promise<OpenedAddress> {
  const got = await fetcher(url);
  if (got.kind === 'page' && !got.plain) return keepPage({ html: got.html, url: got.url }, learning, keep);
  const opened = got.kind === 'file' ? await fromFile(got.file, learning) : fromText(got.html, learning);
  opened.doc.source = { url: got.url, site: siteOf(got.url) };
  await keep(opened);
  return { id: opened.doc.id };
}
