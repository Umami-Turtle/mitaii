/**
 * One video being watched with mitaii: its overlay, every subtitle track we know of for
 * it (from the site, the page, the network, a file, an online search), which one is shown
 * as the subtitles and which as the translation line, and the timing of each.
 *
 * Site adapters (YouTube, any-site) create a session and feed it tracks; the subtitle
 * manager window reads and changes it through messages.
 *
 * Its messages are in the interface language (UX-01); the manager shows them as they come.
 */
import { browser } from 'wxt/browser';
import { t } from './i18n/core.ts';
import { ensureOverlayI18n, formatDecimal, joinList, languageNameOf } from './overlay/i18n.ts';
import { displayKey, SHORTCUT_INFO } from './shortcuts.ts';
import { normalizeLanguage, sameLanguage } from './language-guess.ts';
import { formatOffset } from './overlay-appearance.ts';
import { SubtitleOverlay, type OverlayOptions } from './overlay.ts';
import { loadOverlayWords, normalizeOverlayWords, OVERLAY_WORDS_KEY, type OverlayWordSettings } from './overlay/settings.ts';
import type { TitleGuess } from './title-guess.ts';
import { loadWatching, MODE_DEFAULTS, normalizeWatching, siteMemory, updateSite, type WatchMode, type WatchSettings } from './watching.ts';
import type { Cue } from '@mitaii/engine/view';
import { failure } from './errors.ts';
import { CaptionHider, pickElement } from './hide-picker.ts';
import { PictureSource } from './ocr/picture-source.ts'; // W31
import { send, type ParsedSubtitles, type SessionCommand, type SessionState, type Settings, type SourceInfo, type SourceOrigin, type SubtitleRole } from './protocol.ts';

/** Which kind of track wins when several match: the site's own beats one we sniffed. */
const ORIGIN_RANK: Record<SourceOrigin, number> = { site: 0, page: 1, network: 2, online: 3, file: 4, picture: 5 };
const SUBTITLE_FILE = /\.(srt|vtt|ass|ssa|ttml|dfxp|xml|sbv|sub|txt|zip|gz)$/i;

interface Source {
  info: SourceInfo;
  load: () => Promise<ParsedSubtitles>;
  parsed?: ParsedSubtitles;
  loading?: Promise<ParsedSubtitles>;
  /** W31: a track that fills while the video plays (read from the picture), and how to stop it. */
  live?: LiveTrack;
  stopLive?: () => void;
}

/**
 * W31 (SUB-44): a track that fills while the video plays, such as subtitles read from the picture
 * (lib/ocr/picture-source.ts). `start` begins filling it: `show` gets every cue so far whenever they
 * change, `say` a note for the message line ('' clears it). It returns a function that stops it.
 */
export interface LiveTrack {
  start(show: (cues: Cue[]) => void, say: (text: string) => void): () => void;
}

export interface SessionOptions extends Pick<OverlayOptions, 'video' | 'mount' | 'source'> {
  settings: Settings;
  /** Key under which timing is remembered for this video. */
  titleKey: string;
  title: () => string;
  /** What is playing, for searching subtitle sites. */
  guess?: () => TitleGuess | undefined;
  /** Other videos in this frame, and how to move to the next one (the adapter starts a new session there). */
  otherVideos?: () => number;
  switchVideo?: () => void;
  /** The key that opens the subtitle manager; by default the manager window for this tab. The player page (MINE-07) has its own. */
  onOpenManager?: () => void;
  /** Told the session's state whenever the manager would be (the player page draws its own track lists). */
  onState?: (state: SessionState) => void;
}

/** A track as remembered for a title: enough to find it again next time. */
export interface TrackRef {
  label: string;
  lang?: string;
  origin: SourceOrigin;
}

/** What is remembered per title (SUB-25), under `timing` in storage for older saves' sake. */
export interface TitleMemory {
  offsetMs: number;
  translationOffsetMs: number;
  /** Speed correction from two-point sync. */
  ratio?: number;
  subtitles?: TrackRef;
  translation?: TrackRef;
  /** Watch or study mode chosen for this title with the mode key. */
  mode?: WatchMode;
}
type Memory = Record<string, TitleMemory>;

