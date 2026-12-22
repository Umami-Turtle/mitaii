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
// W34 (ACQ-13, ACQ-21, ACQ-29, SUB-68, SUB-72, SUB-76)
import type { BilingualSplit } from '@mitaii/engine';
import { guessLanguage } from './language-guess.ts';
import { callModule } from './modules/types.ts';
import type { Appearance } from './overlay-appearance.ts';
import { CLEANUP_KEY, cleansAnything, DEFAULT_CLEANUP, loadCleanup, normalises, normalizeCleanup, type CleanupSettings } from './sources/cleanup-settings.ts'; // W53: normalises
import { noteSource } from './overlay/source-lines.ts'; // W53 (SUB-72)
import { chooseTrack, kindOf, type ChoiceReason } from './sources/track-choice.ts';
import { keeper, sameAddress, sameLines } from './sources/track-merge.ts';
import type { SubtitleQuery, SubtitleResult } from './sources/types.ts';
import { titleIds, type TitleIds } from './subtitle-memory/keys.ts';
import { loadSiteLook, lookHost, SITE_LOOK_KEY, withSiteLook, type SiteLooks } from './subtitle-memory/site-look.ts';
import type { RememberedFile } from './subtitle-memory/store.ts';
import { ready } from './watch/ready.ts'; // W63 (DISC-03)
import { soundOnly } from './overlay/lines.ts'; // W63
import { SyncWatch, type SyncMove } from './watch/sync.ts'; // W63 (ACQ-23)
import { packSpeech } from './capture/speech.ts'; // W63 (ACQ-23)
import { soundNote, type AudioTrack } from './watch/dubbed.ts'; // W63 (ACQ-14)
import { noteTitle } from './watch/site-health.ts'; // W63 (PLAT-12)
import { onceFor } from './overlay/toolbox.ts'; // W63
import { loadPageProfile } from './adapters/profiles/use.ts'; // W71 (PLAT-11, SUB-65)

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
  // W34
  /** SUB-76: this is a copy of that track (found by another route); only that one is listed. */
  copyOf?: string;
  /** ACQ-29: checked for two languages already. */
  splitChecked?: boolean;
  /** ACQ-21: the online result a downloaded file came from, and its search. */
  from?: { result?: SubtitleResult; query?: Pick<SubtitleQuery, 'title' | 'year' | 'season'> };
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

/** W63: two files whose lines are no further apart than this belong together. */
const CUT_LIKE_MS = 1500;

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

