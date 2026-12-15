/**
 * What a site's own player does instead of the plain video element (SUB-41). Some players break
 * when their video is moved directly: Netflix stops with error M7375 when `video.currentTime` is
 * set, and only its player API may seek. A site adapter registers its player for the video
 * (`lib/adapters/run.ts` does it for adapters with a `seek` or `poster`); the overlay and the line
 * capture seek through `seekVideo`, and the card picture asks `sitePoster` before the page's own.
 */
export interface SitePlayer {
  /** Move the video to `seconds`. */
  seek?(seconds: number): void;
  /** A picture of what plays, for cards whose frames come out black. */
  poster?(): string | undefined;
}

const players = new WeakMap<HTMLVideoElement, SitePlayer>();

/** Use `player` for `video`; returns a function that stops using it. */
export function useSitePlayer(video: HTMLVideoElement, player: SitePlayer): () => void {
  players.set(video, player);
  return () => {
    if (players.get(video) === player) players.delete(video);
  };
}

/** Seek the video, through its site's player when it has one. */
export function seekVideo(video: HTMLVideoElement, seconds: number): void {
  const seek = players.get(video)?.seek;
  if (seek) seek(Math.max(0, seconds));
  else video.currentTime = seconds;
}

/** The site's picture of what plays, if its adapter knows one. */
export function sitePoster(video: HTMLVideoElement): string | undefined {
  return players.get(video)?.poster?.();
}
