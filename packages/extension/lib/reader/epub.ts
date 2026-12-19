/**
 * Reading an EPUB book (READ-01): the zip is opened with fflate (already used for backups), then
 * `META-INF/container.xml` → the package document (OPF) → its manifest and spine (the chapters in
 * reading order), the table of contents (EPUB 3 `nav`, else EPUB 2 `toc.ncx`), the title, author,
 * language and page direction. Each chapter is cleaned by the sanitiser; the book's own pictures are
 * kept as files to store with it. The book's stylesheets and fonts are left out.
 */
import { unzipSync, type Unzipped } from 'fflate';
import { countChars, blockText, leafBlocks } from './dom-text.ts';
import { resolvePath, sanitizeNode, parseMarkup } from './sanitize.ts';
import type { TocEntry } from './types.ts';

/** Books bigger than this, unpacked, are refused (a zip bomb would otherwise fill the memory). */
export const MAX_UNPACKED = 400 * 1024 * 1024;

export interface BookChapter {
  /** Path of the chapter's file inside the book. */
  path: string;
  /** From the table of contents or the chapter's first heading; empty when it has neither. */
  title: string;
  /** Clean HTML. */
  html: string;
  chars: number;
}

export interface BookResource {
  path: string;
  type: string;
  bytes: Uint8Array;
}

export interface ParsedBook {
  title: string;
  author?: string;
  lang?: string;
  direction?: 'ltr' | 'rtl';
  chapters: BookChapter[];
  toc: TocEntry[];
  resources: BookResource[];
  /** Path of the cover picture, when the book names one. */
  cover?: string;
  remoteImages: number;
}

export class EpubError extends Error {
  constructor(readonly reason: 'notZip' | 'noPackage' | 'noChapters' | 'tooBig') {
    super(`EPUB: ${reason}`);
  }
}

const decoder = new TextDecoder('utf-8');
const textOf = (files: Unzipped, path: string): string | undefined => {
  const bytes = files[path];
  return bytes ? decoder.decode(bytes).replace(/^﻿/, '') : undefined;
};

/** Elements by local name, whatever their namespace prefix (`dc:title`, `opf:item`, `item`). */
const byName = (root: Document | Element, name: string): Element[] => [...root.getElementsByTagName('*')].filter((e) => e.localName === name);
const xml = (text: string) => new DOMParser().parseFromString(text, 'application/xml');

const IMAGE_TYPES = /^image\/(png|jpeg|gif|webp|svg\+xml|avif)$/;
const IMAGE_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };

