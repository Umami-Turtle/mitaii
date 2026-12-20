/**
 * Making HTML safe to show in the reader (READ-03, READ-01). Nothing is copied from the source as it
 * is: a new tree is built from an allow-list of elements, with a handful of attributes checked one by
 * one, in an inert document (nothing loads or runs while it is built). Everything else goes:
 * scripts, styles, event handlers, forms, frames, links' targets (link text stays, as text), and the
 * book's own stylesheets: the reader's typography sets the look.
 *
 * Pictures: a book's own pictures are kept as `data-res="<path in the book>"` and shown from the
 * stored copy; `data:` pictures stay; pictures from the web are only kept, as `data-remote`, when the
 * learner asked for them for this text (`remoteImages`), and counted either way.
 *
 * `id`s become `data-anchor`s (no clash with the page's own, and the table of contents can still
 * point at them). Furigana (`<ruby>`, `<rt>`, `<rp>`) stays (READ-18).
 */
import { normalizeBlocks } from './dom-text.ts';

/** Elements kept as they are (with their children, cleaned). */
const KEEP = new Set([
  'P', 'BR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE', 'EM', 'STRONG', 'B', 'I', 'U', 'S',
  'SUB', 'SUP', 'SMALL', 'SPAN', 'RUBY', 'RB', 'RT', 'RP', 'RTC', 'FIGURE', 'FIGCAPTION', 'HR', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR',
  'TD', 'TH', 'CAPTION', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ASIDE', 'MAIN', 'DL', 'DT', 'DD', 'MARK', 'ABBR', 'Q', 'CITE',
  'DEL', 'INS', 'VAR', 'KBD', 'SAMP', 'TIME', 'WBR', 'IMG', 'BDI', 'BDO', 'DFN',
]);
/** Elements dropped with everything inside them. */
const DROP = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'APPLET', 'FORM', 'INPUT', 'BUTTON', 'SELECT',
  'OPTION', 'TEXTAREA', 'VIDEO', 'AUDIO', 'SOURCE', 'TRACK', 'CANVAS', 'MATH', 'HEAD', 'TITLE', 'META', 'LINK', 'BASE', 'DIALOG', 'PORTAL',
  'MAP', 'AREA', 'PARAM', 'SLOT',
]);
/** Elements replaced by another (their attributes are not carried over). */
const RENAME: Record<string, string> = { A: 'SPAN', CENTER: 'DIV', FONT: 'SPAN', BIG: 'SPAN', TT: 'CODE', STRIKE: 'S', NAV: 'DIV', ADDRESS: 'DIV', HGROUP: 'DIV' };

const LANG_TAG = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{1,8}){0,4}$/;
const SAFE_DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp|avif);base64,[a-zA-Z0-9+/=\s]+$/;

export interface SanitizeOptions {
  /** Path of the document inside its book, for resolving pictures' relative paths. */
  base?: string;
  /** Whether the book holds a file at a path (a picture it can show). */
  hasResource?: (path: string) => boolean;
  /** Keep pictures from the web (the learner asked for them). */
  remoteImages?: boolean;
}

export interface Sanitized {
  /** A `<div>` in an inert document holding the clean tree. */
  root: HTMLElement;
  /** Pictures from the web found (kept or not). */
  remoteImages: number;
}

