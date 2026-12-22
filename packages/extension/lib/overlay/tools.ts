/**
 * W53: the subtitle toolbox, run alongside the overlay (lib/overlay.ts hands it what it needs through
 * `ToolsHost`, so the overlay itself only gains a few calls):
 *
 * - SUB-70/71: fixing lines (laid over the track wherever it is shown) and saving the fixed track;
 * - SUB-72: the transcript's view of the track as written, with its notes;
 * - SUB-14: the cover bar; SUB-15: the difficulty map; SUB-24: skipping silences;
 * - SUB-26: lines top to bottom; SUB-74: mitaii's fullscreen; SUB-67: copy-protected video noticed;
 * - ACQ-08: machine-made lines marked, doubtful words shaded, and said so in cards mined from them.
 *
 * Framework-free, like the overlay.
 */
import { findCueIndex, type Cue, type Token } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import { SignsLayer } from './aside.ts'; // W63 (SUB-23)
import { SiteBar, telling } from './site-bar.ts'; // W63 (SUB-82)
import { SpokenMark } from './spoken.ts'; // W63 (ACQ-09)
import { ReadyOffer, START_MS } from './ready-offer.ts'; // W63 (DISC-03)
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import type { Transcript } from '../overlay-panels.ts';
import { displayKey, SHORTCUT_INFO, siteKey, type ShortcutAction } from '../shortcuts.ts';
import { seekVideo } from '../site-player.ts';
import { applyFixes, exportCues, exportName, loadFixes, refOf, saveFixes, splitTime, type FixOp } from '../subtitle-memory/fixes.ts';
import { CoverBar, coverFor, rememberCover } from './cover-bar.ts';
import { ControlsWatch } from './controls.ts'; // W71
import { DifficultyMap, gradient, isHard, strip, type LineScore } from './difficulty.ts';
import { EAR_ENOUGH, fastLines, Pace, slowdown } from './pace.ts'; // W70
import { callModule } from '../modules/types.ts'; // W70
import { drmNoteKey, watchProtection } from './drm.ts';
import { OwnFullscreen } from './fullscreen.ts';
import { SmallWindow } from './pip.ts'; // W70 (PLAT-14)
import { LineEditor, type EditRequest } from './line-editor.ts';
import { confidenceUseful, doubtfulTokens, machineKind, type MachineKind } from './machine.ts';
import { AFTER_SEEK_MS, FAST_RATE, gapAt, gapLine, landing, silencesOn, type Gap } from './silences.ts';
import { sourceOf } from './source-lines.ts';
import { DEFAULT_TOOLBOX, loadToolbox, loadToolboxMemory, normalizeToolbox, onceFor, saveToolbox, TOOLBOX_KEY, offerReadyFor, readyOffered, updateToolboxMemory, type ToolboxSettings } from './toolbox.ts';
import { columnPlace, mayBeVertical, toggleVertical, verticalFor } from './vertical.ts';

const IS_FIREFOX = Boolean(import.meta.env?.FIREFOX);
/** The map shows above the line this long after the pointer moved over the video. */
const MAP_AFTER_POINTER_MS = 2500;
/** A title counts as watched once this share of it has played. */
const SEEN_SHARE = 0.5;
/** A skip can be taken back with the undo key for this long. */
const SKIP_UNDO_MS = 8000;

/** What the toolbox needs from the overlay. */
export interface ToolsHost {
  video: HTMLVideoElement;
  lang: string;
  /** W70 (PLAT-14): the overlay's own element, and what to do when it changed windows. */
  host: HTMLElement;
  windowChanged(): void;
  frame: HTMLElement;
  stack: HTMLElement;
  line: HTMLElement;
  transcript: Transcript;
  /** The title's key (lib/session.ts), for fixes and what is remembered per title. */
  titleKey?: string;
  title(): string;
  /** The lines shown, fixes laid over. */
  cues(): readonly Cue[];
  timing(): { offsetMs: number; ratio: number };
  /** The playhead on the subtitles' own clock. */
  now(): number;
  /** The line of a moment of the subtitles' clock, or -1. */
  at(ms: number): number;
  /** Show the track again (its fixes changed): `fix` runs over the lines as the session handed them. */
  reshow(): void;
  /** Draw the line showing again (a setting changed how its words look). */
  redraw(): void;
  /** Each line's unknown words, on the video's clock (SUB-15). */
  scores(): LineScore[];
  /** W70 (SUB-09): the item keys of a line's words when the learner knows every one of them. */
  knownLine?(index: number): string[] | undefined;
  /** A loop or a slow replay is on: playback is the learner's, nothing is skipped. */
  busy(): boolean;
  /** Whether the pinned word panel takes the right of the picture. */
  drawerInside(): boolean;
  keyFor(action: ShortcutAction): string | undefined;
  flash(text: string, ms?: number): void;
  notify(title: string, detail?: string, ms?: number): void;
  /** A note with Undo (the undo key does the same while the overlay says the toolbox changed last). */
  toast(title: string, undo: () => void): void;
  /** W63 (DISC-03): opens the priming for this video, and the series it belongs to; without it nothing is offered. */
  ready?: { open(): Promise<unknown>; series(): string | undefined };
  /** The toolbox made the last change the undo key takes back. */
  changed(): void;
}

