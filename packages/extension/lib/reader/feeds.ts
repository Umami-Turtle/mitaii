/**
 * W65 (READ-15): news and blogs through the feeds (RSS, RSS 1.0, Atom) the learner adds. The articles of
 * all feeds are one list, those the learner knows most words of first.
 *
 * What a feed holds of an article is often only its first lines, so the share of words known is worked
 * out from the title and that text, and the page says so. Nothing is fetched on a timer or when the
 * page opens: only when the learner adds a feed or asks for new articles, and an article only when it
 * is opened.
 */
import type { KnowledgeState, Token } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import { normalizeLanguage } from '../language-guess.ts';
import { analysedKeys, countParagraph, emptyAnalysis, estimate } from './analysis.ts';
import { siteOf } from './article.ts';
import { fetchPage, type Fetched } from './fetch-page.ts';
import { parseMarkup } from './sanitize.ts';

export interface FeedArticle {
  url: string;
  title: string;
  /** What the feed says of it, without markup, at most `MAX_TEXT` characters. */
  text: string;
  /** When it was published; missing when the feed does not say. */
  at?: number;
}

export interface Feed {
  /** The feed's own address: what it is known by. */
  url: string;
  title: string;
  lang: string;
  added: number;
  /** When its articles were last fetched. */
  checked?: number;
  /** The last try failed: what is shown is from `checked`. */
  failed?: true;
  articles: FeedArticle[];
}

export const MAX_FEEDS = 40;
const MAX_ARTICLES = 30;
const MAX_TEXT = 1200;
/** Fewer words than this say nothing about an article. */
export const MIN_WORDS = 12;

export class FeedError extends Error {
  readonly problem: 'none' | 'full';
  constructor(problem: 'none' | 'full') {
    super(`feed: ${problem}`);
    this.problem = problem;
  }
}

// ------------------------------------------------------------------ reading a feed

const CONTENT_NS = 'http://purl.org/rss/1.0/modules/content/';
const DC_NS = 'http://purl.org/dc/elements/1.1/';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

const child = (el: Element, ...names: string[]): Element | undefined => {
  for (const name of names) {
    const found = [...el.children].find((c) => c.localName === name && c.namespaceURI !== CONTENT_NS && c.namespaceURI !== DC_NS && !/search\.yahoo|itunes/.test(c.namespaceURI ?? ''));
    if (found) return found;
  }
  return undefined;
};
const childNs = (el: Element, ns: string, name: string) => [...el.children].find((c) => c.namespaceURI === ns && c.localName === name);
const textOf = (el: Element | undefined) => (el?.textContent ?? '').trim();

