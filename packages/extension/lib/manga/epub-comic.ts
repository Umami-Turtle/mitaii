/**
 * EPUB comics (MANGA-01): the pictures of a fixed-layout or picture book, in spine order. Each spine
 * item is a page holding one picture (`<img>`, or an SVG `<image>` as most comic EPUBs use), or is a
 * picture itself. Books whose pages name no picture fall back to the pictures of the manifest in
 * natural order. Text in the book is not read (a novel belongs in the reader).
 */
import { resolvePath } from '../reader/sanitize.ts';
import { imageType, naturalSortPaths } from './names.ts';
import { readZipText, type ZipEntry } from './zip.ts';

export interface EpubComic {
  title?: string;
  lang?: string;
  direction?: 'ltr' | 'rtl';
  /** Paths of the page pictures inside the book, in reading order. */
  pages: string[];
  /** W65: the book says of itself that it is a comic (Kindle's `book-type`, a comic subject). */
  comic?: boolean;
}

export class EpubComicError extends Error {
  constructor(readonly reason: 'noPackage' | 'noPictures') {
    super(`EPUB comic: ${reason}`);
  }
}

const byName = (root: Document | Element, name: string): Element[] => [...root.getElementsByTagName('*')].filter((e) => e.localName === name);
const xml = (text: string) => new DOMParser().parseFromString(text, 'application/xml');

/** Reads the book's package from its zip directory and picks the pictures. */
export async function readEpubComic(file: Blob, entries: readonly ZipEntry[]): Promise<EpubComic> {
  const byPath = new Map(entries.map((e) => [e.name, e]));
  const text = async (path: string) => {
    const entry = byPath.get(path);
    return entry ? readZipText(file, entry) : undefined;
  };
  const container = await text('META-INF/container.xml');
  const opfPath = container ? byName(xml(container), 'rootfile')[0]?.getAttribute('full-path') ?? undefined : entries.find((e) => e.name.endsWith('.opf'))?.name;
  const opfText = opfPath ? await text(opfPath) : undefined;
  if (!opfPath || !opfText) throw new EpubComicError('noPackage');
  const opf = xml(opfText);
  const meta = (name: string) => (byName(opf, name)[0]?.textContent ?? '').trim() || undefined;
  const manifest = new Map<string, { path: string; type: string }>();
  for (const item of byName(opf, 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) manifest.set(id, { path: resolvePath(opfPath, href), type: item.getAttribute('media-type') ?? '' });
  }
  const spine = byName(opf, 'spine')[0];
  const progression = spine?.getAttribute('page-progression-direction');
  const pages: string[] = [];
  const seen = new Set<string>();
  const add = (path: string) => {
    if (byPath.has(path) && imageType(path) && !seen.has(path)) {
      seen.add(path);
      pages.push(path);
    }
  };
  for (const ref of byName(opf, 'itemref')) {
    const item = manifest.get(ref.getAttribute('idref') ?? '');
    if (!item) continue;
    if (item.type.startsWith('image/') || imageType(item.path)) {
      add(item.path);
      continue;
    }
    const markup = await text(item.path);
    if (!markup) continue;
    // The pictures a page shows, in document order: <img src>, SVG <image href | xlink:href>.
    const re = /<(?:img|image)\b[^>]*?\s(?:src|xlink:href|href)\s*=\s*(["'])(.*?)\1/gi;
    for (let m = re.exec(markup); m; m = re.exec(markup)) {
      const href = m[2]!.replace(/&amp;/g, '&');
      if (/^(?:[a-z]+:|\/\/)/i.test(href)) continue;
      add(resolvePath(item.path, href));
    }
  }
  if (!pages.length) {
    const pictures = [...manifest.values()].filter((i) => imageType(i.path) && byPath.has(i.path)).map((i) => i.path);
    pages.push(...naturalSortPaths(pictures, (p) => p));
  }
  if (!pages.length) throw new EpubComicError('noPictures');
  const comic = byName(opf, 'meta').some((m) => m.getAttribute('name') === 'book-type' && m.getAttribute('content') === 'comic') || byName(opf, 'subject').some((s) => /comic|manga|graphic novel|漫画|漫畫|コミック|マンガ/i.test(s.textContent ?? ''));
  return { ...(comic && { comic }), title: meta('title'), lang: meta('language'), direction: progression === 'rtl' ? 'rtl' : progression === 'ltr' ? 'ltr' : undefined, pages };
}
