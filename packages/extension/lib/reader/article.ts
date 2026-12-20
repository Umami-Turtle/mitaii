/**
 * Web articles in the reader (READ-02), wave 10 (W52): the main text of a page, cleaned of menus,
 * adverts and comments, kept in the reader's library like a pasted text, with the page's title and a
 * link back to it.
 *
 * The cleaning is Mozilla's Readability (the code behind Firefox's Reader View; Apache-2.0, 88 KB,
 * loaded only on the reader page, only when a page is opened). Its result then goes through the
 * reader's own sanitiser like any HTML: headings, paragraphs, lists, quotes and tables stay; links
 * become text; pictures are kept but, coming from the web, only shown when the learner turns
 * "Show pictures from the web" on for this text. A page Readability finds no article in is read whole,
 * without its navigation, header, footer and forms.
 *
 * Looking up words on the page itself, in place, stays as it is (DICT-14, lookup.content.ts).
 */
import { escapeHtml } from './markdown.ts';
import { openSingle, ReaderImportError, titleFromText, type Opened } from './import.ts';
import { parseMarkup } from './sanitize.ts';
import type { DocSource } from './types.ts';

export interface PageInput {
  html: string;
  url: string;
  /** The tab's title, when the page has none of its own. */
  title?: string;
  /** The page's `lang`. */
  lang?: string;
}

/** Readability, loaded on first use. Injectable for tests. */
export type ReadabilityLoader = () => Promise<typeof import('@mozilla/readability')>;
const loadReadability: ReadabilityLoader = () => import('@mozilla/readability');

/** Gives relative links and pictures the page's own address (and honours the page's own `<base>`). */
function setBase(doc: Document, url: string): void {
  const existing = doc.querySelector('base[href]');
  let href = url;
  try {
    href = new URL(existing?.getAttribute('href') ?? '', url).href;
  } catch {
    // An unusable address: relative pictures are then not shown.
  }
  const base = existing ?? doc.createElement('base');
  base.setAttribute('href', href);
  if (!existing) (doc.head ?? doc.documentElement).prepend(base);
}

/** Makes lazily loaded pictures (`data-src`, `srcset`) plain ones, and relative addresses absolute. */
function fixPictures(root: ParentNode, baseUrl: string): void {
  for (const img of root.querySelectorAll('img')) {
    const lazy = img.getAttribute('data-src') ?? img.getAttribute('data-original') ?? img.getAttribute('data-lazy-src');
    const src = img.getAttribute('src');
    const chosen = (!src || src.startsWith('data:image/gif') || src.startsWith('data:image/svg')) && lazy ? lazy : src;
    if (!chosen) continue;
    try {
      img.setAttribute('src', new URL(chosen, baseUrl).href);
    } catch {
      img.removeAttribute('src');
    }
  }
}

/** The site's name for the source line: the page's own, else its host without `www.`. */
export function siteOf(url: string, named?: string | null): string {
  if (named?.trim()) return named.trim().slice(0, 80);
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.slice(0, 80);
  }
}

/** The whole body, without what is plainly not the text (for a page with no article in it). */
function wholePage(doc: Document): string {
  const body = doc.body?.cloneNode(true) as HTMLElement | undefined;
  if (!body) return '';
  for (const el of body.querySelectorAll('nav, header, footer, aside, form, [role="navigation"], [role="banner"], [role="contentinfo"], [aria-hidden="true"]')) el.remove();
  return body.innerHTML;
}

/**
 * "Headline – Site name" becomes "Headline" when the page's own main heading is that headline
 * (Readability takes the site name off after "|" or "-", not after a dash like "–" or "—").
 */
function ownHeading(title: string, doc: Document): string {
  const headings = [...doc.querySelectorAll('h1')].map((h) => (h.textContent ?? '').replace(/\s+/g, ' ').trim());
  return headings.find((h) => h.length >= 3 && h !== title && title.startsWith(h) && /^\s*[–—|:·•-]\s/.test(title.slice(h.length))) ?? title;
}

/** Cleans a page into an article for the reader. */
export async function fromArticle(page: PageInput, learning: string, load: ReadabilityLoader = loadReadability): Promise<Opened> {
  const doc = parseMarkup(page.html);
  setBase(doc, page.url);
  fixPictures(doc, doc.baseURI || page.url);
  const ownLang = page.lang || doc.documentElement.getAttribute('lang') || undefined;
  const pageTitle = (doc.querySelector('title')?.textContent ?? '').trim() || page.title?.trim() || '';
  // Menus are never the text (and a page of nothing else is empty, not its menu).
  for (const el of doc.querySelectorAll('nav, [role="navigation"], [aria-hidden="true"], script, style, noscript, template')) el.remove();
  let article: { title?: string | null; content?: string | null; byline?: string | null; siteName?: string | null; lang?: string | null; textContent?: string | null } | null = null;
  try {
    const { Readability } = await load();
    article = new Readability(doc.cloneNode(true) as Document, { charThreshold: 200 }).parse();
  } catch {
    article = null;
  }
  const content = article?.content && (article.textContent ?? '').trim() ? article.content : wholePage(doc);
  const title = ownHeading((article?.title ?? '').trim() || pageTitle, doc);
  // The title at the top, unless the article already starts with it.
  const first = parseMarkup(content).querySelector('h1, h2')?.textContent?.trim() ?? '';
  const html = title && first !== title ? `<h1>${escapeHtml(title)}</h1>${content}` : content;
  const source: DocSource = { url: page.url, site: siteOf(page.url, article?.siteName), ...(article?.byline?.trim() && { byline: article.byline.trim().slice(0, 120) }) };
  try {
    return openSingle('article', title || titleFromText(article?.textContent ?? ''), html, learning, article?.lang || ownLang, { source, ...(article?.byline?.trim() && { author: article.byline.trim().slice(0, 120) }) });
  } catch (error) {
    if (error instanceof ReaderImportError) throw error;
    throw new ReaderImportError('empty');
  }
}

/**
 * A selection from a page (READ-20), kept as a text with the page as its source: its HTML when the
 * tab gave it (paragraphs, headings and furigana stay; pictures from the web wait for the learner's
 * "show pictures"), else its plain text, a paragraph per line.
 */
export function fromSelection(selection: { text?: string; html?: string }, learning: string, page: { url?: string; title?: string; lang?: string }): Opened {
  const clean = (selection.text ?? '').replace(/\r\n?/g, '\n');
  const source: DocSource | undefined = page.url ? { url: page.url, site: siteOf(page.url) } : undefined;
  const extra = source ? { source } : {};
  if (selection.html?.trim()) {
    const doc = parseMarkup(`<body>${selection.html}</body>`);
    if (page.url) {
      setBase(doc, page.url);
      fixPictures(doc, doc.baseURI || page.url);
    }
    const text = doc.body.textContent ?? '';
    if (text.trim()) return openSingle('text', titleFromText(clean.trim() ? clean : text), doc.body.innerHTML, learning, page.lang, extra);
  }
  if (!clean.trim()) throw new ReaderImportError('empty');
  const paragraphs = clean
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join('');
  return openSingle('text', titleFromText(clean), paragraphs, learning, page.lang, extra);
}
