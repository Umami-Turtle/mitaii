/**
 * W65 (READ-17): web novels. A chapter page of a site known here is read as a chapter of its novel, not
 * as a page of its own: the novel is one text in the library, each chapter opened is added to it, and
 * the place in it is kept like in a book.
 *
 * Only chapters the learner asks for are fetched, one at a time. Tested on the sites' real pages
 * (December 2026): Syosetu (小説家になろう), Kakuyomu, and Chinese Wikisource, whose public-domain novels
 * (紅樓夢, 西遊記 …) are read without an account.
 */
import { escapeHtml } from './markdown.ts';
import { openSingle, type Opened } from './import.ts';
import { parseMarkup } from './sanitize.ts';
import { addChapter, listDocs } from './store.ts';
import type { ReaderDoc } from './types.ts';

export interface NovelPage {
  site: string;
  /** The novel's own address: the same for every chapter. */
  work: string;
  workTitle: string;
  author?: string;
  /** This chapter. */
  url: string;
  title: string;
  html: string;
  lang: string;
  /** The next chapter's address, when there is one yet. */
  next?: string;
}

interface Site {
  name: string;
  lang: string;
  /** The novel's address when this is one of its chapters. */
  work(url: URL): string | undefined;
  read(doc: Document, url: URL): Pick<NovelPage, 'workTitle' | 'author' | 'title' | 'html' | 'next'> | undefined;
}

const textOf = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const inner = (el: Element) => el.innerHTML;

/** A link's address, on the same novel's site only. */
function linkTo(el: Element | null | undefined, url: URL): string | undefined {
  const href = el?.getAttribute('href');
  if (!href) return undefined;
  try {
    const to = new URL(href, url);
    return to.host === url.host && to.href !== url.href ? to.href : undefined;
  } catch {
    return undefined;
  }
}

const SITES: Site[] = [
  {
    name: '小説家になろう',
    lang: 'ja',
    work: (url) => {
      const m = url.hostname === 'ncode.syosetu.com' ? /^\/(n\d+[a-z]+)(?:\/\d+)?\/?$/i.exec(url.pathname) : null;
      return m ? `${url.origin}/${m[1]!.toLowerCase()}/` : undefined;
    },
    read: (doc, url) => {
      const parts = [...doc.querySelectorAll('.p-novel__body .p-novel__text')];
      if (!parts.length) return undefined;
      const work = doc.querySelector(`.c-announce a[href="${/^\/[^/]+\//.exec(url.pathname)?.[0] ?? ''}"]`);
      // "作者：" stands before the author's link (or name).
      const author = [...doc.querySelectorAll('.c-announce a[href*="mypage.syosetu.com"], .p-novel__author a')].map(textOf).find(Boolean);
      const title = textOf(doc.querySelector('.p-novel__title'));
      return { workTitle: textOf(work) || title, author, title, html: parts.map(inner).join('<hr>'), next: linkTo(doc.querySelector('a.c-pager__item--next'), url) };
    },
  },
  {
    name: 'カクヨム',
    lang: 'ja',
    work: (url) => {
      const m = url.hostname === 'kakuyomu.jp' ? /^\/works\/(\d+)\/episodes\/\d+\/?$/.exec(url.pathname) : null;
      return m ? `${url.origin}/works/${m[1]}` : undefined;
    },
    read: (doc, url) => {
      const body = doc.querySelector('.widget-episodeBody');
      if (!body) return undefined;
      return {
        workTitle: textOf(doc.querySelector('#contentMain-header-workTitle')),
        author: textOf(doc.querySelector('#contentMain-header-author')) || undefined,
        title: textOf(doc.querySelector('.widget-episodeTitle')),
        html: inner(body),
        next: linkTo(doc.querySelector('link[rel="next"]') ?? doc.querySelector('#contentMain-readNextEpisode'), url),
      };
    },
  },
  {
    name: '維基文庫',
    lang: 'zh',
    // A page under another ("紅樓夢/第001回"), not the novel's own page with its contents.
    work: (url) => {
      const m = url.hostname === 'zh.wikisource.org' ? /^(\/(?:wiki|zh-[a-z]+)\/[^/:]+)\/[^/]+$/.exec(url.pathname) : null;
      return m ? `${url.origin}${m[1]}` : undefined;
    },
    read: (doc, url) => {
      const body = doc.querySelector('#mw-content-text .mw-parser-output')?.cloneNode(true) as Element | undefined;
      if (!body) return undefined;
      const links = [...body.querySelectorAll('a')].filter((a) => /^(下一?[回章节節卷篇]|後一[回章節]|后一[回章节])/.test(textOf(a)));
      const next = linkTo(links[0], url);
      // The line of links above and below the text, notes and boxes are not the text.
      for (const link of body.querySelectorAll('a')) {
        if (!/^(回目[录錄]|目[录錄]|上一?[回章节節卷篇]|下一?[回章节節卷篇])$/.test(textOf(link))) continue;
        const line = link.closest('p, td, div');
        if (line && line !== body && textOf(line).length < 80) line.remove();
      }
      for (const el of body.querySelectorAll('style, table, .noprint, .mw-editsection, .reference, .references, .licenseContainer, .navbox')) el.remove();
      const page = textOf(doc.querySelector('#firstHeading')) || decodeURIComponent(url.pathname.split('/').slice(2).join('/')).replace(/_/g, ' ');
      const [work = '', ...rest] = page.split('/');
      const heading = [...body.querySelectorAll('b')].map(textOf).find((t) => /^第.{1,6}[回章節节卷]/.test(t));
      // Its own heading is shown as the chapter's title; a heading left with nothing under it goes too.
      if (heading) for (const el of body.querySelectorAll('.center, p')) if (textOf(el) === heading) el.remove();
      for (let last = body.lastElementChild; last && (/^H\d$/.test(last.tagName) || last.classList.contains('mw-heading') || !textOf(last)); last = body.lastElementChild) last.remove();
      return { workTitle: work, title: heading || rest.join('/'), html: inner(body), next };
    },
  },
];

