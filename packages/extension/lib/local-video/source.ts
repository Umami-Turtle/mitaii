/**
 * Cards mined from a local video file (MINE-07): their source is the file's name, with no
 * address. "Replay the moment" (MINE-15) cannot reopen a file by itself, so it opens the player
 * page with the file's name and the time; the page asks for the file again and then jumps there.
 */
import type { SceneSource } from '../cards.ts';

/** The player page, relative to the extension's root. */
export const PLAYER_PATH = '/player.html';

/** Where a card from a local file came from: the file's name, nothing that could locate it on disk. */
export function localSource(fileName: string): Omit<SceneSource, 'startMs' | 'endMs'> {
  return { site: 'local', id: `local:${fileName}`, title: fileName, url: '' };
}

/** A moment to go back to: the file it is in and the second to start at. */
export interface Moment {
  name: string;
  seconds: number;
}

/** The query string of the player page for a moment: `?moment=<file name>&t=<seconds>`. */
export function momentQuery(source: Pick<SceneSource, 'title' | 'startMs'>): string {
  const seconds = Math.max(0, Math.floor(source.startMs / 1000) - 1);
  return `?${new URLSearchParams({ moment: source.title, t: String(seconds) }).toString()}`;
}

/** The moment the player page was opened for, if any. */
export function parseMoment(search: string): Moment | undefined {
  const params = new URLSearchParams(search);
  const name = params.get('moment');
  const seconds = Number(params.get('t') ?? 0);
  if (!name) return undefined;
  return { name, seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 0 };
}

/** The player page's full address for a card's scene, from an extension page (`getURL` is the browser's). */
export function localMomentUrl(source: Pick<SceneSource, 'title' | 'startMs'>, getURL: (path: string) => string): string {
  return getURL(PLAYER_PATH) + momentQuery(source);
}
