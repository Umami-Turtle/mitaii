/**
 * Everything a mined card needs from the video, for the overlay (MINE-01, -04, -05, -06, -07, -19, -26).
 *
 * Created once per video session; from then on it listens to the video's sound (into a rolling
 * buffer) and watches its pictures, so mining needs no replay, pause or dialog:
 *
 * ```ts
 * const capture = new LineCapture(video);            // when the session starts
 * capture.lineShown({ startMs, endMs });             // whenever a new line is shown (video clock)
 * const { frame, frameSource, audio, notes } = await capture.captureLine({ startMs, endMs });
 * // ...send the card with `frame`, get back cardId and sceneId, then:
 * capture.saveAudio(audio, cardId, sceneId).then((note) => note && showToast(note));
 * capture.dispose();                                 // when the session ends
 * ```
 *
 * `captureLine` returns at once (it waits only for a poster the first time a protected video's
 * frame is black). `audio` settles once the line's end, plus a little padding, has been heard; if
 * the learner paused on the line, that is when they resume. Protected videos record through the
 * tab's sound in Chromium (started from the toolbar button; see tab-audio.ts) and have no audio in
 * Firefox.
 */
import { callModule, type ModuleMessage } from '../modules/types.ts';
import { AudioTap, isProtected } from './audio-tap.ts';
import { buildClip, CLIP_DEFAULTS, type AudioClip, type ClipOptions, type ClipTools } from './clip.ts';
import { encodeClip } from './encode.ts';
import { canvasSource, FramePicker, type FrameSource, type LineRange } from './frames.ts';
import type { CaptureMessage, CaptureReplies, TabAudioStatus } from './messages.ts';
import type { AudioMissing } from '../cards.ts';
import { posterUrl } from './poster.ts';
import { cutRecording } from './recording.ts';
import { CAPTURE_DEFAULTS, loadCaptureSettings, saveCaptureSettings, type CaptureSettings, type SettingsStore } from './settings.ts';
import { packSpeech } from './speech.ts';
import { CAPTURE_TEXT } from './strings.ts';
import { errorText } from '../errors.ts';
import { Timeline, wallNow, type PlayedPiece } from './timeline.ts';
import { seekVideo } from '../site-player.ts'; // W33 (SUB-41)
import { unbroken } from '../watch/unbroken.ts'; // W63 (ACQ-23)
import type { ClipMissing } from '../cards.ts';
import { VideoClipRecorder, type ClipOutcome } from './video-clip.ts'; // W51 (MINE-09)

export type { LineRange } from './frames.ts';

export interface AudioOutcome {
  clip?: AudioClip;
  /** Why there is no clip, or something worth knowing about it; for a toast. */
  note?: string;
  /** Why there is no clip, kept on the card for the review inbox (MINE-06). */
  missing?: AudioMissing;
}

export interface CaptureResult {
  /** JPEG data URL: the video's frame from mid-line, or the title's poster when the video was black. */
  frame?: string;
  frameSource?: 'video' | 'poster';
  /** Settles when the line has been heard to its end (or cannot be). */
  audio: Promise<AudioOutcome>;
  /** For the learner, once: e.g. why the picture is the poster. */
  notes: string[];
  /**
   * The video is paused inside a line it jumped into partway, so the line's sound will only be
   * complete if the learner plays it from the start (the overlay offers its replay key) (MINE-26).
   */
  needsReplay?: boolean;
}

export interface CaptureOptions {
  /**
   * When the line's sound is not in the buffer (it played before recording started, or was skipped),
   * seek back, play it, and return to where the learner was. Visible, so off unless asked for.
   */
  replay?: boolean;
  /**
   * W51 (MINE-08): from the start of the line before to the end of the line after (video clock). When the
   * learner keeps the sound of the lines around, it is recorded too and stored by `saveAudio`.
   */
  around?: LineRange;
}