function siteFor(address: string): { site: Site; url: URL; work: string } | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  url.hash = '';
  for (const site of SITES) {
    const work = site.work(url);
    if (work) return { site, url, work };
  }
  return undefined;
}

/** Whether an address is a chapter of a novel mitaii knows how to read. */
export const isNovelChapter = (address: string): boolean => Boolean(siteFor(address));

/** The chapter on a page; undefined when the page is none (it is then read as an article). */
export function novelPage(markup: string, address: string): NovelPage | undefined {
  const found = siteFor(address);
  if (!found) return undefined;
  const { site, url, work } = found;
  const read = site.read(parseMarkup(markup), url);
  if (!read?.html.trim()) return undefined;
  return { site: site.name, work, url: url.href, lang: site.lang, ...read, workTitle: read.workTitle || read.title };
}

/** The chapter as the reader keeps it, with its title above it. */
function chapterOf(page: NovelPage, learning: string): Opened {
  const heading = page.title ? `<h2>${escapeHtml(page.title)}</h2>` : '';
  return openSingle('article', page.workTitle, heading + page.html, learning, page.lang, { source: { url: page.work, site: page.site }, ...(page.author && { author: page.author }), novel: { work: page.work, urls: [page.url], ...(page.next && { next: page.next }) } });
}

export interface KeptChapter {
  doc: string;
  chapter: number;
  /** True when the chapter was not in the library before. */
  added: boolean;
}

/** Keeps a chapter: in its novel when that is in the library already, else as a new text (`keep`). */
export async function keepChapter(page: NovelPage, learning: string, keep: (opened: Opened) => Promise<void>): Promise<KeptChapter> {
  const opened = chapterOf(page, learning);
  const facts = { title: page.title, chars: opened.doc.chars };
  const there = (await listDocs()).find((d) => d.novel?.work === page.work);
  if (!there) {
    opened.doc.chapters = [facts];
    await keep(opened);
    return { doc: opened.doc.id, chapter: 0, added: true };
  }
  const kept = await addChapter(there.id, { ...facts, html: opened.chapters[0]!, url: page.url, next: page.next, remoteImages: opened.doc.remoteImages });
  return { doc: there.id, ...kept };
}

/** The address "Next chapter" fetches: the next one, or the last one again to see whether a new one is out. */
export function nextToFetch(doc: Pick<ReaderDoc, 'novel'>): string | undefined {
  return doc.novel?.next ?? doc.novel?.urls.at(-1);
}