/** An automatic alignment is applied only when it is convincing… */
const ALIGN_CONFIDENCE = 0.6;
/** …and actually moves something. */
const ALIGN_MIN_SHIFT_MS = 250;

/** Origins of tracks that belong to the video itself and are timed to it. */
const TIMED_TO_VIDEO: ReadonlySet<SourceOrigin> = new Set(['site', 'page', 'network']);

export function sameTrack(info: SourceInfo, ref: TrackRef | undefined): boolean {
  return Boolean(ref) && info.origin === ref!.origin && info.label === ref!.label && (info.lang ?? '') === (ref!.lang ?? '');
}

/** "2.3 s late" / "0.8 s early" / "at 25 fps instead of 23.976" for the note after an automatic fix. */
export function describeAlignment(segments: { offsetMs: number }[], ratio: number): string {
  const parts: string[] = [];
  const main = segments[0]?.offsetMs ?? 0;
  if (Math.abs(main) >= ALIGN_MIN_SHIFT_MS) {
    const seconds = formatDecimal(Math.abs(main) / 1000, { min: 1, max: 1 });
    parts.push(main > 0 ? t('session.align.early', { seconds }) : t('session.align.late', { seconds }));
  }
  if (Math.abs(ratio - 1) > 0.0005) parts.push(t('session.align.frameRate'));
  if (segments.length > 1) parts.push(t('session.align.cut', { count: segments.length }));
  return parts.length ? joinList(parts, 'unit') : t('session.align.slightly');
}

let current: VideoSession | undefined;
let listening = false;

// ------------------------------------------------- W8 (DISC-01): track lines for the popup

/** The shown subtitle track, as the toolbar popup's comprehension estimate needs it. */
export interface TrackLines {
  id: string;
  label: string;
  lang?: string;
  lines: string[];
  /** When this video's session started: changes after it count as "since you started watching". */
  startedAt: number;
}

/**
 * Answers `{ type: 'track:lines' }` from the toolbar popup with the live session's `TrackLines`
 * (or `null`). Not a `session:` message, so the manager's listener above leaves it alone.
 */
function listenForTrackLines(): void {
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if ((message as { type?: unknown } | undefined)?.type !== 'track:lines') return;
    sendResponse({ ok: true, value: current?.trackLines() ?? null });
  });
}

/** The manager talks to whichever session is live in this frame. */
function listenForManager(): void {
  if (listening) return;
  listening = true;
  listenForTrackLines(); // W8 (DISC-01)
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const command = message as SessionCommand;
    if (typeof command?.type !== 'string' || !command.type.startsWith('session:')) return;
    if (!current) {
      sendResponse({ ok: false, error: t('session.noVideo') });
      return;
    }
    current.handle(command).then(
      (value) => sendResponse({ ok: true, value }),
      (error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  });
}

export class VideoSession {
  readonly overlay: SubtitleOverlay;
  private readonly sources = new Map<string, Source>();
  private readonly selected: Partial<Record<SubtitleRole, string>> = {};
  /** Roles the learner chose by hand: automatic picks no longer override them. */
  private readonly chosen = new Set<SubtitleRole>();
  private offsets = { offsetMs: 0, translationOffsetMs: 0, ratio: 1 };
  private memory: TitleMemory | undefined;
  private watching: WatchSettings = normalizeWatching(undefined);
  private titleMode: WatchMode | undefined;
  /** Tracks already aligned automatically, so it happens once per track. */
  private readonly aligned = new Set<string>();
  private readonly hider = new CaptionHider();
  private message = '';
  private announceTimer = 0;
  private alive = true;
  private nextId = 1;
  private readonly settings: Settings;

