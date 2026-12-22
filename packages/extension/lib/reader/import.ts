/**
 * Opening something in the reader (READ-03, READ-01): pasted text, or a `.txt`, `.html`, `.md` or
 * `.epub` file, made into a `ReaderDoc` with clean chapters ready to store. The language is the
 * book's own when it says, else guessed from the text (`language-guess.ts`), else the one learned.
 */
import { guessLanguage, normalizeLanguage } from '../language-guess.ts';
import { blockText, countChars, leafBlocks } from './dom-text.ts';
import { EpubError, parseEpub } from './epub.ts';
import { markdownToHtml, textToHtml } from './markdown.ts';
import { parseMarkup, sanitizeNode } from './sanitize.ts';
import type { DocKind, ReaderDoc } from './types.ts';
import { newDocId } from './store.ts';

export type ImportProblem = 'empty' | 'unsupported' | 'notZip' | 'noPackage' | 'noChapters' | 'tooBig' | 'noTextLayer' | 'locked' | 'damaged';

export class ReaderImportError extends Error {
  constructor(readonly reason: ImportProblem) {
    super(`reader: ${reason}`);
  }
}

export interface Opened {
  doc: ReaderDoc;
  chapters: string[];
  files: { path: string; blob: Blob }[];
}

/** File types the reader opens, for the file chooser. */
export const READER_ACCEPT = ['.txt', '.text', '.md', '.markdown', '.html', '.htm', '.xhtml', '.epub', '.pdf'];

export function kindOfName(name: string): DocKind | undefined {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'epub') return 'epub';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return 'html';
  if (ext === 'txt' || ext === 'text') return 'text';
  return undefined;
}

/** A title from a file name: without its extension, with separators as spaces. */
export function titleFromName(name: string): string {
  return name.replace(/\.[a-z0-9]{1,9}$/i, '').replace(/[_]+/g, ' ').trim() || name;
}

/** A title for pasted text: its first line, shortened. */
export function titleFromText(text: string): string {
  const first = text.trim().split('\n')[0]?.trim() ?? '';
  const chars = [...first];
  return chars.length > 60 ? `${chars.slice(0, 57).join('')}…` : first;
}

/**
 * Text files in any of the usual encodings: UTF-8 (and UTF-16 with a byte order mark); Japanese files
 * are often Shift_JIS (Aozora Bunko), Chinese ones GB 18030: the one reading with fewer broken
 * characters wins.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const broken = (s: string) => (s.match(/�/g) ?? []).length;
    const candidates = ['shift_jis', 'gb18030', 'euc-jp', 'big5', 'windows-1252'].flatMap((label) => {
      try {
        return [new TextDecoder(label).decode(bytes)];
      } catch {
        return [];
      }
    });
    return candidates.sort((a, b) => broken(a) - broken(b))[0] ?? new TextDecoder('utf-8').decode(bytes);
  }
}

/** The language to read a text in. */
export function languageFor(sample: string, stated: string | undefined, learning: string): string {
  return normalizeLanguage(stated) ?? guessLanguage(sample) ?? learning;
}

/** One clean chapter from HTML (pasted text, a file, an article); `extra` adds to the doc (its source). */
export function openSingle(kind: DocKind, title: string, html: string, learning: string, stated?: string, extra: Partial<ReaderDoc> = {}): Opened {
  const doc = parseMarkup(html);
  const clean = sanitizeNode(doc.body, { remoteImages: true });
  const blocks = leafBlocks(clean.root);
  const texts = blocks.map((b) => blockText(b).text);
  const chars = texts.reduce((n, t) => n + countChars(t), 0);
  if (!chars) throw new ReaderImportError('empty');
  const now = Date.now();
  const lang = languageFor(texts.join('\n').slice(0, 20000), stated ?? doc.documentElement.getAttribute('lang') ?? undefined, learning);
  return {
    doc: { id: newDocId(), kind, title: title || titleFromText(texts.join('\n')), lang, created: now, opened: now, chapters: [{ title: '', chars }], toc: [], chars, remoteImages: clean.remoteImages, bytes: html.length * 2, ...extra },
    chapters: [clean.root.innerHTML],
    files: [],
  };
}

