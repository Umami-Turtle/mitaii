/**
 * W63 (SUB-68): on a page with several videos, the one the learner chose is found again after a reload,
 * also when the page has changed a little (an advert more, another order, a new address for the file).
 *
 * A video has no name, so what can be seen of it is kept: its file, id, poster, length, the shape of the
 * page around it, the heading above it and its place among the others. Each clue that agrees counts, clues
 * that disagree count against, and the best video is taken only when it clearly beats the next.
 *
 * Kept in `storage.local.videoChoices`, per page (host and path); the oldest go first past `MAX_PAGES`.
 */
import { browser } from 'wxt/browser';

export const VIDEO_CHOICES_KEY = 'videoChoices';
const MAX_PAGES = 300;

export interface VideoPrint {
  /** The file's address without its query (signed addresses change); not for blob: videos. */
  src?: string;
  id?: string;
  poster?: string;
  /** Whole seconds. */
  duration?: number;
  /** Tags, ids and steady class names of the elements around it, nearest first. */
  path?: string;
  heading?: string;
  /** Its place among the page's videos, and how many there were. */
  index: number;
  count: number;
}

export type VideoChoices = Record<string, { print: VideoPrint; at: number }>;

/** An address without query and fragment; nothing for blob: and data: ones, which never come back. */
function steadyUrl(url: string | null | undefined): string | undefined {
  if (!url || /^(blob|data):/i.test(url)) return undefined;
  try {
    const u = new URL(url, document.baseURI);
    return u.origin + u.pathname;
  } catch {
    return undefined;
  }
}

/** Ids and classes made by a build or a counter ("css-1x2y3z", "player-48213") say nothing next time. */
const steadyName = (name: string) => name.length > 1 && name.length < 40 && !/\d{3,}|[a-f0-9]{8,}|^css-|^sc-|__[A-Za-z0-9_-]{5}$/.test(name);

function pathOf(video: Element): string {
  const parts: string[] = [];
  for (let el = video.parentElement; el && el !== document.body && parts.length < 5; el = el.parentElement) {
    const id = steadyName(el.id) ? `#${el.id}` : '';
    const classes = [...el.classList].filter(steadyName).slice(0, 2).map((c) => `.${c}`).join('');
    parts.push(`${el.localName}${id}${classes}`);
  }
  return parts.join(' ');
}

/** The nearest heading before the video in the page. */
function headingOf(video: Element): string | undefined {
  let last: Element | undefined;
  for (const h of document.querySelectorAll('h1, h2, h3, h4, figcaption')) {
    if (!(h.compareDocumentPosition(video) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
    last = h;
  }
  return last?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 120) || undefined;
}

export function printOf(video: HTMLVideoElement, all: readonly HTMLVideoElement[]): VideoPrint {
  const src = steadyUrl(video.currentSrc || video.src || video.querySelector('source')?.src);
  const poster = steadyUrl(video.poster);
  const duration = Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration) : undefined;
  const heading = headingOf(video);
  return {
    ...(src && { src }),
    ...(steadyName(video.id) && { id: video.id }),
    ...(poster && { poster }),
    ...(duration && { duration }),
    path: pathOf(video),
    ...(heading && { heading }),
    index: all.indexOf(video),
    count: all.length,
  };
}

/** How much two prints look like the same video; below 0 they are different ones. */
export function likeness(a: VideoPrint, b: VideoPrint): number {
  const clue = (x: unknown, y: unknown, agree: number, differ: number) => (x === undefined || y === undefined || x === '' || y === '' ? 0 : x === y ? agree : -differ);
  return (
    clue(a.src, b.src, 5, 3) +
    clue(a.id, b.id, 3, 2) +
    clue(a.poster, b.poster, 3, 1) +
    (a.duration === undefined || b.duration === undefined ? 0 : Math.abs(a.duration - b.duration) <= 1 ? 2 : -4) +
    clue(a.heading, b.heading, 2, 1) +
    clue(a.path, b.path, 1, 1) +
    (a.index === b.index ? 1 : 0)
  );
}

/** The video the print was made of, or undefined when none is like enough or two are alike. */
export function recognise<V>(wanted: VideoPrint, videos: readonly V[], print: (v: V) => VideoPrint): V | undefined {
  const scored = videos.map((v) => ({ v, score: likeness(wanted, print(v)) })).sort((x, y) => y.score - x.score);
  const [best, next] = scored;
  if (!best || best.score < 3) return undefined;
  return next && best.score - next.score < 1 ? undefined : best.v;
}

export const pageKey = (at: Pick<Location, 'host' | 'pathname'> = location) => `${at.host}${at.pathname}`;

async function load(): Promise<VideoChoices> {
  const saved = (await browser.storage.local.get(VIDEO_CHOICES_KEY))[VIDEO_CHOICES_KEY];
  return saved && typeof saved === 'object' ? (saved as VideoChoices) : {};
}

export async function chosenVideo(key = pageKey()): Promise<VideoPrint | undefined> {
  return (await load().catch((): VideoChoices => ({})))[key]?.print;
}

export async function rememberVideo(print: VideoPrint, key = pageKey(), at = Date.now()): Promise<void> {
  const choices = await load();
  choices[key] = { print, at };
  const pages = Object.entries(choices);
  const kept = pages.length > MAX_PAGES ? Object.fromEntries(pages.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_PAGES)) : choices;
  await browser.storage.local.set({ [VIDEO_CHOICES_KEY]: kept });
}