  constructor(private readonly options: SessionOptions) {
    current?.destroy();
    current = this;
    listenForManager();
    void ensureOverlayI18n();
    this.settings = options.settings;
    this.overlay = new SubtitleOverlay({
      video: options.video,
      mount: options.mount,
      lang: options.settings.targetLang,
      source: options.source,
      onTiming: (timing) => {
        this.offsets.offsetMs = timing.offsetMs;
        this.offsets.ratio = timing.ratio;
        void this.saveTiming();
        this.announce();
      },
      onOpenManager: options.onOpenManager ?? (() => void send({ type: 'openSubtitleManager' }).catch(() => {})),
      onPosition: (position) => void updateSite(location.hostname, (site) => ({ ...site, position })),
      onToggleMode: () => this.toggleMode(),
      watchStartedAt: this.startedAt,
    });
    this.overlay.setAppearance(options.settings.appearance);
    window.addEventListener('dragover', this.onDragOver, true);
    window.addEventListener('drop', this.onDrop, true);
    browser.storage.onChanged.addListener(this.onStorage);
    void this.loadTiming();
    void loadWatching().then((w) => this.applyWatching(w));
    void loadOverlayWords().then((s) => this.alive && this.overlay.setWordSettings(s));
    this.picture = new PictureSource(this, { video: options.video, lang: options.settings.targetLang, key: options.titleKey }); // W31
    this.announce();
  }

  private onStorage = (changes: Record<string, { newValue?: unknown }>, area: string): void => {
    if (area !== 'local' || !this.alive) return;
    if (changes.watching) this.applyWatching(normalizeWatching(changes.watching.newValue as Partial<WatchSettings>));
    if (changes.ai) this.overlay.refreshAi();
    if (changes[OVERLAY_WORDS_KEY]) this.overlay.setWordSettings(normalizeOverlayWords(changes[OVERLAY_WORDS_KEY].newValue as Partial<OverlayWordSettings>));
  };

  private applyWatching(w: WatchSettings): void {
    if (!this.alive) return;
    this.watching = w;
    this.hider.setSelector(siteMemory(w, location.hostname).hideSelector);
    // A mode chosen for this title wins over the default mode.
    this.overlay.setWatching(this.titleMode ? { ...w, mode: this.titleMode } : w);
  }

  /** The mode key: switch this title between watch and study mode, and remember it for the title. */
  private toggleMode(): void {
    const mode: WatchMode = (this.titleMode ?? this.watching.mode) === 'watch' ? 'study' : 'watch';
    this.titleMode = mode;
    this.applyWatching(this.watching);
    const pause = t(`session.pause.${{ ...MODE_DEFAULTS[mode], ...this.watching.overrides }.autoPause}`);
    this.overlay.flash(t(mode === 'watch' ? 'session.mode.watch' : 'session.mode.study', { pause }), 2500);
    void this.saveTiming();
  }

  destroy(): void {
    if (!this.alive) return;
    this.alive = false;
    if (current === this) current = undefined;
    clearTimeout(this.announceTimer);
    window.removeEventListener('dragover', this.onDragOver, true);
    window.removeEventListener('drop', this.onDrop, true);
    browser.storage.onChanged.removeListener(this.onStorage);
    this.hider.destroy();
    for (const source of this.sources.values()) source.stopLive?.(); // W31
    this.overlay.destroy();
    void send({ type: 'sessionUpdate', state: null }).catch(() => {});
  }

  get isAlive(): boolean {
    return this.alive;
  }

  setMessage(text: string): void {
    this.message = text;
    this.overlay.setMessage(text);
    this.announce();
  }

  /**
   * Add a track. Tracks with no declared language are loaded straight away when `peek`
   * is set, so their language can be guessed from the text.
   */
  addSource(info: Omit<SourceInfo, 'id'> & { id?: string }, load: () => Promise<ParsedSubtitles>, peek = false): string {
    const id = info.id ?? `s${this.nextId++}`;
    if (this.sources.has(id)) return id;
    const source: Source = { info: { ...info, id, lang: normalizeLanguage(info.lang) }, load };
    this.sources.set(id, source);
    this.announce();
    if (peek && !source.info.lang) {
      void this.fetch(source)
        .then(() => this.autoPick())
        .catch(() => {});
    } else {
      this.autoPick();
    }
    return id;
  }