interface Undo {
  run: () => void;
  /** Only until then (a skip); for good otherwise (a fix). */
  until?: number;
  fix?: true;
}

export class SubtitleTools {
  private settings: ToolboxSettings = DEFAULT_TOOLBOX;
  private alive = true;
  // SUB-70
  private ops: FixOp[] = [];
  /** How many operations each fix added (one key press undoes one fix). */
  private groups: number[] = [];
  private written: Cue[] = [];
  missing = 0;
  private readonly editor: LineEditor;
  private editing = -1;
  // SUB-14, SUB-15
  private readonly cover: CoverBar;
  private readonly map: DifficultyMap;
  private readonly transcriptMap: DifficultyMap;
  private mapAt = 0;
  private pointerAt = 0;
  private pointerChecked = 0;
  // SUB-24
  private seenBefore = false;
  private forVideo: boolean | undefined;
  private gapLines = new Set<number>();
  private gapsFor: readonly Cue[] | null = null;
  private lastSeekAt = 0;
  private selfSeek = false;
  private fast: { rate: number } | null = null;
  private declined = new Set<number>();
  private playedMs = 0;
  private lastTick = 0;
  private markedSeen = false;
  // SUB-26, SUB-74, SUB-67
  private placedAt = 0;
  private readonly fullscreen: OwnFullscreen;
  private readonly small: SmallWindow; // W70
  private readonly stopProtection: () => void;
  // ACQ-08
  private machine: MachineKind | undefined;
  private readonly machineTag = h('span', 'machine-tag');
  private confidenceFor: readonly Cue[] | null = null;
  private confident = false;
  private readonly undos: Undo[] = [];
  private drawerWas = false;
  // W63
  private readonly signs: SignsLayer;
  private readonly siteBar: SiteBar;
  private siteBarAt = -Infinity;
  /** An advert has the player: its bar is not the video's. */
  private away = false;
  private readonly spoken: SpokenMark;
  private readonly offer: ReadyOffer | undefined;
  private offerAt = 0;
  /** Nothing is offered until it is known that the series may be. */
  private offerAllowed = false;
  private resumeOnReturn = false;
  // W70 (SUB-19, SUB-09)
  private readonly pace: Pace;
  private speeds: { cues: readonly Cue[]; at: number; fast: Set<number>; dense: Set<number> } | null = null;
  private paceOff = false;
  private paceTold = false;
  private hideTold = false;
  private readonly ears = new Map<string, number>();
  private earsAhead = -2;

  constructor(private readonly host: ToolsHost) {
    const { video } = host;
    this.editor = new LineEditor(host.lang, {
      now: () => host.now(),
      paused: () => video.paused,
      toVideo: (ms) => ms * host.timing().ratio + host.timing().offsetMs,
      fromVideo: (ms) => (ms - host.timing().offsetMs) / host.timing().ratio,
      done: (request) => this.fixed(request),
      close: () => (this.editing = -1),
    });
    this.pace = new Pace(video); // W70
    this.cover = new CoverBar((bar) => void updateToolboxMemory((m) => rememberCover(m, location.hostname, host.titleKey, bar)).catch(() => {}));
    this.map = new DifficultyMap((ms) => this.jumpVideo(ms));
    this.transcriptMap = new DifficultyMap((ms) => this.jumpVideo(ms));
    this.map.el.classList.add('above-line');
    this.signs = new SignsLayer(video, host.lang, host.stack); // W63 (SUB-23)
    this.spoken = new SpokenMark(host.line); // W63 (ACQ-09)
    this.siteBar = new SiteBar(video); // W63 (SUB-82)
    this.controls = new ControlsWatch(video); // W71
    host.frame.prepend(this.cover.el, this.signs.el);
    if (host.ready) {
      this.offer = new ReadyOffer({ open: () => void this.getReady(), never: () => this.neverReady(), series: () => Boolean(host.ready!.series()) });
      host.frame.append(this.offer.el);
      const series = host.ready.series();
      void (series ? readyOffered(series) : Promise.resolve(true)).then((yes) => (this.offerAllowed = yes));
      document.addEventListener('visibilitychange', this.onReturn);
    }
    host.stack.prepend(this.map.el);
    host.transcript.mapSlot.append(this.transcriptMap.el);
    this.machineTag.hidden = true;
    this.machineTag.setAttribute('role', 'note');
    host.line.before(this.machineTag);
    this.fullscreen = new OwnFullscreen(video);
    this.small = new SmallWindow(video, host.host, () => host.windowChanged()); // W70
    video.addEventListener('enterpictureinpicture', this.onNativePip);
    this.stopProtection = watchProtection(video, () => void this.protectedNote());

    void loadToolbox().then((s) => this.apply(s));
    void loadToolboxMemory().then((m) => {
      if (!this.alive) return;
      this.cover.show(coverFor(m, location.hostname, host.titleKey));
      this.seenBefore = Boolean(host.titleKey && m.seen[host.titleKey]);
    });
    if (host.titleKey) {
      void loadFixes(host.titleKey)
        .then((ops) => {
          if (!this.alive || !ops.length) return;
          this.ops = ops;
          this.groups = ops.map(() => 1);
          host.reshow();
        })
        .catch(() => {});
    }
    // Where the extension's APIs are missing (tests of the overlay alone), the toolbox still runs.
    browser?.storage?.onChanged.addListener(this.onStorage);
    video.addEventListener('seeking', this.onSeeking);
    video.addEventListener('ended', this.onEnded);
    document.addEventListener('pointermove', this.onPointer, { capture: true, passive: true });
    document.addEventListener('fullscreenchange', this.onFullscreen);
  }