export interface LineCaptureOptions {
  /** Sends a `capture:*` message to the background (default: `callModule`). */
  send?: <K extends CaptureMessage['type']>(message: Extract<CaptureMessage, { type: K }>) => Promise<CaptureReplies[K]>;
  settings?: Partial<CaptureSettings>;
  settingsStore?: SettingsStore;
  frameSource?: FrameSource;
  encode?: ClipTools['encode'];
  tap?: AudioTap;
  now?: () => number;
  /** Longest wait for a line to finish playing before giving up on its sound. */
  maxWaitMs?: number;
  /** Poll interval for the video clock and pictures. */
  intervalMs?: number;
  /** W71 (ACQ-31): the name of the language the video's sound is in, when it is not the one of the lines. */
  otherSound?: () => string | undefined;
  /** See `cutRecording`. */
  latencyMs?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sound kept before and after the line while waiting and cutting: room for padding, speech running over, and the detector's warm-up. */
const LEAD_MS = 700;
const TAIL_MS = 700;

export class LineCapture {
  readonly timeline = new Timeline();
  readonly picker: FramePicker;
  private tap: AudioTap | undefined;
  private settings: CaptureSettings;
  private readonly ready: Promise<void>;
  private readonly send: NonNullable<LineCaptureOptions['send']>;
  private readonly now: () => number;
  private readonly timer: ReturnType<typeof setInterval>;
  private poster: Promise<string | undefined> | undefined;
  private alive = true;
  private replaying = false;
  private toldOther = false; // W71
  /** The background was told this tab plays a copy-protected video (for the toolbar button). */
  private reportedProtected = false;
  /** W51 (MINE-09): one recording per line, when the learner keeps clips instead of stills. */
  private clips: VideoClipRecorder | undefined;
  /** W51: what `captureLine` started besides the line's sound, for `saveAudio` to store with it. */
  private readonly extras = new WeakMap<Promise<AudioOutcome>, { around?: Promise<AudioOutcome>; clip?: Promise<ClipOutcome> }>();
  private readonly onEvent = () => this.observe();
  private readonly onGesture = () => void this.startAudio();
  private static readonly EVENTS = ['play', 'playing', 'pause', 'seeking', 'seeked', 'ratechange', 'waiting', 'emptied'] as const;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly options: LineCaptureOptions = {},
  ) {
    this.send = options.send ?? (((message: ModuleMessage) => callModule(message)) as NonNullable<LineCaptureOptions['send']>);
    this.now = options.now ?? wallNow;
    this.settings = { ...CAPTURE_DEFAULTS, ...options.settings };
    this.picker = new FramePicker(video, options.frameSource ?? canvasSource(video));
    this.tap = options.tap;
    for (const type of LineCapture.EVENTS) video.addEventListener(type, this.onEvent);
    // An AudioContext only starts after the learner has interacted with the page.
    video.ownerDocument.defaultView?.addEventListener('pointerdown', this.onGesture, { capture: true, passive: true });
    video.ownerDocument.defaultView?.addEventListener('keydown', this.onGesture, { capture: true, passive: true });
    this.timer = setInterval(() => this.observe(), options.intervalMs ?? 100);
    this.ready = (async () => {
      const saved: CaptureSettings = await loadCaptureSettings(options.settingsStore).catch(() => CAPTURE_DEFAULTS);
      this.settings = { ...saved, ...options.settings };
      if (this.settings.clip && this.alive) this.clips = new VideoClipRecorder(video, { audioTrack: () => (this.options.otherSound?.() ? undefined : this.tap?.outputTrack()) }); // W51 (MINE-09)
      if (isProtected(video)) this.poster ??= this.fetchPoster();
      await this.startAudio();
    })();
  }

  /** The overlay shows a new line (times on the video's clock, with any subtitle offset applied). */
  lineShown(range: LineRange): void {
    this.picker.lineShown(range);
    this.clips?.lineShown(range, isProtected(this.video)); // W51 (MINE-09)
  }