  /**
   * Nothing on the page is in the target language: look online (only sources the learner
   * has already allowed and set up) and say what turned up. Nothing is downloaded: free
   * accounts get a handful of downloads a day.
   */
  async noSubtitlesFound(englishName: string): Promise<void> {
    await ensureOverlayI18n();
    // W31 (SUB-44): read the picture instead, when the learner set that up to start by itself.
    if ((await this.picture.offer('no-track', { quiet: true })) || !this.alive || this.state().subtitles) return;
    // The adapters name the language in English; say it in the interface language.
    const languageName = languageNameOf(this.settings.targetLang) || englishName;
    const managerKey = displayKey(this.watching.shortcuts.keys.openManager ?? SHORTCUT_INFO.openManager.key);
    const fallback = t('session.noneHere', { language: languageName, key: managerKey });
    const guess = this.options.guess?.();
    const found = guess?.title
      ? await send({ type: 'searchSubtitles', query: { ...guess, lang: this.settings.targetLang } }).catch(() => undefined)
      : undefined;
    if (!this.alive || this.state().subtitles) return;
    const n = found?.results.length ?? 0;
    const best = found?.results[0];
    if (!best) {
      this.setMessage(fallback);
      setTimeout(() => this.alive && !this.overlay.hasCues && this.setMessage(''), 10000);
      return;
    }
    // ACQ-16: one click loads the best match. The file is named before anything is
    // downloaded: some sources allow only a few downloads a day.
    this.setMessage('');
    const where = [guess!.season != null && t('session.season', { n: guess!.season }), guess!.episode != null && t('session.episode', { n: guess!.episode })].filter((x): x is string => Boolean(x));
    const found_ = { count: n, language: languageName, title: guess!.title! };
    this.overlay.notify(
      where.length ? t('session.foundWhere', { ...found_, where: joinList(where, 'unit') }) : t('session.found', found_),
      t('session.bestMatch', { name: best.name, key: managerKey }),
      {
        label: t('session.useIt'),
        run: () => {
          this.overlay.flash(t('session.downloading', { name: best.name }), 4000);
          void send({ type: 'downloadSubtitle', result: best, season: guess!.season, episode: guess!.episode })
            .then(async (parsed) => {
              if (!this.alive) return;
              await this.loadParsed(sameLanguage(best.lang, this.settings.targetLang) ? 'subtitles' : 'translation', best.name, 'online', parsed);
              this.overlay.flash(t('session.loaded', { name: best.name, count: parsed.cues.length }));
            })
            .catch((error: unknown) => this.overlay.flash(failure(t('session.downloadFailed'), error), 4000));
        },
      },
      20_000,
    );
  }

  /** Forget a track that turned out to be a copy of a better one (a player's list mirrored as text tracks). */
  removeSource(id: string): void {
    if (!this.sources.delete(id)) return;
    for (const role of ['subtitles', 'translation'] as const) {
      if (this.selected[role] !== id) continue;
      delete this.selected[role];
      if (role === 'subtitles') this.overlay.setCues([]);
      else this.overlay.setTranslation([]);
    }
    this.announce();
    this.autoPick();
  }

  /** Add a track that is already parsed and show it in `role`, as the learner's own choice. */
  async loadParsed(role: SubtitleRole, label: string, origin: SourceOrigin, parsed: ParsedSubtitles): Promise<void> {
    const id = `s${this.nextId++}`;
    this.sources.set(id, { info: { id, label, origin, lang: parsed.lang, lines: parsed.cues.length }, load: async () => parsed, parsed });
    this.chosen.add(role);
    await this.select(role, id);
  }