  destroy(): void {
    this.alive = false;
    this.endFast();
    this.pace.end(); // W70
    this.stopProtection();
    this.small.close(); // W70
    this.host.video.removeEventListener('enterpictureinpicture', this.onNativePip);
    this.fullscreen.destroy();
    this.siteBar.clear(); // W63
    browser?.storage?.onChanged.removeListener(this.onStorage);
    this.host.video.removeEventListener('seeking', this.onSeeking);
    this.host.video.removeEventListener('ended', this.onEnded);
    document.removeEventListener('pointermove', this.onPointer, { capture: true });
    document.removeEventListener('fullscreenchange', this.onFullscreen);
    document.removeEventListener('visibilitychange', this.onReturn);
  }

  retranslate(): void {
    this.editor.retranslate();
    this.cover.retranslate();
    this.map.retranslate();
    this.transcriptMap.retranslate();
    this.tagText();
    this.offer?.retranslate(); // W63
  }

  private onStorage = (changes: Record<string, { newValue?: unknown }>, area: string): void => {
    if (area === 'local' && TOOLBOX_KEY in changes) this.apply(normalizeToolbox(changes[TOOLBOX_KEY]!.newValue));
  };

  private apply(settings: ToolboxSettings): void {
    if (!this.alive) return;
    const shading = settings.shadeDoubtful !== this.settings.shadeDoubtful;
    const translation = settings.holdTranslation !== this.settings.holdTranslation; // W63 (SUB-79)
    this.settings = settings;
    this.applyVertical();
    this.host.transcript.setWritten(this.writtenLines(), settings.transcriptNotes);
    if (!this.silencesOn) this.endFast();
    if (!settings.slowDense) this.pace.end(); // W70
    this.signs.setOn(settings.signs); // W63
    this.siteBarAt = -Infinity; // W63: the map turned on or off shows at once (W71: also in the first seconds of a page)
    // Only the shading (and which translation goes with it) is drawn in the line: anything else redrawn would close a word panel just opened.
    if (shading || translation) this.host.redraw();
  }

  // ------------------------------------------------------------------ SUB-70: fixing lines

  /** The track with the learner's fixes laid over it; `cues` as the session handed them (cleaned). */
  fix(cues: Cue[]): Cue[] {
    this.written = cues;
    if (!this.ops.length) {
      this.missing = 0;
      return cues;
    }
    const applied = applyFixes(cues, this.ops);
    // Lines read from the picture arrive as they are read: a fix of a line not read yet is not missing.
    this.missing = applied.missing;
    return applied.cues;
  }

  /** The cues just went to the overlay (after `fix`). */
  cuesSet(): void {
    this.host.transcript.setWritten(this.writtenLines(), this.settings.transcriptNotes);
    this.updateMap(true);
  }

  /** The lines as the session handed them, before the fixes. */
  get source(): Cue[] {
    return this.written;
  }

  /** The track as written (with the notes cleaning took off), when that differs from the lines shown. */
  private writtenLines(): readonly Cue[] | undefined {
    return sourceOf(this.written);
  }

  /** Opens the editor on line `index` of the lines shown, in the transcript (opened if it is not). */
  edit(index: number, row?: HTMLElement): void {
    const cues = this.host.cues();
    const cue = cues[index];
    if (!cue) return;
    if (!this.host.transcript.open) this.host.transcript.toggle(true);
    const target = row ?? this.host.transcript.el.querySelector<HTMLElement>(`li[data-index="${index}"]`);
    if (!target) return;
    target.scrollIntoView?.({ block: 'center' });
    this.editing = index;
    this.editor.show(cue, index + 1 < cues.length, target);
  }

  /** The key: fix the line showing, or the one heard last. */
  private fixShown(): void {
    const cues = this.host.cues();
    const now = this.host.now();
    let index = this.host.at(now);
    if (index < 0) index = Math.max(0, cues.findIndex((c) => c.startMs > now) - 1);
    if (cues[index]) this.edit(index);
  }