  /**
   * Choose and encode the line's picture when the page is idle, so mining it later is instant (MINE-02).
   * The overlay calls this as a line nears its end, when it ends, and when the video pauses on it.
   */
  prepareLine(range: LineRange): void {
    if (!this.alive) return;
    const run = () => this.alive && this.picker.prepare(range);
    const view = this.video.ownerDocument.defaultView as (Window & { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }) | null;
    if (view?.requestIdleCallback) view.requestIdleCallback(run, { timeout: 400 });
    else setTimeout(run, 0);
  }

  /** Grab the line's picture now and start getting its sound. */
  async captureLine(range: LineRange, options: CaptureOptions = {}): Promise<CaptureResult> {
    const { frame, frameSource, notes } = await this.pickFrame(range);
    const needsReplay = !options.replay && this.jumpedInto(range);
    const audio = this.recordLine(range, options);
    // W51: the lines around (MINE-08) and the clip (MINE-09), when the learner keeps them.
    const around = options.around;
    this.extras.set(audio, {
      around: around ? this.ready.then(() => (this.settings.audio && this.settings.aroundAudio ? this.recordLine(around, {}) : {})) : undefined,
      clip: this.ready.then(() => (this.clips ? this.clips.take(range) : {})),
    });
    return { frame, frameSource, notes, needsReplay, audio };
  }

  /**
   * W51 (SUB-78): keep the picture and sound of a saved line's moment (B), until a card is made from it or
   * it is removed. The picture is sent at once, the sound once the line has been heard to its end.
   */
  async keepMoment(lang: string, id: string, range: LineRange): Promise<void> {
    await this.ready;
    if (!this.settings.momentMedia || !this.alive) return;
    const { frame, frameSource } = await this.pickFrame(range);
    if (frame) await this.send({ type: 'capture:momentFrame', lang, id, frame, poster: frameSource === 'poster' }).catch(() => false);
    const outcome = await this.recordLine(range, {});
    if (outcome.clip) await this.send({ type: 'capture:momentAudio', lang, id, clip: outcome.clip }).catch(() => false);
  }

  /** The line's picture: the frame picked from mid-line, else the title's poster, with what to tell the learner once. */
  private async pickFrame(range: LineRange): Promise<{ frame?: string; frameSource?: CaptureResult['frameSource']; notes: string[] }> {
    const notes: string[] = [];
    let frame: string | undefined;
    let frameSource: CaptureResult['frameSource'];
    const picked = this.picker.pick(range);
    if (picked.frame) {
      frame = picked.frame;
      frameSource = 'video';
    } else if (picked.black || picked.unreadable) {
      this.poster ??= this.fetchPoster();
      frame = await this.poster;
      if (frame) frameSource = 'poster';
      await this.ready;
      if (picked.black && !this.settings.explainedBlackFrames) {
        notes.push(CAPTURE_TEXT.blackFrame);
        this.settings.explainedBlackFrames = true;
        void saveCaptureSettings({ explainedBlackFrames: true }, this.options.settingsStore).catch(() => {});
      } else if (picked.unreadable && !this.settings.explainedCrossSiteFrames) {
        // A video served from another site without permission to copy it (W29, Wikimedia Commons).
        notes.push(frame ? CAPTURE_TEXT.crossSiteFrame : CAPTURE_TEXT.crossSiteNoFrame);
        this.settings.explainedCrossSiteFrames = true;
        void saveCaptureSettings({ explainedCrossSiteFrames: true }, this.options.settingsStore).catch(() => {});
      }
    }
    return { frame, frameSource, notes };
  }

  /** Store a line's sound with its scene once ready. Resolves to a note for the learner, if any. */
  async saveAudio(audio: Promise<AudioOutcome>, cardId: string, sceneId: string): Promise<string | undefined> {
    const main = await this.saveLineAudio(audio, cardId, sceneId);
    // W51: what was started with the line (the lines around, the clip) is stored with the same scene.
    const extra = this.extras.get(audio);
    this.extras.delete(audio);
    const later = await Promise.all([extra?.around ? this.saveAround(extra.around, cardId, sceneId) : undefined, extra?.clip ? this.saveClip(extra.clip, cardId, sceneId) : undefined]);
    const notes = [main, ...later].filter((n): n is string => Boolean(n));
    return notes.length ? notes.join(' ') : undefined;
  }