  async select(role: SubtitleRole, id: string | null): Promise<void> {
    this.stopLive(role, id); // W31
    if (!id) {
      delete this.selected[role];
      if (role === 'subtitles') this.hider.setOn(false);
      if (role === 'subtitles') this.overlay.setCues([]);
      else this.overlay.setTranslation([]);
      this.announce();
      return;
    }
    const source = this.sources.get(id);
    if (!source) throw new Error('unknown track');
    if (source.live) return this.startLive(role, source); // W31
    this.selected[role] = id;
    this.announce();
    if (role === 'subtitles') {
      await ensureOverlayI18n();
      if (this.selected[role] !== id) return;
      this.setMessage(t('session.loading'));
    }
    try {
      const parsed = await this.fetch(source);
      if (!this.alive || this.selected[role] !== id) return;
      if (!parsed.cues.length && !this.chosen.has(role)) {
        // An empty track chosen automatically (a player's list entry it has not loaded): try the next.
        source.info = { ...source.info, error: t('session.noLines') };
        delete this.selected[role];
        if (role === 'subtitles') this.setMessage('');
        this.autoPick();
        return;
      }
      if (role === 'subtitles') {
        this.overlay.setCues(parsed.cues);
        this.hider.setOn(parsed.cues.length > 0);
        this.setMessage(parsed.cues.length ? '' : t('session.empty'));
      } else {
        this.overlay.setTranslation(parsed.cues);
      }
      void this.alignIfNeeded(role, source);
      // Only what changes the timing is worth interrupting the video for.
      const note = parsed.notes?.find((n) => /fps|framerate/i.test(n));
      if (note) this.overlay.flash(t('overlay.note', { note }));
    } catch (error) {
      if (this.selected[role] === id) delete this.selected[role];
      if (role === 'subtitles') this.setMessage(failure(t('session.loadFailed'), error));
      throw error;
    } finally {
      this.announce();
    }
  }

  async handle(command: SessionCommand): Promise<SessionState> {
    switch (command.type) {
      case 'session:state':
        break;
      case 'session:select':
        this.chosen.add(command.role);
        await this.select(command.role, command.id);
        void this.saveTiming();
        break;
      case 'session:load':
        await this.loadParsed(command.role, command.label, command.origin, command.parsed);
        break;
      case 'session:offset':
        if (command.role === 'subtitles') this.offsets.offsetMs = command.ms;
        else this.offsets.translationOffsetMs = command.ms;
        this.overlay.setTiming({ offsetMs: this.offsets.offsetMs, ratio: this.offsets.ratio }, this.offsets.translationOffsetMs);
        if (command.role === 'subtitles') this.overlay.flash(t('overlay.timing', { offset: formatOffset(command.ms) }));
        await this.saveTiming();
        break;
      case 'session:nextVideo':
        if (!this.options.switchVideo) throw new Error(t('session.noOtherVideo'));
        // The adapter replaces this session; answer with the state as it was.
        setTimeout(() => this.options.switchVideo!(), 0);
        break;
      case 'session:hideSiteCaptions': {
        if (command.clear) {
          await updateSite(location.hostname, (site) => ({ ...site, hideSelector: undefined }));
          this.overlay.flash(t('session.captionsBack'));
          break;
        }
        // Answer the manager at once; the picking happens on the page.
        void pickElement(t('session.pickCaptions')).then(async (selector) => {
          if (!selector || !this.alive) return;
          await updateSite(location.hostname, (site) => ({ ...site, hideSelector: selector }));
          this.overlay.flash(t('session.captionsHidden'), 3500);
        });
        break;
      }
    }
    return this.state();
  }

  // W8 (DISC-01): when this session started, and the shown subtitle track's lines, for the toolbar
  // popup's comprehension estimate (see `listenForTrackLines` above).
  readonly startedAt = Date.now();

  trackLines(): TrackLines | undefined {
    const id = this.selected.subtitles;
    const source = id ? this.sources.get(id) : undefined;
    if (!id || !source?.parsed?.cues.length) return undefined;
    return { id, label: source.info.label, lang: source.info.lang ?? source.parsed.lang, lines: source.parsed.cues.map((c) => c.text), startedAt: this.startedAt };
  }

  state(): SessionState {
    return {
      title: this.options.title(),
      pageUrl: location.href,
      sources: [...this.sources.values()].map((s) => s.info),
      subtitles: this.selected.subtitles,
      translation: this.selected.translation,
      offsetMs: this.offsets.offsetMs,
      translationOffsetMs: this.offsets.translationOffsetMs,
      message: this.message || undefined,
      guess: this.options.guess?.(),
      hidesSiteCaptions: Boolean(siteMemory(this.watching, location.hostname).hideSelector),
      otherVideos: this.options.otherVideos?.() || undefined,
    };
  }

  // ---------------------------------------------------------------- W31 (SUB-44): read from the picture

