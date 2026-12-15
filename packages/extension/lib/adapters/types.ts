/**
 * The interface every site adapter implements (PLAT-09). A site with its own subtitle
 * system (YouTube, later Netflix…) is one small file: how to find its video, which tracks
 * it has, and what is playing. Everything else (settings, the session, restarting when the
 * page changes or the learner changes a setting) is done by `runAdapter` in `run.ts`.
 *
 * Every other site is handled by the generic adapter (`entrypoints/generic.content.ts`),
 * which finds any HTML5 video and the subtitles a page or its player exposes.
 */
import type { SceneSource } from '../cards.ts';
import type { Settings } from '../protocol.ts';
import type { VideoSession } from '../session.ts';
import type { TitleGuess } from '../title-guess.ts';

export interface AdapterContext {
  settings: Settings;
  /** True once this run was replaced by a newer one (the page changed): stop working. */
  stale: () => boolean;
}

export interface FoundVideo {
  video: HTMLVideoElement;
  /** Element inside the site's player to put the overlay in; without one it follows the video in a box of its own. */
  mount?: HTMLElement;
}

export interface SiteAdapter {
  /** For cards and timing memory: `youtube`, or `web` for anything generic. */
  site: SceneSource['site'];
  /** Whether this page is one the adapter handles (a watch page, not the home page). */
  handles(location: Location): boolean;
  /** Wait for the video; undefined if none turns up or the run went stale. */
  findVideo(ctx: AdapterContext): Promise<FoundVideo | undefined>;
  /** Stable id of what is playing (the timing and track choice are remembered under it). */
  videoId(): string;
  title(): string;
  url(): string;
  /** What is playing, for searching subtitle sites when the site has none. */
  guess?(): TitleGuess | undefined;
  /** Offer the site's subtitle tracks to the session (`session.addSource`). */
  addTracks(session: VideoSession, ctx: AdapterContext): Promise<void>;
  /** Watch for adverts and similar; return a function that stops watching. */
  watch?(session: VideoSession, ctx: AdapterContext): () => void;
  /** Called when the run stops (put back anything the adapter hid). */
  cleanup?(): void;
  /** Document events after which the page shows another video without reloading. */
  navigationEvents?: string[];
  /** W33 (SUB-41): seek through the site's own player, for sites whose player breaks when `video.currentTime` is set (Netflix). */
  seek?(seconds: number, video: HTMLVideoElement): void;
  /** W33 (SUB-41): a picture of what plays, for cards whose frames are black (copy-protected video). */
  poster?(): string | undefined;
}