/** HTML as plain text, its paragraphs kept as lines. */
function plainText(html: string, max: number): string {
  const body = parseMarkup(html).body;
  for (const gone of body.querySelectorAll('script, style, rt, rp, figure, img, iframe')) gone.remove();
  for (const block of body.querySelectorAll('p, br, li, div, h1, h2, h3, h4, blockquote')) block.append('\n');
  const text = (body.textContent ?? '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return text.length <= max ? text : text.slice(0, max);
}

/** Text of an Atom element: its markup is inside it (xhtml), escaped (html), or none (text). */
function atomText(el: Element | undefined, max: number): string {
  if (!el) return '';
  const type = el.getAttribute('type');
  if (type === 'xhtml') return plainText(new XMLSerializer().serializeToString(el), max);
  return type === 'html' ? plainText(textOf(el), max) : textOf(el).replace(/\s+/g, ' ').slice(0, max);
}

const dateOf = (text: string): number | undefined => {
  const at = Date.parse(text);
  return Number.isFinite(at) ? at : undefined;
};

function webAddress(href: string, base: string): string | undefined {
  try {
    const u = new URL(href, base);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

export interface ParsedFeed {
  title: string;
  lang?: string;
  articles: FeedArticle[];
}

/** A feed's title, language and articles, newest first; undefined when the text is no feed. */
export function parseFeed(xml: string, url: string): ParsedFeed | undefined {
  const doc = new DOMParser().parseFromString(xml.replace(/^[\s\uFEFF]+/, ''), 'application/xml');
  const root = doc.documentElement;
  if (!root || doc.getElementsByTagName('parsererror').length) return undefined;
  const atom = root.localName === 'feed';
  if (!atom && root.localName !== 'rss' && root.localName !== 'RDF') return undefined;
  const channel = atom ? root : [...root.children].find((c) => c.localName === 'channel');
  if (!channel) return undefined;
  const lang = root.getAttributeNS(XML_NS, 'lang') || channel.getAttributeNS(XML_NS, 'lang') || textOf(child(channel, 'language')) || textOf(childNs(channel, DC_NS, 'language'));
  const items = atom ? [...root.children].filter((c) => c.localName === 'entry') : [...(root.localName === 'RDF' ? root : channel).children].filter((c) => c.localName === 'item');
  const seen = new Set<string>();
  const articles: FeedArticle[] = [];
  for (const item of items) {
    const links = [...item.children].filter((c) => c.localName === 'link');
    const guid = child(item, 'guid');
    const href = atom
      ? (links.find((l) => (l.getAttribute('rel') ?? 'alternate') === 'alternate') ?? links[0])?.getAttribute('href')
      : links.map(textOf).find(Boolean) || (guid && guid.getAttribute('isPermaLink') !== 'false' ? textOf(guid) : '');
    const at = href ? webAddress(href, url) : undefined;
    if (!at || seen.has(at)) continue;
    seen.add(at);
    const title = atom ? atomText(child(item, 'title'), 300) : plainText(textOf(child(item, 'title')), 300).replace(/\n/g, ' ');
    const text = atom ? atomText(child(item, 'content') ?? child(item, 'summary'), MAX_TEXT) : plainText(textOf(childNs(item, CONTENT_NS, 'encoded')) || textOf(child(item, 'description')), MAX_TEXT);
    const when = dateOf(textOf(child(item, 'published', 'pubDate', 'updated')) || textOf(childNs(item, DC_NS, 'date')));
    if (!title && !text) continue;
    articles.push({ url: at, title: title || text.split('\n')[0]!.slice(0, 80), text: text === title ? '' : text, ...(when !== undefined && { at: when }) });
  }
  articles.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const title = atom ? atomText(child(root, 'title'), 200) : plainText(textOf(child(channel, 'title')), 200).replace(/\n/g, ' ');
  return { title: title || siteOf(url), ...(lang && { lang: normalizeLanguage(lang) }), articles: articles.slice(0, MAX_ARTICLES) };
}

/** The feeds a web page names in its head, in its order. */
export function feedsNamed(html: string, url: string): string[] {
  const found = [...parseMarkup(html).querySelectorAll('link[rel~="alternate"][href]')]
    .filter((l) => /^application\/(rss|atom)\+xml$/i.test((l.getAttribute('type') ?? '').trim()))
    .flatMap((l) => webAddress(l.getAttribute('href')!, url) ?? []);
  return [...new Set(found)];
}

type Fetcher = (url: string) => Promise<Fetched>;

/**
 * The feed at an address, or the one the page there names. When that feed is on a site not allowed yet,
 * the error is `fetchPage`'s with `problem: 'access'` and `next` is where to go on.
 */
export async function findFeed(url: string, learning: string, fetcher: Fetcher = fetchPage): Promise<Feed> {
  const got = await fetcher(url);
  if (got.kind !== 'page') throw new FeedError('none');
  let at = got.url;
  let parsed = parseFeed(got.html, at);
  if (!parsed) {
    const [named] = feedsNamed(got.html, got.url);
    if (!named || named === url) throw new FeedError('none');
    const feed = await fetcher(named).catch((error: unknown) => {
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), { next: named });
    });
    if (feed.kind === 'page') parsed = parseFeed(feed.html, feed.url);
    if (!parsed) throw new FeedError('none');
    at = named;
  }
  const now = Date.now();
  return { url: at, title: parsed.title, lang: parsed.lang ?? learning, added: now, checked: now, articles: parsed.articles };
}

/** The feed with the articles it has now; as it was, marked, when it cannot be read. */
export async function refreshFeed(feed: Feed, fetcher: Fetcher = fetchPage): Promise<Feed> {
  const { failed: _failed, ...rest } = feed;
  try {
    const got = await fetcher(feed.url);
    const parsed = got.kind === 'page' ? parseFeed(got.html, got.url) : undefined;
    if (!parsed) return { ...rest, failed: true };
    return { ...rest, title: parsed.title, checked: Date.now(), articles: parsed.articles };
  } catch {
    return { ...rest, failed: true };
  }
}

// ------------------------------------------------------------------ the learner's feeds

export const FEEDS_KEY = 'readerFeeds';

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

function cleanFeeds(value: unknown): Feed[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_FEEDS).flatMap((v: Partial<Feed> | null) => {
    const url = v && webAddress(str(v.url, 2000), 'about:blank');
    if (!v || !url) return [];
    const articles = (Array.isArray(v.articles) ? v.articles : []).flatMap((a) => {
      const at = a && webAddress(str(a.url, 2000), url);
      return at ? [{ url: at, title: str(a.title, 300), text: str(a.text, MAX_TEXT), ...(typeof a.at === 'number' && { at: a.at }) }] : [];
    });
    return [{ url, title: str(v.title, 200) || siteOf(url), lang: str(v.lang, 16) || 'en', added: Number(v.added) || 0, ...(typeof v.checked === 'number' && { checked: v.checked }), ...(v.failed === true && { failed: true as const }), articles: articles.slice(0, MAX_ARTICLES) }];
  });
}