  /** Subtitles read from the video's picture (lib/ocr/picture-source.ts), listed when the learner set that up. */
  private readonly picture: PictureSource;

  /**
   * A site found no subtitles of its own for this video (W30: Bilibili). Starts reading the picture
   * when the learner set that up, or says how to. False when the picture cannot be read here.
   */
  offerPictureReading(reason: 'no-track'): Promise<boolean> {
    return this.picture.offer(reason);
  }

  /** Adds a track that fills while the video plays; never picked automatically except as remembered. */
  addLiveSource(info: Omit<SourceInfo, 'id'> & { id?: string }, live: LiveTrack): string {
    const id = info.id ?? `s${this.nextId++}`;
    if (this.sources.has(id)) return id;
    this.sources.set(id, { info: { ...info, id, lang: normalizeLanguage(info.lang) }, load: async () => ({ cues: [], format: info.origin }), live });
    this.announce();
    this.autoPick();
    return id;
  }

  private stopLive(role: SubtitleRole, next: string | null): void {
    const id = this.selected[role];
    const source = id && id !== next ? this.sources.get(id) : undefined;
    if (!source?.stopLive) return;
    source.stopLive();
    source.stopLive = undefined;
  }

  private startLive(role: SubtitleRole, source: Source): void {
    const id = source.info.id;
    this.selected[role] = id;
    source.stopLive?.();
    const show = (cues: Cue[]) => {
      if (!this.alive || this.selected[role] !== id) return;
      source.parsed = { cues, format: source.info.origin };
      source.info = { ...source.info, lines: cues.length };
      if (role === 'subtitles') this.overlay.setCues(cues);
      else this.overlay.setTranslation(cues);
      this.announce();
    };
    const say = (text: string) => {
      if (!this.alive || this.selected[role] !== id) return;
      if (role === 'subtitles') this.setMessage(text);
      else if (text) this.overlay.flash(text, 4000);
    };
    if (role === 'subtitles') this.setMessage('');
    source.stopLive = source.live!.start(show, say);
    this.announce();
  }

  // ---------------------------------------------------------------- internals

  private fetch(source: Source): Promise<ParsedSubtitles> {
    if (source.parsed) return Promise.resolve(source.parsed);
    source.loading ??= source.load().then(
      (parsed) => {
        source.parsed = parsed;
        source.info = { ...source.info, lang: source.info.lang ?? parsed.lang, lines: parsed.cues.length, error: undefined };
        this.announce();
        return parsed;
      },
      (error: unknown) => {
        source.loading = undefined;
        source.info = { ...source.info, error: error instanceof Error ? error.message : String(error) };
        this.announce();
        throw error;
      },
    );
    return source.loading;
  }

  /** Pick the best matching track for each role the learner has not chosen by hand. */
  private autoPick(): void {
    const all = [...this.sources.values()].filter((s) => !s.info.error);
    // The track the learner chose for this title last time comes first, whatever its language.
    const remembered = (role: SubtitleRole) => all.find((s) => sameTrack(s.info, this.memory?.[role]));
    const best = (lang: string) => all.filter((s) => !s.live && sameLanguage(s.info.lang, lang)).sort((a, b) => ORIGIN_RANK[a.info.origin] - ORIGIN_RANK[b.info.origin])[0];
    const { targetLang, nativeLang, showTranslation } = this.settings;
    if (!this.chosen.has('subtitles') && !this.selected.subtitles) {
      const pick = remembered('subtitles') ?? best(targetLang);
      if (pick) void this.select('subtitles', pick.info.id).catch(() => {});
    }
    if (showTranslation && !sameLanguage(targetLang, nativeLang) && !this.chosen.has('translation') && !this.selected.translation) {
      const pick = remembered('translation') ?? best(nativeLang);
      if (pick && pick.info.id !== this.selected.subtitles) void this.select('translation', pick.info.id).catch(() => {});
    }
  }

  private announce(): void {
    if (!this.alive) return;
    clearTimeout(this.announceTimer);
    this.announceTimer = window.setTimeout(() => {
      if (!this.alive) return;
      const state = this.state();
      this.options.onState?.(state);
      void send({ type: 'sessionUpdate', state }).catch(() => {});
    }, 150);
  }

