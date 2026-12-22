/**
 * SUB-50: which song a music player plays. Players tell the browser for its media keys
 * (`navigator.mediaSession`), which is the same on every site; YouTube Music's bar is the second place.
 */
import type { TitleGuess } from '../title-guess.ts';

export const isMusic = (host = location.hostname): boolean => host === 'music.youtube.com';

/** "99 Luftballons (Official Video) [HD]" is the song "99 Luftballons" to a lyrics database. */
export const songName = (title: string): string =>
  title.replace(/\s*[([](?:official|offizielles|lyrics?|audio|video|hd|4k|remaster(?:ed)?|\d{4} remaster(?:ed)?|visualizer|mv|m\/v)[^)\]]*[)\]]/gi, '').replace(/\s+-\s+(?:\d{4}\s+)?remaster(?:ed)?.*$/i, '').trim() || title;

export function playingSong(video?: HTMLVideoElement | null, doc: Document = document, media: { title: string; artist: string } | null | undefined = navigator.mediaSession?.metadata): TitleGuess | undefined {
  const bar = doc.querySelector('ytmusic-player-bar');
  const title = media?.title || bar?.querySelector('.title')?.textContent?.trim();
  // The bar's second line is "Artist • Album • 1983".
  const artist = media?.artist || bar?.querySelector('.byline')?.textContent?.split('•')[0]?.trim();
  if (!title || !artist) return undefined;
  const seconds = video && Number.isFinite(video.duration) ? Math.round(video.duration) : undefined;
  return { title: songName(title), song: { artist, ...(seconds && { seconds }) } };
}