  /** What the editor asked for: a reason when it cannot be done, else nothing (the editor closes). */
  private fixed(request: EditRequest): string | undefined {
    const cues = this.host.cues();
    const cue = cues[this.editing];
    if (!cue) return undefined;
    const when = Date.now();
    const ops: FixOp[] = [];
    const text = request.text.replace(/\r/g, '').trim();
    if (!text) return t('subTools.edit.empty');
    // Words changed before a split or a join are a fix of their own, made first.
    let base: Cue = cue;
    if (text !== cue.text && request.kind !== 'save') {
      ops.push({ kind: 'edit', at: refOf(cue, cues, this.editing), text, when });
      base = { ...cue, text };
    }
    let note = '';
    switch (request.kind) {
      case 'save': {
        const { startMs, endMs } = request;
        if (!(endMs > startMs)) return t('subTools.edit.badOrder');
        const op: FixOp = { kind: 'edit', at: refOf(cue, cues, this.editing), when };
        if (text !== cue.text) op.text = text;
        if (Math.abs(startMs - cue.startMs) >= 1) op.startMs = startMs;
        if (Math.abs(endMs - cue.endMs) >= 1) op.endMs = endMs;
        if (op.text === undefined && op.startMs === undefined && op.endMs === undefined) return undefined;
        ops.push(op);
        note = t('subTools.edit.saved');
        break;
      }
      case 'split': {
        // The cursor counts in the text as typed; leading spaces the trim took off move it.
        const offset = request.offset - (request.text.replace(/\r/g, '').length - request.text.replace(/\r/g, '').trimStart().length);
        const splitMs = request.splitMs ?? splitTime(base, offset);
        if (!base.text.slice(0, offset).trim() || !base.text.slice(offset).trim() || !(splitMs > base.startMs && splitMs < base.endMs)) return t('subTools.edit.noSplit');
        ops.push({ kind: 'split', at: refOf(base, cues, this.editing), offset, splitMs, when });
        note = t('subTools.edit.split.done');
        break;
      }
      case 'merge': {
        const next = cues[this.editing + 1];
        if (!next) return undefined;
        ops.push({ kind: 'merge', at: refOf(base, cues, this.editing), next: refOf(next), when });
        note = t('subTools.edit.merged');
        break;
      }
    }
    this.commit(ops);
    this.host.toast(note, () => this.undoFix());
    return undefined;
  }

  private commit(ops: FixOp[]): void {
    this.ops = [...this.ops, ...ops];
    this.groups.push(ops.length);
    this.pushUndo({ run: () => this.undoFix(true), fix: true });
    this.saveOps();
    this.host.reshow();
  }

  private saveOps(): void {
    if (this.host.titleKey) void saveFixes(this.host.titleKey, this.ops).catch(() => {});
  }

  /** Takes back the last fix (`fromKey`: the undo key, which took it off the undo list already). */
  undoFix(fromKey = false): void {
    const n = this.groups.pop();
    if (!n) return;
    this.ops = this.ops.slice(0, this.ops.length - n);
    if (!fromKey) {
      for (let i = this.undos.length - 1; i >= 0; i--) {
        if (!this.undos[i]!.fix) continue;
        this.undos.splice(i, 1);
        break;
      }
    }
    this.saveOps();
    this.host.reshow();
    this.host.flash(t('subTools.edit.undone'));
  }

  /** The subtitle manager's "Remove all fixes". */
  clearFixes(): void {
    this.ops = [];
    this.groups = [];
    for (let i = this.undos.length - 1; i >= 0; i--) if (this.undos[i]!.fix) this.undos.splice(i, 1);
    this.saveOps();
    this.host.reshow();
  }

  /** For the subtitle manager. */
  get fixInfo(): { count: number; missing: number } {
    return { count: this.groups.length, missing: this.missing };
  }

  // ------------------------------------------------------------------ SUB-71: saving the track

  /** The lines shown (fixes in), timed to this video, as a file. */
  exportTrack(format: 'srt' | 'vtt'): { name: string; text: string } | undefined {
    const cues = this.host.cues();
    if (!cues.length) return undefined;
    return { name: exportName(this.host.title(), this.host.lang, format), text: exportCues(cues, this.host.timing(), format) };
  }

  /** The transcript's SRT and VTT buttons: the file is saved by the browser as a download. */
  saveFile(format: 'srt' | 'vtt'): void {
    const file = this.exportTrack(format);
    if (!file) return;
    const a = document.createElement('a');
    a.download = file.name;
    a.href = `data:${format === 'vtt' ? 'text/vtt' : 'application/x-subrip'};charset=utf-8,${encodeURIComponent(file.text)}`;
    a.hidden = true;
    a.dataset.mitaii = 'export';
    this.host.frame.append(a);
    a.click();
    a.remove();
    this.host.flash(t('subTools.export.done', { name: file.name }), 3000);
  }

  // ------------------------------------------------------------------ undo

  private pushUndo(undo: Undo): void {
    this.undos.push(undo);
    if (this.undos.length > 50) this.undos.shift();
    this.host.changed();
  }

  get canUndo(): boolean {
    const top = this.undos[this.undos.length - 1];
    return Boolean(top && (top.until === undefined || performance.now() < top.until));
  }

  undo(): void {
    const top = this.undos.pop();
    if (top && (top.until === undefined || performance.now() < top.until)) top.run();
  }

  // ------------------------------------------------------------------ keys