  private async loadTiming(): Promise<void> {
    const { timing } = (await browser.storage.local.get('timing')) as { timing?: Memory };
    const saved = timing?.[this.options.titleKey];
    if (!saved || !this.alive) return;
    this.memory = saved;
    this.offsets = { offsetMs: saved.offsetMs ?? 0, translationOffsetMs: saved.translationOffsetMs ?? 0, ratio: saved.ratio ?? 1 };
    this.overlay.setTiming({ offsetMs: this.offsets.offsetMs, ratio: this.offsets.ratio }, this.offsets.translationOffsetMs);
    if (saved.mode) {
      this.titleMode = saved.mode;
      this.applyWatching(this.watching);
    }
    // Tracks may have arrived before the memory did.
    if (saved.subtitles || saved.translation) this.reconsiderPicks();
    this.announce();
  }

  /** Switch an automatic pick to the remembered track, unless the learner already chose one. */
  private reconsiderPicks(): void {
    for (const role of ['subtitles', 'translation'] as const) {
      if (this.chosen.has(role)) continue;
      const want = [...this.sources.values()].find((s) => sameTrack(s.info, this.memory?.[role]));
      if (want && this.selected[role] !== want.info.id) void this.select(role, want.info.id).catch(() => {});
    }
  }

  private trackRef(role: SubtitleRole): TrackRef | undefined {
    const id = this.chosen.has(role) ? this.selected[role] : undefined;
    const info = id ? this.sources.get(id)?.info : undefined;
    // Files and downloads cannot be found again by themselves; only remember what can.
    return info && info.origin !== 'file' && info.origin !== 'online' ? { label: info.label, lang: info.lang, origin: info.origin } : this.memory?.[role];
  }

  private async saveTiming(): Promise<void> {
    const { timing = {} } = (await browser.storage.local.get('timing')) as { timing?: Memory };
    const entry: TitleMemory = {
      offsetMs: this.offsets.offsetMs,
      translationOffsetMs: this.offsets.translationOffsetMs,
      ...(this.offsets.ratio !== 1 && { ratio: this.offsets.ratio }),
      subtitles: this.trackRef('subtitles'),
      translation: this.trackRef('translation'),
      mode: this.titleMode,
    };
    this.memory = entry;
    const worth = entry.offsetMs || entry.translationOffsetMs || entry.ratio || entry.subtitles || entry.translation || entry.mode;
    if (worth) timing[this.options.titleKey] = JSON.parse(JSON.stringify(entry)) as TitleMemory;
    else delete timing[this.options.titleKey];
    await browser.storage.local.set({ timing });
  }

  // ---------------------------------------------------------------- automatic sync

  /**
   * ACQ-03/04: a file or download shown next to a track that belongs to the video (any
   * language) is lined up with it: offset, frame rate and different cuts. The fix is shown
   * with an Undo, and the learner's own timing keys still work on top.
   */
  private async alignIfNeeded(role: SubtitleRole, source: Source): Promise<void> {
    const { info } = source;
    if (TIMED_TO_VIDEO.has(info.origin) || this.aligned.has(info.id) || !source.parsed?.cues.length) return;
    this.aligned.add(info.id);
    const reference = await this.referenceFor(info.id);
    if (!reference || !this.alive || this.selected[role] !== info.id) return;
    let result: { alignment: { segments: { fromMs: number; offsetMs: number }[]; ratio: number; confidence: number }; cues: Cue[] };
    try {
      result = await send({ type: 'alignSubtitles', cues: source.parsed.cues, reference: reference.cues });
    } catch {
      return;
    }
    const { alignment } = result;
    const moves = alignment.segments.length > 1 || Math.abs(alignment.ratio - 1) > 0.0005 || Math.abs(alignment.segments[0]?.offsetMs ?? 0) >= ALIGN_MIN_SHIFT_MS;
    if (!this.alive || this.selected[role] !== info.id || alignment.confidence < ALIGN_CONFIDENCE || !moves) return;
    const original = source.parsed;
    const before = { ...this.offsets };
    const apply = (cues: Cue[]) => (role === 'subtitles' ? this.overlay.setCues(cues) : this.overlay.setTranslation(cues));
    source.parsed = { ...original, cues: result.cues };
    apply(result.cues);
    // The file's own times are fixed now; an offset kept from before would move it twice.
    if (role === 'subtitles') this.offsets = { ...this.offsets, offsetMs: 0, ratio: 1 };
    else this.offsets = { ...this.offsets, translationOffsetMs: 0 };
    this.overlay.setTiming({ offsetMs: this.offsets.offsetMs, ratio: this.offsets.ratio }, this.offsets.translationOffsetMs);
    this.announce();
    const how = describeAlignment(alignment.segments, alignment.ratio);
    this.overlay.notify(t(role === 'subtitles' ? 'session.align.subtitles' : 'session.align.translation', { how }), t('session.align.with', { track: reference.label }), {
      label: t('overlay.undo'),
      run: () => {
        source.parsed = original;
        this.offsets = before;
        if (this.selected[role] === info.id) apply(original.cues);
        this.overlay.setTiming({ offsetMs: before.offsetMs, ratio: before.ratio }, before.translationOffsetMs);
        this.overlay.flash(t(role === 'subtitles' ? 'session.align.undoneSubtitles' : 'session.align.undoneTranslation'));
        this.announce();
      },
    });
  }