/** W34 (SUB-72): text the cleanup options could change; tracks without any skip the round trip. */
const MAY_CLEAN = /[[(（［【〔♪♫♬♩:：]/;

/** W34 (ACQ-29): scripts a bilingual file mixes; two of them in the first lines are worth a closer look. */
const SCRIPTS = [/[A-Za-z]{2}/, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, /\p{Script=Hangul}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u, /\p{Script=Arabic}/u, /\p{Script=Hebrew}/u, /\p{Script=Thai}/u];

function mixedScripts(cues: Cue[]): boolean {
  const sample = cues.slice(0, 300).map((c) => c.text).join('\n');
  return SCRIPTS.filter((re) => re.test(sample)).length >= 2;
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
        this.stopSync(); // W63 (ACQ-23): the learner's own timing stands
        void this.saveTiming();
        this.announce();
      },
      onOpenManager: options.onOpenManager ?? (() => void send({ type: 'openSubtitleManager' }).catch(() => {})),
      onPosition: (position) => void updateSite(location.hostname, (site) => ({ ...site, position })),
      onToggleMode: () => this.toggleMode(),
      watchStartedAt: this.startedAt,
      fixesKey: options.titleKey, // W53 (SUB-70)
      otherSound: () => this.otherSound(), // W71 (ACQ-31)
      ready: options.source && { open: () => this.getReady(), series: () => { const ids = this.ids(); return ids.series && ids.episode != null ? ids.titleId : undefined; } }, // W63 (DISC-03)
    });
    this.overlay.setAppearance(options.settings.appearance);
    this.startW34(); // W34
    this.startHealth(); // W63 (PLAT-12)
    void loadPageProfile().then((p) => this.alive && this.hider.setKnown(p.names('captions'))); // W71 (SUB-65)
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
    this.onW34Storage(changes); // W34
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
    this.stopSync(); // W63
    clearInterval(this.audioTimer);
    clearInterval(this.healthTimer);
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
    const source: Source = { info: { ...info, id, lang: normalizeLanguage(info.lang), kind: info.kind ?? kindOf(info) }, load };
    this.sources.set(id, source);
    this.mergeByAddress(source); // W34 (SUB-76)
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
      ? await send({ type: 'searchSubtitles', query: { ...guess, lang: this.settings.targetLang, rank: { durationMs: this.w34State().durationMs } } }).catch(() => undefined) // W34 (ACQ-20)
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
              await this.loadParsed(sameLanguage(best.lang, this.settings.targetLang) ? 'subtitles' : 'translation', best.name, 'online', parsed, { result: best, query: { title: guess!.title!, year: guess!.year, season: guess!.season } }); // W34: remembered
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
    if (this.promoteCopy(id)) return; // W34 (SUB-76)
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
  async loadParsed(role: SubtitleRole, label: string, origin: SourceOrigin, parsed: ParsedSubtitles, from?: Source['from']): Promise<void> {
    const id = `s${this.nextId++}`;
    const source: Source = { info: { id, label, origin, lang: parsed.lang, lines: parsed.cues.length, kind: 'subtitles' }, load: async () => parsed, parsed, from };
    this.sources.set(id, source);
    this.chosen.add(role);
    delete this.choice[role]; // W34: the learner's own choice
    await this.select(role, id);
    void this.loaded(source); // W34 (ACQ-29, SUB-76)
    if (origin === 'file' || origin === 'online') void this.rememberFile(role, source); // W34 (ACQ-21)
  }

  async select(role: SubtitleRole, id: string | null): Promise<void> {
    if (id) id = this.sources.get(id)?.copyOf ?? id; // W34 (SUB-76): a copy stands for its track
    this.stopLive(role, id); // W31
    if (role === 'subtitles' && id !== this.selected.subtitles) this.stopSync(); // W63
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
      const shown = await this.cleanView(role, parsed.cues); // W34 (SUB-72)
      if (!this.alive || this.selected[role] !== id) return;
      if (role === 'subtitles') {
        this.overlay.setTrack(source.info); // W53 (ACQ-08)
        this.overlay.setCues(shown);
        this.hider.setOn(parsed.cues.length > 0);
        this.setMessage(parsed.cues.length ? '' : t('session.empty'));
      } else {
        this.overlay.setTranslation(shown);
      }
      void this.alignIfNeeded(role, source);
      if (role === 'subtitles') this.checkSound(); // W63 (ACQ-14)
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
        delete this.choice[command.role]; // W34
        await this.select(command.role, command.id);
        void this.saveTiming();
        void this.chosenByHand(command.role, command.id); // W34 (ACQ-21)
        break;
      case 'session:load':
        await this.loadParsed(command.role, command.label, command.origin, command.parsed, command.result && { result: command.result, query: command.query });
        break;
      case 'session:offset':
        if (command.role === 'subtitles') this.stopSync(); // W63 (ACQ-23)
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
      case 'session:export': {
        // W53 (SUB-71)
        const file = this.overlay.exportTrack(command.format);
        if (!file) throw new Error(t('subTools.export.none'));
        return { ...this.state(), exported: file };
      }
      case 'session:fixes': // W53 (SUB-70)
        this.overlay.fixesCommand(command.action);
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
    return { id, label: source.info.label, lang: source.info.lang ?? source.parsed.lang, lines: source.parsed.cues.filter((c) => c.role !== 'sign').map((c) => c.text), startedAt: this.startedAt };
  }

  state(): SessionState {
    return {
      title: this.options.title(),
      pageUrl: location.href,
      sources: [...this.sources.values()].filter((s) => !s.copyOf).map((s) => s.info), // W34 (SUB-76): copies are one entry
      subtitles: this.selected.subtitles,
      translation: this.selected.translation,
      offsetMs: this.offsets.offsetMs,
      translationOffsetMs: this.offsets.translationOffsetMs,
      message: this.message || undefined,
      guess: this.options.guess?.(),
      hidesSiteCaptions: Boolean(siteMemory(this.watching, location.hostname).hideSelector),
      otherVideos: this.options.otherVideos?.() || undefined,
      ...this.w34State(), // W34
      fixes: this.overlay.fixes, // W53 (SUB-70)
      ...(this.sync?.running && { listening: this.sync.progress }), // W63 (ACQ-23)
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
      if (role === 'subtitles') this.overlay.setTrack(source.info); // W53 (ACQ-08)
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

  // ---------------------------------------------------------------- W63

  /** DISC-03: the lines go to the library's priming page, on the video's clock, so cards made there find their moment. */
  private getReady(): Promise<unknown> {
    const { offsetMs, ratio } = this.offsets;
    const lines = this.overlay.currentCues.filter((c) => !soundOnly(c.text)).map((c) => ({ text: c.text.replace(/\n/g, ' '), startMs: c.startMs * ratio + offsetMs, endMs: c.endMs * ratio + offsetMs }));
    return ready.open({ lang: this.settings.targetLang, title: this.options.title(), lines, source: this.options.source?.() });
  }

  // ---------------------------------------------------------------- W34: subtitles that just work

  /** ACQ-13: why each line shows its track; absent when the learner chose it. */
  private readonly choice: Partial<Record<SubtitleRole, ChoiceReason>> = {};
  /** SUB-72: what each line leaves out, and the cleaned views made so far. */
  private cleanup: CleanupSettings = DEFAULT_CLEANUP;
  private readonly cleaned = new WeakMap<Cue[], Map<string, Promise<Cue[]>>>();
  /** SUB-68: the look for every site, and this site's own. */
  private globalAppearance: Partial<Appearance> | undefined;
  private siteLook: Partial<Appearance> | undefined;
  /** ACQ-21: the episode remembered files were last looked up for. */
  private recalledFor = '';

  private startW34(): void {
    this.globalAppearance = this.options.settings.appearance;
    void loadCleanup().then((c) => {
      if (!this.alive) return;
      this.cleanup = c;
      this.reshow();
    });
    void loadSiteLook(location.hostname).then((look) => {
      if (!this.alive || !look) return;
      this.siteLook = look;
      this.applyLook();
    });
    void this.recallFiles();
    // Some sites name the episode only after a while (Netflix's title data): look again then.
    setTimeout(() => this.alive && void this.recallFiles(), 5000);
  }

  private onW34Storage(changes: Record<string, { newValue?: unknown }>): void {
    if (changes[CLEANUP_KEY]) {
      this.cleanup = normalizeCleanup(changes[CLEANUP_KEY].newValue);
      this.reshow();
    }
    if (changes[SITE_LOOK_KEY]) {
      this.siteLook = (changes[SITE_LOOK_KEY].newValue as SiteLooks | undefined)?.[lookHost(location.hostname)];
      this.applyLook();
    }
  }

  /** SUB-68: the look for every site changed; this site's own look still wins where it has one. */
  applyAppearance(appearance: Appearance): void {
    this.globalAppearance = appearance;
    this.applyLook();
  }

  private applyLook(): void {
    if (this.alive) this.overlay.setAppearance(withSiteLook(this.globalAppearance, this.siteLook));
  }

  /** What this video is remembered under. */
  private ids(): TitleIds {
    let guess;
    try {
      guess = this.options.guess?.();
    } catch {
      guess = undefined;
    }
    return titleIds(this.options.titleKey, location.hostname, guess);
  }

  private w34State(): Partial<SessionState> {
    const duration = this.options.video.duration;
    return {
      choice: { ...this.choice },
      memory: this.ids(),
      durationMs: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) : undefined,
      host: location.hostname,
    };
  }

  /** SUB-72: the lines as this line shows them (the track's own lines are never changed). */
  private cleanView(role: SubtitleRole, cues: Cue[]): Promise<Cue[]> {
    const options = this.cleanup[role];
    // W53 (SUB-73): tidying (joining, splitting, CJK spaces) may change any track, not only one with notes.
    if (!cleansAnything(options) || (!normalises(options) && !cues.some((c) => MAY_CLEAN.test(c.text)))) return Promise.resolve(cues);
    const key = JSON.stringify(options);
    let views = this.cleaned.get(cues);
    if (!views) this.cleaned.set(cues, (views = new Map()));
    let view = views.get(key);
    if (!view) {
      view = callModule<Cue[]>({ type: 'subs:cleanup', cues, options })
        .then((shown) => (noteSource(shown, cues), shown)) // W53 (SUB-72): the transcript's notes
        .catch(() => cues);
      views.set(key, view);
    }
    return view;
  }

  /** The cleanup options changed: show both lines again through them. */
  private reshow(): void {
    for (const role of ['subtitles', 'translation'] as const) {
      const id = this.selected[role];
      const source = id ? this.sources.get(id) : undefined;
      if (!source?.parsed || source.live) continue;
      void this.cleanView(role, source.parsed.cues).then((shown) => {
        if (!this.alive || this.selected[role] !== id) return;
        if (role === 'subtitles') this.overlay.setCues(shown);
        else this.overlay.setTranslation(shown);
      });
    }
  }

  // SUB-76: copies of one track

  private mergeByAddress(source: Source): void {
    if (!source.info.url) return;
    const twin = [...this.sources.values()].find((s) => s !== source && !s.copyOf && sameAddress(s.info.url, source.info.url));
    if (twin) this.mergeCopies(twin, source);
  }

  /** Lists two copies as one entry: the better route keeps it, the other is remembered under it. Returns the one kept. */
  private mergeCopies(a: Source, b: Source): Source {
    const keep = keeper(a.info, b.info) === a.info ? a : b;
    const copy = keep === a ? b : a;
    copy.copyOf = keep.info.id;
    for (const s of this.sources.values()) if (s.copyOf === copy.info.id) s.copyOf = keep.info.id;
    const copies = [...new Set([...(keep.info.copies ?? []), copy.info.origin, ...(copy.info.copies ?? [])])].filter((o) => o !== keep.info.origin);
    keep.info = { ...keep.info, copies, url: keep.info.url ?? copy.info.url, lang: keep.info.lang ?? copy.info.lang, lines: keep.info.lines ?? copy.info.lines };
    if (!keep.parsed && copy.parsed && !keep.live) keep.parsed = copy.parsed;
    for (const role of ['subtitles', 'translation'] as const) if (this.selected[role] === copy.info.id) this.selected[role] = keep.info.id;
    this.announce();
    return keep;
  }

  /** A listed track is going: one of its copies takes its place. True when one did. */
  private promoteCopy(id: string): boolean {
    const gone = this.sources.get(id);
    const heir = [...this.sources.values()].find((s) => s.copyOf === id);
    if (!gone || !heir) return false;
    heir.copyOf = undefined;
    for (const s of this.sources.values()) if (s.copyOf === id) s.copyOf = heir.info.id;
    heir.info = { ...heir.info, copies: (gone.info.copies ?? []).filter((o) => o !== heir.info.origin) };
    if (!heir.parsed && gone.parsed) heir.parsed = gone.parsed;
    this.sources.delete(id);
    for (const role of ['subtitles', 'translation'] as const) if (this.selected[role] === id) this.selected[role] = heir.info.id;
    this.announce();
    return true;
  }

  /** A track's lines arrived: merge it with a copy found by another route, and split it if it holds two languages. */
  private async loaded(source: Source): Promise<void> {
    if (!this.alive || source.live || source.copyOf || source.info.partOf || !source.parsed?.cues.length) return;
    let kept = source;
    for (const other of this.sources.values()) {
      if (other === source || other.copyOf || other.live || other.info.partOf || !other.parsed?.cues.length) continue;
      if (sameLines({ lang: other.info.lang, cues: other.parsed.cues }, { lang: source.info.lang, cues: source.parsed.cues })) {
        kept = this.mergeCopies(other, source);
        break;
      }
    }
    if (kept === source) await this.splitIfBilingual(source);
  }

  // ACQ-29: bilingual files

  private async splitIfBilingual(source: Source): Promise<void> {
    if (source.splitChecked || source.info.bilingual || !source.parsed) return;
    source.splitChecked = true;
    const cues = source.parsed.cues;
    if (cues.length < 4 || !mixedScripts(cues)) return;
    const split = await callModule<BilingualSplit | null>({ type: 'subs:split', cues }).catch(() => null);
    if (!split || !this.alive || !this.sources.has(source.info.id)) return;
    await ensureOverlayI18n();
    source.info = { ...source.info, bilingual: true };
    const parts = split.parts.map((part, i) => {
      const lang = part.lang ?? guessLanguage(part.cues.slice(0, 200).map((c) => c.text).join('\n'));
      const id = `${source.info.id}~${i + 1}`;
      const parsed: ParsedSubtitles = { cues: part.cues, format: source.parsed!.format, lang };
      const label = t('subs.part', { label: source.info.label, language: (lang && languageNameOf(lang)) || t('subs.otherLanguage') });
      this.sources.set(id, { info: { id, label, lang, origin: source.info.origin, lines: part.cues.length, kind: source.info.kind, partOf: source.info.id }, load: async () => parsed, parsed, splitChecked: true });
      return { id, lang };
    });
    this.announce();
    const { targetLang, nativeLang, showTranslation } = this.settings;
    const target = parts.find((p) => sameLanguage(p.lang, targetLang));
    const other = parts.find((p) => p !== target);
    const shownAs = (['subtitles', 'translation'] as const).find((r) => this.selected[r] === source.info.id);
    if (!shownAs || !target) return this.autoPick();
    // Shown whole until now: the target language becomes the subtitles, the other the translation.
    if (shownAs === 'subtitles' || !this.selected.subtitles || !this.chosen.has('subtitles')) {
      if (this.chosen.has('subtitles')) delete this.choice.subtitles;
      else this.choice.subtitles = { why: 'split' };
      await this.select('subtitles', target.id).catch(() => {});
    }
    const translationFree = !this.selected.translation || this.selected.translation === source.info.id || (!this.chosen.has('translation') && sameLanguage(other?.lang, nativeLang));
    if (other && showTranslation && !sameLanguage(targetLang, nativeLang) && translationFree) {
      if (this.chosen.has('translation')) delete this.choice.translation;
      else this.choice.translation = { why: 'split' };
      await this.select('translation', other.id).catch(() => {});
    }
    const name = (lang?: string) => (lang && languageNameOf(lang)) || t('subs.otherLanguage');
    this.overlay.flash(t('subs.split.done', { first: name(target.lang), second: name(other?.lang) }), 4000);
  }

  // ACQ-21: files remembered per title and episode

  private async recallFiles(): Promise<void> {
    const ids = this.ids();
    if (ids.episodeId === this.recalledFor) return;
    this.recalledFor = ids.episodeId;
    let files: RememberedFile[];
    try {
      ({ files } = await callModule<{ files: RememberedFile[] }>({ type: 'subs:recall', ids }));
    } catch {
      return;
    }
    if (files.length) await ensureOverlayI18n();
    for (const file of files) {
      const id = `mem:${file.role}`;
      if (!this.alive || this.chosen.has(file.role) || this.sources.has(id) || !file.cues.length) continue;
      const parsed: ParsedSubtitles = { cues: file.cues, format: file.format ?? file.origin, lang: file.lang };
      const source: Source = {
        info: { id, label: file.label, origin: file.origin, lang: normalizeLanguage(file.lang), lines: file.cues.length, kind: 'subtitles', remembered: file.prefetched ? 'prefetched' : 'chosen' },
        load: async () => parsed,
        parsed,
        from: file.result && { result: file.result },
      };
      this.sources.set(id, source);
      // What the learner chose for this title is their choice again.
      this.chosen.add(file.role);
      this.choice[file.role] = { why: 'remembered' };
      try {
        await this.select(file.role, id);
      } catch {
        continue;
      }
      void this.loaded(source);
      void callModule({ type: 'subs:used', ids, role: file.role }).catch(() => {});
      if (file.role === 'subtitles') this.overlay.flash(t(file.prefetched ? 'subs.memory.prefetched' : 'subs.memory.loaded', { name: file.label }), 3500);
    }
  }

  /** Keeps a file or download the learner chose, for this episode (and its source for the next). */
  private async rememberFile(role: SubtitleRole, source: Source): Promise<void> {
    const parsed = source.parsed;
    if (!parsed?.cues.length) return;
    let guess;
    try {
      guess = this.options.guess?.();
    } catch {
      guess = undefined;
    }
    const query = source.from?.query ?? (guess?.title ? { title: guess.title, year: guess.year, season: guess.season } : undefined);
    await callModule({ type: 'subs:remember', ids: this.ids(), role, label: source.info.label, origin: source.info.origin, lang: source.info.lang ?? parsed.lang, cues: parsed.cues, format: parsed.format, result: source.from?.result, query }).catch(() => {});
    // The file is this title's choice now, not a track remembered from before.
    if (this.memory?.[role]) {
      this.memory[role] = undefined;
      void this.saveTiming();
    }
  }

  /** The learner chose a track by hand: a file is remembered for this episode; anything else replaces what was. */
  private async chosenByHand(role: SubtitleRole, id: string | null): Promise<void> {
    const source = id ? this.sources.get(this.sources.get(id)?.copyOf ?? id) : undefined;
    if (source?.info.partOf) return;
    if (source && (source.info.origin === 'file' || source.info.origin === 'online')) return this.rememberFile(role, source);
    await callModule({ type: 'subs:forgetRole', episodeId: this.ids().episodeId, role }).catch(() => {});
  }

  // ---------------------------------------------------------------- internals

  private fetch(source: Source): Promise<ParsedSubtitles> {
    if (source.parsed) return Promise.resolve(source.parsed);
    source.loading ??= source.load().then(
      (parsed) => {
        source.parsed = parsed;
        source.info = { ...source.info, lang: source.info.lang ?? parsed.lang, lines: parsed.cues.length, error: undefined };
        this.announce();
        void this.loaded(source); // W34 (ACQ-29, SUB-76)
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

  /** Pick the best matching track for each role the learner has not chosen by hand (W34, ACQ-13: `chooseTrack`). */
  private autoPick(): void {
    const all = [...this.sources.values()].filter((s) => !s.info.error && !s.copyOf);
    // The track the learner chose for this title last time comes first, whatever its language.
    const remembered = (role: SubtitleRole) => all.find((s) => sameTrack(s.info, this.memory?.[role]))?.info.id;
    // A bilingual track's parts stand in for it.
    const candidates = all.filter((s) => !s.info.bilingual).map((s) => ({ ...s.info, live: Boolean(s.live) }));
    const { targetLang, nativeLang, showTranslation } = this.settings;
    // Tracks are listed one by one: a better one that turns up later replaces an automatic pick.
    const open = (role: SubtitleRole) => !this.chosen.has(role) && (!this.selected[role] || (this.choice[role] !== undefined && this.choice[role]!.why !== 'remembered'));
    const pickFor = (role: SubtitleRole, pick: ReturnType<typeof chooseTrack>) => {
      if (!pick) return;
      this.choice[role] = pick.reason;
      if (pick.id !== this.selected[role]) void this.select(role, pick.id).catch(() => {});
      else this.announce();
    };
    if (open('subtitles')) pickFor('subtitles', chooseTrack({ candidates, lang: targetLang, rememberedId: remembered('subtitles') }));
    if (showTranslation && !sameLanguage(targetLang, nativeLang) && open('translation')) {
      pickFor('translation', chooseTrack({ candidates, lang: nativeLang, rememberedId: remembered('translation'), exclude: this.selected.subtitles ? [this.selected.subtitles] : [] }));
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
      if (want && this.selected[role] !== want.info.id) {
        this.choice[role] = { why: 'remembered' }; // W34
        void this.select(role, want.info.id).catch(() => {});
      }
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
    if (TIMED_TO_VIDEO.has(info.origin) || !source.parsed?.cues.length) return;
    if (this.aligned.has(info.id)) return this.startSync(role, source); // W63 (ACQ-23): chosen again
    this.aligned.add(info.id);
    const reference = await this.referenceFor(info.id);
    if (!reference) return this.startSync(role, source); // W63 (ACQ-23): nothing to compare with but the sound
    if (!this.alive || this.selected[role] !== info.id) return;
    let result: { alignment: { segments: { fromMs: number; offsetMs: number }[]; ratio: number; confidence: number }; cues: Cue[] };
    try {
      result = await send({ type: 'alignSubtitles', cues: source.parsed.cues, reference: reference.cues });
    } catch {
      return;
    }
    const { alignment } = result;
    const moves = alignment.segments.length > 1 || Math.abs(alignment.ratio - 1) > 0.0005 || Math.abs(alignment.segments[0]?.offsetMs ?? 0) >= ALIGN_MIN_SHIFT_MS;
    if (alignment.confidence < ALIGN_CONFIDENCE) return this.startSync(role, source); // W63 (ACQ-23)
    this.checked.add(info.id); // W63: it fits a track of the site's
    if (!this.alive || this.selected[role] !== info.id || !moves) return;
    const original = source.parsed;
    const before = { ...this.offsets };
    // W34 (SUB-72): shown through the cleanup options, like any other track.
    const apply = (cues: Cue[]) =>
      void this.cleanView(role, cues).then((shown) => {
        if (!this.alive || this.selected[role] !== info.id) return;
        if (role === 'subtitles') this.overlay.setCues(shown);
        else this.overlay.setTranslation(shown);
      });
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

  // ---------------------------------------------------------------- W63 (ACQ-14): the words that are said

  private audio: readonly AudioTrack[] = [];
  private audioTimer: ReturnType<typeof setInterval> | undefined;

  /** The site can list its sound tracks: looked at now and then, as the learner may change the sound. */
  watchSound(read: () => Promise<AudioTrack[] | undefined>): void {
    let empty = 0;
    const look = async () => {
      if (this.options.video.paused && this.audio.length) return;
      const audio = (await read().catch(() => undefined)) ?? [];
      if (!this.alive) return;
      // A video with one sound track, or a player that never lists any.
      if (audio.length < 2 && ++empty >= 6) return clearInterval(this.audioTimer);
      const key = (list: readonly AudioTrack[]) => JSON.stringify(list.map((a) => [a.name, a.lang, a.on]));
      if (key(audio) === key(this.audio)) return;
      this.audio = audio;
      this.checkSound();
    };
    clearInterval(this.audioTimer);
    this.audioTimer = setInterval(() => void look(), 5000);
    void look();
  }

  /** W71 (ACQ-31): the language of the sound playing, by name, when the site says it is not the one being learned. */
  private otherSound(): string | undefined {
    const playing = this.audio.find((a) => a.on);
    return playing?.lang && !sameLanguage(playing.lang, this.settings.targetLang) ? languageNameOf(playing.lang) || playing.lang : undefined;
  }

  private checkSound(): void {
    const infos = [...this.sources.values()].filter((s) => !s.copyOf).map((s) => s.info);
    const note = soundNote(this.audio, infos.find((i) => i.id === this.selected.subtitles), infos, this.settings.targetLang);
    if (!note) return;
    // Once per title (a series, or a film), whichever episode.
    void onceFor(`sound-${note.kind}:${this.ids().titleId}`).then((first) => {
      if (!first || !this.alive) return;
      const language = languageNameOf(this.settings.targetLang) || this.settings.targetLang;
      if (note.kind === 'otherSound') {
        this.overlay.notify(t('watchMore.sound.other', { playing: languageNameOf(note.playing) || (note.playing ?? ''), language }), t('watchMore.sound.otherHint', { language }), undefined, 10_000);
        return;
      }
      const { better } = note;
      this.overlay.notify(t('watchMore.sound.dubbed'), t(better ? 'watchMore.sound.dubbedBetter' : 'watchMore.sound.dubbedHint'), better && {
        label: t('watchMore.sound.use'),
        run: () => {
          this.chosen.add('subtitles');
          delete this.choice.subtitles;
          void this.select('subtitles', better.id).then(() => this.saveTiming(), () => {});
        },
      }, 10_000);
    });
  }

  // ---------------------------------------------------------------- W63 (PLAT-12): a site that stopped giving subtitles

  private healthTimer: ReturnType<typeof setInterval> | undefined;

  /** Whether the site gave subtitles for this title is noted once: when they come, or after 20 s of watching without. */
  private startHealth(): void {
    const { video, titleKey } = this.options;
    if (!this.options.source || location.protocol.endsWith('extension:')) return; // the player page's own files
    let watched = 0;
    this.healthTimer = setInterval(() => {
      const own = [...this.sources.values()].filter((s) => TIMED_TO_VIDEO.has(s.info.origin));
      const came = own.some((s) => (s.info.lines ?? 0) > 0);
      if (!came && !video.paused) watched++;
      if (!came && watched < 20) return;
      // Tracks that are listed but not opened (another language) say nothing against the site.
      const silent = own.length === 0 || own.every((s) => s.info.error);
      // Most YouTube videos without captions simply have none: only listed ones that do not load count.
      const counts = came || (silent && (own.length > 0 || !titleKey.startsWith('youtube:')));
      if (!counts && watched < 60) return;
      clearInterval(this.healthTimer);
      if (!counts) return;
      const host = location.hostname.replace(/^www\./, '');
      void noteTitle(host, titleKey, came).then(
        async (tell) => {
          if (!tell || !this.alive || this.overlay.hasCues) return;
          await ensureOverlayI18n();
          this.overlay.notify(t('watchMore.site.stopped', { site: host }), t('watchMore.site.stoppedHint', { key: this.managerKey }), undefined, 20_000);
        },
        () => {},
      );
    }, 1000);
  }

  // ---------------------------------------------------------------- W63 (ACQ-23): in time with what is said

  /** Files compared well with a track of the site's own: no need to listen. */
  private readonly checked = new Set<string>();
  private sync: SyncWatch | undefined;

  private get managerKey(): string {
    return displayKey(this.watching.shortcuts.keys.openManager ?? SHORTCUT_INFO.openManager.key);
  }

  private stopSync(): void {
    this.sync?.stop();
    this.sync = undefined;
  }

  /** Listens along while a file of the learner's plays, and moves its lines when they are clearly off. */
  private startSync(role: SubtitleRole, source: Source): void {
    const { info } = source;
    if (role !== 'subtitles' || !this.alive || this.selected.subtitles !== info.id || this.checked.has(info.id) || this.sync?.running) return;
    const { hearing } = this.overlay;
    if (!hearing) return;
    const video = this.options.video;
    this.sync = new SyncWatch({
      video,
      hears: () => hearing.hears,
      sound: (from, to) => hearing.sound(from, to),
      speech: (samples, rate) => callModule({ type: 'capture:speech', ...packSpeech(samples, rate) }),
      lines: () => {
        const { offsetMs, ratio } = this.offsets;
        // Only what the check needs, on the video's clock.
        return (source.parsed?.cues ?? []).map((c) => ({ startMs: Math.round(c.startMs * ratio + offsetMs), endMs: Math.round(c.endMs * ratio + offsetMs), text: c.text, ...(c.role && { role: c.role }) }));
      },
      check: (cues, heard, speech) => callModule({ type: 'watch:check', cues, heard, speech }),
      move: (move) => void this.moveLines(source, move).catch(() => {}),
      unrelated: () => this.overlay.notify(t('watchMore.sync.unrelated'), t('watchMore.sync.unrelatedHint', { key: this.managerKey }), undefined, 12_000),
    });
  }

  private async moveLines(source: Source, move: SyncMove): Promise<void> {
    const { info, parsed } = source;
    if (!parsed) return;
    const before = { ...this.offsets };
    const cues = await callModule<Cue[]>({ type: 'watch:move', cues: parsed.cues, timing: { offsetMs: before.offsetMs, ratio: before.ratio }, move });
    // A translation from a file that went with these lines goes along; one that did not is left alone.
    const other = this.selected.translation ? this.sources.get(this.selected.translation) : undefined;
    const was = other?.parsed;
    let along: Cue[] | undefined;
    if (other && was && !TIMED_TO_VIDEO.has(other.info.origin) && !this.checked.has(other.info.id)) {
      const timing = { offsetMs: before.translationOffsetMs, ratio: before.ratio };
      const same = await send({ type: 'alignSubtitles', cues: was.cues, reference: parsed.cues }).catch(() => undefined);
      const apart = same ? Math.max(...same.alignment.segments.map((s) => Math.abs(s.offsetMs))) : Infinity;
      if (same && same.alignment.confidence >= ALIGN_CONFIDENCE && apart < CUT_LIKE_MS) along = await callModule<Cue[]>({ type: 'watch:move', cues: was.cues, timing, move }).catch(() => undefined);
    }
    if (!this.alive || this.selected.subtitles !== info.id || !this.sync || before.offsetMs !== this.offsets.offsetMs || before.ratio !== this.offsets.ratio) return;
    const show = (offsets: typeof before) => {
      this.offsets = offsets;
      this.reshow();
      this.overlay.setTiming({ offsetMs: offsets.offsetMs, ratio: offsets.ratio }, offsets.translationOffsetMs);
      void this.saveTiming();
      // The next time the file is picked by itself it is in time from the start.
      void this.rememberFile('subtitles', source);
      if (along && other) void this.rememberFile('translation', other);
      this.announce();
    };
    source.parsed = { ...parsed, cues };
    if (along && other && was) other.parsed = { ...was, cues: along };
    show({ ratio: 1, offsetMs: 0, translationOffsetMs: along ? 0 : before.translationOffsetMs });
    const how = move.fromMs === undefined ? describeAlignment([{ offsetMs: move.shiftMs }], move.ratio) : describeAlignment([{ offsetMs: move.shiftMs }], 1);
    this.overlay.notify(t(move.fromMs === undefined ? 'session.align.subtitles' : 'watchMore.sync.cut', { how }), t('watchMore.sync.heard'), {
      label: t('overlay.undo'),
      run: () => {
        this.stopSync(); // not again for this video
        source.parsed = parsed;
        if (other && was && along) other.parsed = was;
        if (this.selected.subtitles === info.id) show(before);
        this.overlay.flash(t('session.align.undoneSubtitles'));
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