  /** A toolbox key was pressed. */
  key(action: ShortcutAction): void {
    switch (action) {
      case 'fixLine':
        return this.fixShown();
      case 'skipSilences':
        return this.toggleSilences();
      case 'coverBar': {
        const on = !this.cover.on;
        this.cover.set(on);
        this.host.flash(on ? t('subTools.cover.on', { key: this.keyText('coverBar') }) : t('subTools.cover.off'));
        if (this.vertical) this.placeColumn();
        return;
      }
      case 'verticalLine':
        return this.toggleVertical();
      case 'ownFullscreen':
        return void this.toggleFullscreen();
      case 'smallWindow':
        return void this.toggleSmall();
      default:
        return;
    }
  }

  private keyText(action: ShortcutAction): string {
    return displayKey(this.host.keyFor(action) ?? SHORTCUT_INFO[action].key);
  }

  // ------------------------------------------------------------------ every frame

  tick(): void {
    const now = performance.now();
    const at = this.host.now(); // W63
    this.signs.tick(at);
    this.spoken.tick(at, this.settings.markSaying || this.karaoke);
    if (now - this.offerAt > 700) this.updateOffer(now);
    const since = this.lastTick ? Math.min(now - this.lastTick, 1000) : 0;
    this.lastTick = now;
    const video = this.host.video;
    if (!video.paused) {
      this.playedMs += since * (video.playbackRate || 1);
      this.markSeen();
      this.silences();
    }
    this.keepPace(at); // W70
    this.updateMap(false);
    this.keepClear(now); // W71
    if (this.vertical) {
      // At once when the word panel's drawer opens or closes over the picture, else twice a second.
      const drawer = this.host.drawerInside();
      if (drawer !== this.drawerWas || now - this.placedAt > 500) {
        this.drawerWas = drawer;
        this.placeColumn();
      }
    }
  }

  // ------------------------------------------------------------------ W63: signs and songs, the word being said

  /** The line showing is a song with timed syllables (a file of nothing but songs): always marked. */
  private karaoke = false;

  /** SUB-23: the track's signs and songs, drawn at their places in the picture. */
  setAside(cues: readonly Cue[]): void {
    this.signs.setCues(cues);
  }

  /** ACQ-09: the line was drawn (again). */
  lineDrawn(cue: Cue | undefined, tokens: readonly Token[] | undefined): void {
    this.karaoke = cue?.role === 'song';
    this.spoken.set(cue, tokens);
  }

  /** The overlay steps aside for an advert, or comes back. */
  setAway(away: boolean): void {
    this.away = away;
    this.updateMap(true);
  }

  // ------------------------------------------------------------------ W70: slowing and hiding lines (pace.ts)

  /** Which lines are fast or full of new words; worked out again now and then, as words become known. */
  private get lineSpeeds() {
    const cues = this.host.cues();
    const now = performance.now();
    if (this.speeds?.cues !== cues || now - this.speeds.at > 15_000) {
      this.speeds = { cues, at: now, fast: this.speeds?.cues === cues ? this.speeds.fast : fastLines(cues), dense: this.settings.slowDense ? new Set(this.host.scores().filter(isHard).map((s) => s.index)) : new Set() };
    }
    return this.speeds;
  }

  /** SUB-19: this line a little slower, the next one as before. */
  private keepPace(now: number): void {
    if (!this.settings.slowDense || this.paceOff) return;
    if (this.host.busy() || this.fast || this.host.video.paused) return this.host.video.paused ? undefined : this.pace.end();
    const line = this.host.at(now);
    const cue = this.host.cues()[line];
    const { dense, fast } = this.lineSpeeds;
    if (!this.pace.at(cue ? line : -1, cue ? slowdown(cue, dense.has(line), fast.has(line)) : 1) || this.paceTold) return;
    this.paceTold = true;
    // Said once per video, with the way out: nothing changes the speed unasked without a word.
    this.host.toast(t('comfort.pace.slowed'), () => {
      this.paceOff = true;
      this.pace.end();
    });
  }

  /** The learner's own speed counts from here (a slow replay is about to keep it). */
  endPace(): void {
    this.pace.end();
  }

  /** SUB-09: whether this line may stay hidden; lines whose words' figures are not here yet show. */
  mayHide(index: number): boolean {
    if (!this.settings.hideKnown) return false;
    this.askEars(index);
    const keys = this.host.knownLine?.(index);
    if (!keys?.length || this.lineSpeeds.fast.has(index)) return false;
    if (!keys.every((k) => (this.ears.get(k) ?? 0) >= EAR_ENOUGH)) return false;
    if (!this.hideTold) {
      this.hideTold = true;
      this.host.flash(t('comfort.hide.told', { key: this.keyText('revealLine') }), 5000);
    }
    return true;
  }

  /** A line was missed by ear: its words' figures are asked for again. */
  missedByEar(keys: readonly string[]): void {
    for (const k of keys) this.ears.delete(k);
  }

