/**
 * PDF files in the reader (READ-04), wave 10 (W52): the text of a PDF that has a text layer, read
 * like any book. pdf.js (Mozilla, Apache-2.0) is loaded only when a PDF is opened; its scripts are
 * never run and nothing is fetched from the web (Japanese, Chinese and Korean character maps come
 * with the extension and are loaded only when a PDF asks for one).
 *
 * The text is put back together from where it sits on the page: lines end where pdf.js says, and a
 * paragraph ends at a wider gap between lines. Page numbers alone on the first or last line of a
 * page are left out. Chapters follow the PDF's own outline when it has one ("Contents"); otherwise
 * every ten pages make one, named by their page numbers. Pictures are not taken (text only). A PDF
 * with (almost) no text is a scan: it says so instead of opening empty ("no text layer").
 */
import { escapeHtml, joinLines } from './markdown.ts';
import { languageFor, ReaderImportError, titleFromName, type Opened } from './import.ts';
import { blockText, countChars, leafBlocks } from './dom-text.ts';
import { parseMarkup, sanitizeNode } from './sanitize.ts';
import { newDocId } from './store.ts';
import type { TocEntry } from './types.ts';

/** Larger PDFs are refused with "too big" (they would not fit in the reader's storage comfortably). */
export const MAX_PDF_BYTES = 300 * 1024 * 1024;
/** Pages per chapter when the PDF has no outline. */
export const PAGES_PER_CHAPTER = 10;

type PdfJs = typeof import('pdfjs-dist');

/** pdf.js and its worker, loaded on first use. Injectable for tests. */
export type PdfLoader = () => Promise<PdfJs>;

async function loadPdfjs(): Promise<PdfJs> {
  const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  return lib;
}

/** The character maps (`.bcmap`) as files of the extension, each loaded only when asked for. */
const CMAPS = import.meta.glob<string>('/node_modules/pdfjs-dist/cmaps/*.bcmap', { query: '?url', import: 'default' });

/** The names of the character maps that come with the extension (for tests). */
export const bundledCMaps = (): string[] => Object.keys(CMAPS).map((path) => path.split('/').pop()!.replace(/\.bcmap$/, ''));

