/**
 * A local video file with mitaii's overlay (MINE-07). Content scripts do not run in extension
 * pages, so the player page starts the same `VideoSession` and overlay the site adapters use,
 * directly: hover, lookups, word states, keys, mining with frame and sound, the transcript, the
 * cheat sheet and the end card all come from there.
 *
 * Subtitles come from files picked or dropped with the video (matched by name, see names.ts),
 * text tracks the browser exposes for the file, and the online search with a title guessed from
 * the file's name.
 */
import type { Cue } from '@mitaii/engine/view';
import { languageNameOf } from '../overlay/i18n.ts';
import { cueLine } from '../lang-details/ruby.ts'; // W61 (LANG-64)
import { guessLanguage } from '../language-guess.ts';
import { send, type ParsedSubtitles, type SessionState, type Settings, type SourceOrigin, type SubtitleRole } from '../protocol.ts';
import { toBase64, VideoSession } from '../session.ts';
import { guessFromText, type TitleGuess } from '../title-guess.ts';
import { stem, type MatchedSubtitle } from './names.ts';
import { localSource } from './source.ts';
import { fallbackChoice, rankSubtitles } from './tracks.ts';

export interface LocalPlayerOptions {
  video: HTMLVideoElement;
  /** Positioned box over the video that holds the overlay. */
  mount: HTMLElement;
  /** The video file's name: the card's source and the key timing is remembered under. */
  fileName: string;
  subtitles: MatchedSubtitle<File>[];
  settings: Settings;
  onState?: (state: SessionState) => void;
  /** The key that opens the subtitle manager: the page shows its own panel. */
  onOpenManager?: () => void;
  /** Label for a text track with no name of its own; `n` counts from 1. */
  trackLabel?: (n: number) => string;
}

/** Where the title in a release name ends: the episode, the year, or the first release tag. */
const TITLE_END = /\bS\d{1,2}\s*E\d{1,3}\b|\b\d{1,2}x\d{1,3}\b|\s-\s\d{1,4}\b|\b(?:19|20)\d{2}\b|\b(?:480p|576p|720p|1080p|2160p|4k|uhd|bluray|blu-ray|bdrip|brrip|dvdrip|webrip|web-dl|web|hdtv|hdrip|remux|x264|x265|h264|h265|hevc|avc|aac|proper|repack|german|deutsch|english|multi|dual|subbed|dubbed)\b/i;

/**
 * What is playing, from the file's name, to search subtitle sites with:
 * "Dark.S02E05.German.1080p.WEB.x264.mkv" → Dark, season 2, episode 5.
 */
export function guessFromFileName(name: string): TitleGuess {
  const text = stem(name).replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  const guess = guessFromText(text);
  const end = TITLE_END.exec(text);
  const title = (end ? text.slice(0, end.index) : text).replace(/[\s-]+$/, '').trim();
  const out: TitleGuess = { title: title || guess.title };
  // Anime releases number episodes alone: "[Group] Title - 07 [1080p]".
  const bare = guess.episode == null ? /\s-\s(\d{1,3})(?:v\d)?\b/.exec(text) : null;
  if (bare) Object.assign(guess, { season: 1, episode: Number(bare[1]) });
  if (guess.season != null) out.season = guess.season;
  if (guess.episode != null) out.episode = guess.episode;
  if (guess.year != null) out.year = guess.year;
  return out;
}

/** Reads a subtitle file in the background, as a dropped file is read on sites. */
export async function readSubtitles(file: File): Promise<ParsedSubtitles> {
  return send({ type: 'readSubtitleFile', base64: await toBase64(file), name: file.name });
}

/** The cues of a text track the browser exposes for the file (embedded subtitles, where it reads them). */
async function readTextTrack(track: TextTrack): Promise<Cue[]> {
  if (track.mode !== 'showing') track.mode = 'hidden';
  for (let i = 0; i < 20 && !track.cues?.length; i++) await new Promise((r) => setTimeout(r, 250));
  return [...(track.cues ?? [])]
    .map((c) => ({ startMs: Math.round(c.startTime * 1000), endMs: Math.round(c.endTime * 1000), ...cueLine((c as VTTCue).text ?? '') }))
    .filter((c) => c.text && c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs);
}

/** How long to wait for files to be read before filling empty roles and looking online. */
const SETTLE_MS = 1500;

export class LocalPlayer {
  readonly session: VideoSession;
  private readonly textTracks = new WeakSet<TextTrack>();
  private readonly hidden: TextTrack[] = [];
  private settleTimer = 0;
  private alive = true;