  /** The figures of this line's words and of the next few lines'. */
  private askEars(index: number): void {
    if (index === this.earsAhead) return;
    this.earsAhead = index;
    const ask = new Set<string>();
    for (let i = Math.max(0, index); i < index + 6; i++) for (const k of this.host.knownLine?.(i) ?? []) if (!this.ears.has(k)) ask.add(k);
    if (!ask.size) return;
    callModule<Record<string, number>>({ type: 'comfort:ear', lang: this.host.lang, keys: [...ask] }).then(
      (ears) => { for (const [k, v] of Object.entries(ears)) this.ears.set(k, v); },
      () => {},
    );
  }

  // ------------------------------------------------------------------ W63 (SUB-79): listen-first per kind of line

  /** With listen-first, this line shows as it is said: a song or a sound, while the learner lets those through. */
  atOnce = (index: number): boolean => this.settings.songsAtOnce && this.isGap(index);

  /** With listen-first, the translation waits for the end of its line too. */
  get holdTranslation(): boolean {
    return this.settings.holdTranslation;
  }

  // ------------------------------------------------------------------ W63 (DISC-03): getting ready

  private updateOffer(now: number): void {
    const offer = this.offer;
    if (!offer || offer.done || !this.offerAllowed || !this.settings.offerReady) return;
    this.offerAt = now;
    const video = this.host.video;
    // Past the start: no need to look at the lines any more.
    if (video.currentTime * 1000 > START_MS) return offer.close();
    const scores = this.host.scores();
    const { ratio, offsetMs } = this.host.timing();
    const first = this.host.cues()[0];
    offer.update({
      atMs: video.currentTime * 1000,
      durationMs: video.duration * 1000,
      paused: video.paused,
      firstLineMs: first && first.startMs * ratio + offsetMs,
      unknown: scores.reduce((n, s) => n + s.unknown, 0),
    });
  }

  /** The learner asked: the video waits while they are away, and goes on when they are back if it was playing. */
  private async getReady(): Promise<void> {
    const video = this.host.video;
    const playing = !video.paused;
    try {
      await this.host.ready!.open();
      this.resumeOnReturn = playing;
      if (playing) video.pause();
    } catch {
      this.host.flash(t('watchMore.ready.failed'), 4000);
    }
  }

  private onReturn = (): void => {
    if (document.visibilityState !== 'visible' || !this.resumeOnReturn) return;
    this.resumeOnReturn = false;
    void this.host.video.play().catch(() => {});
  };

  private neverReady(): void {
    const series = this.host.ready?.series();
    if (!series) return;
    void offerReadyFor(series, false).catch(() => {});
    this.host.toast(t('watchMore.ready.neverDone'), () => void offerReadyFor(series, true).catch(() => {}));
  }

  // ------------------------------------------------------------------ SUB-24: skipping silences

  private get silencesOn(): boolean {
    return silencesOn(this.settings.silences.when, this.seenBefore, this.forVideo);
  }

  private toggleSilences(): void {
    this.forVideo = !this.silencesOn;
    if (!this.forVideo) this.endFast();
    const key = this.keyText('skipSilences');
    this.host.flash(this.forVideo ? t(this.settings.silences.how === 'fast' ? 'subTools.silences.fastOn' : 'subTools.silences.on', { key }) : t('subTools.silences.off'), 2500);
  }

  private onSeeking = (): void => {
    if (this.selfSeek) return;
    this.lastSeekAt = performance.now();
    this.endFast();
  };

  private isGap(i: number): boolean {
    const cues = this.host.cues();
    if (this.gapsFor !== cues) {
      this.gapsFor = cues;
      const written = this.writtenLines();
      this.gapLines = new Set();
      cues.forEach((c, n) => {
        const w = written?.[findCueIndex(written as Cue[], c.startMs + 1)];
        if (gapLine(c, w?.text)) this.gapLines.add(n);
      });
    }
    return this.gapLines.has(i);
  }

  private silences(): void {
    const fast = this.fast;
    if (!this.silencesOn || this.host.busy() || performance.now() - this.lastSeekAt < AFTER_SEEK_MS) {
      if (fast) this.endFast();
      return;
    }
    const cues = this.host.cues();
    const now = this.host.now();
    const gap = gapAt(cues, now, this.settings.silences.minGapS * 1000, (i) => this.isGap(i));
    if (this.settings.silences.how === 'fast') {
      if (gap && !fast) {
        this.fast = { rate: this.host.video.playbackRate };
        this.host.video.playbackRate = Math.max(FAST_RATE, this.fast.rate);
      } else if (!gap && fast) this.endFast();
      return;
    }
    if (!gap || this.declined.has(gap.toMs)) return;
    this.skip(gap);
  }

  private skip(gap: Gap): void {
    const video = this.host.video;
    const from = video.currentTime;
    const { ratio, offsetMs } = this.host.timing();
    const to = (landing(gap) * ratio + offsetMs) / 1000;
    if (!(to > from + 1)) return;
    this.selfSeek = true;
    seekVideo(video, to);
    setTimeout(() => (this.selfSeek = false), 300);
    const seconds = Math.round(to - from);
    const back = () => {
      this.declined.add(gap.toMs);
      this.selfSeek = true;
      seekVideo(video, from);
      setTimeout(() => (this.selfSeek = false), 300);
    };
    this.pushUndo({ run: back, until: performance.now() + SKIP_UNDO_MS });
    this.host.toast(t('subTools.silences.skipped', { count: seconds }), back);
  }