  /** The best track timed to the video to align against, loaded: the target language first. */
  private async referenceFor(exceptId: string): Promise<{ cues: Cue[]; label: string } | undefined> {
    const candidates = [...this.sources.values()]
      .filter((s) => s.info.id !== exceptId && TIMED_TO_VIDEO.has(s.info.origin) && !s.info.error)
      .sort((a, b) => Number(!sameLanguage(a.info.lang, this.settings.targetLang)) - Number(!sameLanguage(b.info.lang, this.settings.targetLang)) || ORIGIN_RANK[a.info.origin] - ORIGIN_RANK[b.info.origin]);
    for (const candidate of candidates) {
      try {
        const parsed = await this.fetch(candidate);
        if (parsed.cues.length >= 10) return { cues: parsed.cues, label: candidate.info.label };
      } catch {
        // try the next one
      }
    }
    return undefined;
  }

  // ---------------------------------------------------------------- dropping a file

  private droppedFile(event: DragEvent): boolean {
    if (!event.dataTransfer?.types.includes('Files')) return false;
    const r = this.options.video.getBoundingClientRect();
    return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
  }

  private onDragOver = (event: DragEvent): void => {
    if (!this.droppedFile(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };

  private onDrop = (event: DragEvent): void => {
    if (!this.droppedFile(event)) return;
    const file = [...(event.dataTransfer?.files ?? [])].find((f) => SUBTITLE_FILE.test(f.name)) ?? event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    void this.loadFile(file);
  };

  private async loadFile(file: File): Promise<void> {
    try {
      const parsed = await send({ type: 'readSubtitleFile', base64: await toBase64(file), name: file.name });
      // A file in the learner's own language, dropped while subtitles are showing, is the translation.
      const { targetLang, nativeLang } = this.settings;
      const role: SubtitleRole = this.selected.subtitles && sameLanguage(parsed.lang, nativeLang) && !sameLanguage(targetLang, nativeLang) ? 'translation' : 'subtitles';
      await this.loadParsed(role, file.name, 'file', parsed);
      this.overlay.flash(t(role === 'subtitles' ? 'session.loadedSubtitles' : 'session.loadedTranslation', { name: file.name, count: parsed.cues.length }));
    } catch (error) {
      this.overlay.flash(failure(t('session.fileFailed', { name: file.name }), error), 4000);
    }
  }
}

/**
 * Files travel to the background as base64: Chromium's messages are JSON. Read with a
 * FileReader made here: in Firefox a dropped file belongs to the page, and its own
 * `arrayBuffer()` hands back bytes the extension is not allowed to touch.
 */
export function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1));
    reader.onerror = () => reject(reader.error ?? new Error(t('session.fileUnreadable')));
    reader.readAsDataURL(blob);
  });
}