/** Resolves `href` against the directory of `base` ("OEBPS/text/ch1.xhtml" + "../img/a.png" → "OEBPS/img/a.png"). */
export function resolvePath(base: string, href: string): string {
  let target: string;
  try {
    target = decodeURIComponent(href.replace(/[?#].*$/, ''));
  } catch {
    target = href.replace(/[?#].*$/, '');
  }
  const parts = target.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** A new inert document to build clean trees in: pictures in it are never fetched. */
export function inertDocument(): Document {
  return document.implementation.createHTMLDocument('');
}

/** Parses HTML or XHTML (EPUB chapters) into a document without running or loading anything. */
export function parseMarkup(markup: string, xhtml = false): Document {
  const parser = new DOMParser();
  if (xhtml) {
    const doc = parser.parseFromString(markup, 'application/xhtml+xml');
    if (!doc.getElementsByTagName('parsererror').length) return doc;
  }
  return parser.parseFromString(markup, 'text/html');
}

/** The cleaned copy of a document's body (or of any element). */
export function sanitizeNode(source: Node, options: SanitizeOptions = {}, out: Document = inertDocument()): Sanitized {
  const root = out.createElement('div');
  const state = { remoteImages: 0 };
  copyChildren(source, root, out, options, state);
  normalizeBlocks(root);
  return { root, remoteImages: state.remoteImages };
}

/** Clean HTML from a string, as a string. */
export function sanitizeHtml(markup: string, options: SanitizeOptions & { xhtml?: boolean } = {}): { html: string; remoteImages: number; title?: string } {
  const doc = parseMarkup(markup, options.xhtml);
  const body = doc.body ?? doc.getElementsByTagName('body')[0] ?? doc.documentElement;
  const { root, remoteImages } = sanitizeNode(body, options);
  const title = (doc.getElementsByTagName('title')[0]?.textContent ?? '').trim() || undefined;
  return { html: root.innerHTML, remoteImages, title };
}

function copyChildren(from: Node, to: Element, out: Document, options: SanitizeOptions, state: { remoteImages: number }): void {
  for (let child = from.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 3 /* text */ || child.nodeType === 4 /* CDATA */) {
      to.append(out.createTextNode((child as CharacterData).data));
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const tag = el.localName.toUpperCase();
    if (DROP.has(tag)) continue;
    if (tag === 'SVG') {
      // A book's cover is often a picture inside an <svg>: keep the picture.
      for (const image of [...el.getElementsByTagName('*')].filter((e) => e.localName === 'image')) {
        const href = image.getAttribute('href') ?? image.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
        const img = picture(href, '', out, options, state);
        if (img) to.append(img);
      }
      continue;
    }
    const name = RENAME[tag] ?? tag;
    if (!KEEP.has(name)) {
      // Unknown elements (custom, deprecated, XHTML oddities): their content, without them.
      copyChildren(el, to, out, options, state);
      continue;
    }
    if (name === 'IMG') {
      const img = el.hasAttribute('src') ? picture(el.getAttribute('src') ?? '', el.getAttribute('alt') ?? '', out, options, state) : keptPicture(el, out, options, state);
      if (img) to.append(img);
      continue;
    }
    const copy = out.createElement(name.toLowerCase());
    copyAttributes(el, copy, tag);
    copyChildren(el, copy, out, options, state);
    to.append(copy);
  }
}

function copyAttributes(from: Element, to: Element, tag: string): void {
  const lang = from.getAttribute('lang') ?? from.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'lang') ?? from.getAttribute('xml:lang');
  if (lang && LANG_TAG.test(lang)) to.setAttribute('lang', lang);
  const id = from.getAttribute('id');
  if (id && id.length <= 200) to.setAttribute('data-anchor', id);
  if (tag === 'TD' || tag === 'TH') {
    for (const span of ['colspan', 'rowspan']) {
      const n = Number(from.getAttribute(span));
      if (Number.isInteger(n) && n > 1 && n <= 50) to.setAttribute(span, String(n));
    }
  }
  // The one piece of a book's styling kept: centred or right-aligned text (title pages, poems, letters).
  const align = (from.getAttribute('style') ?? '').match(/text-align\s*:\s*(center|right)/i)?.[1] ?? (tag === 'CENTER' ? 'center' : from.getAttribute('align'));
  if (align && /^(center|right)$/i.test(align)) to.setAttribute('data-align', align.toLowerCase());
}

function picture(src: string, alt: string, out: Document, options: SanitizeOptions, state: { remoteImages: number }): HTMLElement | null {
  const value = src.trim();
  const img = out.createElement('img');
  if (alt) img.setAttribute('alt', alt.slice(0, 500));
  else img.setAttribute('alt', '');
  if (/^https?:\/\//i.test(value) || value.startsWith('//')) {
    state.remoteImages++;
    if (!options.remoteImages) return missing(alt, out);
    img.setAttribute('data-remote', value.startsWith('//') ? `https:${value}` : value);
    return img;
  }
  if (SAFE_DATA_IMAGE.test(value)) {
    img.setAttribute('data-inline', value);
    return img;
  }
  if (!value || /^[a-z][a-z0-9+.-]*:/i.test(value) || !options.hasResource) return missing(alt, out);
  const path = resolvePath(options.base ?? '', value);
  if (!options.hasResource(path)) return missing(alt, out);
  img.setAttribute('data-res', path);
  return img;
}

/** A picture that is not shown: its description, if it has one, in its place. */
/**
 * A picture cleaned before (a stored chapter, cleaned again when it is shown): kept as it was, by the
 * same rules. Without this, every stored picture was dropped when its chapter was drawn.
 */
function keptPicture(el: Element, out: Document, options: SanitizeOptions, state: { remoteImages: number }): HTMLElement | null {
  const alt = el.getAttribute('alt') ?? '';
  const res = el.getAttribute('data-res');
  if (res) {
    if (!options.hasResource?.(res)) return missing(alt, out);
    const img = out.createElement('img');
    img.setAttribute('alt', alt.slice(0, 500));
    img.setAttribute('data-res', res);
    return img;
  }
  const remote = el.getAttribute('data-remote');
  if (remote) return /^https?:\/\//i.test(remote) ? picture(remote, alt, out, options, state) : missing(alt, out);
  const inline = el.getAttribute('data-inline');
  return inline ? picture(inline, alt, out, options, state) : missing(alt, out);
}

function missing(alt: string, out: Document): HTMLElement | null {
  if (!alt.trim()) return null;
  const span = out.createElement('span');
  span.setAttribute('data-missing-picture', '');
  span.textContent = `[${alt.trim().slice(0, 200)}]`;
  return span;
}
