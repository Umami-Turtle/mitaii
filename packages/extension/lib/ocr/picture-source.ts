/**
 * "Read from the picture" as a track of a video session (SUB-44, W31), on any site: the generic
 * adapter, YouTube, the local video player page, Bilibili (W30).
 *
 * - When the learner turned reading on, the text reader is downloaded and their language has one,
 *   the session lists the track ("Read from the picture") with its others; choosing it in the
 *   subtitle list starts reading.
 * - `offer('no-track')` is what a site calls when its video has no subtitles of its own
 *   (`VideoSession.offerPictureReading`): it starts reading when that is set up (and "start by
 *   itself" is on), or tells the learner how to set it up. It answers false when the picture cannot
 *   be read here at all (protected video, no reader for the language), so the site says its own words.
 * - The session's "nothing found" path calls `offer('no-track', {quiet: true})`: it starts reading
 *   only when set up to start by itself, offers nothing, and stops again after a minute of playback
 *   in which no line was found.
 */
import { getLocale, t } from '../i18n/core.ts';
import { languageNameOf } from '../overlay/i18n.ts';
import { callModule } from '../modules/types.ts';
import type { OcrAvailability } from './handler.ts';
import { PictureReading, type PictureNote } from './live.ts';
import { canvasGrabber, pageTimers, watchFrames } from './sampler.ts';
import { armAhead, startAhead } from './ahead/ahead.ts'; // W39
import type { OcrLine } from './types.ts';
import type { VideoReading } from './store.ts';
import type { Cue } from '@mitaii/engine';

/** A track that fills while the video plays (lib/session.ts `addLiveSource`). */
export interface LiveTrackLike {
  start(show: (cues: Cue[]) => void, say: (text: string) => void): () => void;
}

/** What the source needs of the session. */
export interface PictureSessionLike {
  readonly isAlive: boolean;
  addLiveSource(info: { label: string; lang: string; origin: 'picture' }, live: LiveTrackLike): string;
  select(role: 'subtitles', id: string): Promise<void>;
  state(): { subtitles?: string };
  overlay: {
    notify(title: string, detail?: string, action?: { label: string; run: () => void }, ms?: number): void;
  };
}

export interface PictureSourceOptions {
  video: HTMLVideoElement;
  lang: string;
  /** The session's title key: what was read is kept under it. */
  key: string;
}

/** Seconds of playback without any line before reading that started by itself gives up. */
export const GIVE_UP_AFTER = 60;

/** "23 MB", for the interface language (no page library in a content script). */
export function megabytes(bytes: number): string {
  return new Intl.NumberFormat(getLocale(), { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 }).format(bytes / 1e6);
}

export function noteText(note: PictureNote, detail?: string): string {
  switch (note) {
    case 'finding':
      return t('ocr.finding');
    case 'nothing':
      return t('ocr.nothing');
    case 'unreadable':
      return t('ocr.unreadable');
    case 'protected':
      return t('ocr.protected');
    case 'failed':
      return t('ocr.failed', { error: detail ?? '' });
    default:
      return '';
  }
}

export class PictureSource {
  private id: string | undefined;
  private availability: Promise<OcrAvailability | undefined>;
  /** Started by the session's "nothing found" path: gives up when nothing turns up. */
  private giveUp = false;
  private band: OcrAvailability['band'] = 'auto';

  constructor(
    private readonly session: PictureSessionLike,
    private readonly options: PictureSourceOptions,
    private readonly call: <T>(message: { type: `${string}:${string}`; [k: string]: unknown }) => Promise<T> = callModule,
  ) {
    this.availability = this.ask();
    void this.availability.then((a) => a?.available && this.ensureSource(a));
    // W39: the page-world half keeps the stream's pieces only where reading ahead may be used.
    void this.availability.then((a) => armAhead(options.video.ownerDocument, Boolean(a?.available))).catch(() => {});
  }

  private ask(): Promise<OcrAvailability | undefined> {
    return this.call<OcrAvailability>({ type: 'ocr:available', lang: this.options.lang }).catch(() => undefined);
  }

  private ensureSource(a: OcrAvailability): string {
    this.band = a.band;
    if (this.id || !this.session.isAlive) return this.id ?? '';
    this.id = this.session.addLiveSource({ label: t('ocr.source'), lang: this.options.lang, origin: 'picture' }, { start: (show, say) => this.startReading(show, say) });
    return this.id;
  }