  constructor(private readonly options: LocalPlayerOptions) {
    const { video, mount, fileName, settings } = options;
    this.session = new VideoSession({
      video,
      mount,
      settings,
      titleKey: `local:${fileName}`,
      title: () => fileName,
      guess: () => guessFromFileName(fileName),
      source: () => localSource(fileName),
      onState: options.onState,
      onOpenManager: options.onOpenManager,
    });
    video.textTracks.addEventListener('addtrack', this.onAddTrack);
    this.onAddTrack();
    void this.addFiles(rankSubtitles(fileName, options.subtitles)).then(() => {
      if (this.alive) this.settleTimer = window.setTimeout(() => this.settle(), options.subtitles.length ? 0 : SETTLE_MS);
    });
  }

  /** Read every file at once, then offer them best first: with two in one language, the session takes the first. */
  private async addFiles(ranked: MatchedSubtitle<File>[]): Promise<void> {
    const read = await Promise.allSettled(ranked.map((m) => readSubtitles(m.file)));
    read.forEach((result, i) => this.offer(ranked[i]!.file, ranked[i]!.lang, result));
  }

  private offer(file: File, lang: string | undefined, result: PromiseSettledResult<ParsedSubtitles>): void {
    if (!this.alive) return;
    if (result.status === 'fulfilled') {
      const parsed = result.value;
      this.session.addSource({ label: file.name, lang: lang ?? parsed.lang, origin: 'file' }, async () => parsed);
    } else {
      // Listed with its error, so the learner sees why it is not shown.
      this.session.addSource({ label: file.name, lang, origin: 'file' }, () => Promise.reject(result.reason), true);
    }
  }

  destroy(): void {
    if (!this.alive) return;
    this.alive = false;
    clearTimeout(this.settleTimer);
    this.options.video.textTracks.removeEventListener('addtrack', this.onAddTrack);
    for (const t of this.hidden) if (t.mode === 'hidden') t.mode = 'showing';
    this.session.destroy();
  }

  get isAlive(): boolean {
    return this.alive;
  }

  /** Offer one more subtitle file (dropped later, with no role in mind); the session picks by language. */
  async addFile(file: File, lang?: string): Promise<void> {
    const [result] = await Promise.allSettled([readSubtitles(file)]);
    this.offer(file, lang, result!);
    if (result!.status === 'rejected') throw result!.reason;
  }

  /** Load a file into a role as the learner's own choice (the panel's file buttons, a later drop). */
  async loadFile(role: SubtitleRole, file: File): Promise<number> {
    const parsed = await readSubtitles(file);
    await this.session.loadParsed(role, file.name, 'file', parsed);
    return parsed.cues.length;
  }

  loadParsed(role: SubtitleRole, label: string, origin: SourceOrigin, parsed: ParsedSubtitles): Promise<void> {
    return this.session.loadParsed(role, label, origin, parsed);
  }

  select(role: SubtitleRole, id: string | null): Promise<SessionState> {
    return this.session.handle({ type: 'session:select', role, id });
  }

  setOffset(role: SubtitleRole, ms: number): Promise<SessionState> {
    return this.session.handle({ type: 'session:offset', role, ms });
  }

  /** Text tracks of the file itself: timed to the video, so also what downloads are aligned to. */
  private onAddTrack = (): void => {
    if (!this.alive) return;
    [...this.options.video.textTracks].forEach((track, index) => {
      if (this.textTracks.has(track) || !['subtitles', 'captions'].includes(track.kind)) return;
      this.textTracks.add(track);
      // Our line replaces the browser's own drawing of it.
      if (track.mode === 'showing') {
        track.mode = 'hidden';
        this.hidden.push(track);
      }
      const label = track.label || this.options.trackLabel?.(index + 1) || `Track ${index + 1}`;
      this.session.addSource({ id: `t${index}`, label, lang: track.language || undefined, origin: 'page' }, async () => {
        const cues = await readTextTrack(track);
        return { cues, format: 'texttrack', lang: track.language || guessLanguage(cues.slice(0, 200).map((c) => c.text).join('\n')) };
      }, !track.language);
    });
  };

  /**
   * Once the files are read: fill a role the session's pick left empty (a file whose language is not
   * the one being learned still beats nothing), and with nothing at all, look online.
   */
  private settle(): void {
    if (!this.alive) return;
    const state = this.session.state();
    const choice = fallbackChoice(state.sources, { subtitles: state.subtitles, translation: state.translation }, this.options.settings);
    if (choice.subtitles) void this.session.select('subtitles', choice.subtitles).catch(() => {});
    if (choice.translation) void this.session.select('translation', choice.translation).catch(() => {});
    if (!choice.subtitles && !state.subtitles) {
      const { targetLang } = this.options.settings;
      void this.session.noSubtitlesFound(languageNameOf(targetLang) || targetLang);
    }
  }
}