export async function loadFeeds(): Promise<Feed[]> {
  return cleanFeeds((await browser.storage.local.get(FEEDS_KEY))[FEEDS_KEY]);
}

export async function saveFeeds(feeds: readonly Feed[]): Promise<void> {
  await browser.storage.local.set({ [FEEDS_KEY]: feeds });
}

/** Adds a feed (or brings the one there up to date). */
export async function addFeed(feed: Feed): Promise<Feed[]> {
  const feeds = await loadFeeds();
  const there = feeds.findIndex((f) => f.url === feed.url);
  if (there < 0 && feeds.length >= MAX_FEEDS) throw new FeedError('full');
  const next = there < 0 ? [...feeds, feed] : feeds.with(there, { ...feed, added: feeds[there]!.added });
  await saveFeeds(next);
  return next;
}

export async function removeFeed(url: string): Promise<Feed[]> {
  const next = (await loadFeeds()).filter((f) => f.url !== url);
  await saveFeeds(next);
  return next;
}

/** For backups: which feeds, not their articles (those come back with the next look). */
export const FEEDS_PART = 'readerFeeds';
export async function dumpFeeds(): Promise<unknown> {
  const feeds = await loadFeeds();
  return feeds.length ? feeds.map(({ url, title, lang, added }) => ({ url, title, lang, added })) : undefined;
}
export async function restoreFeeds(data: unknown): Promise<number> {
  const feeds = cleanFeeds(data);
  await saveFeeds(feeds);
  return feeds.length;
}

// ------------------------------------------------------------------ what the learner knows of them

export interface RankedArticle {
  article: FeedArticle;
  feed: Pick<Feed, 'url' | 'title' | 'lang'>;
  /** The share of the words in the title and preview the learner knows; missing when there are too few. */
  known?: number;
}

export interface RankDeps {
  analyze(lang: string, lines: string[]): Promise<{ lines: Token[][]; classes?: (string | null)[][] | null }>;
  states(lang: string, keys: string[]): Promise<Record<string, KnowledgeState>>;
  stopped?(): boolean;
}

const BATCH_LINES = 20;
const BATCH_CHARS = 2400;

/** Every article of the feeds with the share of its words known. */
export async function measureArticles(feeds: readonly Feed[], deps: RankDeps): Promise<RankedArticle[]> {
  const out: RankedArticle[] = [];
  for (const lang of new Set(feeds.map((f) => f.lang))) {
    const seen = new Set<string>();
    const articles = feeds.filter((f) => f.lang === lang).flatMap((feed) => feed.articles.filter((a) => !seen.has(a.url) && seen.add(a.url)).map((article) => ({ article, feed: { url: feed.url, title: feed.title, lang } })));
    const analysis = emptyAnalysis('feeds', lang, articles.length);
    const lines = articles.flatMap(({ article }, chapter) => [article.title, ...article.text.split('\n')].filter((l) => l.trim()).map((line) => ({ chapter, line })));
    for (let i = 0; i < lines.length; ) {
      const batch: typeof lines = [];
      let chars = 0;
      while (i < lines.length && (!batch.length || (batch.length < BATCH_LINES && chars + lines[i]!.line.length <= BATCH_CHARS))) {
        chars += lines[i]!.line.length;
        batch.push(lines[i++]!);
      }
      if (deps.stopped?.()) return [];
      const result = await deps.analyze(lang, batch.map((b) => b.line));
      batch.forEach((b, k) => countParagraph(analysis, b.chapter, 0, b.line, result.lines[k] ?? [], result.classes?.[k]));
    }
    const states = await deps.states(lang, analysedKeys(analysis));
    articles.forEach((a, i) => {
      const e = estimate(analysis, (key) => states[key], [i]);
      out.push({ ...a, ...(e.total >= MIN_WORDS && { known: e.ratio }) });
    });
  }
  return out;
}

/** Most words known first (newest first within the same percent), those that cannot be judged last; or newest first. */
export function sortArticles(articles: readonly RankedArticle[], by: 'known' | 'newest'): RankedArticle[] {
  const newer = (a: RankedArticle, b: RankedArticle) => (b.article.at ?? 0) - (a.article.at ?? 0);
  const percent = (a: RankedArticle) => (a.known === undefined ? -1 : Math.round(a.known * 100));
  return [...articles].sort((a, b) => (by === 'known' ? percent(b) - percent(a) : 0) || newer(a, b));
}
