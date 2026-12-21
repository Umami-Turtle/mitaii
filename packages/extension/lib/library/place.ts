/**
 * W55 (DISC-09): where the learner was, and the way back there. Framework-free and without the engine:
 * the overlay imports `withPlace` to add the video and the moment to each watch summary it saves.
 */
import { anySiteMoment } from '../adapters/moment.ts';
import { bilibiliMomentUrl } from '../adapters/bilibili-urls.ts';
import type { SceneSource } from '../cards.ts';
import type { WatchSummary } from '../knowledge/watch.ts';
import { localMomentUrl } from '../local-video/source.ts';

/** The video a summary is of, and where it was left. */
export interface VideoPlace {
  site: SceneSource['site'];
  id: string;
  url: string;
  title: string;
  /** Where playback was at the last save, and the video's length, in milliseconds. */
  atMs?: number;
  durationMs?: number;
}

export type PlacedSummary = WatchSummary & { place?: VideoPlace };

const SITES: readonly SceneSource['site'][] = ['youtube', 'web', 'local', 'netflix', 'bilibili'];
const ms = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);

/** A summary with its video and moment, for the library (the overlay, at each save). */
export function withPlace(summary: WatchSummary, video: Pick<HTMLVideoElement, 'currentTime' | 'duration'> | undefined, source: (() => Omit<SceneSource, 'startMs' | 'endMs'>) | undefined): WatchSummary {
  let s: Omit<SceneSource, 'startMs' | 'endMs'> | undefined;
  try {
    s = source?.();
  } catch {
    s = undefined;
  }
  if (!s) return summary;
  const place: VideoPlace = { site: s.site, id: s.id, url: s.url, title: s.title, atMs: ms((video?.currentTime ?? NaN) * 1000), durationMs: ms((video?.duration ?? NaN) * 1000) };
  return { ...summary, place } as PlacedSummary;
}

/** The place sent with a summary, checked; undefined when there is none. */
export function cleanPlace(value: unknown): VideoPlace | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const site = SITES.find((x) => x === v.site);
  if (!site || typeof v.id !== 'string' || typeof v.url !== 'string') return undefined;
  const atMs = ms(v.atMs);
  const durationMs = ms(v.durationMs);
  return { site, id: v.id.slice(0, 2000), url: v.url.slice(0, 2000), title: typeof v.title === 'string' ? v.title.slice(0, 300) : '', ...(atMs !== undefined && { atMs }), ...(durationMs !== undefined && { durationMs }) };
}

/** The video a moment before `atMs` (a second back, as cards do), on every site. */
export function videoMomentUrl(source: Pick<SceneSource, 'site' | 'url' | 'title'>, atMs: number | undefined, getURL: (path: string) => string): string {
  const seconds = Math.max(0, Math.floor((atMs ?? 0) / 1000) - 1);
  if (source.site === 'local') return localMomentUrl({ title: source.title, startMs: atMs ?? 0 }, getURL);
  if (!atMs) return source.url;
  if (source.site === 'youtube') return `${source.url}${source.url.includes('?') ? '&' : '?'}t=${seconds}s`;
  if (source.site === 'netflix') return `${source.url.split('?')[0]}?t=${seconds}`;
  if (source.site === 'bilibili') return bilibiliMomentUrl(source.url, seconds);
  return anySiteMoment(source.url, seconds, getURL);
}

/** A book or text on the reader page: at its remembered place, or at a paragraph. */
export function readerUrl(doc: string, getURL: (path: string) => string, place?: { chapter: number; block: number }): string {
  return `${getURL('/reader.html')}?doc=${encodeURIComponent(doc)}${place ? `&ch=${place.chapter}&b=${place.block}` : ''}`;
}

/** A manga volume at a page (and a bubble shown). */
export function mangaUrl(volume: string, page: number, getURL: (path: string) => string, block?: number): string {
  return `${getURL('/manga.html')}?v=${encodeURIComponent(volume)}&p=${page}${block !== undefined ? `&b=${block}` : ''}`;
}