  /** W51 (MINE-08): the sound of the lines around, stored next to the line's. */
  private async saveAround(around: Promise<AudioOutcome>, cardId: string, sceneId: string): Promise<string | undefined> {
    const outcome = await around.catch((): AudioOutcome => ({}));
    if (!outcome.clip) return undefined;
    await this.send({ type: 'capture:saveAround', cardId, sceneId, clip: outcome.clip }).catch(() => false);
    return undefined;
  }

  /** W51 (MINE-09): the clip, or why the card keeps its still (said once per reason). */
  private async saveClip(clip: Promise<ClipOutcome>, cardId: string, sceneId: string): Promise<string | undefined> {
    const outcome = await clip.catch((): ClipOutcome => ({ missing: 'unsupported' }));
    if (!outcome.data && !outcome.missing) return undefined; // clips are off
    let missing: ClipMissing | undefined = outcome.missing;
    if (outcome.data) {
      const saved = await this.send({ type: 'capture:saveClip', cardId, sceneId, clip: outcome }).catch(() => ({ saved: false, missing: 'unsupported' as ClipMissing }));
      if (saved.saved) return undefined;
      missing = saved.missing ?? 'unsupported';
    }
    if (!missing) return undefined;
    await this.send({ type: 'capture:clipMissing', cardId, sceneId, reason: missing }).catch(() => false);
    const told = this.settings.explainedClip ?? [];
    if (told.includes(missing)) return undefined;
    this.settings.explainedClip = [...told, missing];
    void saveCaptureSettings({ explainedClip: this.settings.explainedClip }, this.options.settingsStore).catch(() => {});
    return CAPTURE_TEXT.clipMissing(missing);
  }

  /** The line's own sound. */
  private async saveLineAudio(audio: Promise<AudioOutcome>, cardId: string, sceneId: string): Promise<string | undefined> {
    const outcome = await audio;
    if (!outcome.clip) {
      // The card says why it has no sound (the review inbox's "No audio").
      if (outcome.missing) await this.send({ type: 'capture:audioMissing', cardId, sceneId, reason: outcome.missing }).catch(() => false);
      return outcome.note;
    }
    try {
      await this.send({ type: 'capture:saveAudio', cardId, sceneId, clip: outcome.clip });
      return outcome.note;
    } catch (error) {
      return CAPTURE_TEXT.saveFailed(errorText(error));
    }
  }

  /** Mark a scene's frame as the poster, after the card was saved with `frameSource: 'poster'`. */
  markPoster(sceneId: string): Promise<null> {
    return this.send({ type: 'capture:markPoster', sceneId });
  }

  /** What is recording the sound now: for a status line or tests. */
  get audioState(): { state: AudioTap['state'] | 'off' | 'tab'; problem?: string } {
    if (!this.settings.audio) return { state: 'off' };
    if (isProtected(this.video)) return { state: 'tab' };
    return { state: this.tap?.state ?? 'idle', problem: this.tap?.problem };
  }

  /** W63 (ACQ-23): whether the video's sound is being read. */
  get hears(): boolean {
    return this.settings.audio && !isProtected(this.video) && this.tap?.state === 'running';
  }

  /**
   * W63 (ACQ-23): the sound of a stretch just played, one entry per uninterrupted piece of it, to find the
   * speech in it. Pieces mostly missing from the buffer are left out; a hiccup in one (a busy page loses a block
   * now and then) is heard as silence. Undefined when nothing is there.
   */
  sound(from: number, to: number): { samples: Float32Array; sampleRate: number; startMs: number; playbackRate: number }[] | undefined {
    const ring = this.hears ? this.tap?.ring : undefined;
    if (!ring) return undefined;
    const latency = this.options.latencyMs ?? 0;
    const out = unbroken(this.timeline.cover(from, to).pieces).map((p) => ({ ...ring.read(p.wallFrom + latency, p.wallTo + latency), piece: p })).filter((p) => p.covered >= 0.85);
    if (!out.length) return undefined;
    return out.map((p) => ({ samples: p.samples, sampleRate: ring.sampleRate, startMs: p.piece.mediaFrom, playbackRate: p.piece.rate }));
  }