/** Hands pdf.js the character maps it asks for, from the extension's own files. */
class BundledData {
  constructor(_options: unknown) {}
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const key = kind === 'cMapUrl' ? Object.keys(CMAPS).find((path) => path.endsWith(`/${filename}`)) : undefined;
    if (!key) throw new Error(`mitaii: no ${kind} ${filename}`);
    const response = await fetch(await CMAPS[key]!());
    if (!response.ok) throw new Error(`mitaii: ${filename} could not be read`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/** One text run as pdf.js gives it (the parts used here). */
export interface PdfTextItem {
  str: string;
  transform: number[];
  height: number;
  hasEOL: boolean;
  fontName?: string;
}

interface Line {
  text: string;
  /** Across the lines: y for horizontal text (downwards smaller), x for vertical text. */
  at: number;
  size: number;
}

const PAGE_NUMBER = /^\s*(?:[-–—]\s*)?(?:\d{1,4}|[ivxlcdm]{1,7})(?:\s*[-–—])?\s*$/i;

/** Lines of one page, from pdf.js's text runs in reading order. */
export function linesOf(items: readonly PdfTextItem[], vertical: (fontName?: string) => boolean = () => false): Line[] {
  const lines: Line[] = [];
  let text = '';
  let at: number | undefined;
  let size = 0;
  const end = () => {
    if (at !== undefined) lines.push({ text, at, size: size || 10 });
    text = '';
    at = undefined;
    size = 0;
  };
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = item.transform;
    const upright = vertical(item.fontName);
    if (item.str) {
      if (at === undefined) at = upright ? x : y;
      text += item.str;
      size = Math.max(size, item.height || Math.hypot(c, d) || Math.hypot(a, b));
    }
    if (item.hasEOL) end();
  }
  end();
  return lines;
}

/** Paragraphs of one page: a new one where the gap between lines is clearly wider than a line. */
export function paragraphsOf(lines: readonly Line[], vertical = false): string[] {
  const kept = lines.filter((line, i) => line.text.trim() && !((i === 0 || i === lines.length - 1) && PAGE_NUMBER.test(line.text)));
  const paragraphs: string[][] = [];
  let current: string[] = [];
  let previous: Line | undefined;
  for (const line of kept) {
    if (previous) {
      // Horizontal lines go down the page (y gets smaller); vertical ones go right to left (x smaller).
      const gap = previous.at - line.at;
      const step = Math.max(previous.size, line.size);
      if (gap > step * (vertical ? 1.9 : 1.75) || gap < -step * 0.5) {
        paragraphs.push(current);
        current = [];
      }
    }
    current.push(line.text);
    previous = line;
  }
  if (current.length) paragraphs.push(current);
  return paragraphs.map((p) => joinLines(p)).filter((p) => p.trim());
}

/** A title from the PDF's information, unless it is a converter's leftover ("Microsoft Word - x.docx"). */
export function pdfTitle(info: Record<string, unknown> | undefined, name?: string): string {
  const own = typeof info?.Title === 'string' ? info.Title.trim() : '';
  if (own && !/^(microsoft \w+ - |untitled\b)|\.(docx?|odt|rtf|txt|tex|indd)$/i.test(own)) return own.slice(0, 200);
  return name ? titleFromName(name) : '';
}

interface OutlineItem {
  title: string;
  dest: string | unknown[] | null;
  items?: OutlineItem[];
}

interface Section {
  title: string;
  /** 0-based page index the section starts on. */
  page: number;
}

/** Chapters as page ranges: the outline's top level when it has two or more, else ten pages each. */
export function sectionsOf(pages: number, outline: readonly Section[]): { title: string; first: number; last: number }[] {
  const starts = outline.filter((s, i) => s.page >= 0 && s.page < pages && (i === 0 || s.page > outline[i - 1]!.page));
  if (starts.length >= 2) {
    const sections = starts.map((s, i) => ({ title: s.title, first: s.page, last: (starts[i + 1]?.page ?? pages) - 1 }));
    // Pages before the first entry (a cover, a title page) open the book as their own chapter.
    if (starts[0]!.page > 0) sections.unshift({ title: '', first: 0, last: starts[0]!.page - 1 });
    return sections;
  }
  const sections: { title: string; first: number; last: number }[] = [];
  for (let first = 0; first < pages; first += PAGES_PER_CHAPTER) sections.push({ title: '', first, last: Math.min(pages, first + PAGES_PER_CHAPTER) - 1 });
  return sections;
}

/** Opens a PDF with a text layer. */
export async function fromPdf(bytes: Uint8Array, learning: string, name?: string, load: PdfLoader = loadPdfjs): Promise<Opened> {
  if (bytes.length > MAX_PDF_BYTES) throw new ReaderImportError('tooBig');
  const lib = await load();
  const task = lib.getDocument({
    // pdf.js takes the bytes over: a copy keeps the caller's.
    data: bytes.slice(),
    enableXfa: false,
    useSystemFonts: false,
    stopAtErrors: false,
    useWorkerFetch: false,
    BinaryDataFactory: BundledData,
    cMapUrl: 'bundled:/',
    cMapPacked: true,
  } as Parameters<PdfJs['getDocument']>[0]);
  try {
    let pdf: Awaited<typeof task.promise>;
    try {
      pdf = await task.promise;
    } catch (error) {
      const named = (error as { name?: string } | null)?.name;
      // A password-protected PDF is not asked for its password: it says it is locked.
      if (named === 'PasswordException') throw new ReaderImportError('locked');
      if (named === 'InvalidPDFException') throw new ReaderImportError('damaged');
      throw error;
    }
    const pageTexts: string[][] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      try {
        const content = await page.getTextContent();
        const styles = content.styles as Record<string, { vertical?: boolean }>;
        const vertical = (font?: string) => Boolean(font && styles[font]?.vertical);
        const items = content.items as PdfTextItem[];
        const upright = items.filter((item) => item.str?.trim()).some((item) => vertical(item.fontName));
        pageTexts.push(paragraphsOf(linesOf(items, vertical), upright));
      } finally {
        page.cleanup();
      }
    }
    const allText = pageTexts.flat().join('\n');
    const chars = countChars(allText);
    if (chars < 20 || (pdf.numPages >= 3 && chars / pdf.numPages < 5)) throw new ReaderImportError('noTextLayer');

    const { info } = await pdf.getMetadata().catch(() => ({ info: undefined as Record<string, unknown> | undefined }));
    const meta = info as Record<string, unknown> | undefined;
    // The outline: its entries' pages, for chapters (top level) and the table of contents (all).
    const flat: (Section & { depth: number })[] = [];
    try {
      const walk = async (items: readonly OutlineItem[], depth: number) => {
        for (const item of items.slice(0, 500)) {
          let page = -1;
          try {
            const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
            const ref = Array.isArray(dest) ? dest[0] : undefined;
            if (typeof ref === 'number') page = ref;
            else if (ref && typeof ref === 'object') page = await pdf.getPageIndex(ref as Parameters<typeof pdf.getPageIndex>[0]);
          } catch {
            page = -1;
          }
          flat.push({ title: (item.title ?? '').trim().slice(0, 200), page, depth });
          if (depth < 3 && item.items?.length) await walk(item.items, depth + 1);
        }
      };
      await walk(((await pdf.getOutline()) ?? []) as OutlineItem[], 0);
    } catch {
      flat.length = 0;
    }
    const sections = sectionsOf(
      pdf.numPages,
      flat.filter((s) => s.depth === 0 && s.page >= 0),
    );

    const chapters: string[] = [];
    const meta2: { title: string; chars: number; pages: [number, number] }[] = [];
    const chapterOfPage: number[] = [];
    for (const section of sections) {
      let html = '';
      for (let p = section.first; p <= section.last; p++) {
        const texts = pageTexts[p] ?? [];
        // The first paragraph of each page carries the page's number, for the table of contents.
        html += texts.map((text, i) => `<p${i === 0 ? ` id="page-${p + 1}"` : ''}>${escapeHtml(text)}</p>`).join('');
      }
      const clean = sanitizeNode(parseMarkup(html).body, {});
      const sectionChars = leafBlocks(clean.root).reduce((n, b) => n + countChars(blockText(b).text), 0);
      if (!sectionChars) continue;
      for (let p = section.first; p <= section.last; p++) chapterOfPage[p] = chapters.length;
      chapters.push(clean.root.innerHTML);
      meta2.push({ title: section.title, chars: sectionChars, pages: [section.first + 1, section.last + 1] });
    }
    const toc: TocEntry[] = [];
    for (const entry of flat) {
      const chapter = entry.page >= 0 ? chapterOfPage[entry.page] : undefined;
      if (chapter === undefined || !entry.title) continue;
      const anchored = (pageTexts[entry.page]?.length ?? 0) > 0;
      toc.push({ title: entry.title, chapter, depth: entry.depth, ...(anchored && { anchor: `page-${entry.page + 1}` }) });
    }
    const now = Date.now();
    const author = typeof meta?.Author === 'string' && meta.Author.trim() ? meta.Author.trim().slice(0, 200) : undefined;
    const stated = typeof meta?.Language === 'string' ? meta.Language : undefined;
    return {
      doc: {
        id: newDocId(),
        kind: 'pdf',
        title: pdfTitle(meta, name) || (pageTexts.flat()[0] ?? '').slice(0, 60),
        ...(author && { author }),
        lang: languageFor(allText.slice(0, 20000), stated, learning),
        created: now,
        opened: now,
        chapters: meta2,
        toc,
        chars: meta2.reduce((n, c) => n + c.chars, 0),
        bytes: bytes.length,
      },
      chapters,
      files: [],
    };
  } finally {
    await task.destroy();
  }
}
