/**
 * W65 (READ-26, READ-17, READ-15): a page the learner asked to read, fetched without opening it first:
 * a link from the right-click menu, an address pasted into the reader, the next chapter of a web novel,
 * a feed. One page per thing asked for; nothing is fetched ahead or on a timer.
 *
 * Reading another site needs the browser's permission for that site, asked for with the click that
 * wants it (`askAccess`), never at install.
 */
import { browser } from 'wxt/browser';
import { decodeText } from './import.ts';

/** Larger pages are not articles; books and PDFs may be larger. */
const MAX_PAGE = 8_000_000;
const MAX_FILE = 200_000_000;
const TIMEOUT_MS = 30_000;

export type FetchProblem = 'address' | 'access' | 'unreachable' | 'missing' | 'refused' | 'tooBig' | 'kind';

export class FetchPageError extends Error {
  readonly problem: FetchProblem;
  constructor(problem: FetchProblem) {
    super(`page: ${problem}`);
    this.problem = problem;
  }
}

export type Fetched = { kind: 'page'; html: string; url: string; /** Plain text, not HTML. */ plain?: boolean } | { kind: 'file'; file: File; url: string };

/** The web address a text is, when it is nothing but one ("example.org/a" counts). */
export function addressIn(text: string): string | undefined {
  const one = text.trim();
  if (!one || /\s/.test(one) || one.length > 4000) return undefined;
  const full = /^https?:\/\//i.test(one) ? one : /^(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?::\d+)?\/\S+$/u.test(one) ? `https://${one}` : undefined;
  if (!full) return undefined;
  try {
    return new URL(full).href;
  } catch {
    return undefined;
  }
}

/** The permission a site needs. A pattern has no port: it covers the host's every port. */
export function originPattern(url: string): string {
  const u = new URL(url);
  return `${u.protocol}//${u.hostname}/*`;
}

export async function hasAccess(url: string): Promise<boolean> {
  return browser.permissions.contains({ origins: [originPattern(url)] }).catch(() => false);
}

/** Asks for the site. Call it straight from the click, before waiting for anything. */
export function askAccess(url: string): Promise<boolean> {
  try {
    return browser.permissions.request({ origins: [originPattern(url)] }).catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

/** The charset a page names, in its header or its first lines. */
export function charsetOf(contentType: string, bytes: Uint8Array): string | undefined {
  const head = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1];
  if (head) return head;
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  return /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(start)?.[1] ?? /<\?xml[^>]+encoding\s*=\s*["']([\w-]+)/i.exec(start)?.[1];
}

export function decodePage(contentType: string, bytes: Uint8Array): string {
  const charset = charsetOf(contentType, bytes);
  if (charset) {
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      // A charset the browser does not know: worked out from the bytes.
    }
  }
  return decodeText(bytes);
}

/** Fetches a page (or a book or PDF a link leads to). Throws `FetchPageError`. */
export async function fetchPage(url: string, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<Fetched> {
  if (!/^https?:/i.test(url)) throw new FetchPageError('address');
  let response: Response;
  try {
    // With the learner's own sign-in, as if the link had been opened.
    response = await fetcher(url, { credentials: 'include', redirect: 'follow', headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    // Offline, or sent on to a site mitaii may not read.
    throw new FetchPageError((await hasAccess(url)) ? 'unreachable' : 'access');
  }
  if (response.status === 404 || response.status === 410) throw new FetchPageError('missing');
  if (!response.ok) throw new FetchPageError('refused');
  const type = (response.headers.get('content-type') ?? '').toLowerCase();
  const at = response.url || url;
  const name = decodeURIComponentSafe(new URL(at).pathname.split('/').pop() ?? '');
  const book = /epub\+zip|application\/pdf/.test(type) || (/octet-stream|^$/.test(type) && /\.(epub|pdf)$/i.test(name));
  const limit = book ? MAX_FILE : MAX_PAGE;
  if (Number(response.headers.get('content-length') ?? 0) > limit) throw new FetchPageError('tooBig');
  const bytes = new Uint8Array(
    await response.arrayBuffer().catch((): never => {
      throw new FetchPageError('unreachable');
    }),
  );
  if (bytes.length > limit) throw new FetchPageError('tooBig');
  if (book) return { kind: 'file', file: new File([bytes as Uint8Array<ArrayBuffer>], name || 'file', { type: /pdf/.test(type) || /\.pdf$/i.test(name) ? 'application/pdf' : 'application/epub+zip' }), url: at };
  if (type && !/^text\/|html|xml|json|octet-stream/.test(type)) throw new FetchPageError('kind');
  return { kind: 'page', html: decodePage(type, bytes), url: at, ...(/^text\/plain/.test(type) && { plain: true }) };
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