  dispose(): void {
    this.alive = false;
    clearInterval(this.timer);
    for (const type of LineCapture.EVENTS) this.video.removeEventListener(type, this.onEvent);
    this.video.ownerDocument.defaultView?.removeEventListener('pointerdown', this.onGesture, { capture: true });
    this.video.ownerDocument.defaultView?.removeEventListener('keydown', this.onGesture, { capture: true });
    this.clips?.dispose(); // W51
    this.tap?.dispose();
    this.picker.dispose();
  }

  // ---------------------------------------------------------------- internals

  /**
   * Paused inside the line with what came before the pause point unheard: the video jumped in.
   * A line heard from its start and paused by the hover just finishes when playback resumes.
   */
  private jumpedInto(range: LineRange): boolean {
    const position = this.video.currentTime * 1000;
    const headMs = position - range.startMs;
    if (!this.video.paused || headMs <= 0 || position > range.endMs) return false;
    return this.timeline.cover(range.startMs, position).coveredMs < headMs * 0.5;
  }

  private observe(): void {
    if (!this.alive) return;
    const video = this.video;
    const playing = !video.paused && !video.seeking && video.readyState > 2;
    if (playing && !this.reportedProtected && isProtected(video)) {
      // The toolbar button then offers to record the tab's sound (MINE-06, Chromium).
      this.reportedProtected = true;
      void this.send({ type: 'capture:protectedSeen' }).catch(() => {});
    }
    this.timeline.observe(this.now(), video.currentTime * 1000, video.playbackRate, playing);
    if (playing) this.picker.tick(video.currentTime * 1000);
    this.clips?.tick(video.currentTime * 1000, playing); // W51 (MINE-09)
  }

  private async startAudio(): Promise<void> {
    if (!this.alive || !this.settings.audio || isProtected(this.video)) return;
    this.tap ??= new AudioTap(this.video, this.timeline, { mode: this.settings.tap });
    if (this.tap.state === 'idle' || this.tap.state === 'suspended') await this.tap.start();
  }

  private fetchPoster(): Promise<string | undefined> {
    const url = posterUrl(this.video);
    if (!url) return Promise.resolve(undefined);
    return this.send({ type: 'capture:image', url })
      .then((data) => data ?? undefined)
      .catch(() => undefined);
  }

  private clipOptions(): ClipOptions {
    return {
      padBeforeMs: this.settings.padBeforeMs,
      padAfterMs: this.settings.padAfterMs,
      targetLufs: this.settings.normalise ? CLIP_DEFAULTS.targetLufs : null,
    };
  }

  private async recordLine(range: LineRange, options: CaptureOptions): Promise<AudioOutcome> {
    await this.ready;
    if (!this.settings.audio) return {};
    // W71 (ACQ-31): the words of the line are not in this sound. Said once per video; every card says why it has none.
    const other = this.options.otherSound?.();
    if (other) {
      const note = this.toldOther ? undefined : CAPTURE_TEXT.otherLanguage(other);
      this.toldOther = true;
      return { note, missing: 'otherLanguage' };
    }
    if (isProtected(this.video)) return this.recordFromTab(range, options);
    await this.startAudio();
    const tap = this.tap;
    if (!tap || tap.state === 'unavailable') return { note: CAPTURE_TEXT.audioUnavailable };
    if (tap.state === 'suspended') return { note: CAPTURE_TEXT.audioWaitingForClick };

    const pieces = await this.waitForLine(range, options);
    if (!pieces) return { note: CAPTURE_TEXT.noAudioYet };
    if (!tap.ring) return { note: CAPTURE_TEXT.audioUnavailable };
    // The tap delivers sound in blocks (~85 ms): wait for the block holding the tail.
    const until = pieces[pieces.length - 1]!.wallTo + (this.options.latencyMs ?? 0);
    for (const deadline = this.now() + 1000; (tap.ring.latest ?? -Infinity) < until && this.now() < deadline; ) await sleep(50);
    const { recording, covered } = cutRecording(tap.ring, pieces, range, 'element', this.options.latencyMs ?? 0);
    if (!recording || covered < 0.8) return { note: CAPTURE_TEXT.noAudioYet };
    const clip = await buildClip(recording, this.clipTools(), this.clipOptions());
    if (!clip) return { note: CAPTURE_TEXT.audioSilent };
    return { clip, note: clip.playbackRate !== 1 ? CAPTURE_TEXT.fastPlayback(clip.playbackRate) : undefined };
  }