  private endFast(): void {
    if (!this.fast) return;
    this.host.video.playbackRate = this.fast.rate;
    this.fast = null;
  }

  private onEnded = (): void => {
    this.playedMs = Number.MAX_SAFE_INTEGER;
    this.markSeen();
  };

  /** A title played for most of its length counts as watched: next time is a rewatch. */
  private markSeen(): void {
    const key = this.host.titleKey;
    const duration = this.host.video.duration;
    if (this.markedSeen || !key || !(duration > 0) || !Number.isFinite(duration)) return;
    if (this.playedMs < duration * 1000 * SEEN_SHARE) return;
    this.markedSeen = true;
    void updateToolboxMemory((m) => {
      m.seen[key] = Date.now();
    }).catch(() => {});
  }

  // ------------------------------------------------------------------ W71: above the player's own controls

  private readonly controls: ControlsWatch;
  private clearedAt = 0;
  private clearPx = 0;

  /** The line moves up while the player's controls show under it. Never under the pointer or while a word is open. */
  private keepClear(now: number): void {
    const moved = this.pointerAt > this.clearedAt;
    if (now - this.clearedAt < (moved ? 60 : 200)) return;
    this.clearedAt = now;
    const { frame, stack } = this.host;
    if (stack.matches(':hover') || frame.querySelector('.popup.open')) return;
    const px = this.controls.clear(frame.getBoundingClientRect(), now, this.pointerAt);
    if (px === this.clearPx) return;
    this.clearPx = px;
    frame.style.setProperty('--mitaii-clear', `${px}px`);
  }

  // ------------------------------------------------------------------ SUB-15: the difficulty map