  private startReading(show: (cues: Cue[]) => void, say: (text: string) => void): () => void {
    const { video, lang, key } = this.options;
    const storeKey = `${key}|${lang}`;
    const reading = new PictureReading(
      video,
      {
        grabber: canvasGrabber(video),
        recognize: async (image) => (await this.call<{ lines: OcrLine[] }>({ type: 'ocr:read', lang, image })).lines,
        // W38: every frame the video shows; lines read from raw pixels, boxes found in the page.
        frames: (onFrame) => watchFrames(video, onFrame, pageTimers(video.ownerDocument.defaultView ?? window)),
        readPixels: async ({ pixels, lines, trace }) => (await this.call<{ lines: OcrLine[] }>({ type: 'ocr:read', lang, pixels, lines, trace })).lines,
        warm: () => this.call({ type: 'ocr:warm', lang }),
        load: () => this.call<VideoReading | null>({ type: 'ocr:loadReading', key: storeKey }),
        save: (r) => this.call({ type: 'ocr:saveReading', reading: { ...r, key: storeKey } }),
      },
      // W40: `lang` cleans up what is read (lib/ocr/text).
      { band: this.band, lang, ...(this.giveUp ? { giveUpAfter: GIVE_UP_AFTER } : {}) },
      show,
      (note, detail) => say(noteText(note, detail)),
    );
    // W39: reading ahead of playback fills the track in before playback gets there (lib/ocr/ahead).
    let ahead: { stop: () => void } | undefined;
    let ended = false;
    void reading.start().then(() => {
      if (!ended)
        ahead = startAhead({
          video,
          target: reading,
          band: this.band,
          lang,
          recognize: async (image) => (await this.call<{ lines: OcrLine[] }>({ type: 'ocr:read', lang, image })).lines,
          // W41: rows with their boxes, without the detector, as live reading reads them.
          readPixels: async ({ pixels, lines }) => (await this.call<{ lines: OcrLine[] }>({ type: 'ocr:read', lang, pixels, lines })).lines,
        });
    });
    // For the end-to-end tests and anyone measuring: the reading under way.
    (globalThis as { __mitaiiPictureReading?: PictureReading }).__mitaiiPictureReading = reading;
    return () => {
      ended = true;
      ahead?.stop();
      reading.stop();
    };
  }

  /**
   * The video has no subtitles of its own. Starts reading the picture when the learner set that up,
   * otherwise (unless `quiet`) says how to. Resolves false when the picture cannot be used here.
   */
  async offer(_reason: 'no-track', { quiet = false } = {}): Promise<boolean> {
    if (this.options.video.mediaKeys) return false; // protected: its frames are black to extensions
    const a = await (this.availability = this.ask());
    if (!a || !this.session.isAlive) return false;
    if (a.reason === 'language') {
      if (!quiet) this.session.overlay.notify(t('ocr.offerTitle'), t('ocr.notAvailable', { language: languageNameOf(this.options.lang) || this.options.lang }), undefined, 10_000);
      return false;
    }
    if (a.available && (a.auto || !quiet)) {
      const id = this.ensureSource(a);
      if (this.session.state().subtitles === id) return true;
      this.giveUp = quiet;
      this.session.overlay.notify(t('ocr.source'), t('ocr.starting'), undefined, 8000);
      await this.session.select('subtitles', id).catch(() => {});
      this.giveUp = false;
      return true;
    }
    if (quiet) return false;
    if (a.available) return false;
    if (a.reason === 'off') {
      // Downloaded but switched off: read this video on request.
      this.session.overlay.notify(t('ocr.offerTitle'), t('ocr.offerRead'), {
        label: t('ocr.offerStart'),
        run: () => void this.session.select('subtitles', this.ensureSource({ ...a, available: true })).catch(() => {}),
      }, 20_000);
      return true;
    }
    this.session.overlay.notify(t('ocr.offerTitle'), t('ocr.offerSetup', { size: megabytes(a.size) }), {
      label: t('ocr.offerOpenSettings'),
      run: () => void this.call({ type: 'ocr:openSettings' }).catch(() => {}),
    }, 20_000);
    return true;
  }
}