/** Pasted text, or a plain text file's contents. */
export function fromText(text: string, learning: string, title?: string): Opened {
  if (!text.trim()) throw new ReaderImportError('empty');
  return openSingle('text', title ?? titleFromText(text), textToHtml(text), learning);
}

export function fromMarkdown(text: string, learning: string, title?: string): Opened {
  if (!text.trim()) throw new ReaderImportError('empty');
  const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
  return openSingle('markdown', heading ?? title ?? titleFromText(text), markdownToHtml(text), learning);
}

export function fromHtml(markup: string, learning: string, title?: string): Opened {
  const own = parseMarkup(markup).querySelector('title')?.textContent?.trim();
  return openSingle('html', own || title || '', markup, learning);
}

/**
 * W65 (READ-24): a book of page pictures: most chapters are a picture with next to no text (a page
 * number, a caption). It is read like a scanned PDF.
 */
export function onlyPictures(chapters: readonly { html: string; chars: number }[]): boolean {
  const pictures = chapters.filter((c) => c.chars <= 12 && /<img\b/.test(c.html)).length;
  return pictures >= 2 && pictures >= chapters.length * 0.7;
}

export function fromEpub(bytes: Uint8Array, learning: string, name?: string): Opened {
  let book;
  try {
    book = parseEpub(bytes);
  } catch (error) {
    // (pages drawn as SVG pictures leave nothing at all: the manga reader looks for its pictures)
    if (error instanceof EpubError) throw new ReaderImportError(error.reason === 'noChapters' ? 'noTextLayer' : error.reason);
    throw error;
  }
  if (onlyPictures(book.chapters)) throw new ReaderImportError('noTextLayer');
  const now = Date.now();
  const sample = book.chapters
    .map((c) => c.html.replace(/<rt>[\s\S]*?<\/rt>/g, '').replace(/<[^>]+>/g, ''))
    .join('\n')
    .slice(0, 20000);
  const chars = book.chapters.reduce((n, c) => n + c.chars, 0);
  return {
    doc: {
      id: newDocId(),
      kind: 'epub',
      title: book.title || (name ? titleFromName(name) : ''),
      author: book.author,
      lang: languageFor(sample, book.lang, learning),
      created: now,
      opened: now,
      chapters: book.chapters.map((c) => ({ title: c.title, chars: c.chars })),
      toc: book.toc,
      chars,
      direction: book.direction,
      remoteImages: book.remoteImages,
      bytes: bytes.length,
    },
    chapters: book.chapters.map((c) => c.html),
    files: book.resources.map((r) => ({ path: r.path, blob: new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: r.type }) })),
  };
}

/** A chosen or dropped file. */
export async function fromFile(file: File, learning: string): Promise<Opened> {
  const kind = kindOfName(file.name) ?? (file.type === 'text/plain' ? 'text' : file.type === 'text/html' ? 'html' : file.type === 'text/markdown' ? 'markdown' : file.type === 'application/epub+zip' ? 'epub' : file.type === 'application/pdf' ? 'pdf' : undefined);
  if (!kind) throw new ReaderImportError('unsupported');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (kind === 'epub') return fromEpub(bytes, learning, file.name);
  // READ-04: pdf.js is loaded only for a PDF.
  if (kind === 'pdf') return (await import('./pdf.ts')).fromPdf(bytes, learning, file.name);
  const text = decodeText(bytes);
  const title = titleFromName(file.name);
  if (kind === 'markdown') return fromMarkdown(text, learning, title);
  if (kind === 'html') return fromHtml(text, learning, title);
  return fromText(text, learning, title);
}