  private async recordFromTab(range: LineRange, options: CaptureOptions): Promise<AudioOutcome> {
    const status: TabAudioStatus = await this.send({ type: 'capture:tabStatus' }).catch(() => ({ supported: false, running: false }));
    if (!status.supported) return { note: CAPTURE_TEXT.protectedFirefox, missing: 'protectedFirefox' };
    if (!status.running) return { note: CAPTURE_TEXT.protectedNeedsTab, missing: 'protectedNeedsTab' };
    const pieces = await this.waitForLine(range, options);
    if (!pieces) return { note: CAPTURE_TEXT.noAudioYet };
    await sleep(300); // the offscreen document buffers in blocks too
    const clip = await this.send({ type: 'capture:tabClip', pieces, startMs: range.startMs, endMs: range.endMs, options: this.clipOptions() }).catch(() => null);
    return clip ? { clip } : { note: CAPTURE_TEXT.audioSilent };
  }

  private clipTools(): ClipTools {
    return {
      detectSpeech: (samples, rate) => this.send({ type: 'capture:speech', ...packSpeech(samples, rate) }),
      encode: this.options.encode ?? encodeClip,
    };
  }

  /**
   * Waits until the line (with lead-in and tail) has been heard, and returns when. Gives up when the
   * video has moved well past the line without it being heard, or after `maxWaitMs`; what was heard
   * is still used if it covers most of the line.
   */
  private async waitForLine(range: LineRange, options: CaptureOptions): Promise<PlayedPiece[] | undefined> {
    const from = range.startMs - LEAD_MS;
    const to = range.endMs + TAIL_MS;
    const lineLength = Math.max(1, range.endMs - range.startMs);
    const started = this.now();
    const maxWait = this.options.maxWaitMs ?? 120_000;
    const lineCovered = () => this.timeline.cover(range.startMs, range.endMs).coveredMs / lineLength;
    const position = () => this.video.currentTime * 1000;

    let restore: { atMs: number; paused: boolean } | undefined;
    // The line will not play by itself: it was before recording started, the video is elsewhere, or
    // it is paused on a line it jumped into partway (MINE-26).
    const elsewhere = position() > range.endMs || position() < from - 2000;
    const jumpedIn = this.jumpedInto(range);
    if (options.replay && !this.replaying && (elsewhere ? lineCovered() < 0.5 : jumpedIn)) {
      restore = { atMs: position(), paused: this.video.paused };
      this.replaying = true;
      seekVideo(this.video, Math.max(0, from) / 1000);
      void this.video.play().catch(() => {});
    }
    try {
      for (;;) {
        this.observe();
        const { pieces, coveredMs } = this.timeline.cover(from, to);
        // A few tens of milliseconds can go unaccounted for around a pause: not worth waiting for.
        if (coveredMs >= to - from - 100) return pieces;
        const pos = position();
        const movedOn = this.timeline.playing && (pos > to + 1500 || (restore === undefined && pos < from - 5000 && lineCovered() > 0));
        if (!this.alive || movedOn || this.now() - started > maxWait) return lineCovered() >= 0.85 ? this.timeline.cover(from, to).pieces : undefined;
        await sleep(200);
      }
    } finally {
      if (restore) {
        seekVideo(this.video, restore.atMs / 1000);
        if (restore.paused) this.video.pause();
        this.replaying = false;
      }
    }
  }
}