export function parseEpub(bytes: Uint8Array): ParsedBook {
  let unpacked = 0;
  let files: Unzipped;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        unpacked += file.originalSize;
        if (unpacked > MAX_UNPACKED) throw new EpubError('tooBig');
        return !file.name.endsWith('/');
      },
    });
  } catch (error) {
    if (error instanceof EpubError) throw error;
    throw new EpubError('notZip');
  }
  const container = textOf(files, 'META-INF/container.xml');
  const opfPath = container ? byName(xml(container), 'rootfile')[0]?.getAttribute('full-path') ?? undefined : Object.keys(files).find((p) => p.endsWith('.opf'));
  const opfText = opfPath ? textOf(files, opfPath) : undefined;
  if (!opfPath || !opfText) throw new EpubError('noPackage');
  const opf = xml(opfText);

  const meta = (name: string) => (byName(opf, name)[0]?.textContent ?? '').trim() || undefined;
  const manifest = new Map<string, { path: string; type: string; properties: string }>();
  for (const item of byName(opf, 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (!id || !href) continue;
    manifest.set(id, { path: resolvePath(opfPath, href), type: item.getAttribute('media-type') ?? '', properties: item.getAttribute('properties') ?? '' });
  }
  const spine = byName(opf, 'spine')[0];
  const progression = spine?.getAttribute('page-progression-direction');
  const order = byName(opf, 'itemref')
    .filter((ref) => ref.getAttribute('linear') !== 'no')
    .map((ref) => manifest.get(ref.getAttribute('idref') ?? ''))
    .filter((item): item is { path: string; type: string; properties: string } => Boolean(item && files[item.path] && /html|xml/.test(item.type || 'html')));

  // The pictures the book holds, by path.
  const resources: BookResource[] = [];
  const resourcePaths = new Set<string>();
  for (const item of manifest.values()) {
    const ext = item.path.split('.').pop()?.toLowerCase() ?? '';
    const type = IMAGE_TYPES.test(item.type) ? item.type : IMAGE_EXT[ext];
    const data = files[item.path];
    // SVG pictures could carry scripts: only raster pictures are kept.
    if (!type || type === 'image/svg+xml' || !data) continue;
    resources.push({ path: item.path, type, bytes: data });
    resourcePaths.add(item.path);
  }
  const coverId = byName(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
  const cover = [...manifest.values()].find((i) => i.properties.split(/\s+/).includes('cover-image'))?.path ?? (coverId ? manifest.get(coverId)?.path : undefined);

  const toc = readToc(files, manifest, opf, order.map((o) => o.path));
  let remoteImages = 0;
  const chapters: BookChapter[] = [];
  for (const [index, item] of order.entries()) {
    const markup = textOf(files, item.path) ?? '';
    const doc = parseMarkup(markup, !/text\/html/.test(item.type));
    const body = doc.body ?? doc.getElementsByTagName('body')[0] ?? doc.documentElement;
    const clean = sanitizeNode(body, { base: item.path, hasResource: (p) => resourcePaths.has(p), remoteImages: true });
    remoteImages += clean.remoteImages;
    const blocks = leafBlocks(clean.root);
    const chars = blocks.reduce((n, b) => n + countChars(blockText(b).text), 0);
    const heading = clean.root.querySelector('h1, h2, h3');
    const title = toc.find((t) => t.chapter === index && !t.anchor)?.title ?? toc.find((t) => t.chapter === index)?.title ?? (heading ? blockText(heading).text.trim().slice(0, 120) : '');
    chapters.push({ path: item.path, title, html: clean.root.innerHTML, chars });
  }
  // Leading and trailing chapters with nothing in them (an empty title page) are kept: they may hold a picture.
  if (!chapters.some((c) => c.chars > 0 || /<img/.test(c.html))) throw new EpubError('noChapters');
  return {
    title: meta('title') ?? chapters.find((c) => c.title)?.title ?? '',
    author: meta('creator'),
    lang: meta('language'),
    direction: progression === 'rtl' ? 'rtl' : progression === 'ltr' ? 'ltr' : undefined,
    chapters,
    toc,
    resources,
    cover: cover && resourcePaths.has(cover) ? cover : undefined,
    remoteImages,
  };
}

/** The table of contents, pointing at chapters by index: the EPUB 3 navigation document, else the NCX. */
function readToc(files: Unzipped, manifest: Map<string, { path: string; type: string; properties: string }>, opf: Document, chapters: string[]): TocEntry[] {
  const target = (base: string, href: string): Pick<TocEntry, 'chapter' | 'anchor'> | undefined => {
    const path = resolvePath(base, href);
    const chapter = chapters.indexOf(path);
    if (chapter < 0) return undefined;
    const hash = href.indexOf('#');
    return hash >= 0 ? { chapter, anchor: decodeURIComponent(href.slice(hash + 1)) } : { chapter };
  };
  const nav = [...manifest.values()].find((i) => i.properties.split(/\s+/).includes('nav'));
  const navText = nav ? textOf(files, nav.path) : undefined;
  if (nav && navText) {
    const doc = parseMarkup(navText, true);
    const navs = byName(doc, 'nav');
    const tocNav = navs.find((n) => (n.getAttribute('epub:type') ?? n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? '').split(/\s+/).includes('toc')) ?? navs[0];
    const out: TocEntry[] = [];
    const walk = (list: Element, depth: number) => {
      for (const li of [...list.children].filter((c) => c.localName === 'li')) {
        const a = [...li.children].find((c) => c.localName === 'a' || c.localName === 'span');
        const href = a?.getAttribute('href');
        const title = (a?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const at = href ? target(nav.path, href) : undefined;
        if (title && at) out.push({ title, depth, ...at });
        const sub = [...li.children].find((c) => c.localName === 'ol' || c.localName === 'ul');
        if (sub) walk(sub, depth + 1);
      }
    };
    const top = tocNav && [...tocNav.children].find((c) => c.localName === 'ol' || c.localName === 'ul');
    if (top) walk(top, 0);
    if (out.length) return out;
  }
  const tocId = byName(opf, 'spine')[0]?.getAttribute('toc');
  const ncx = (tocId ? manifest.get(tocId) : undefined) ?? [...manifest.values()].find((i) => i.type === 'application/x-dtbncx+xml');
  const ncxText = ncx ? textOf(files, ncx.path) : undefined;
  if (!ncx || !ncxText) return [];
  const out: TocEntry[] = [];
  const walk = (parent: Element, depth: number) => {
    for (const point of [...parent.children].filter((c) => c.localName === 'navPoint')) {
      const label = byName(point, 'text')[0]?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      const src = [...point.children].find((c) => c.localName === 'content')?.getAttribute('src');
      const at = src ? target(ncx.path, src) : undefined;
      if (label && at) out.push({ title: label, depth, ...at });
      walk(point, depth + 1);
    }
  };
  const map = byName(xml(ncxText), 'navMap')[0];
  if (map) walk(map, 0);
  return out;
}