  private onPointer = (event: PointerEvent): void => {
    const now = performance.now();
    if (now - this.pointerChecked < 150) return;
    this.pointerChecked = now;
    const r = this.host.video.getBoundingClientRect();
    if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) this.pointerAt = now;
  };

  private updateMap(force: boolean): void {
    const now = performance.now();
    const on = this.settings.difficultyMap;
    const transcriptOpen = this.host.transcript.open;
    const wanted = on && !this.vertical && (this.host.video.paused || now - this.pointerAt < MAP_AFTER_POINTER_MS);
    if (on && (wanted || transcriptOpen) && (force || now - this.mapAt > 2000)) {
      this.mapAt = now;
      const scores = this.host.scores();
      const duration = this.durationMs(scores);
      this.map.update(scores, duration);
      this.transcriptMap.update(scores, duration);
    }
    // W63 (SUB-82): the site's own bar shows the same strip. Seldom: it changes only as the learner learns.
    // W71: sooner while the learner looks at a player whose bar was not built yet, so our own map does not come first.
    if (force || now - this.siteBarAt > (wanted && !this.siteBar.shown ? 1000 : 5000)) {
      this.siteBarAt = now;
      const scores = on && !this.away ? this.host.scores() : [];
      this.siteBar.draw(telling(scores) ? gradient(strip(scores, this.durationMs(scores), 200)) : 'none');
    }
    // W71: once is enough. Where the site's bar has the strip, its hard parts are buttons in the transcript.
    this.map.el.hidden = !wanted || this.map.empty || this.siteBar.shown;
    this.transcriptMap.el.hidden = !on || this.transcriptMap.empty;
    if (!this.map.el.hidden || !this.transcriptMap.el.hidden) {
      const at = this.host.video.currentTime * 1000;
      this.map.position(at);
      this.transcriptMap.position(at);
    }
  }

  private durationMs(scores: readonly LineScore[]): number {
    const d = this.host.video.duration;
    if (d > 0 && Number.isFinite(d)) return d * 1000;
    return scores.reduce((m, s) => Math.max(m, s.endMs), 0);
  }

  /** Go to a time on the video's clock (the map, the transcript as written); playing stays as it was. */
  jumpVideo(ms: number): void {
    seekVideo(this.host.video, Math.max(0, ms) / 1000);
  }

  // ------------------------------------------------------------------ SUB-26: top to bottom

  get vertical(): boolean {
    return verticalFor(this.host.lang, this.settings.vertical);
  }

  private toggleVertical(): void {
    if (!mayBeVertical(this.host.lang)) return this.host.flash(t('subTools.vertical.notHere'));
    const vertical = toggleVertical(this.settings.vertical, this.host.lang);
    this.settings = { ...this.settings, vertical };
    this.applyVertical();
    void saveToolbox({ vertical }).catch(() => {});
    this.host.flash(t(this.vertical ? 'subTools.vertical.on' : 'subTools.vertical.off'));
  }

  private applyVertical(): void {
    const on = this.vertical;
    this.host.frame.classList.toggle('vertical', on);
    if (on) this.placeColumn();
  }

  private placeColumn(): void {
    this.placedAt = performance.now();
    const r = this.host.frame.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const p = columnPlace(r.width, r.height, { drawerInside: this.host.drawerInside(), cover: this.cover.on ? this.cover.current : null });
    const s = this.host.stack.style;
    s.setProperty('--v-right', `${p.right}px`);
    s.setProperty('--v-top', `${p.top}px`);
    s.setProperty('--v-height', `${p.maxHeight}px`);
  }

  // ------------------------------------------------------------------ SUB-74: fullscreen with the line

  private async toggleFullscreen(): Promise<void> {
    const result = await this.fullscreen.toggle();
    if (result === 'refused') return this.host.flash(t('subTools.fullscreen.refused'));
    if (result === 'entered' && (await onceFor(`fullscreen-on:${siteKey(location.hostname)}`).catch(() => false))) {
      this.host.flash(t('subTools.fullscreen.on', { key: this.keyText('ownFullscreen') }), 3500);
    }
  }

  // W70 (PLAT-14): a small window on top with the video and the line.
  private async toggleSmall(): Promise<void> {
    if (!this.small.open && document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    const result = await this.small.toggle();
    if (result === 'refused') return this.host.flash(t('comfort.pip.refused'), 5000);
    if (result === 'opened' && (await onceFor('pip-on').catch(() => false))) this.host.flash(t('comfort.pip.on', { key: this.keyText('smallWindow') }), 4000);
  }

  /** The browser's own small window shows only the picture: say once how to have the line there, where that is possible. */
  private onNativePip = (): void => {
    if (!SmallWindow.possible) return;
    void onceFor('pip-native').then((first) => first && this.alive && this.host.notify(t('comfort.pip.native', { key: this.keyText('smallWindow') }), undefined, 12_000)).catch(() => {});
  };

  /** The browser's own fullscreen showed the bare video: once per site, say how to have the line there. */
  private onFullscreen = (): void => {
    if (!this.fullscreen.bareVideo) return;
    void onceFor(`fullscreen:${siteKey(location.hostname)}`)
      .then((first) => {
        if (!first || !this.alive) return;
        const say = () => {
          if (document.fullscreenElement === this.host.video) return;
          document.removeEventListener('fullscreenchange', say);
          this.host.notify(t('subTools.fullscreen.bare', { key: this.keyText('ownFullscreen') }), undefined, 12_000);
        };
        // Nothing of ours shows over the bare video: said once it is left.
        document.addEventListener('fullscreenchange', say);
      })
      .catch(() => {});
  };

  // ------------------------------------------------------------------ SUB-67: copy-protected video

  private async protectedNote(): Promise<void> {
    if (!this.alive || !(await onceFor(`drm:${siteKey(location.hostname)}`).catch(() => false))) return;
    this.host.notify(t('subTools.drm.title'), t(drmNoteKey(IS_FIREFOX)), 15_000);
  }

  // ------------------------------------------------------------------ ACQ-08: machine-made lines

  /** What made the track showing (its kind and origin, from the subtitle list). */
  /** Returns whether the kind changed (the line's shading of doubtful words then needs drawing again). */
  setTrack(info: { kind?: string; origin?: string } | undefined): boolean {
    const kind = machineKind(info);
    const changed = kind !== this.machine;
    this.machine = kind;
    this.machineTag.hidden = !this.machine;
    this.tagText();
    return changed;
  }

  private tagText(): void {
    if (!this.machine) return;
    this.machineTag.textContent = t(this.machine === 'speech' ? 'subTools.machine.speech' : 'subTools.machine.picture');
    const long = t(this.machine === 'speech' ? 'subTools.machine.speechLong' : 'subTools.machine.pictureLong');
    this.machineTag.title = long;
    this.machineTag.setAttribute('aria-label', long);
  }

  /** Tokens of line `index` speech recognition was unsure of (none unless the setting and the track allow). */
  doubtful(index: number, tokens: readonly Token[]): Set<number> | undefined {
    if (!this.settings.shadeDoubtful) return undefined;
    const out = this.doubtIn(index, tokens);
    return out?.size ? out : undefined;
  }

  /** The doubtful tokens of a line of a speech-recognition track whose confidences say something. */
  private doubtIn(index: number, tokens: readonly Token[]): Set<number> | undefined {
    if (this.machine !== 'speech') return undefined;
    const cues = this.host.cues();
    if (this.confidenceFor !== cues) {
      this.confidenceFor = cues;
      this.confident = confidenceUseful(cues as Cue[]);
    }
    const cue = cues[index];
    return this.confident && cue ? doubtfulTokens(cue, tokens) : undefined;
  }

  /** ACQ-08: what a card mined from line `index` says about where it came from. */
  sceneFlags(index: number, tokens: readonly Token[] | undefined): { machine?: MachineKind; doubtful?: true } {
    if (!this.machine) return {};
    // Whatever the shading setting says: the card is told.
    const doubt = Boolean(tokens && this.doubtIn(index, tokens)?.size);
    return { machine: this.machine, ...(doubt && { doubtful: true as const }) };
  }
}
