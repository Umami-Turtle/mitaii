/**
 * The interactive subtitle line shown over a video. Site adapters create one, hand it
 * cues, and it takes care of analysis, rendering, lookups, word-state tracking, the
 * keyboard, and the panels it opens (transcript, shortcuts, end-of-episode sweep).
 */
import { GLANCE_MS, isNonSpeech, likelyUnderstandable, type Cue, type Entry, type KnowledgeState, type Token } from '@mitaii/engine/view';
import { LineCapture } from './capture.ts';
import type { MineRequest, SceneSource } from './cards.ts';
import { h } from './dom.ts';
import { callModule } from './modules/types.ts';
import { send, type MineUndo } from './protocol.ts';
import { formatOffset, genderClass, LINE_GENDER_COLOURS, type Appearance } from './overlay-appearance.ts';
import { AiLookahead } from './ai-lookahead.ts';
// W58: follow-up questions, machine and literal translations, preparing a whole video (lib/ai).
import { buildJobs } from './ai/batch.ts';
import { BatchView } from './ai/batch-view.ts';
import { ChatView } from './ai/chat-view.ts';
import { callAi } from './ai/client.ts';
import { AI_TOOLS_CSS, AiLineTools } from './ai/line-tools.ts';
import { CheatSheet, EndCard, ExplainPanel, Sweep, Transcript, type SweepWord } from './overlay-panels.ts';
import { errorText, failure } from './errors.ts';
import { t, onLocaleChange } from './i18n/core.ts';
import { perf } from './perf.ts';
import { dialogueDashes, overlappingSpeech } from './review/flags.ts';
import { actionFor, displayKey, isModifierOnly, keyHint, keyName, resolveKeys, SHORTCUT_INFO, siteKey, type ShortcutAction } from './shortcuts.ts';
import { pageProfile } from './adapters/profiles/use.ts'; // W71
import { StudyGuess } from './overlay/guess.ts'; // W64 (DICT-13)
import type { Guess } from './review/guess.ts'; // W64
import { DEFAULT_WATCHING, modeSettings, siteMemory, type ModeSettings, type WatchSettings } from './watching.ts';
import css from './overlay.css?inline';
import { focusedByPointer, trackPointerFocus, WORD_POPUP_CSS, WordPopup } from './word-popup.ts';
import { activeSense } from './dictionaries/render.ts';
import type { ResplitReply } from './overlay/handler.ts';
import { EntryLookahead } from './overlay/lookahead.ts';
import { warmOnReturn } from './packs/warm.ts'; // W75 (PLAT-18)
import { comprehensionOfVideo } from './onboarding/messages.ts';
import { applySpacing, knownShare, spacingGap } from './lang-details/spacing.ts'; // W57 (LANG-54)
import { nextSenseStep } from './lang-details/facts.ts'; // W57 (LANG-37)
import { asTwin, twinKeys } from './lang-details/german-twins.ts'; // W60 (KNOW-15)
import { hintsOf } from './lang-details/ruby.ts'; // W61 (LANG-64)
import { withRubyReading } from './reader/words.ts'; // W57 (LANG-37)
import { ensureOverlayI18n, formatDecimal } from './overlay/i18n.ts';
import { normalizeOverlayWords, OVERLAY_WORDS_DEFAULTS, type OverlayWordSettings } from './overlay/settings.ts';
import { coach } from './coach/index.ts'; // W47 (ONB-09)
import { watchingFor } from './per-language.ts'; // W47 (UX-11)
import { LINE_TONE_COLOURS, lineReading, toneSpans } from './lang-details/tones.ts'; // W37 (LANG-53)
import { markedInLine, plainOffset } from './lang-details/grammar.ts'; // W62
import { seekVideo } from './site-player.ts'; // W33 (SUB-41): Netflix seeks through its player
import { exposureCounts, pageConditions } from './knowledge/exposure.ts'; // W35 (KNOW-09)
import { WatchTracker, wordOf } from './knowledge/watch.ts'; // W35 (DISC-04)
import { expressionKeys, gapMarks, MARKS_CSS, wordMarks } from './knowledge/marks.ts'; // W54 (KNOW-16, SRS-15)
import { followLens, inGrammar, lensMet } from './knowledge/grammar/lens.ts'; // W73 (KNOW-17)
import { fadingWords, openProgress, saveWatch } from './knowledge/messages.ts'; // W35
import { withPlace } from './library/place.ts'; // W55 (DISC-09)
import { alignParts, canResplit, countUnknown, fades, insideExpression, mineTarget, readingText, ResplitGesture, sameExpression, type Span } from './overlay/words.ts';
import { listenView, missedTarget, MISSED_AGAIN_MS, MISSED_BACK_MS, phraseTarget, snapToWords, soundOnly, speakerLabel, stepLine } from './overlay/lines.ts'; // W44
import { bookmarkedCues, type LineBookmark, type NewBookmark } from './bookmarks.ts'; // W44 (SUB-18)
import { aroundOf, sceneExtras } from './mining/around.ts'; // W51 (MINE-08, MINE-20)
import { finishEpisode, openEpisode, saveEpisode, undoBulk, type BulkMade } from './mining/episode.ts'; // W51 (MINE-13, MINE-22)
import type { PhraseReply } from './overlay/handler.ts'; // W44 (SUB-17)
import { recordLookup } from './dictionaries/history-client.ts'; // W45 (DICT-16)
import { SubtitleTools } from './overlay/tools.ts'; // W53: the subtitle toolbox
import { Couch } from './overlay/couch.ts'; // W71 (SUB-21)
import { cursorStep, romanOver, textDirection } from './overlay/direction.ts'; // W56 (LANG-07, LANG-11)
import { ownsKey } from './overlay/cover-bar.ts'; // W53
import { LineTimes, matchingCue, splitAside } from './overlay/aside.ts'; // W63 (SUB-23)
import { spokenSpan } from './overlay/spoken.ts'; // W63 (ACQ-09)
import { byFinger, TouchGestures, type TouchAt } from './touch.ts'; // W70 (UX-06)
import { wordActions } from './touch-actions.ts';
import { dockAt, placeNotes } from './overlay/layout.ts'; // W70
import { easyFontIn, loadEasyFont } from './easy-font.ts'; // W70 (UX-12)
import { fontStack } from './line-font.ts'; // W70 (UX-13)
import type { PanelAction } from './word-popup.ts'; // W70

/** Lines analysed per request; small enough that the first reply is quick. */
const BATCH = 40;
/** A line must stay up this long while playing before its words count as seen. */
const EXPOSURE_MS = 600;
/** How long the note about a saved card, and its undo, stay up. */
const TOAST_MS = 6000;
/** Steps of the timing keys. */
const NUDGE_MS = 100;
const NUDGE_LARGE_MS = 1000;
const FLASH_MS = 1800;
/** Auto-pause this close to the end of a line, so the last word is still heard. */
const PAUSE_LEAD_MS = 60;
/** Two-point sync: the two lines must be at least this far apart to give a trustworthy speed. */
const SYNC_MIN_SPAN_MS = 60_000;

/** States of words the learner does not know yet. */
const UNKNOWN: ReadonlySet<KnowledgeState> = new Set(['new', 'seen', 'lookedUp']);
/** A line is prepared for mining (its picture chosen and encoded) once it is this far through (MINE-02). */
const PREPARE_AT = 0.7;
/** A click this soon after a drag across the line belongs to the drag, not to a word. */
const DRAG_CLICK_MS = 400;
/** DISC-01: the end card is shown once this share of the lines has been on screen while playing… */
const END_CARD_WATCHED = 0.6;
/** …and stays up this long unless closed. */
const END_CARD_MS = 20_000;

/**
 * Percent for showing, never rounded up to 100 while a word is unknown: the rule of `percentOf` in
 * lib/onboarding/strings.ts, which the toolbar popup uses (a test keeps the two the same). Not
 * imported from there: that module brings every page's texts into the content script.
 */
export function endCardPercent(ratio: number): number {
  const p = Math.round(ratio * 100);
  return p === 100 && ratio < 1 ? 99 : p;
}

/** A token carrying the meaning the learner picked for its card; the word popup highlights it (`activeSense`). */
type SenseToken = Token & { sense?: number };

/** Parts of speech never offered as words to learn: names and numbers. */
const NOT_VOCABULARY = /^(name|propn|proper|num|number|symbol|punct)/i;

export interface OverlayOptions {
  video: HTMLVideoElement;
  /** Element the overlay is placed in; must be positioned and cover the video. */
  mount: HTMLElement;
  lang: string;
  /** What is playing, for the cards mined from it. Without it nothing can be mined. */
  source?: () => Omit<SceneSource, 'startMs' | 'endMs'>;
  /** Called when the learner changes the subtitle timing with a key. */
  onTiming?: (timing: Timing) => void;
  /** Called for the key that opens the subtitle manager. */
  onOpenManager?: () => void;
  /** Called when the learner drags the line somewhere else. */
  onPosition?: (position: { bottom: number; x: number } | undefined) => void;
  /** Called when the learner switches between watch and study mode with a key. */
  onToggleMode?: () => void;
  /**
   * DISC-01: when the learner started watching this video, for the end card's "before" figure
   * (`VideoSession.startedAt`). Without it no end card is shown.
   */
  watchStartedAt?: number;
  /** W63 (DISC-03): opens the two minutes of priming for this video; the series it belongs to. */
  ready?: { open(): Promise<unknown>; series(): string | undefined };
  /** W71 (ACQ-31): the name of the language the sound is in, when the site says it is not the one being learned. */
  otherSound?: () => string | undefined;
  /** W53: the title's key (lib/session.ts), under which the learner's fixes to its lines are kept (SUB-70). */
  fixesKey?: string;
}

/** Subtitle time → video time: `cueMs × ratio + offsetMs`. */
export interface Timing {
  offsetMs: number;
  /** Speed correction from two-point sync; 1 when none. */
  ratio: number;
}

interface Active {
  token: Token;
  el: HTMLElement;
  pinned: boolean;
  glanced: boolean;
  /** The word's state when its popup opened, before this very look changed it. */
  was: KnowledgeState;
}

/** W44: the same line in a newer copy of the cues: same words and speaker, starting at about the same time. */
function sameLine(a: Cue | undefined, b: Cue | undefined): boolean {
  return Boolean(a && b && a.text === b.text && a.speaker === b.speaker && Math.abs(a.startMs - b.startMs) < 500);
}

export class SubtitleOverlay {
  private readonly video: HTMLVideoElement;
  private readonly lang: string;
  private readonly host = h('div');
  private readonly root: ShadowRoot;
  private readonly frameEl = h('div', 'frame');
  private readonly stack = h('div', 'stack');
  private readonly grip = h('div', 'grip');
  private readonly line = h('div', 'line');
  private readonly translation = h('div', 'translation');
  private readonly message = h('div', 'message');
  private readonly drawer = h('div', 'drawer');
  private readonly popup: WordPopup;
  /** W64 (DICT-13): the guess before a word's meaning, in Study mode. */
  private readonly guess = new StudyGuess(
    (request) => callModule<Guess | null>({ type: 'reviews:guess', ...request }),
    () => this.fillPopup(),
  );
  private readonly toast = h('div', 'toast');
  /** W70: where messages and the first tips stand: never under an open panel, nor over the word (overlay/layout.ts). */
  private readonly notes = h('div', 'notes');
  private readonly transcript: Transcript;
  private readonly cheatSheet: CheatSheet;
  private readonly sweep: Sweep;
  private readonly explainPanel: ExplainPanel;
  private readonly endCard: EndCard;
  private endCardOffered = false;
  private endCardTimer = 0;
  private readonly stopTranslating: () => void;
  private readonly stopLens: () => void; // W73 (KNOW-17)
  private readonly stopWarming: () => void; // W75 (PLAT-18)
  private readonly ai: AiLookahead;
  // W58 (AI-06, AI-07, AI-08, AI-14)
  private readonly explainChat: ChatView;
  private readonly wordChat: ChatView;
  private readonly batchView: BatchView;
  private readonly aiLines: AiLineTools;
  /** Frames and the sound of lines for cards (MINE-01/04/05); only where cards can be saved. */
  private readonly capture: LineCapture | undefined;
  private readonly source: OverlayOptions['source'];
  private readonly options: OverlayOptions;
  /** Analysed lines by text, so reloading or extending a track does not analyse it again. */
  private readonly analysed = new Map<string, Token[]>();
  private timing: Timing = { offsetMs: 0, ratio: 1 };
  private translationOffsetMs = 0;
  private flashTimer = 0;
  private messageText = '';
  private watching: WatchSettings = DEFAULT_WATCHING;
  private mode: ModeSettings = modeSettings(DEFAULT_WATCHING);
  private keys = resolveKeys(DEFAULT_WATCHING.shortcuts);
  private readonly host_ = location.hostname;

  private cues: Cue[] = [];
  /** Called after lines arrive, so a page can hide its own captions at once rather than at its next scan. */
  onCuesSet?: () => void;
  private translated: Cue[] = [];
  private tokens: (Token[] | undefined)[] = [];
  /** Per line and token: an automatic class (name, number, interjection, junk), or null. */
  private classes: ((string | null)[] | undefined)[] = [];
  private readonly analysedClasses = new Map<string, (string | null)[]>();
  private states = new Map<string, KnowledgeState>();
  private shown = -2;
  private shownAt = 0;
  private exposed = new Set<number>();
  private pendingExposure = new Set<string>();
  private active: Active | null = null;
  private glanceTimer = 0;
  private hoverTimer = 0;
  private pausedByHover = false;
  /** When playback was paused by us or by a key, for the short rewind on resume. */
  private pausedAt = 0;
  private frame = 0;
  private frameOf: Window = window; // W70
  private flushTimer = 0;
  private alive = true;
  private hidden = false;
  private toastTimer = 0;
  private undo: { data: MineUndo; itemKey?: string } | null = null;
  private mining = false;
  /** W36 (MINE-24): cards saved since this page opened, shown in the mining toast. */
  private savedThisSession = 0;
  /** The word card saved last, while its note is up: V picks another of its meanings (MINE-23). */
  private lastCard: { id: string; entryId: number; sense: number; headword: string } | null = null;
  /** Lines already auto-paused at, so resuming does not pause again at once. */
  private autoPaused = new Set<number>();
  /** The line playing slowly, and the speed to go back to after it. */
  private slow: { index: number; rate: number } | null = null;
  private loopIndex = -1;
  private lineMasked = false;
  private syncPoint: { cueMs: number; videoMs: number } | null = null;
  private sweepOffered = false;
  private dragging = false;
  /** How the line's words are drawn beyond the watching settings: the Chinese reading (LANG-52). */
  private wordSettings: OverlayWordSettings = OVERLAY_WORDS_DEFAULTS;
  /** Dragging across characters to make them one word (LANG-50); only for languages without spaces. */
  private readonly resplittable: boolean;
  private readonly gesture = new ResplitGesture();
  private resplitDrag = false;
  private dragEndedAt = 0;
  /** The word the learner made last, while its note is up: the undo key takes it back. */
  private lastResplit: string | null = null;
  /** Which of a card and a re-split the undo key takes back. */
  private lastChange: 'card' | 'resplit' | 'tool' | null = null; // W53: 'tool'
  /** MINE-23: the meaning picked with the meaning key for the card of the open word, before saving. */
  private senseChoice: { token: Token; kind: 'word' | 'expression'; entryId: number; sense: number; count: number } | null = null;
  private readonly lookahead: EntryLookahead;
  /** Compound parts and expressions whose state was asked for (the analysis reports only the words'). */
  private readonly statesAsked = new Set<string>();
  /** The line whose picture was last prepared while it played. */
  private preparedLine = -1;
  /** W35 (DISC-04): what happened in this video session, for the post-watch summary. */
  private readonly watch: WatchTracker;
  /** W35 (KNOW-22): known words not met for so long that they may be fading (a faint underline). */
  private readonly fading = new Set<string>();
  private readonly fadingAsked = new Set<string>();
  /** W54 (SRS-15): words whose card is due today, drawn with a small dot. */
  private readonly due = new Set<string>();
  /** W35 (KNOW-09): whether the learner is watching, checked at most twice a second. */
  private engaged = { at: 0, yes: false };
  private lastTick = 0;

  // ---------------------------------------------------------------- W44: watching tools
  /** SUB-20: who says the line showing, quietly above it. */
  private readonly speakerEl = h('div', 'speaker');
  /** SUB-08: a line is being said whose text listen-first holds back. */
  private readonly heldEl = h('div', 'held', '• • •');
  /** SUB-08, SUB-16: lines shown in full while they play (the show key, "Didn't catch that"), held back or hidden otherwise. */
  private readonly early = new Set<number>();
  /** SUB-08: the line being said and held back, or -1. */
  private held = -1;
  /** SUB-16: the last "Didn't catch that", so a second press goes one line further back. */
  private missed: { at: number; index: number } | null = null;
  /** SUB-18: lines of this track the learner bookmarked. */
  private bookmarked = new Set<number>();
  /** SUB-17: what a drag across the line does: make characters one word (LANG-50), or pick a phrase (with Shift). */
  private dragKind: 'resplit' | 'phrase' = 'resplit';
  /** SUB-17: the phrase open in the word panel, its words in the line, and AI help's meaning for it. */
  private phrase: { token: Token; words: number[]; ai?: string } | null = null;
  /** W53: the subtitle toolbox (fixes, export, cover bar, difficulty map, silences, vertical lines, fullscreen…). */
  private readonly tools: SubtitleTools;
  /** W53 (ACQ-08): tokens of the line showing that speech recognition was unsure of. */
  private doubt: Set<number> | undefined;

  // ---------------------------------------------------------------- W63: several lines at once (SUB-23)
  /** Which lines play when; a track where nobody talks at the same time costs no more than before. */
  private times = new LineTimes([]);
  private translatedTimes = new LineTimes([]);
  /** The other lines said at the same time, above and below the main one (in the track's order). */
  private readonly over = h('div', 'others');
  private readonly under = h('div', 'others');
  private besideKey: string | undefined;
  /** One of several lines at once that the learner pointed at: it is the main line while it plays. */
  private picked = -1;

  // ---------------------------------------------------------------- W70: fingers (UX-06, SUB-80)
  /** The word open was opened with a finger: the panel has buttons instead of keys. */
  private byTouch = false;
  /** SUB-80: the word a long press opened; the next word tapped (or dragged to) ends a phrase begun there. */
  private phraseFrom: { line: number; start: number; end: number } | null = null;
  private readonly fingers: TouchGestures;
  private readonly resized: ResizeObserver | undefined;

  constructor(options: OverlayOptions) {
    this.video = options.video;
    this.lang = options.lang;
    this.source = options.source;
    this.options = options;
    this.watch = new WatchTracker({ lang: options.lang, host: location.hostname, title: () => document.title, save: (summary) => (this.saveEpisode(), saveWatch(withPlace(summary, this.video, this.source))) }); // W35; W51: the episode's lines with it; W55: the video and the moment (DISC-09)
    this.host.dataset.mitaii = 'overlay';
    this.host.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:59;';
    this.root = this.host.attachShadow({ mode: 'open' });
    this.popup = new WordPopup(options.lang, this.host, {
      // The popup's own Undo (KNOW-14) changed a word's state: recolour it.
      onStateChange: (key, state) => {
        this.states.set(key, state);
        this.restyle(key);
        this.fillPopup();
      },
      beside: () => this.tools?.vertical ?? false, // W53 (SUB-26): beside a line set top to bottom
      onRequestPin: () => this.pinOpen(), // W70 (UX-06): a tap on the quick popup
    });
    this.transcript = new Transcript(
      (i) => this.seekTo(i),
      () => this.transcript.toggle(false),
      { onEdit: (i, row) => this.tools.edit(i, row), onExport: (f) => this.tools.saveFile(f), onJumpMs: (ms) => this.tools.jumpVideo(ms) }, // W53
    );
    this.cheatSheet = new CheatSheet(() => this.cheatSheet.hide());
    this.sweep = new Sweep(
      (keys) => void this.markAll(keys),
      () => this.sweep.hide(),
    );
    this.capture = options.source ? new LineCapture(options.video, { otherSound: options.otherSound }) : undefined;
    this.explainPanel = new ExplainPanel(() => this.explainPanel.hide());
    this.endCard = new EndCard(() => this.hideEndCard(), () => void openProgress(this.watch.id).catch(() => {}), () => void openEpisode(this.watch.id).catch(() => {})); // W51: after watching
    this.ai = new AiLookahead(options.lang, (line) => {
      if (line === this.shown && this.active) this.fillPopup();
    });
    // W58: the chat under an explanation and under a word's AI meaning, and "prepare the whole video".
    this.explainChat = new ChatView({ ask: (r) => callAi(r), thread: (r) => callAi(r) });
    this.wordChat = new ChatView({ ask: (r) => callAi(r), thread: (r) => callAi(r) });
    this.batchView = new BatchView({ jobs: () => this.batchJobs(), estimate: (r) => callAi(r), run: (job) => callAi(job) });
    this.explainPanel.setTail(h('div', 'ai-explain-tail', this.explainChat.el, this.batchView.el));
    this.aiLines = new AiLineTools({
      lang: options.lang,
      translation: this.translation,
      title: () => this.source?.().title || document.title,
      officialAt: (i) => (this.cues[i] ? this.translationOf(this.cues[i]!)?.text.replace(/\n/g, ' ') : undefined),
      hasTrack: () => this.translated.length > 0,
      isShown: (i) => this.shown === i,
    });
    this.lookahead = new EntryLookahead((ids) => send({ type: 'entries', lang: this.lang, ids }));
    this.resplittable = canResplit(options.lang);
    this.grip.title = t('overlay.grip');
    // UX-01: the interface language comes from the background; open panels redraw when it changes.
    void ensureOverlayI18n();
    this.stopTranslating = onLocaleChange(() => this.retranslate());
    this.stopLens = followLens(() => { for (const el of this.line.querySelectorAll<HTMLElement>('.word')) el.classList.toggle('gram', inGrammar(this.tokens[this.shown] ?? [], Number(el.dataset.index))); }); // W73
    this.stack.append(this.grip, this.message, this.over, this.speakerEl, this.line, this.under, this.heldEl, this.translation, this.aiLines.el); // W44: speaker, held; W58: AI's translation tools
    this.speakerEl.hidden = true;
    this.heldEl.hidden = true;
    this.heldEl.setAttribute('aria-hidden', 'true');
    this.frameEl.append(this.stack, this.popup.el, this.drawer, this.transcript.el, this.cheatSheet.el, this.sweep.el, this.explainPanel.el, this.endCard.el, this.notes);
    this.notes.append(this.toast); // W70
    this.root.append(h('style', undefined, css + WORD_POPUP_CSS + AI_TOOLS_CSS + MARKS_CSS), this.frameEl); // W54: MARKS_CSS // W58: AI_TOOLS_CSS
    this.tools = new SubtitleTools({
      video: options.video,
      lang: options.lang,
      frame: this.frameEl,
      host: this.host, // W70 (PLAT-14)
      windowChanged: () => this.windowChanged(),
      stack: this.stack,
      line: this.line,
      transcript: this.transcript,
      titleKey: options.fixesKey,
      title: () => this.source?.().title || document.title,
      cues: () => this.cues,
      timing: () => this.timing,
      now: () => this.nowMs,
      reshow: () => this.setLines(this.tools.source),
      at: (ms) => this.times.at(ms), // W63
      redraw: () => (this.shown = -2),
      scores: () => this.lineScores(),
      knownLine: (index) => this.knownLine(index), // W70 (SUB-09)
      busy: () => this.loopIndex >= 0 || Boolean(this.slow),
      drawerInside: () => !this.drawer.hidden && !this.drawer.classList.contains('outside'),
      keyFor: (action) => this.keys.get(action),
      flash: (text, ms) => this.flash(text, ms),
      notify: (title, detail, ms) => this.notify(title, detail, undefined, ms),
      toast: (title, undo) => this.showToast(title, undefined, { label: t('overlay.undo'), key: 'undo', run: undo }),
      changed: () => (this.lastChange = 'tool'),
      ready: options.ready, // W63
    }); // W53
    coach.mount(this.notes, (action) => this.keys.get(action), () => this.settle()); // W47 (ONB-09)
    trackPointerFocus(this.root);
    this.line.lang = options.lang;
    this.line.dir = textDirection(options.lang); // W56 (LANG-07): Arabic, Hebrew, Persian… run right to left
    this.line.classList.toggle('resplittable', this.resplittable);
    options.mount.append(this.host);
    this.drawer.hidden = true;
    this.drawer.classList.toggle('outside', this.roomOutside());

    this.line.addEventListener('mouseover', (e) => this.onHover(e));
    this.line.addEventListener('mouseout', (e) => this.onHoverOut(e));
    this.line.addEventListener('click', (e) => this.onClick(e));
    // Drags across the line: re-splitting characters (LANG-50) and, with Shift, picking a phrase (SUB-17, W44).
    this.line.addEventListener('pointerdown', this.onPointerDown);
    this.line.addEventListener('pointermove', this.onPointerMove);
    this.line.addEventListener('pointerup', this.onPointerUp);
    this.line.addEventListener('pointercancel', this.onPointerCancel);
    for (const others of [this.over, this.under]) {
      others.lang = options.lang;
      others.addEventListener('mouseover', (e) => this.onOther(e, false));
      others.addEventListener('mouseout', () => clearTimeout(this.hoverTimer));
      others.addEventListener('click', (e) => this.onOther(e, true));
    } // W63 (SUB-23)
    this.stack.addEventListener('mouseleave', (e) => !byFinger(e) && this.leave());
    // W70 (UX-06): a tap is a glance, a long press is depth.
    this.fingers = new TouchGestures(this.stack, {
      wants: (at) => Boolean(this.fingerWord(at)),
      tap: (at) => this.tapWord(at),
      hold: (at) => this.holdWord(at),
      drag: (at) => this.dragPhrase(at),
      lift: (at, moved) => this.liftPhrase(at, moved),
      cancel: () => this.endSpanHint(),
    });
    window.addEventListener('pointerdown', this.onTapOutside, true);
    // Fullscreen, theatre mode, a turned phone, another zoom: the panel and the messages take their places again.
    this.resized = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
      if (this.active) this.dock(this.active.pinned);
      this.settle();
    });
    this.resized?.observe(this.frameEl);
    // The player under the line must not take a touch on it for its own (play, controls).
    for (const type of ['touchstart', 'touchend', 'pointerdown', 'pointerup'] as const) {
      this.root.addEventListener(type, (e) => {
        if (type.startsWith('touch') || (e as PointerEvent).pointerType === 'touch') e.stopPropagation();
      });
    }
    this.translation.addEventListener('click', () => this.translation.classList.toggle('revealed'));
    this.grip.addEventListener('pointerdown', (e) => this.startDrag(e));
    this.grip.addEventListener('dblclick', () => this.setPosition(undefined, true));
    // On the window, in the capture phase: ahead of the page's own key handlers.
    window.addEventListener('keydown', this.onKey, true);
    // W71 (SUB-21): couch mode, and a game controller.
    this.couch = new Couch({
      frame: this.frameEl,
      word: () => Boolean(this.active),
      ready: () => !this.hidden && this.cues.length > 0,
      act: (action) => {
        if (action === 'back') return this.closeTopPanel();
        if (action === 'leaveWord') return this.closePopup(), true;
        if (!this.allowed(action)) return false;
        this.run(action);
        return true;
      },
      say: (text, ms) => this.flash(text, ms),
      key: () => displayKey(this.keys.get('couchMode') ?? SHORTCUT_INFO.couchMode.key),
    });
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('keypress', this.onKeyUp, true);
    this.flushTimer = window.setInterval(() => {
      this.flushExposures();
      void this.watch.save(); // W35: every half minute while something changed
    }, 5000);
    window.addEventListener('pagehide', this.onPageHide); // W35
    this.stopWarming = warmOnReturn(options.lang, callModule); // W75 (PLAT-18)
    this.video.addEventListener('timeupdate', this.sync);
    this.video.addEventListener('seeked', this.onSeeked);
    this.video.addEventListener('play', this.onPlay);
    this.video.addEventListener('pause', this.onPause);
    this.video.addEventListener('ended', this.onEnded);
    this.tick();
  }

  /** W64 (DICT-13): the keys while a word's meaning is being guessed. */
  private guessKeys(): string {
    const show = this.keys.get('pinWord');
    return [keyHint('1–4', t('practiceContent.guess.choose')), show ? keyHint(show, t('practiceContent.guess.show')) : undefined].filter(Boolean).join(t('common.separator'));
  }

  /**
   * The key hints at the foot of the word popup, as the learner has the keys set (switched-off ones left out).
   * They say what the card key saves: the expression the word is part of, or the word (MINE-12), and which
   * meaning the card will use once one was picked (MINE-23).
   */
  private popupKeys(active: Active): string {
    const hint = (action: ShortcutAction, what: string) => {
      const key = this.keys.get(action);
      return key ? keyHint(key, what) : undefined;
    };
    const target = this.targetFor(active, false); // W44: a Shift-drag phrase too
    const expression = target?.kind === 'expression';
    const save = expression ? t('overlay.hint.saveExpression', { text: target.text }) : t('overlay.hint.save');
    const choice = this.senseChoice?.token === active.token ? this.senseChoice : undefined;
    const sense = target?.entryIds.length ? hint('nextSense', choice ? t('overlay.hint.meaning', { n: choice.sense + 1, count: choice.count }) : t('overlay.hint.pickMeaning')) : undefined;
    const parts = active.pinned
      ? [hint('mine', save), expression && hint('mineWord', t('overlay.hint.saveWord')), sense, hint('markKnown', t('overlay.hint.known')), hint('markIgnored', t('overlay.hint.ignore')), hint('markNew', t('overlay.hint.unknown')), keyHint('Escape', t('overlay.hint.close'))]
      : [t('overlay.hint.more'), hint('mine', save), hint('markKnown', t('overlay.hint.known'))];
    return parts.filter(Boolean).join(t('common.separator'));
  }

  /** What the card key would save for a word of the line showing (MINE-12). */
  private targetOf(token: Token, single: boolean) {
    const tokens = this.tokens[this.shown] ?? [];
    const index = tokens.indexOf(token);
    return index < 0 ? undefined : mineTarget(tokens, index, single);
  }

  /** How the line's words are drawn beyond the watching settings (Settings → General). */
  setWordSettings(saved: Partial<OverlayWordSettings>): void {
    // Fields added later (LANG-53's tones) take their defaults when a caller leaves them out.
    const settings = normalizeOverlayWords(saved);
    this.wordSettings = settings;
    // LANG-53: tone colours, like gender colours, are classes the host's flag turns on.
    this.host.dataset.tones = String(settings.toneColours);
    for (const [tone, colour] of Object.entries(LINE_TONE_COLOURS)) this.host.style.setProperty(`--tn-${tone}`, colour);
    this.shown = -2;
  }

  /** UX-01: the interface language changed; redraw what is showing in it. */
  private retranslate(): void {
    if (!this.alive) return;
    this.grip.title = t('overlay.grip');
    this.transcript.retranslate();
    this.cheatSheet.retranslate();
    this.sweep.retranslate();
    this.explainPanel.retranslate();
    this.endCard.retranslate();
    this.tools.retranslate(); // W53
    this.explainChat.retranslate(); // W58
    this.wordChat.retranslate();
    this.batchView.retranslate();
    this.aiLines.retranslate();
    this.heldEl.title = this.heldTitle(); // W44
    this.shown = -2; // W44: the speaker's label
    this.fillPopup();
  }

  destroy(): void {
    this.alive = false;
    this.stopTranslating();
    this.stopLens(); // W73
    this.stopWarming(); // W75
    clearTimeout(this.endCardTimer);
    this.frameOf.cancelAnimationFrame(this.frame);
    clearInterval(this.flushTimer);
    clearTimeout(this.glanceTimer);
    clearTimeout(this.hoverTimer);
    clearTimeout(this.toastTimer);
    clearTimeout(this.flashTimer);
    this.fingers.destroy(); // W70
    this.resized?.disconnect();
    window.removeEventListener('pointerdown', this.onTapOutside, true);
    window.removeEventListener('keydown', this.onKey, true);
    this.couch.destroy(); // W71
    window.removeEventListener('keyup', this.onKeyUp, true);
    window.removeEventListener('keypress', this.onKeyUp, true);
    this.video.removeEventListener('timeupdate', this.sync);
    this.video.removeEventListener('seeked', this.onSeeked);
    this.video.removeEventListener('play', this.onPlay);
    this.video.removeEventListener('pause', this.onPause);
    this.video.removeEventListener('ended', this.onEnded);
    if (this.slow) this.video.playbackRate = this.slow.rate;
    this.capture?.dispose();
    this.popup.destroy();
    this.flushExposures();
    window.removeEventListener('pagehide', this.onPageHide); // W35
    void this.watch.save(true);
    coach.unmount(this.notes); // W47 (ONB-09)
    this.tools.destroy(); // W53
    this.aiLines.dispose(); // W58
    this.host.remove();
  }

  /** W35 (DISC-04): the tab is closing or navigating away: keep the session's summary. */
  private onPageHide = (): void => {
    this.flushExposures();
    void this.watch.save(true);
  };

  /** W35 (KNOW-09): the learner is watching: tab visible, player on screen, line readable, window focused. */
  private watchingNow(): boolean {
    const at = performance.now();
    if (at - this.engaged.at > 500) this.engaged = { at, yes: exposureCounts(pageConditions(this.video, { masked: this.lineMasked, hidden: this.hidden })) };
    return this.engaged.yes;
  }

  /** Hide everything while the player shows something that is not the video, such as an advert. */
  setHidden(hidden: boolean): void {
    // Called on every change to the player, most of which are not adverts starting or
    // ending; redrawing for those would close a popup the learner is reading.
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    this.host.style.display = hidden ? 'none' : '';
    if (hidden) this.closePopup();
    this.tools.setAway(hidden); // W63 (SUB-82)
    this.shown = -2;
  }

  setMessage(text: string): void {
    this.messageText = text;
    if (this.flashTimer) return;
    this.message.textContent = text;
    this.message.hidden = !text;
    this.settle(); // W70
  }

  /** Show a note for a moment, then put back whatever message was there. */
  flash(text: string, ms = FLASH_MS): void {
    clearTimeout(this.flashTimer);
    this.message.textContent = text;
    this.message.hidden = false;
    this.settle(); // W70
    this.flashTimer = window.setTimeout(() => {
      this.flashTimer = 0;
      this.setMessage(this.messageText);
    }, ms);
  }

  /** A note with an action button (such as Undo), in the toast. */
  notify(title: string, detail?: string, action?: { label: string; run: () => void }, ms = TOAST_MS): void {
    this.showToast(title, detail, action, ms);
  }

  get hasCues(): boolean {
    return this.cues.length > 0;
  }

  get offset(): number {
    return this.timing.offsetMs;
  }

  get currentTiming(): Timing {
    return { ...this.timing };
  }

  /** W63 (ACQ-23): the video's sound, where cards record it. */
  get hearing(): LineCapture | undefined {
    return this.capture;
  }

  /**
   * W64 (LISTEN-08): the picture is off (the player page): the line and its translation are hidden, and the
   * show key brings back the line being said, only that one.
   */
  private soundOnly = false;
  setSoundOnly(on: boolean): void {
    if (on === this.soundOnly) return;
    this.soundOnly = on;
    this.lineMasked = on;
    this.early.clear();
    this.line.classList.toggle('masked', on);
    this.host.toggleAttribute('data-sound-only', on);
    this.besideKey = undefined;
  }

  get currentCues(): Cue[] {
    return this.cues;
  }

  setOffset(ms: number, translationMs = this.translationOffsetMs): void {
    this.setTiming({ ...this.timing, offsetMs: ms }, translationMs);
  }

  setTiming(timing: Timing, translationMs = this.translationOffsetMs): void {
    this.timing = { offsetMs: Math.round(timing.offsetMs), ratio: timing.ratio || 1 };
    this.translationOffsetMs = Math.round(translationMs);
    this.shown = -2;
    this.transcript.setCues(this.cues, (c) => this.toVideo(c.startMs));
    this.sync();
  }

  setAppearance(a: Appearance): void {
    this.host.style.setProperty('--mitaii-scale', String(a.scale));
    this.host.style.setProperty('--mitaii-bottom', `${a.bottom}%`);
    this.host.style.setProperty('--mitaii-bg', `rgba(8, 8, 8, ${a.background})`);
    this.applyPosition();
  }

  /** Apply the watching settings: mode, colours, theme, line style, shortcuts, this site's memory. */
  setWatching(w: WatchSettings): void {
    w = watchingFor(w, this.lang); // W47 (UX-11): this language's own values
    this.watching = w;
    this.mode = modeSettings(w);
    this.keys = resolveKeys(w.shortcuts, this.host_);
    const s = this.host.style;
    s.setProperty('--a', w.colours.monochrome ? '#f2f2f2' : w.colours.fresh);
    s.setProperty('--b', w.colours.monochrome ? '#f2f2f2' : w.colours.learning);
    s.setProperty('--mitaii-font', fontStack(w.line, this.lang)); // W70 (UX-13): the language's own fonts first
    s.setProperty('--mitaii-lang-size', String(w.line.size ?? 1)); // W70 (UX-13)
    if (w.line.font === 'easyRead') void loadEasyFont(); // W70 (UX-12)
    s.setProperty('--mitaii-outline', `${w.line.outline}px`);
    s.setProperty('--mitaii-tscale', String(w.line.translationScale));
    this.host.dataset.theme = w.theme;
    this.host.dataset.mono = String(w.colours.monochrome);
    // LANG-23: nouns always carry their gender's class; the host's flag turns the colours on.
    this.host.dataset.gender = String(w.colours.gender);
    for (const [g, colour] of Object.entries(LINE_GENDER_COLOURS)) s.setProperty(`--g-${g}`, colour);
    this.translation.classList.toggle('clear', !this.mode.blurTranslation);
    // W44 (UX-05): the easy-to-read font also spaces letters and words, in the line and the word panel.
    this.host.dataset.easyRead = String(w.line.font === 'easyRead');
    this.heldEl.title = this.heldTitle();
    this.applyPosition();
    this.shown = -2;
  }

  /** W44 (SUB-08): what the sign of a line held back by listen-first says when pointed at. */
  private heldTitle(): string {
    return t('watchTools.held', { key: displayKey(this.keys.get('revealLine') ?? SHORTCUT_INFO.revealLine.key) });
  }

  /** The playhead on the subtitles' own clock. */
  private get nowMs(): number {
    return (this.video.currentTime * 1000 - this.timing.offsetMs) / this.timing.ratio;
  }

  /** A subtitle time on the video's clock. */
  private toVideo(cueMs: number): number {
    return cueMs * this.timing.ratio + this.timing.offsetMs;
  }

  setTranslation(cues: Cue[]): void {
    this.translated = splitAside(cues).lines; // W63 (SUB-23): the translation's signs and songs stay out of the line's
    this.translatedTimes = new LineTimes(this.translated);
    this.aiLines.reset(); // W58: literal translations are compared with this track
    // W44: a word panel open on the line stays open; only the translation under it is put right.
    if (this.active && this.shown >= 0 && this.cues[this.shown]) this.showTranslation(this.cues[this.shown]!);
    else this.shown = -2;
  }

  /** Show these cues and start analysing them, nearest to the playhead first. */
  setCues(cues: Cue[]): void {
    // W63 (SUB-23): signs and songs of a styled file go to their own places in the picture.
    const { lines, aside } = splitAside(cues);
    this.tools.setAside(aside);
    this.setLines(lines);
  }

  private setLines(cues: Cue[]): void {
    cues = this.tools.fix(cues); // W53 (SUB-70): the learner's fixes laid over the lines
    // W44: subtitles read from the picture (lib/ocr) come again whenever a read changes, also while paused.
    // The line on screen, unchanged in them, is kept as it is: an open word panel must not close by itself.
    const before = this.cues[this.shown];
    const beforeTokens = this.tokens[this.shown];
    const keep = this.shown >= 0 && sameLine(before, cues[this.shown]) && beforeTokens !== undefined && this.analysed.get(before!.text) === beforeTokens;
    this.cues = cues;
    this.times = new LineTimes(cues); // W63
    this.picked = -1;
    this.besideKey = undefined;
    this.tokens = cues.map((c) => this.analysed.get(c.text));
    this.classes = cues.map((c) => this.analysedClasses.get(c.text));
    const index = this.shown;
    if (!keep) this.shown = -2;
    this.autoPaused.clear();
    this.sweepOffered = false;
    this.endCardOffered = false;
    this.loopIndex = -1;
    this.preparedLine = -1;
    this.ai.reset();
    this.lookahead.reset();
    this.aiLines.reset(); // W58
    this.batchView.reset();
    this.transcript.setCues(cues, (c) => this.toVideo(c.startMs));
    this.tools.cuesSet(); // W53
    // W44: what was shown early, missed or bookmarked belongs to the lines before.
    this.early.clear();
    this.missed = null;
    this.bookmarked = new Set();
    void this.loadBookmarks(cues);
    void this.analyzeAll();
    if (keep && this.displayIndex() === index) {
      this.transcript.setCurrent(index);
      void this.ai.lineShown(index, this.cues, this.tokens);
    } else if (keep) this.shown = -2;
    if (cues.length) this.onCuesSet?.();
  }

  /** The translation under a line: the translated cue at its middle, on the video's clock. */
  private showTranslation(cue: Cue | undefined): void {
    // W63 (SUB-79): while a line is heard and held back, its translation may show already.
    const heard = this.held >= 0 && !this.tools.holdTranslation ? this.cues[this.held] : undefined;
    const of = heard ?? cue;
    const other = of && this.translationOf(of);
    this.translation.hidden = !other;
    this.translation.textContent = other ? other.text.replace(/\n/g, ' ') : '';
  }

  /** Analyse the lines not analysed yet, nearest the playhead first. `quiet`: leave the message line alone. */
  private async analyzeAll(quiet = false): Promise<void> {
    const cues = this.cues;
    const nowMs = this.nowMs;
    const from = Math.max(0, cues.findIndex((c) => c.endMs > nowMs));
    const order: number[] = [];
    for (let i = from; i < cues.length; i++) if (!this.tokens[i]) order.push(i);
    for (let i = 0; i < from; i++) if (!this.tokens[i]) order.push(i);
    if (!order.length && !quiet) this.setMessage('');

    for (let at = 0; at < order.length; at += BATCH) {
      const batch = order.slice(at, at + BATCH);
      try {
        const result = await send({ type: 'analyze', lang: this.lang, lines: batch.map((i) => cues[i]!.text), ...hintsOf(batch.map((i) => cues[i]!)) }); // W61 (LANG-64)
        if (!this.alive || this.cues !== cues) return;
        batch.forEach((i, n) => {
          this.tokens[i] = result.lines[n];
          this.classes[i] = result.classes?.[n];
          if (result.lines[n]) this.analysed.set(cues[i]!.text, result.lines[n]!);
          if (result.classes?.[n]) this.analysedClasses.set(cues[i]!.text, result.classes[n]!);
        });
        for (const [key, state] of Object.entries(result.states)) this.states.set(key, state);
        for (const key of result.due ?? []) this.due.add(key); // W54 (SRS-15)
        this.askStates(batch.map((i) => this.tokens[i]));
        this.askFading(Object.keys(result.states).filter((k) => result.states[k] === 'known')); // W35
        if (batch.includes(this.shown)) this.render(this.shown);
        if (at === 0 && !quiet) this.setMessage('');
      } catch (error) {
        this.setMessage(failure(t('overlay.fail.analyse'), error));
        return;
      }
    }
  }

  /** W35 (KNOW-22): which of these known words are fading; redraws the line if one shows. */
  private askFading(keys: string[]): void {
    const ask = keys.filter((k) => !this.fadingAsked.has(k));
    if (!ask.length) return;
    for (const key of ask) this.fadingAsked.add(key);
    fadingWords(this.lang, ask).then(
      (fading) => {
        if (!this.alive || !Array.isArray(fading)) return;
        for (const key of fading) {
          this.fading.add(key);
          this.restyle(key);
        }
      },
      () => {},
    );
  }

  /**
   * The analysis reports the states of the lines' words only; compound parts (LANG-22) are items of their
   * own. Ask for theirs once, and redraw what they change.
   */
  private askStates(lines: (Token[] | undefined)[]): void {
    const keys = new Set<string>();
    for (const line of lines) {
      for (const t of line ?? []) {
        for (const part of t.parts ?? []) {
          if (part.itemKey && !this.states.has(part.itemKey) && !this.statesAsked.has(part.itemKey)) keys.add(part.itemKey);
        }
      }
    }
    if (!keys.size) return;
    for (const key of keys) this.statesAsked.add(key);
    callModule<Record<string, KnowledgeState>>({ type: 'overlay:states', lang: this.lang, keys: [...keys] }).then(
      (states) => {
        if (!this.alive) return;
        for (const [key, state] of Object.entries(states)) {
          this.states.set(key, state);
          this.restyle(key);
        }
      },
      () => {},
    );
  }

  // ---------------------------------------------------------------- rendering

  /** Show the line for the current playback time. */
  private sync = (): number => {
    if (this.hidden) return -1;
    const index = this.displayIndex();
    if (index !== this.shown) this.render(index);
    this.showOthers(index); // W63 (SUB-23)
    return index;
  };

  /** The line to show: the one playing, or with listen-first (SUB-08, W44) the one heard last. */
  private displayIndex(): number {
    const now = this.nowMs;
    if (!this.watching.listenFirst) {
      this.setHeld(-1);
      // W63 (SUB-23): of several lines at once, the one pointed at, else the one that started last.
      if (this.picked >= 0) {
        if (this.times.playing(now).includes(this.picked)) return this.picked;
        this.picked = -1;
      }
      return this.times.at(now);
    }
    const view = listenView(this.cues, now, this.early, this.times.at(now), this.tools.atOnce);
    this.setHeld(view.held);
    return view.show;
  }

  /** W63 (SUB-23): the lines other people say at the same time, above and below the main one. */
  private showOthers(index: number): void {
    if (!this.times.together) return;
    const others = this.watching.listenFirst || this.tools.vertical ? [] : this.times.beside(index, this.nowMs);
    const key = others.length ? `${index}:${others.join(',')}` : '';
    if (key === this.besideKey) return;
    this.besideKey = key;
    this.over.replaceChildren(...others.filter((i) => i < index).map((i) => this.otherLine(i)));
    this.under.replaceChildren(...others.filter((i) => i > index).map((i) => this.otherLine(i)));
  }

  private otherLine(index: number): HTMLElement {
    const cue = this.cues[index]!;
    const tokens = this.tokens[index];
    const el = h('div', 'line other');
    el.dataset.line = String(index);
    el.dir = this.line.dir;
    el.classList.toggle('masked', this.lineMasked);
    const speaker = speakerLabel(cue);
    if (speaker) el.append(h('span', 'other-speaker', t('watchTools.speaker', { name: speaker })), ' ');
    if (tokens) el.append(...tokens.map((tk, i) => this.renderToken(tk, i, index)));
    else {
      el.append(cue.text);
      // Not analysed yet: drawn again when it is.
      this.besideKey = undefined;
    }
    return el;
  }

  /** A word of one of the other lines: that line becomes the main one (staying where it is), the word opens. */
  private onOther(event: MouseEvent, click: boolean): void {
    if (byFinger(event)) return click ? event.stopPropagation() : undefined; // W70: the browser's echo of a tap
    const word = (event.target as HTMLElement).closest<HTMLElement>('.word');
    const line = Number(word?.closest<HTMLElement>('.other')?.dataset.line ?? -1);
    clearTimeout(this.hoverTimer);
    if (!word || !this.cues[line] || (!click && (this.watching.clickOnly || this.active?.pinned))) return;
    const open = () => {
      if (!this.alive) return;
      this.picked = line;
      this.sync();
      const target = this.shown === line ? this.wordEl(Number(word.dataset.index)) : null;
      const token = target && this.tokens[line]?.[Number(word.dataset.index)];
      if (!target || !token) return;
      if (click || this.mode.hoverPause) this.pauseFor('hover');
      this.openPopup(token, target, click);
      if (click) this.record(token, 'lookup');
    };
    if (click) {
      event.stopPropagation();
      open();
    } else this.hoverTimer = window.setTimeout(open, this.watching.hoverDelayMs);
  }

  /** W63 (ACQ-09): when a line is said, on the video's clock: by its words' own times where it has them. */
  private saidAt(cue: Cue): { startMs: number; endMs: number } {
    const said = spokenSpan(cue);
    return { startMs: this.toVideo(said.startMs), endMs: this.toVideo(said.endMs) };
  }

  private setHeld(index: number): void {
    if (index === this.held) return;
    this.held = index;
    this.heldEl.hidden = index < 0;
    // W63 (SUB-79): the translation does not wait for the line's end, if the learner wants it so.
    if (!this.tools.holdTranslation) this.showTranslation(this.cues[this.shown]);
  }

  /** W70 (PLAT-14): the window the overlay is in now, the page's or the small one on top. */
  private get view(): Window {
    return this.host.ownerDocument.defaultView ?? window;
  }

  /**
   * Animation frames keep the line in step with the video. They stop while the page is
   * not being drawn, which is also when nothing on screen can count as seen, so exposure
   * is only counted here; `timeupdate` keeps the line itself correct regardless.
   */
  private tick = (): void => {
    if (!this.alive) return;
    const index = this.sync();
    const tickAt = performance.now();
    const sinceTick = this.lastTick ? tickAt - this.lastTick : 0;
    this.lastTick = tickAt;
    if (!this.video.paused) {
      if (this.watchingNow()) this.watch.played(sinceTick); // W35 (DISC-04)
      if (index >= 0 && !this.exposed.has(index) && performance.now() - this.shownAt > EXPOSURE_MS) this.expose(index);
      if (index >= 0 && index !== this.preparedLine) {
        const cue = this.cues[index]!;
        if (this.nowMs >= cue.startMs + (cue.endMs - cue.startMs) * PREPARE_AT) {
          this.preparedLine = index;
          this.prepareFrame(index);
        }
      }
      this.lineEnds();
    }
    this.tools.tick(); // W53
    this.frameOf = this.view;
    this.frame = this.frameOf.requestAnimationFrame(this.tick);
  };

  /** W70 (PLAT-14): the overlay went to the small window or came back: the clock runs there, and open panels find their place. */
  private windowChanged(): void {
    if (!this.alive) return;
    this.frameOf.cancelAnimationFrame(this.frame);
    this.lastTick = 0;
    if (this.host.dataset.easyRead === 'true') void easyFontIn(this.view).catch(() => {});
    this.closePopup();
    this.drawer.classList.toggle('outside', this.roomOutside());
    this.tick();
    this.settle();
  }

  /** What happens as a line ends while playing: looping, the end of a slow replay, auto-pause. */
  private lineEnds(): void {
    const now = this.nowMs;
    const loop = this.cues[this.loopIndex];
    if (loop && now >= loop.endMs) {
      seekVideo(this.video, this.toVideo(loop.startMs) / 1000 + 0.001);
      return;
    }
    const slow = this.slow && this.cues[this.slow.index];
    if (this.slow && (!slow || now >= slow.endMs || now < slow.startMs - 500)) {
      this.video.playbackRate = this.slow.rate;
      this.slow = null;
    }
    if (this.mode.autoPause === 'off' || this.loopIndex >= 0) return;
    // The line that is ending: the one shown, or one that just ended in a gap. With listen-first (W44) the
    // line shown is the one heard before: the one playing is the one ending.
    const playing = this.watching.listenFirst ? this.times.at(now) : this.shown;
    const index = playing >= 0 ? playing : this.times.at(now - PAUSE_LEAD_MS - 50);
    const cue = this.cues[index];
    if (!cue || this.autoPaused.has(index) || now < cue.endMs - PAUSE_LEAD_MS || now > cue.endMs + 400) return;
    this.autoPaused.add(index);
    if (this.mode.autoPause === 'every' || this.hasUnknownWords(index)) {
      this.video.pause();
      this.pausedAt = performance.now();
      // W44 (SUB-08): paused at the end of a line held back: it has been heard, show it.
      if (this.watching.listenFirst) {
        this.early.add(index);
        this.sync();
      }
    }
  }

  /** W53 (SUB-15): each analysed line's unknown words, on the video's clock, for the difficulty map. */
  private lineScores(): { startMs: number; endMs: number; unknown: number; words: number; index: number }[] {
    const out: { startMs: number; endMs: number; unknown: number; words: number; index: number }[] = [];
    this.cues.forEach((cue, i) => {
      const tokens = this.tokens[i];
      if (!tokens || soundOnly(cue.text)) return;
      const count = countUnknown(tokens, (t) => this.stateOf(t), (j) => this.notVocabulary(i, j));
      out.push({ startMs: this.toVideo(cue.startMs), endMs: this.toVideo(cue.endMs), unknown: count.unknown, words: count.total, index: i });
    });
    return out;
  }

  /** W53 (ACQ-08): what made the track showing (its kind and origin), for the machine-made mark. */
  setTrack(info: { kind?: string; origin?: string } | undefined): void {
    // Lead (wave 10): only when the kind changed. Lines read from the picture send their track again with
    // every read, also while paused; redrawing then closed the open word panel (W44's ocr-pause check).
    if (this.tools.setTrack(info)) this.shown = -2;
  }

  /** W53 (SUB-70, SUB-71): the subtitle manager's view of the fixes, and its commands. */
  get fixes(): { count: number; missing: number } {
    return this.tools.fixInfo;
  }

  fixesCommand(action: 'undo' | 'clear'): void {
    if (action === 'undo') this.tools.undoFix();
    else this.tools.clearFixes();
  }

  exportTrack(format: 'srt' | 'vtt'): { name: string; text: string } | undefined {
    return this.tools.exportTrack(format);
  }

  /** Whether a line has words the learner does not know and has not saved a card for. */
  private hasUnknownWords(index: number): boolean {
    if (soundOnly(this.cues[index]?.text ?? '')) return false; // W44 (SUB-20)
    return (this.tokens[index] ?? []).some((t, i) => t.isWord && t.itemKey && UNKNOWN.has(this.stateOf(t)) && !this.notVocabulary(index, i));
  }

  /** Names, numbers, interjections and junk: not words to learn, unless the learner marked them (KNOW-18). */
  private notVocabulary(line: number, token: number): boolean {
    const t = this.tokens[line]?.[token];
    if (!t) return true;
    if (t.itemKey && this.states.has(t.itemKey) && this.states.get(t.itemKey) !== 'new' && this.states.get(t.itemKey) !== 'seen') return false;
    return Boolean(this.classes[line]?.[token]) || NOT_VOCABULARY.test(t.pos ?? '');
  }

  private render(index: number): void {
    const started = performance.now();
    // The line that just went: get its picture ready, it may be mined in a moment (MINE-02).
    if (this.shown !== index) this.prepareFrame(this.shown);
    this.shown = index;
    this.shownAt = started;
    this.closePopup();
    this.line.replaceChildren();
    this.translation.replaceChildren();
    this.translation.classList.remove('revealed');
    this.transcript.setCurrent(index);
    const cue = this.cues[index];
    this.line.hidden = !cue;
    // W44 (SUB-20): who says it, quietly above the line.
    const speaker = speakerLabel(cue);
    this.speakerEl.hidden = !speaker;
    this.speakerEl.textContent = speaker ? t('watchTools.speaker', { name: speaker }) : '';
    if (!cue) {
      this.showTranslation(undefined);
      return;
    }
    this.capture?.lineShown(this.saidAt(cue)); // W63 (ACQ-09)
    const tokens = this.tokens[index];
    // W44 (SUB-20): a line that is only a sound ("[Musik]", "♪…♪") is plain, dimmed text: nothing to look up.
    const sound = soundOnly(cue.text);
    this.doubt = tokens ? this.tools.doubtful(index, tokens) : undefined; // W53 (ACQ-08)
    if (!tokens || isNonSpeech(cue.text) || sound) this.line.textContent = cue.text;
    else this.line.append(...tokens.map((t, i) => this.renderToken(t, i, index)));
    this.line.classList.toggle('sound', sound);
    this.line.classList.toggle('bookmarked', this.bookmarked.has(index)); // W44 (SUB-18)
    // W44 (SUB-16): a line asked for again ("Didn't catch that") shows even while lines are hidden.
    this.line.classList.toggle('masked', (this.lineMasked || this.mayHide(index)) && !this.early.has(index)); // W70: mayHide
    this.tools.lineDrawn(cue, tokens && !sound ? tokens : undefined); // W63 (ACQ-09)
    this.updateFade();
    if (tokens) coach.note('line'); // W47 (ONB-09)

    // Both tracks are matched on the video's clock, each with its own offset.
    this.showTranslation(cue);
    void this.aiLines.lineShown(index, this.cues); // W58 (AI-07, AI-08): a machine translation when there is no track; the ≠ marker
    if (tokens) {
      perf.record('line', performance.now() - started);
      void this.ai.lineShown(index, this.cues, this.tokens);
      void this.lookahead.ahead(index, this.cues, this.tokens, (line, i) => {
        const t = this.tokens[line]?.[i];
        return Boolean(t && (t.expression || (UNKNOWN.has(this.stateOf(t)) && !this.notVocabulary(line, i))));
      });
    }
    if (this.explainPanel.open) this.explainPanel.hide();
  }

  /** Choose and encode a line's picture while nothing else is happening (MINE-02, MINE-05). */
  private prepareFrame(index: number): void {
    const cue = this.cues[index];
    if (!cue || !this.capture) return;
    this.capture.prepareLine?.(this.saidAt(cue));
  }

  private stateOf(token: Token): KnowledgeState {
    return (token.itemKey && this.states.get(token.itemKey)) || 'new';
  }

  /**
   * One token of the line. Every piece carries `data-start`, its offset in the line, so a drag across
   * characters knows where it is (LANG-50).
   */
  private renderToken(token: Token, index: number, line = this.shown): Node {
    if (!token.isWord) {
      // The space inside "auf jeden Fall" is underlined with the expression's words.
      const gap = h('span', insideExpression(this.tokens[line] ?? [], index) ? ['gap expr', ...gapMarks(this.tokens[line] ?? [], index, (k) => this.states.get(k))].join(' ') : 'gap', token.text); // W54: gapMarks
      gap.dataset.start = String(token.start);
      return gap;
    }
    const state = this.stateOf(token);
    // KNOW-18: names, numbers, interjections and junk are plain text (still looked up on hover), unless the learner marked them.
    const auto = (state === 'new' || state === 'seen') && this.notVocabulary(line, index);
    const classes = ['word', auto ? 'auto' : state];
    // W35 (KNOW-22): a word taken as known but not met for months gets a faint underline.
    if (state === 'known' && token.itemKey && this.fading.has(token.itemKey)) classes.push('fading');
    // MINE-12: a word inside a multi-word expression gets the expression's underline.
    if (token.expression) classes.push('expr');
    // W54: the expression's own bracket (KNOW-16) and a dot for a word due today (SRS-15).
    classes.push(...wordMarks(this.tokens[line] ?? [], index, (k) => this.states.get(k), this.due));
    // W53 (ACQ-08): speech recognition was unsure of this word.
    if (line === this.shown && this.doubt?.has(index)) classes.push('doubtful');
    // LANG-23: the noun's gender, drawn as text colour when "Colour nouns by gender" is on.
    const gender = genderClass(token.gender);
    if (gender) classes.push(gender);
    // LANG-22: an unknown compound shows each part as the learner knows it; one of known parts reads as likely understood.
    const parts = !auto && UNKNOWN.has(state) ? alignParts(token.text, token.parts) : undefined;
    if (parts) {
      classes.push('compound');
      if (likelyUnderstandable(token, (key) => this.states.get(key))) classes.push('likely');
    }
    const el = h('span', classes.join(' '));
    el.dataset.index = String(index);
    el.dataset.start = String(token.start);
    const unfamiliar = !auto && state !== 'known' && state !== 'ignored';
    // Reading aids only on words not yet known, so they fade as the learner improves.
    // LANG-53: Chinese characters by tone (as said, when tone changes are shown); the classes only colour while the setting is on.
    const toned = this.wordSettings.toneColours ? toneSpans(token, this.wordSettings.toneChanges) : undefined;
    const shownReading = lineReading(token, this.wordSettings.toneChanges);
    // W62 (LANG-09, LANG-69): stress and vowel marks on words not known yet, fading like readings.
    const written = markedInLine(this.lang, token, auto ? 'known' : state, this.wordSettings.wordMarks) ?? token.text;
    if (this.mode.readings && shownReading && unfamiliar && /\p{Script=Han}/u.test(token.text)) {
      el.append(h('ruby', undefined, ...(toned ?? [token.text]), h('rt', undefined, readingText(shownReading, this.lang, this.wordSettings.chineseReading))));
    } else if (romanOver(token, state, this.mode.readings && unfamiliar)) {
      // W56 (LANG-11): the romanisation above a word not known yet, like furigana.
      el.append(h('ruby', undefined, ...(toned ?? [written]), h('rt', 'roman', token.roman!)));
    } else if (parts) {
      el.append(...parts.map((p) => h('span', `cpart ${p.part.itemKey ? (this.states.get(p.part.itemKey) ?? 'new') : 'plain'}`, p.text)));
    } else if (toned) {
      el.append(...toned);
    } else {
      el.textContent = written;
    }
    return el;
  }

  /** KNOW-05: a line with more than about a quarter of its words unknown draws its underlines faintly. */
  private updateFade(): void {
    const tokens = this.tokens[this.shown];
    const line = this.shown;
    const faded = Boolean(tokens) && fades(countUnknown(tokens!, (t) => this.stateOf(t), (i) => this.notVocabulary(line, i)));
    this.line.classList.toggle('faded', faded);    this.updateSpacing(); // W57 (LANG-54)
  }

  /** W57 (LANG-54): thin spaces between Japanese and Chinese words, fading as the line is known. */
  private updateSpacing(): void {
    const tokens = this.tokens[this.shown] ?? [];
    const line = this.shown;
    const known = knownShare(
      tokens.length,
      (i) => Boolean(tokens[i]?.isWord) && !this.notVocabulary(line, i),
      (i) => { const st = this.stateOf(tokens[i]!); return st === 'known' || st === 'ignored'; },
    );
    applySpacing(this.line, spacingGap(this.wordSettings.wordSpacing, this.lang, known, tokens));
  }

  private restyle(itemKey: string): void {
    const tokens = this.tokens[this.shown];
    if (!tokens) return;
    for (const el of this.line.querySelectorAll<HTMLElement>('.word')) {
      const token = tokens[Number(el.dataset.index)];
      if (!token || (token.itemKey !== itemKey && token.expression?.itemKey !== itemKey && !token.parts?.some((p) => p.itemKey === itemKey))) continue; // W54: expressions
      const linked = el.classList.contains('linked');
      const cursor = el.classList.contains('cursor');
      const fresh = this.renderToken(token, Number(el.dataset.index)) as HTMLElement;
      if (linked) fresh.classList.add('linked');
      if (cursor) fresh.classList.add('cursor');
      el.replaceWith(fresh);
      if (this.active?.token === token) this.active.el = fresh;
    }
    this.updateFade();
    this.besideKey = undefined; // W63
    this.tools.lineDrawn(this.cues[this.shown], tokens);
  }

  // ---------------------------------------------------------------- tracking

  private expose(index: number): void {
    this.exposed.add(index);
    if (soundOnly(this.cues[index]?.text ?? '')) return; // W44 (SUB-20): no words to have met
    // W35 (KNOW-09): every word on a line the learner is watching counts (not only words met for the
    // first time), so words seen often can come to be taken as known (KNOW-10) and stay fresh
    // (KNOW-22); ignored words and lines seen while not watching do not.
    if (!this.watchingNow()) return;
    if (index === this.shown && this.hiddenKnown) return this.recordHeard(index); // W70 (SUB-09): heard, not read
    this.watch.lineSeen(index);
    lensMet(this.tokens[index], this.cues[index]?.text ?? ''); // W73 (KNOW-17)
    for (const t of this.tokens[index] ?? []) {
      if (!t.itemKey || this.states.get(t.itemKey) === 'ignored') continue;
      this.watch.met(t.itemKey, this.states.get(t.itemKey));
      this.pendingExposure.add(t.itemKey);
    }
    // W54 (KNOW-16): the line's expressions are met too, as items of their own.
    for (const key of expressionKeys(this.tokens[index] ?? [])) if (this.states.get(key) !== 'ignored') this.pendingExposure.add(key);
    // W54 (KNOW-19): with listen-first, a line shown only once it was said was heard before it was read.
    if (this.watching.listenFirst && !this.early.has(index) && !this.tools.atOnce(index)) this.recordHeard(index);
  }

  private flushExposures(): void {
    if (!this.pendingExposure.size) return;
    const keys = [...this.pendingExposure];
    this.pendingExposure.clear();
    send({ type: 'exposures', lang: this.lang, keys }).then(
      (states) => {
        // Applied silently: restyling a word while it is being read would be a distraction.
        for (const [key, state] of Object.entries(states)) {
          // W35 (KNOW-10): seen often enough to be taken as known; the summary says so.
          if (state === 'known' && this.states.get(key) !== 'known') this.watch.becameKnown(key);
          this.fading.delete(key);
          this.states.set(key, state);
        }
      },
      () => {},
    );
  }

  private record(token: Token, event: 'glance' | 'lookup' | 'known' | 'ignored' | 'new'): void {
    const key = token.itemKey;
    if (!key) return;
    const at = Date.now();
    const payload = event === 'glance' || event === 'lookup' ? ({ type: event, at } as const) : ({ type: 'mark', at, state: event } as const);
    // W35 (DISC-04): a word looked up makes its line one of the hard ones.
    const cue = this.cues[this.shown];
    if ((event === 'glance' || event === 'lookup') && cue) this.watch.lookedUp(this.shown, cue.text, this.toVideo(cue.startMs), key);
    if (event === 'lookup' && cue) this.keepLookup(token, key, cue); // W45 (DICT-16)
    if (event === 'lookup') this.recordExpression(token, at); // W54 (KNOW-16)
    // W54: a lookup sends its line's words, for sentence inference (KNOW-08).
    send({ type: 'event', lang: this.lang, key, event: payload, ...(event === 'lookup' && { line: this.lineKeys(this.shown) }) }).then(
      (record) => {
        this.states.set(key, record.state);
        this.restyle(key);
        if (this.active?.token.itemKey === key) this.fillPopup();
      },
      () => {},
    );
  }

  // ---------------------------------------------------------------- pointer

  private tokenAt(target: EventTarget | null): { token: Token; el: HTMLElement } | null {
    const el = (target as HTMLElement | null)?.closest?.('.word') as HTMLElement | null;
    const token = el && this.tokens[this.shown]?.[Number(el.dataset.index)];
    return el && token ? { token, el } : null;
  }

  private pauseFor(reason: 'hover'): void {
    if (this.video.paused) return;
    this.video.pause();
    if (reason === 'hover') this.pausedByHover = true;
  }

  /** Resume after our own pause, going back a little when the pause was long. */
  private resume(): void {
    this.pausedByHover = false;
    void this.video.play();
  }

  private leave(): void {
    clearTimeout(this.hoverTimer);
    if (this.active?.pinned || this.dragging || this.resplitDrag) return;
    this.closePopup();
    if (this.pausedByHover) this.resume();
  }

  /** After resting on a word for a moment (SUB-02): its popup, and a pause if the learner wants one. */
  private onHover(event: MouseEvent): void {
    if (byFinger(event)) return; // W70 (UX-06): the browser's echo of a tap
    this.byTouch = false;
    if (this.watching.clickOnly) return; // W44 (UX-05): only a click opens a word
    const hit = this.tokenAt(event.target);
    if (!hit || this.resplitDrag || this.active?.pinned || this.active?.token === hit.token) return;
    clearTimeout(this.hoverTimer);
    const open = () => {
      if (!this.alive || this.active?.pinned) return;
      if (this.mode.hoverPause) this.pauseFor('hover');
      this.openPopup(hit.token, hit.el, false);
    };
    // Moving from one word to the next while a popup is open needs no wait.
    if (this.active) open();
    else this.hoverTimer = window.setTimeout(open, this.watching.hoverDelayMs);
  }

  private onHoverOut(event: MouseEvent): void {
    if (!this.tokenAt(event.relatedTarget)) clearTimeout(this.hoverTimer);
  }

  private onClick(event: MouseEvent): void {
    // W70 (UX-06): a tap was dealt with as it ended; the click that follows is its echo.
    if (byFinger(event)) return event.stopPropagation();
    this.byTouch = false;
    // The click that ends a drag across the line is part of the drag.
    if (this.resplitDrag || performance.now() - this.dragEndedAt < DRAG_CLICK_MS) {
      event.stopPropagation();
      return;
    }
    const hit = this.tokenAt(event.target);
    if (!hit) return;
    event.stopPropagation();
    clearTimeout(this.hoverTimer);
    this.pauseFor('hover');
    const wasPinned = this.active?.pinned && this.active.token === hit.token;
    if (wasPinned) return this.closePopup();
    this.openPopup(hit.token, hit.el, true);
    this.record(hit.token, 'lookup');
  }

  // ---------------------------------------------------------------- W70: fingers (UX-06, SUB-80)

  /** The word under a finger, in the main line or one said at the same time. */
  private fingerWord(at: TouchAt): HTMLElement | null {
    const el = (at.target as HTMLElement | null)?.closest?.<HTMLElement>('.word') ?? null;
    return el && this.stack.contains(el) ? el : null;
  }

  /** A word of another line said at once becomes one of the main line first (W63); the token under the finger, then. */
  private touched(at: TouchAt): { token: Token; el: HTMLElement } | null {
    const word = this.fingerWord(at);
    const other = word?.closest<HTMLElement>('.other');
    if (word && other) {
      this.picked = Number(other.dataset.line);
      this.sync();
      return this.tokenAt(this.wordEl(Number(word.dataset.index)));
    }
    return this.tokenAt(word);
  }

  /** A tap: a glance at the word, what pointing at it does with a mouse. On the same word again: put away. */
  private tapWord(at: TouchAt): void {
    // Hidden text comes back first: a tap on a blur is asking to read it.
    if (this.line.classList.contains('masked') && this.line.contains(at.target as Node)) {
      this.early.add(this.shown);
      this.line.classList.remove('masked');
      return;
    }
    const hit = this.touched(at);
    if (!hit) return;
    clearTimeout(this.hoverTimer);
    const from = this.phraseFrom;
    if (from && this.active?.pinned && from.line === this.shown && !(hit.token.start >= from.start && hit.token.end <= from.end)) {
      this.phraseFrom = null;
      this.byTouch = true;
      this.dragKind = 'phrase';
      return void this.lookupPhrase([Math.min(from.start, hit.token.start), Math.max(from.end, hit.token.end)]);
    }
    if (this.active?.token === hit.token) return this.dismiss();
    this.byTouch = true;
    if (this.mode.hoverPause) this.pauseFor('hover');
    this.openPopup(hit.token, hit.el, false);
  }

  /** A long press: the full panel; and the first word of a phrase, if the finger moves on or taps another (SUB-80). */
  private holdWord(at: TouchAt): void {
    this.onPointerCancel(); // not a drag that re-splits characters
    const hit = this.touched(at);
    if (!hit) return;
    clearTimeout(this.hoverTimer);
    this.byTouch = true;
    this.pauseFor('hover');
    this.openPopup(hit.token, hit.el, true);
    this.record(hit.token, 'lookup');
    this.phraseFrom = { line: this.shown, start: hit.token.start, end: hit.token.end };
    if (this.line.querySelectorAll('.word').length > 1) this.flash(t('comfort.touch.phrase'), 5000);
  }

  /** The phrase was picked, or the word put away: the hint how to pick one goes. */
  private endPhrase(): void {
    this.phraseFrom = null;
    if (!this.flashTimer || this.message.textContent !== t('comfort.touch.phrase')) return;
    clearTimeout(this.flashTimer);
    this.flashTimer = 0;
    this.setMessage(this.messageText);
  }

  private spanTo(at: TouchAt): Span | undefined {
    const from = this.phraseFrom;
    if (!from || from.line !== this.shown) return undefined;
    const to = this.spanAt({ clientX: at.x, clientY: at.y, target: this.root.elementFromPoint?.(at.x, at.y) ?? null });
    return to && [Math.min(from.start, to[0]), Math.max(from.end, to[1])];
  }

  private dragPhrase(at: TouchAt): void {
    const span = this.spanTo(at);
    if (!span) return;
    this.dragKind = 'phrase';
    this.showSpan(span);
  }

  private liftPhrase(at: TouchAt, moved: boolean): void {
    if (!moved) return;
    const span = this.spanTo(at);
    const from = this.phraseFrom;
    this.endSpanHint();
    if (!span || !from || (span[0] === from.start && span[1] === from.end)) return;
    this.phraseFrom = null;
    this.dragKind = 'phrase';
    void this.lookupPhrase(span);
  }

  /** "Let go to look up …" was written over the first hint, whose time is not up: both go now. */
  private endSpanHint(): void {
    clearTimeout(this.flashTimer);
    this.flashTimer = 0;
    this.showSpan(undefined);
  }

  /** A tap anywhere else puts an open word away; the page still gets it. */
  private onTapOutside = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' || !this.active || !this.byTouch || event.composedPath().includes(this.host)) return;
    this.dismiss();
  };

  /** Puts the open word away, and goes on playing if looking at it had paused the video. */
  private dismiss(): void {
    this.closePopup();
    if (this.pausedByHover) this.resume();
  }

  /** The quick popup was tapped: the full panel for its word. */
  private pinOpen(): void {
    const active = this.active;
    if (!active || active.pinned) return;
    this.pauseFor('hover');
    this.openPopup(active.token, active.el, true);
    this.record(active.token, 'lookup');
  }

  /** What the panel's buttons do when it was opened with a finger: the keys' work. */
  private touchActions(active: Active): PanelAction[] {
    const target = this.source ? this.targetFor(active, false) : undefined;
    return wordActions({
      state: this.stateOf(active.token),
      ...(active.token.itemKey && { mark: (to) => this.record(active.token, to) }),
      ...(this.source && { save: { ...(target?.kind === 'expression' && { text: target.text }), run: () => void this.mine(false) } }),
      close: () => this.dismiss(),
    });
  }

  // ---------------------------------------------------------------- drag to re-split (LANG-50)

  private onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.tokens[this.shown] || this.line.classList.contains('masked') || this.line.classList.contains('sound')) return;
    // W44 (SUB-17): with Shift held, a drag picks words to look up as one phrase, in every language.
    if (event.shiftKey) {
      // No text selection: Shift-dragging would otherwise extend one.
      event.preventDefault();
      this.dragKind = 'phrase';
    } else if (this.resplittable) {
      this.dragKind = 'resplit';
    } else {
      return;
    }
    this.gesture.down(event.clientX, event.clientY, this.spanAt(event));
  };

  private onPointerMove = (event: PointerEvent): void => {
    // The button came up somewhere we did not hear about: a hover now must not turn into a drag.
    if (!(event.buttons & 1)) {
      if (this.gesture.dragging) this.onPointerCancel();
      else this.gesture.cancel();
      return;
    }
    const was = this.gesture.dragging;
    if (!this.gesture.move(event.clientX, event.clientY, this.spanAt(event))) return;
    if (!was) {
      this.resplitDrag = true;
      clearTimeout(this.hoverTimer);
      if (!this.active?.pinned) this.closePopup();
      try {
        this.line.setPointerCapture(event.pointerId);
      } catch {
        // Not every pointer can be captured; the drag still works while it stays over the line.
      }
    }
    this.showSpan(this.gesture.span);
  };

  private onPointerUp = (): void => {
    if (!this.gesture.dragging) return this.gesture.cancel();
    const span = this.gesture.up();
    this.endDrag();
    if (!span) return;
    if (this.dragKind === 'phrase') void this.lookupPhrase(span);
    else void this.resplit(span);
  };

  private onPointerCancel = (): void => {
    this.gesture.cancel();
    if (this.resplitDrag) this.endDrag();
  };

  private endDrag(): void {
    this.resplitDrag = false;
    this.dragEndedAt = performance.now();
    this.showSpan(undefined);
  }

  /** What is under the pointer: one character, or the whole word where characters cannot be told apart. */
  private spanAt(event: { clientX: number; clientY: number; target: EventTarget | null }): Span | undefined {
    const char = this.charAt(event.clientX, event.clientY);
    if (char) return char;
    const hit = this.tokenAt(event.target);
    return hit ? [hit.token.start, hit.token.end] : undefined;
  }

  /** The character of the line at a point, from the boxes of the characters themselves (readings left out). */
  private charAt(x: number, y: number): Span | undefined {
    const range = document.createRange();
    for (const el of this.line.querySelectorAll<HTMLElement>('[data-start]')) {
      const box = el.getBoundingClientRect();
      if (!box.width || x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
      let offset = Number(el.dataset.start);
      const own = this.tokens[this.shown]?.[Number(el.dataset.index)]?.text;
      const plain = el.dataset.index && el.querySelector('.tn, .cpart') === null ? own : undefined; // W62
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (node.parentElement?.closest('rt')) continue;
        for (let i = 0; i < node.length; i++) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const r = range.getBoundingClientRect();
          if (r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            // W62: marks drawn on the word are not in the line's own text.
            const at = offset + (plain ? plainOffset(node.data, plain, i) : i);
            return [at, at + 1];
          }
        }
        offset += node.length;
      }
    }
    return undefined;
  }

  /** While dragging: the pieces of the line inside the stretch, and what letting go will do. */
  private showSpan(span: Span | undefined): void {
    const tokens = this.tokens[this.shown] ?? [];
    // W44 (SUB-17): a phrase is whole words: the stretch grows to the words it touches.
    if (span && this.dragKind === 'phrase') {
      const words = snapToWords(tokens, span)?.span;
      const text = words && this.cues[this.shown]?.text.slice(words[0], words[1]).replace(/\s+/g, ' ');
      if (text) {
        this.message.textContent = t('watchTools.phrase.letGo', { text });
        this.message.hidden = false;
      }
      for (const el of this.line.querySelectorAll<HTMLElement>('[data-start]')) {
        const start = Number(el.dataset.start);
        const end = el.dataset.index ? (tokens[Number(el.dataset.index)]?.end ?? start) : start + (el.textContent?.length ?? 0);
        el.classList.toggle('resplit-sel', Boolean(words && start < words[1] && end > words[0]));
      }
      if (!text && !this.flashTimer) this.setMessage(this.messageText);
      return;
    }
    for (const el of this.line.querySelectorAll<HTMLElement>('[data-start]')) {
      const start = Number(el.dataset.start);
      const end = el.dataset.index ? (tokens[Number(el.dataset.index)]?.end ?? start) : start + (el.textContent?.length ?? 0);
      el.classList.toggle('resplit-sel', Boolean(span && start < span[1] && end > span[0]));
    }
    const text = span && this.cues[this.shown]?.text.slice(span[0], span[1]);
    if (text && span[1] - span[0] >= 2) {
      this.message.textContent = t('overlay.resplit.letGo', { text });
      this.message.hidden = false;
    } else if (!this.flashTimer) {
      this.setMessage(this.messageText);
    }
  }

  /** Make a stretch of the line one word, here and wherever it occurs (LANG-50). */
  private async resplit(span: Span): Promise<void> {
    const cue = this.cues[this.shown];
    if (!cue) return;
    const text = cue.text;
    const word = text.slice(span[0], span[1]);
    if (!word.trim() || /\s/.test(word)) return this.flash(t('overlay.resplit.oneWord'));
    try {
      const reply = await callModule<ResplitReply | null>({ type: 'overlay:resplit', lang: this.lang, line: text, start: span[0], end: span[1] });
      if (!this.alive) return;
      if (!reply) return this.flash(t('overlay.resplit.noDictionary'));
      for (const [key, state] of Object.entries(reply.states)) this.states.set(key, state);
      this.forgetAnalysis(reply.word);
      this.analysed.set(text, reply.tokens);
      if (reply.classes) this.analysedClasses.set(text, reply.classes);
      this.cues.forEach((c, i) => {
        if (c.text !== text) return;
        this.tokens[i] = reply.tokens;
        this.classes[i] = reply.classes;
      });
      this.render(this.shown);
      void this.analyzeAll(true);
      this.lastResplit = reply.word;
      this.lastChange = 'resplit';
      this.showToast(t('overlay.resplit.done', { word: reply.word }), t('overlay.resplit.doneDetail'), { label: t('overlay.undo'), key: 'undo', run: () => void this.undoResplit() });
    } catch (error) {
      this.showToast(t('overlay.resplit.failed'), errorText(error));
    }
  }

  /** Take back the word the learner made last: the lines with it are split the analyser's way again. */
  private async undoResplit(): Promise<void> {
    const word = this.lastResplit;
    if (!word) return;
    this.lastResplit = null;
    this.lastChange = this.undo ? 'card' : null;
    try {
      await callModule({ type: 'overlay:forgetWord', lang: this.lang, word });
      if (!this.alive) return;
      this.forgetAnalysis(word);
      this.render(this.shown);
      await this.analyzeAll(true);
      this.showToast(t('overlay.resplit.undone', { word }));
    } catch (error) {
      this.showToast(t('overlay.resplit.undoFailed'), errorText(error));
    }
  }

  /** Lines with this text are analysed again (the learner's words changed). */
  private forgetAnalysis(word: string): void {
    for (const text of [...this.analysed.keys()]) {
      if (!text.includes(word)) continue;
      this.analysed.delete(text);
      this.analysedClasses.delete(text);
    }
    this.cues.forEach((c, i) => {
      if (!c.text.includes(word)) return;
      this.tokens[i] = undefined;
      this.classes[i] = undefined;
    });
  }

  // ---------------------------------------------------------------- playback events

  private onPlay = (): void => {
    const pausedFor = this.pausedAt ? performance.now() - this.pausedAt : 0;
    this.pausedAt = 0;
    if (this.sweep.open) this.sweep.hide();
    if (this.endCard.open) this.hideEndCard();
    // A long pause: go back a little so the line is heard in context again.
    if (pausedFor > this.watching.rewindAfterMs && this.hasCues) {
      seekVideo(this.video, Math.max(0, this.video.currentTime - this.watching.rewindMs / 1000));
    }
  };

  private onPause = (): void => {
    this.pausedAt ||= performance.now();
    // Paused on a line: the learner may be about to mine it.
    if (this.shown >= 0) this.prepareFrame(this.shown);
    this.maybeSweep();
    this.maybeEndCard();
  };

  private onSeeked = (): void => {
    // A seek re-arms auto-pause for the lines ahead and drops any loop elsewhere.
    const index = this.times.at(this.nowMs);
    for (const i of this.autoPaused) if (i >= index) this.autoPaused.delete(i);
    // Moving the playhead while paused picks a new place: no rewind from there.
    if (this.video.paused) this.pausedAt = 0;
    this.sync();
  };

  private onEnded = (): void => {
    void this.watch.save(true); // W35
    this.maybeSweep(true);
    this.maybeEndCard(true);
  };

  // ---------------------------------------------------------------- keyboard

  private onKey = (event: KeyboardEvent): void => {
    // A press we let through also lets its release through, even if an earlier one went astray.
    if (!event.repeat) this.taken.delete(event.code || event.key);
    if (this.hidden || isModifierOnly(event)) return;
    // Inside our shadow root (the transcript's search box) the event's target is our host.
    const target = (event.composedPath()[0] ?? event.target) as HTMLElement | null;
    if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '')) return;
    if (ownsKey(target, event.key)) return; // W53: the line editor's keys, the cover bar's arrows
    // Enter and Space press the focused button or link of our own (the word panel's play button and its
    // menu of recordings), rather than pinning a word or pausing the video. Only when the focus came from
    // the keyboard: after a mouse click on ▶, Space still pauses the video.
    if ((event.key === 'Enter' || event.key === ' ') && /^(BUTTON|A)$/.test(target?.tagName ?? '') && this.root.contains(target) && target === this.root.activeElement && !focusedByPointer(target!)) return;
    if (event.key === 'Escape' && this.closeTopPanel()) return this.consume(event);
    // W64 (DICT-13): 1 to 4 choose a meaning, only while the choices are on screen.
    if (this.active && this.guess.asking && /^[1-4]$/.test(event.key) && !event.ctrlKey && !event.altKey && !event.metaKey && this.guess.choose(Number(event.key))) {
      this.taken.add(event.code || event.key);
      return this.consume(event);
    }
    // W71 (SUB-21): in couch mode the arrows and OK are the line's.
    if (this.couch.key(event)) {
      this.taken.add(event.code || event.key);
      return this.consume(event);
    }
    const action = actionFor(this.keys, keyName(event));
    if (!action || !this.allowed(action)) return;
    this.consume(event);
    this.byTouch = false; // W70
    this.taken.add(event.code || event.key);
    // Holding a key down repeats it: a toggle would flip back and forth while it is held.
    if (event.repeat && action === 'playPause') return;
    this.run(action);
  };

  /** Keys whose press we took. Their release is ours too: some players (YouTube in Firefox) toggle play on
   *  Space's keyup, which would undo our pause straight away. */
  private taken = new Set<string>();

  private onKeyUp = (event: KeyboardEvent): void => {
    const id = event.code || event.key;
    if (!this.taken.has(id)) return;
    if (event.type === 'keyup') this.taken.delete(id);
    this.consume(event);
  };

  private consume(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  /** Keys are only taken when their action can do something (SUB-66). */
  private allowed(action: ShortcutAction): boolean {
    const scope = SHORTCUT_INFO[action].scope;
    if (scope === 'always') return action !== 'openManager' || Boolean(this.options.onOpenManager);
    if (!this.cues.length) return false;
    // The meaning is picked in the full entry, where the senses are listed.
    if (action === 'nextSense') return Boolean(this.active?.pinned && this.source);
    if (scope === 'word') return Boolean(this.active);
    switch (action) {
      case 'undo':
        return Boolean(this.undo || this.lastResplit || (this.active?.pinned && this.popup.canUndo) || this.episodeUndo || this.tools.canUndo); // W51: episodeUndo; W53: tools
      case 'cycleSense':
        return Boolean(this.lastCard);
      case 'mine':
      case 'mineWord':
        return Boolean(this.source && this.cues[this.shown]);
      case 'bookmarkLine': // W44 (SUB-18)
        return Boolean(this.source && this.cues[this.bookmarkIndex()]);
      default:
        return true;
    }
  }

  private run(action: ShortcutAction): void {
    coach.note(action); // W47 (ONB-09)
    switch (action) {
      case 'playPause':
        if (this.video.paused) this.resume();
        else {
          this.video.pause();
          this.pausedAt = performance.now();
        }
        break;
      case 'prevLine':
        return this.seekLine(-1);
      case 'replayLine':
        return this.seekLine(0);
      case 'nextLine':
        return this.seekLine(1);
      case 'slowReplay':
        return this.slowReplay();
      case 'loopLine':
        return this.toggleLoop();
      case 'revealTranslation':
        this.translation.classList.toggle('revealed');
        break;
      case 'revealLine':
        // W44 (SUB-08): with listen-first, the key first shows the line being said.
        if (this.held >= 0) {
          this.early.add(this.held);
          this.sync();
          break;
        }
        if (this.soundOnly) { // W64 (LISTEN-08): this line only
          if (this.shown >= 0 && !this.early.delete(this.shown)) this.early.add(this.shown);
          this.line.classList.toggle('masked', !this.early.has(this.shown));
          break;
        }
        if (this.hiddenKnown) { // W70 (SUB-09): this line only
          this.early.add(this.shown);
          this.line.classList.remove('masked');
          break;
        }
        this.lineMasked = !this.lineMasked;
        this.line.classList.toggle('masked', this.lineMasked);
        this.besideKey = undefined; // W63
        this.flash(this.lineMasked ? t('overlay.textHidden', { key: displayKey(this.keys.get('revealLine') ?? SHORTCUT_INFO.revealLine.key) }) : t('overlay.textShown'));
        break;
      case 'prevWord':
        return this.moveCursor(-1);
      case 'nextWord':
        return this.moveCursor(1);
      case 'pinWord':
        if (this.active) {
          const { token, el } = this.active;
          this.pauseFor('hover');
          this.openPopup(token, el, !this.active.pinned);
          if (this.active?.pinned) this.record(token, 'lookup');
        }
        break;
      case 'markKnown':
      case 'markIgnored':
      case 'markNew':
        if (this.active) this.record(this.active.token, action === 'markKnown' ? 'known' : action === 'markIgnored' ? 'ignored' : 'new');
        break;
      case 'mine':
        return void this.mine(false);
      case 'mineWord':
        return void this.mine(true);
      case 'undo':
        // The open entry's own Undo first (an automatic change of the word's state), then the last card or re-split.
        if (this.active?.pinned && this.popup.canUndo) return void this.popup.undo();
        if (this.lastChange === 'tool' && this.tools.canUndo) return this.tools.undo(); // W53: a fix, a skipped silence
        if (this.episodeUndo && !this.undo) return void this.undoEpisode(); // W51 (MINE-22)
        if (!this.undo && !this.lastResplit && this.tools.canUndo) return this.tools.undo(); // W53
        return void (this.lastChange === 'resplit' && this.lastResplit ? this.undoResplit() : this.undoMine());
      case 'nextSense':
        return void this.nextSense();
      case 'cycleSense':
        return void this.cycleSense();
      case 'delayEarlier':
        return this.nudge(-NUDGE_MS);
      case 'delayLater':
        return this.nudge(NUDGE_MS);
      case 'delayEarlierLarge':
        return this.nudge(-NUDGE_LARGE_MS);
      case 'delayLaterLarge':
        return this.nudge(NUDGE_LARGE_MS);
      case 'lineStartsNow':
        return this.syncLineNow(0);
      case 'nextLineStartsNow':
        return this.syncLineNow(1);
      case 'syncPoint':
        return this.twoPointSync();
      case 'explainLine':
        return void this.explainLine();
      case 'transcript':
        return this.transcript.toggle();
      case 'cheatSheet':
        if (this.cheatSheet.open) this.cheatSheet.hide();
        else this.cheatSheet.show(this.keys, this.watching.shortcuts.sitesOff[siteKey(this.host_)] ?? [], pageProfile().keys); // W71 (SUB-65): the site's own keys
        break;
      case 'toggleMode':
        return this.options.onToggleMode?.();
      case 'openManager':
        return this.options.onOpenManager?.();
      case 'openReviews':
        return void send({ type: 'openReviews' }).catch(() => {});
      case 'missedLine': // W44 (SUB-16)
        return this.missedLine();
      case 'gotIt': // W54 (SRS-16)
        return void this.gotIt();
      case 'bookmarkLine': // W44 (SUB-18)
        return void this.bookmarkLine();
      case 'fixLine': // W53 (SUB-70)
      case 'skipSilences': // W53 (SUB-24)
      case 'coverBar': // W53 (SUB-14)
      case 'verticalLine': // W53 (SUB-26)
      case 'ownFullscreen': // W53 (SUB-74)
      case 'smallWindow': // W70 (PLAT-14)
        return this.tools.key(action);
      case 'couchMode': // W71 (SUB-21)
        return this.couch.toggle();
    }
  }

  // ---------------------------------------------------------------- W44: "Didn't catch that" (SUB-16)

  /**
   * Back to the start of the line just heard, its text shown whatever hides it (listen-first, hidden
   * lines), and a listening miss recorded for its words. Pressed again at once: one more line back. With
   * no line to go to, a few seconds back.
   */
  private missedLine(): void {
    const at = performance.now();
    // A second press at once, while the line gone back to is still playing: one line further.
    const last = this.missed;
    const again = last && at - last.at < MISSED_AGAIN_MS && this.nowMs <= (this.cues[last.index]?.endMs ?? -Infinity) ? last.index : undefined;
    let index = this.cues.length ? missedTarget(this.cues, this.nowMs, again) : -1;
    if (index < 0 && again !== undefined) index = again;
    if (index < 0) {
      this.missed = null;
      seekVideo(this.video, Math.max(0, this.video.currentTime - MISSED_BACK_MS / 1000));
      if (this.video.paused) void this.video.play();
      this.flash(t('watchTools.missedBack', { count: MISSED_BACK_MS / 1000 }));
      return;
    }
    this.missed = { at, index };
    this.early.add(index);
    this.noteReplay(index); // W35 (DISC-04): a hard line
    this.recordMiss(index);
    this.seekTo(index);
    this.shown = -2;
    this.sync();
    this.flash(t('watchTools.missed'));
  }

  /** A listening miss for the words of a line (the knowledge model counts it; nothing else changes). */
  private recordMiss(index: number): void {
    const keys = new Set<string>();
    (this.tokens[index] ?? []).forEach((tk, i) => {
      if (tk.isWord && tk.itemKey && this.states.get(tk.itemKey) !== 'ignored' && !this.notVocabulary(index, i)) keys.add(tk.itemKey);
    });
    this.tools.missedByEar([...keys]); // W70 (SUB-09)
    if (keys.size) void callModule({ type: 'overlay:listenMiss', lang: this.lang, keys: [...keys] }).catch(() => {});
  }

  // ---------------------------------------------------------------- W54: knowing words

  /** The item keys of a line's words that count as vocabulary. */
  private lineKeys(index: number): string[] {
    const keys = new Set<string>();
    (this.tokens[index] ?? []).forEach((tk, i) => {
      if (tk.isWord && tk.itemKey && this.states.get(tk.itemKey) !== 'ignored' && !this.notVocabulary(index, i)) keys.add(tk.itemKey);
    });
    return [...keys];
  }

  /** W70 (SUB-09): the line's words when the learner knows them all; nothing for a sound or a line not analysed yet. */
  private knownLine(index: number): string[] | undefined {
    const tokens = this.tokens[index];
    if (!tokens || soundOnly(this.cues[index]?.text ?? '')) return undefined;
    const known = tokens.every((tk, i) => !tk.isWord || !tk.itemKey || this.notVocabulary(index, i) || (this.stateOf(tk) === 'ignored') || (this.stateOf(tk) === 'known' && !this.fading.has(tk.itemKey)));
    return known ? this.lineKeys(index) : undefined;
  }

  /** SUB-09: whether the line may stay hidden (never with listen-first, which holds lines back its own way). */
  private mayHide(index: number): boolean {
    return !this.watching.listenFirst && this.tools.mayHide(index);
  }

  /** The line showing is hidden because the learner knows it, not because all lines are. */
  private get hiddenKnown(): boolean {
    return !this.lineMasked && this.line.classList.contains('masked');
  }

  /** KNOW-19: the words of a line heard before its text was shown count for listening. */
  private recordHeard(index: number): void {
    const keys = this.lineKeys(index);
    if (keys.length) void callModule({ type: 'knowledge:heard', lang: this.lang, keys }).catch(() => {});
  }

  /** KNOW-16: looking up a word inside an expression looks up the expression too (it is its own item). */
  private recordExpression(token: Token, at: number): void {
    const key = token.expression?.itemKey;
    if (!key || key === token.itemKey) return;
    send({ type: 'event', lang: this.lang, key, event: { type: 'lookup', at } }).then(
      (record) => {
        this.states.set(key, record.state);
        this.restyle(key);
      },
      () => {},
    );
  }

  /** SRS-16 (a bet): "got it" with a word due today on screen answers its card "good". */
  private async gotIt(): Promise<void> {
    const index = this.shown >= 0 ? this.shown : this.times.at(this.nowMs);
    const keys = this.lineKeys(index).filter((k) => this.due.has(k));
    if (!keys.length) return this.flash(t('knowing.gotIt.none'));
    try {
      const answered = await callModule<{ key: string } | { off: true } | null>({ type: 'knowledge:gotIt', lang: this.lang, keys });
      if (!answered) return this.flash(t('knowing.gotIt.none'));
      if ('off' in answered) return this.flash(t('knowing.gotIt.off'));
      this.due.delete(answered.key);
      this.restyle(answered.key);
      this.flash(t('knowing.gotIt.done', { word: wordOf(answered.key) }));
    } catch {
      this.flash(t('knowing.gotIt.failed'));
    }
  }

  // ---------------------------------------------------------------- W44: bookmarked lines (SUB-18)

  /** The line the bookmark key is about: the one showing, else the one playing. */
  private bookmarkIndex(): number {
    return this.shown >= 0 ? this.shown : this.times.at(this.nowMs);
  }

  /** The translation line matched to a subtitle line, on the video's clock. */
  private translationOf(cue: Cue): Cue | undefined {
    return matchingCue(this.translated, this.translatedTimes, this.toVideo(cue.startMs) - this.translationOffsetMs, this.toVideo(cue.endMs) - this.translationOffsetMs);
  }

  /** Bookmark the line (or take the bookmark away), with a quiet note; nothing pauses. */
  private async bookmarkLine(): Promise<void> {
    const index = this.bookmarkIndex();
    const cue = this.cues[index];
    if (!cue || !this.source) return;
    if (soundOnly(cue.text)) return this.flash(t('watchTools.soundOnly'));
    const line: NewBookmark = {
      lang: this.lang,
      text: cue.text.replace(/\n/g, ' '),
      translation: this.translationOf(cue)?.text.replace(/\n/g, ' ') || undefined,
      speaker: speakerLabel(cue),
      source: { ...this.source(), startMs: Math.round(this.toVideo(cue.startMs)), endMs: Math.round(this.toVideo(cue.endMs)) },
      around: aroundOf(this.cues, index).lines, // W51 (MINE-08)
    };
    try {
      const { saved, bookmark } = await callModule<{ saved: boolean; bookmark?: { id: string } }>({ type: 'overlay:bookmark', line });
      // W51 (SUB-78): the saved line keeps the picture and sound of its moment.
      if (saved && bookmark) void this.capture?.keepMoment(this.lang, bookmark.id, { startMs: line.source.startMs, endMs: line.source.endMs }).catch(() => {});
      if (!this.alive || this.cues[index] !== cue) return;
      if (saved) this.bookmarked.add(index);
      else this.bookmarked.delete(index);
      this.transcript.setBookmarks(this.bookmarked);
      if (index === this.shown) this.line.classList.toggle('bookmarked', saved);
      this.flash(saved ? t('watchTools.bookmarked', { key: displayKey(this.keys.get('bookmarkLine') ?? SHORTCUT_INFO.bookmarkLine.key) }) : t('watchTools.unbookmarked'));
    } catch (error) {
      this.flash(failure(t('watchTools.bookmarkFailed'), error), 4000);
    }
  }

  /** The lines of this track bookmarked before, marked in the line and the transcript. */
  private async loadBookmarks(cues: Cue[]): Promise<void> {
    if (!this.source || !cues.length) return this.transcript.setBookmarks(this.bookmarked);
    let video;
    try {
      video = this.source();
    } catch {
      return;
    }
    const list = await callModule<LineBookmark[]>({ type: 'overlay:bookmarks', lang: this.lang, video: { site: video.site, id: video.id } }).catch(() => []);
    if (!this.alive || this.cues !== cues || !Array.isArray(list)) return;
    this.bookmarked = bookmarkedCues(list, cues, (ms) => this.toVideo(ms));
    this.transcript.setBookmarks(this.bookmarked);
    this.line.classList.toggle('bookmarked', this.bookmarked.has(this.shown));
  }

  // ---------------------------------------------------------------- W44: Shift-drag phrases (SUB-17)

  private wordEl(index: number): HTMLElement | null {
    return this.line.querySelector<HTMLElement>(`.word[data-index="${index}"]`);
  }

  /**
   * Words picked with Shift-drag, looked up as one phrase: the expression the dictionary knows for them,
   * else the bare phrase; with AI help on, what they mean in this line. The card key then saves it as one
   * expression. A drag inside one word just opens that word.
   */
  private async lookupPhrase(raw: Span): Promise<void> {
    const index = this.shown;
    const cue = this.cues[index];
    const tokens = this.tokens[index];
    const snapped = tokens && snapToWords(tokens, raw);
    if (!cue || !tokens || !snapped) return;
    this.pauseFor('hover');
    if (snapped.words.length === 1) {
      const i = snapped.words[0]!;
      const el = this.wordEl(i);
      if (!el) return;
      this.openPopup(tokens[i]!, el, true);
      this.record(tokens[i]!, 'lookup');
      return;
    }
    const text = cue.text.slice(snapped.span[0], snapped.span[1]).replace(/\s+/g, ' ');
    let reply: PhraseReply;
    try {
      reply = await callModule<PhraseReply>({ type: 'overlay:phrase', lang: this.lang, text });
    } catch (error) {
      return this.flash(failure(t('watchTools.phrase.failed'), error), 4000);
    }
    const el = this.wordEl(snapped.words[0]!);
    if (!this.alive || this.shown !== index || this.cues[index] !== cue || !el) return;
    const token: Token = { ...reply.token, text, start: snapped.span[0], end: snapped.span[1] };
    if (token.itemKey && !this.states.has(token.itemKey)) this.states.set(token.itemKey, reply.state);
    this.phrase = { token, words: snapped.words };
    this.openPopup(token, el, true);
    for (const i of snapped.words.slice(1)) this.wordEl(i)?.classList.add('linked');
    this.record(token, 'lookup');
    void this.askPhraseMeaning(index, text, token);
  }

  /** AI help's meaning of the phrase in this line, when AI help is on (the first note of an explanation). */
  private async askPhraseMeaning(index: number, text: string, token: Token): Promise<void> {
    const answer = await this.ai.explain(index, this.cues, text).catch(() => undefined);
    if (!this.alive || this.phrase?.token !== token || answer?.state !== 'ok') return;
    const note = answer.explanation.notes[0]?.note ?? answer.explanation.meaning;
    if (!note) return;
    this.phrase.ai = note;
    this.fillPopup();
  }

  /** What the card key saves for the open word or phrase. */
  private targetFor(active: Active, single: boolean) {
    const phrase = this.phrase?.token === active.token ? this.phrase : undefined;
    return phrase ? phraseTarget(this.tokens[this.shown] ?? [], phrase.words, phrase.token) : this.targetOf(active.token, single);
  }

  /** Escape closes the topmost thing we opened, if any. */
  /** W45 (DICT-16): the lookup history keeps the word with its line and the moment to go back to. */
  private keepLookup(token: Token, key: string, cue: { text: string; startMs: number }): void {
    const source = this.source?.();
    recordLookup({
      lang: this.lang,
      word: token.lemma || token.text,
      text: token.text,
      reading: token.reading,
      key,
      sentence: cue.text.replace(/\n/g, ' '),
      title: source?.title || document.title,
      url: source ? source.url : location.href.split('#')[0]!,
      site: source?.site,
      startMs: Math.round(this.toVideo(cue.startMs)),
    });
  }

  private readonly couch: Couch; // W71 (SUB-21)

  private closeTopPanel(): boolean {
    if (this.popup.closeNested()) return true; // W45 (DICT-17): Esc closes a word looked up inside the panel first
    if (this.cheatSheet.open) this.cheatSheet.hide();
    else if (this.endCard.open) this.hideEndCard();
    else if (this.explainPanel.open) this.explainPanel.hide();
    else if (this.sweep.open) this.sweep.hide();
    else if (this.active) this.closePopup();
    else if (this.transcript.open) this.transcript.toggle(false);
    else return false;
    return true;
  }

  /** The word cursor: walk the words of the line with the keyboard, the popup following. */
  private moveCursor(screenDelta: -1 | 1): void {
    const delta = cursorStep(screenDelta, this.line.dir); // W56 (LANG-07): `[` moves left on screen, in either direction
    const tokens = this.tokens[this.shown];
    if (!tokens) return;
    const words = [...this.line.querySelectorAll<HTMLElement>('.word')];
    if (!words.length) return;
    const at = this.active ? words.findIndex((el) => el === this.active!.el) : -1;
    const next = at < 0 ? (delta > 0 ? 0 : words.length - 1) : Math.min(words.length - 1, Math.max(0, at + delta));
    const el = words[next]!;
    const token = tokens[Number(el.dataset.index)];
    if (!token) return;
    this.pauseFor('hover');
    this.openPopup(token, el, false);
  }

  private changeTiming(timing: Timing, note?: string): void {
    this.setTiming(timing);
    this.flash(note ?? t('overlay.timing', { offset: formatOffset(this.timing.offsetMs) }));
    this.options.onTiming?.(this.currentTiming);
  }

  private nudge(deltaMs: number): void {
    this.changeTiming({ ...this.timing, offsetMs: this.timing.offsetMs + deltaMs });
  }

  /** The line `which` refers to: the current one (0) or the next (1), or the nearest ones in a gap. */
  private lineIndex(which: 0 | 1): number {
    const nowMs = this.nowMs;
    let index = this.times.at(nowMs);
    if (index < 0) {
      const next = this.cues.findIndex((c) => c.startMs > nowMs);
      index = which === 1 ? next : (next < 0 ? this.cues.length : next) - 1;
    } else if (which === 1) {
      index += 1;
    }
    return index;
  }

  /**
   * "This line starts now": the current line (0) or the next one (1) is moved to start at
   * the playhead, for when the learner hears it begin.
   */
  private syncLineNow(which: 0 | 1): void {
    const cue = this.cues[this.lineIndex(which)];
    if (!cue) return;
    this.changeTiming({ ...this.timing, offsetMs: this.video.currentTime * 1000 - cue.startMs * this.timing.ratio });
  }

  /**
   * Two-point sync: the learner fixes one line where it is heard, then another far from it;
   * the two points give both the offset and the speed (a framerate mismatch).
   */
  private twoPointSync(): void {
    const cue = this.cues[this.lineIndex(0)];
    if (!cue) return;
    const point = { cueMs: cue.startMs, videoMs: this.video.currentTime * 1000 };
    const first = this.syncPoint;
    if (!first || first.cueMs === point.cueMs) {
      this.syncPoint = point;
      this.changeTiming({ ...this.timing, offsetMs: point.videoMs - point.cueMs * this.timing.ratio }, t('overlay.sync.first'));
      return;
    }
    const span = point.cueMs - first.cueMs;
    const ratio = (point.videoMs - first.videoMs) / span;
    if (Math.abs(span) < SYNC_MIN_SPAN_MS || !(ratio > 0.9 && ratio < 1.1)) {
      this.syncPoint = point;
      this.flash(Math.abs(span) < SYNC_MIN_SPAN_MS ? t('overlay.sync.tooClose') : t('overlay.sync.noFit'), 3000);
      return;
    }
    this.syncPoint = null;
    const offsetMs = first.videoMs - first.cueMs * ratio;
    const same = Math.abs(ratio - 1) < 0.0005;
    const offset = formatOffset(Math.round(offsetMs));
    const note = same ? t('overlay.sync.done', { offset }) : t('overlay.sync.doneSpeed', { offset, speed: formatDecimal(ratio, { min: 4, max: 4 }) });
    this.changeTiming({ offsetMs, ratio: same ? 1 : ratio }, note);
  }

  /** Jump to the previous (-1), current (0) or next (1) line and play it. */
  private seekLine(delta: -1 | 0 | 1): void {
    const nowMs = this.nowMs;
    let index = this.times.at(nowMs);
    if (index < 0) {
      const next = this.cues.findIndex((c) => c.startMs > nowMs);
      index = delta > 0 ? next - 1 : (next < 0 ? this.cues.length : next) - (delta === 0 ? 1 : 0);
    }
    if (delta === 0) this.noteReplay(index); // W35
    // W44 (SUB-20): the previous and next line keys step over lines that are only a sound.
    this.seekTo(delta === 0 ? index : stepLine(this.cues, index, delta));
  }

  /** W35 (DISC-04): a line replayed (again, slowly or in a loop) was a hard one. */
  private noteReplay(index: number): void {
    const cue = this.cues[index];
    if (cue) this.watch.replayed(index, cue.text, this.toVideo(cue.startMs));
  }

  private seekTo(index: number): void {
    const cue = this.cues[index];
    if (!cue) return;
    this.pausedByHover = false;
    this.pausedAt = 0;
    this.autoPaused.delete(index);
    seekVideo(this.video, this.toVideo(cue.startMs) / 1000 + 0.001);
    void this.video.play();
  }

  private slowReplay(): void {
    const index = this.lineIndex(0);
    if (!this.cues[index]) return;
    this.tools.endPace(); // W70 (SUB-19)
    const rate = this.slow?.rate ?? this.video.playbackRate;
    this.noteReplay(index); // W35
    this.seekTo(index);
    this.slow = { index, rate };
    this.video.playbackRate = this.watching.slowRate;
    this.flash(t('overlay.slow', { rate: formatDecimal(this.watching.slowRate) }));
  }

  private toggleLoop(): void {
    if (this.loopIndex >= 0) {
      this.loopIndex = -1;
      this.flash(t('overlay.loopOff'));
      return;
    }
    const index = this.lineIndex(0);
    if (!this.cues[index]) return;
    this.loopIndex = index;
    this.noteReplay(index); // W35
    this.flash(t('overlay.loopOn', { key: displayKey(this.keys.get('loopLine') ?? SHORTCUT_INFO.loopLine.key) }));
    if (this.video.paused) this.seekTo(index);
  }

  /** AI-02: the line explained, from the lines up to it only. */
  private async explainLine(): Promise<void> {
    const index = this.lineIndex(0);
    const cue = this.cues[index];
    if (!cue) return;
    if (this.explainPanel.open) return this.explainPanel.hide();
    const text = cue.text.replace(/\n/g, ' ');
    this.pauseFor('hover');
    // W58 (AI-06): questions about this line, and the conversation kept with it.
    this.explainChat.setContext({ lang: this.lang, lines: this.ai.linesFor(index, this.cues), line: index, text });
    this.batchView.reset();
    this.explainPanel.loading(text);
    const answer = await this.ai.explain(index, this.cues).catch((e: unknown) => ({ state: 'error' as const, error: e instanceof Error ? e.message : String(e) }));
    if (!this.alive || !this.explainPanel.open) return;
    if (answer.state === 'ok') this.explainPanel.show(text, answer.explanation.meaning, answer.explanation.notes, answer.cached);
    else if (answer.state === 'off') this.explainPanel.error(text, () => t('ai.off'));
    else if (answer.state === 'unconfigured') this.explainPanel.error(text, answer.reason);
    else if (answer.state === 'limit') this.explainPanel.error(text, () => (answer.which === 'month' ? t('aiTools.capReached') : t('ai.limit'))); // W58 (AI-15): which limit
    else this.explainPanel.error(text, answer.error);
  }

  /** AI help was turned on or off, or its settings changed. */
  refreshAi(): void {
    void this.ai.refresh();
    void this.aiLines.refresh(); // W58
  }

  /** W58 (AI-14): the work of preparing the whole video: every line's words, and translations as set. */
  private async batchJobs() {
    await this.analyzeAll(true);
    const status = await callAi({ type: 'ai:status' });
    const hasTrack = this.translated.length > 0;
    const literal = status.lines?.literal ?? 'off';
    const machine = Boolean(status.lines?.machine && status.lines.machineAi && !hasTrack && status.learnerLang && status.learnerLang !== this.lang.split('-')[0]);
    return buildJobs({
      lang: this.lang,
      texts: this.cues.map((c) => c.text),
      senses: async (indexes) => (await this.ai.targetsFor(indexes, this.tokens)) ?? [],
      ...(machine && { translate: { title: this.source?.().title || document.title } }),
      ...((literal === 'always' || (literal === 'flags' && hasTrack)) && { literal: { official: (i: number) => (this.cues[i] ? this.translationOf(this.cues[i]!)?.text.replace(/\n/g, ' ') : undefined) } }),
    });
  }

  // ---------------------------------------------------------------- position

  private startDrag(event: PointerEvent): void {
    event.preventDefault();
    this.dragging = true;
    this.grip.setPointerCapture(event.pointerId);
    const bounds = this.frameEl.getBoundingClientRect();
    let position: { bottom: number; x: number } | undefined;
    const move = (e: PointerEvent) => {
      const x = Math.min(95, Math.max(5, ((e.clientX - bounds.left) / bounds.width) * 100));
      const bottom = Math.min(90, Math.max(0, ((bounds.bottom - e.clientY) / bounds.height) * 100 - 2));
      position = { bottom: Math.round(bottom * 10) / 10, x: Math.round(x * 10) / 10 };
      this.applyPosition(position);
    };
    const up = () => {
      this.dragging = false;
      this.grip.removeEventListener('pointermove', move);
      this.grip.removeEventListener('pointerup', up);
      this.grip.removeEventListener('pointercancel', up);
      if (position) this.setPosition(position, true);
    };
    this.grip.addEventListener('pointermove', move);
    this.grip.addEventListener('pointerup', up);
    this.grip.addEventListener('pointercancel', up);
  }

  private setPosition(position: { bottom: number; x: number } | undefined, save: boolean): void {
    const host = siteKey(this.host_);
    this.watching = { ...this.watching, sites: { ...this.watching.sites, [host]: { ...this.watching.sites[host], position } } };
    this.applyPosition();
    if (save) this.options.onPosition?.(position);
  }

  /** The line's place: dragged on this site, or the default height above the bottom. */
  private applyPosition(position = siteMemory(this.watching, this.host_).position): void {
    if (position) {
      this.stack.style.setProperty('--at', `${position.bottom}%`); // W71: the player's controls may still lift it
      this.stack.style.left = `${position.x}%`;
    } else {
      this.stack.style.removeProperty('--at');
      this.stack.style.left = '';
    }
  }

  /** Room beside the video for the pinned panel, so it covers none of the picture (SUB-03). */
  private roomOutside(): boolean {
    if (this.options.mount.dataset.mitaii !== 'stage') return false;
    const r = this.options.mount.getBoundingClientRect();
    return this.view === window && innerWidth - r.right >= 340;
  }

  // ---------------------------------------------------------------- mining

  /**
   * Save a flashcard without stopping anything: the open word in its sentence, or the whole sentence when
   * no word is open. A word inside a multi-word expression saves the expression, unless `single` asks for
   * the word alone (MINE-12); a separated verb is saved as its verb. A meaning picked with the meaning key
   * goes with it (MINE-23).
   */
  private async mine(single: boolean): Promise<void> {
    const cue = this.cues[this.shown];
    if (!cue || !this.source || this.mining) return;
    if (soundOnly(cue.text)) return this.flash(t('watchTools.soundOnly')); // W44 (SUB-20): never mined
    const started = performance.now();
    const active = this.active;
    const target = active ? this.targetFor(active, single) : undefined; // W44: a Shift-drag phrase saves as one expression
    // Offsets stay valid: a line break and the space replacing it are one character each.
    const sentence = cue.text.replace(/\n/g, ' ');
    const said = this.saidAt(cue); // W63 (ACQ-09): cut to the words where the track times them
    const scene: MineRequest['scene'] = {
      sentence,
      marks: target?.marks ?? [],
      translation: (!this.translation.hidden && this.translation.textContent) || undefined,
      // Stored on the video's clock, so "replay the moment" lands on the line.
      source: { ...this.source(), startMs: Math.round(said.startMs), endMs: Math.round(said.endMs) },
      // Someone else talks during the line (MINE-10): the inbox points it out.
      ...((overlappingSpeech(this.cues, this.shown) || dialogueDashes(cue.text)) && { overlapping: true }),
    };
    const extras = sceneExtras(this.cues, this.shown, this.lang, sentence, target?.marks ?? [], this.tokens[this.shown], (ms) => this.toVideo(ms)); // W51 (MINE-08, MINE-20)
    Object.assign(scene, extras.scene);
    Object.assign(scene, this.tools.sceneFlags(this.shown, this.tokens[this.shown])); // W53 (ACQ-08): a machine-made line says so
    // The meaning the learner picked (MINE-23), else the one AI help chose for this sentence when it is on (AI-01).
    const picked = target && this.senseChoice?.token === active!.token && this.senseChoice.kind === target.kind ? this.senseChoice : undefined;
    const choice = target?.kind === 'word' ? this.ai.choice(this.shown, target.head) : undefined;
    const card: MineRequest = target
      ? {
          lang: this.lang,
          kind: 'word',
          itemKey: target.itemKey,
          headword: target.headword,
          reading: target.reading,
          pos: target.pos,
          gloss: target.gloss,
          entryId: picked?.entryId ?? choice?.entryId ?? target.entryIds[0],
          sense: picked?.sense ?? choice?.sense,
          scene,
          // W58 (AI-10): AI help's pick goes with the card, so changing it later counts.
          ...(choice && { aiPick: { entryId: choice.entryId, sense: choice.sense, ...(choice.provider && { provider: choice.provider }), ...(choice.model && { model: choice.model }) } }),
        }
      : { lang: this.lang, kind: 'sentence', headword: sentence, scene };
    this.mining = true;
    try {
      // The frame from mid-line now; the line's sound once it has been heard to its end.
      const captured = await this.capture?.captureLine({ startMs: scene.source.startMs, endMs: scene.source.endMs }, { around: extras.around });
      card.frame = captured?.frame;
      const result = await send({ type: 'mine', card });
      perf.record('mine', performance.now() - started);
      if (!this.alive) return;
      if (captured && result.outcome !== 'duplicate' && result.undo) {
        const { cardId, sceneId } = result.undo;
        if (captured.frameSource === 'poster') void this.capture!.markPoster(sceneId).catch(() => {});
        // The picture's note (below) and the sound's share the message line: a sound note that comes
        // while the picture's is still up says both, or the first would be gone at once (W29).
        const pictureNote = captured.notes.join(' ');
        const shownAt = Date.now();
        void this.capture!.saveAudio(captured.audio, cardId, sceneId).then((note) => {
          if (!note || !this.alive) return;
          const both = pictureNote && Date.now() - shownAt < 6000;
          this.flash(t('overlay.note', { note: both ? `${pictureNote} ${note}` : note }), both || note.length > 90 ? 9000 : 4000); // W71: time to read a long one
        });
      }
      if (captured?.notes.length) this.flash(t('overlay.note', { note: captured.notes.join(' ') }), 6000);
      // A line jumped into partway: its sound is only complete if the learner replays it (MINE-26).
      // Never replayed on its own: playback only moves when the learner asks.
      else if (captured?.needsReplay) this.flash(t('overlay.replayForSound', { key: displayKey(this.keys.get('replayLine') ?? SHORTCUT_INFO.replayLine.key) }), 6000);
      const name = target ? card.headword : t('overlay.card.sentence');
      if (result.outcome === 'duplicate') return this.showToast(t('overlay.card.duplicate', { name }));
      this.watch.minedCard(name); // W35 (DISC-04)
      if (result.card.itemKey && result.state) {
        this.states.set(result.card.itemKey, result.state);
        this.restyle(result.card.itemKey);
        if (this.active?.token.itemKey === result.card.itemKey) this.fillPopup();
      }
      this.undo = result.undo ? { data: result.undo, itemKey: result.card.itemKey } : null;
      if (this.undo) this.lastChange = 'card';
      this.lastCard = target && card.entryId != null ? { id: result.card.id, entryId: card.entryId, sense: card.sense ?? 0, headword: card.headword } : null;
      const title = result.outcome === 'sceneAdded' ? t('overlay.card.sceneAdded', { name, n: result.card.scenes.length }) : t('overlay.card.saved', { name });
      const gloss = picked ? this.lookahead.get(picked.entryId)?.senses[picked.sense]?.glosses.join('; ') : card.gloss;
      this.savedThisSession++;
      this.showToast(title, target && gloss ? gloss : undefined, this.undo ? { label: t('overlay.undo'), key: 'undo', run: () => void this.undoMine() } : undefined, undefined, this.minedExtras());
    } catch (error) {
      this.showToast(t('overlay.card.failed'), errorText(error));
    } finally {
      this.mining = false;
    }
  }

  private async undoMine(): Promise<void> {
    const undo = this.undo;
    if (!undo) return;
    this.undo = null;
    this.lastCard = null;
    this.lastChange = this.lastResplit ? 'resplit' : null;
    this.watch.unmined(); // W35
    try {
      const { state } = await send({ type: 'unmine', undo: undo.data });
      if (!this.alive) return;
      if (undo.itemKey && state) {
        if (state === 'new') this.states.delete(undo.itemKey);
        else this.states.set(undo.itemKey, state);
        this.restyle(undo.itemKey);
        if (this.active?.token.itemKey === undo.itemKey) this.fillPopup();
      }
      this.savedThisSession = Math.max(0, this.savedThisSession - 1);
      this.showToast(t('overlay.card.removed'));
    } catch (error) {
      this.showToast(t('overlay.card.removeFailed'), errorText(error));
    }
  }

  // ---------------------------------------------------------------- W51: the episode for the after-watching page

  /** W51 (MINE-22): the cards made from the lookups when the video ended, while the undo key can take them back. */
  private episodeUndo: BulkMade[] | null = null;

  /** W51 (MINE-13): the episode's lines (video clock) and lookups, kept with each watch summary. */
  private saveEpisode(ended = false): Promise<unknown> {
    if (!this.source || !this.cues.length) return Promise.resolve();
    let source;
    try {
      source = this.source();
    } catch {
      return Promise.resolve();
    }
    return saveEpisode({
      id: this.watch.id,
      lang: this.lang,
      source,
      startedAt: this.options.watchStartedAt ?? Date.now(),
      lines: this.cues.map((c) => ({ text: c.text, startMs: Math.round(this.toVideo(c.startMs)), endMs: Math.round(this.toVideo(c.endMs)), translation: this.translationOf(c)?.text, speaker: speakerLabel(c) })),
      lookups: this.watch.lookedUpKeys(),
      // W72 (AI-13): the last line played on screen, whatever window had the focus, or paused on to look a word up
      seenTo: Math.max(-1, ...this.exposed, ...this.watch.lookedUpKeys().map((l) => l.line)),
      ...(ended && { ended: true }),
    }).catch(() => {});
  }

  /** W51 (MINE-22): the video ended: keep the episode, and make cards for the lookups when the learner chose to. */
  private endEpisode(): void {
    void this.saveEpisode(true)
      .then(() => finishEpisode(this.watch.id))
      .then((done) => {
        if (!done?.made || !this.alive) return;
        this.episodeUndo = done.undo;
        setTimeout(() => (this.episodeUndo = null), 20_000);
        this.showToast(t('miningContent.autoMined', { count: done.made }), undefined, { label: t('overlay.undo'), key: 'undo', run: () => void this.undoEpisode() }, 20_000);
      })
      .catch(() => {});
  }

  private async undoEpisode(): Promise<void> {
    const made = this.episodeUndo;
    this.episodeUndo = null;
    if (!made) return;
    try {
      await undoBulk(made);
      if (this.alive) this.showToast(t('miningContent.autoUndone', { count: made.length }));
    } catch (error) {
      if (this.alive) this.showToast(t('overlay.card.removeFailed'), errorText(error));
    }
  }

  /** W36 (MINE-24): the mining toast's count of cards saved while watching, and a way to the reviews. */
  private minedExtras(): { note: string; link: { label: string; name: string; run: () => void } } {
    return {
      note: t('mined.session', { count: this.savedThisSession }),
      link: { label: t('mined.review'), name: t('mined.reviewName'), run: () => void send({ type: 'openReviews' }).catch(() => {}) },
    };
  }

  /**
   * MINE-23, before saving: in the open word's full entry, pick the next meaning of what the card key
   * would save. The entry highlights it, the key hint and a note say which, and the card takes it.
   */
  private async nextSense(): Promise<void> {
    const active = this.active;
    if (!active?.pinned) return;
    const target = this.targetOf(active.token, false);
    if (!target) return;
    const prior = this.senseChoice?.token === active.token && this.senseChoice.kind === target.kind ? this.senseChoice : undefined;
    const choice = target.kind === 'word' ? this.ai.choice(this.shown, target.head) : undefined;
    const entryId = prior?.entryId ?? choice?.entryId ?? target.entryIds[0];
    if (entryId == null) return this.flash(t('overlay.sense.none'));
    let entry: Entry | undefined;
    try {
      entry = await this.lookahead.load(entryId);
    } catch (error) {
      return this.flash(failure(t('overlay.sense.loadFailed'), error));
    }
    if (!this.alive || this.active?.token !== active.token) return;
    // W57 (LANG-37): a Japanese word read in more than one way steps on to its next reading after the last meaning.
    const readings = this.lang === 'ja' && target.kind === 'word' && target.entryIds.length > 1 ? await this.readingsOf(target.entryIds) : undefined;
    // W60 (KNOW-15): a German word written like another steps on to that word (die See, der See).
    const twins = this.lang === 'de' && target.kind === 'word' && target.head === (this.tokens[this.shown] ?? []).indexOf(active.token) ? await twinKeys(this.lang, active.token, entryId, (id) => this.lookahead.load(id)) : undefined;
    if (!this.alive || this.active?.token !== active.token) return;
    const homograph = Boolean(readings && new Set([...readings.values()].filter(Boolean)).size > 1) || Boolean(twins);
    if (!entry || (entry.senses.length < 2 && !homograph)) return this.flash(t('overlay.sense.onlyOne'));
    // Start from the meaning the entry shows as the one in use.
    const from = prior?.sense ?? (choice?.entryId === entryId ? choice.sense : target.kind === 'word' && entryId === target.entryIds[0] ? activeSense(active.token, entry) : 0);
    const step = homograph ? nextSenseStep(target.entryIds, entryId, from, entry.senses.length, (id) => (twins ?? readings)!.get(id)) : { entryId, sense: (from + 1) % entry.senses.length };
    if (step.entryId !== entryId) {
      try {
        entry = await this.lookahead.load(step.entryId);
      } catch (error) {
        return this.flash(failure(t('overlay.sense.loadFailed'), error));
      }
      if (!entry || !this.alive || this.active?.token !== active.token) return;
      // The word now reads the other way: the popup shows that entry first and its reading (as furigana in the reader do).
      if (twins) await this.takeTwin(active, entry, twins.get(entry.id)!); // W60
      else Object.assign(active.token, withRubyReading(active.token, entry.reading ?? active.token.reading ?? '', entry));
    }
    const sense = step.sense;
    this.senseChoice = { token: active.token, kind: target.kind, entryId: step.entryId, sense, count: entry.senses.length };
    if (target.kind === 'word') (active.token as SenseToken).sense = sense;
    this.fillPopup();
    this.flash(t('overlay.sense.picked', { n: sense + 1, count: entry.senses.length, meaning: (entry.reading && step.entryId !== entryId ? `${entry.reading}: ` : '') + entry.senses[sense]!.glosses.join('; ') }), 3000);
  }

  /** W60 (KNOW-15): the learner says the line means the other word written this way: it counts as the one looked up. */
  private async takeTwin(active: Active, entry: Entry, itemKey: string): Promise<void> {
    const states = await send({ type: 'states', lang: this.lang, keys: [itemKey] }).catch(() => ({}) as Record<string, KnowledgeState>);
    Object.assign(active.token, asTwin(active.token, entry, itemKey));
    this.states.set(itemKey, states[itemKey] ?? this.states.get(itemKey) ?? 'new');
    active.was = this.stateOf(active.token);
    this.restyle(itemKey);
    this.record(active.token, 'lookup');
  }

  /** W57 (LANG-37): the reading of each of a word's entries, loaded through the look-ahead cache. */
  private async readingsOf(ids: readonly number[]): Promise<Map<number, string | undefined>> {
    const out = new Map<number, string | undefined>();
    const entries = await Promise.all(ids.slice(0, 8).map((id) => this.lookahead.load(id).catch(() => undefined)));
    ids.slice(0, 8).forEach((id, i) => out.set(id, entries[i]?.reading));
    return out;
  }

  /** Forget a meaning picked for a word whose popup closed. */
  private dropSenseChoice(): void {
    if (!this.senseChoice) return;
    delete (this.senseChoice.token as SenseToken).sense;
    this.senseChoice = null;
  }

  /** MINE-23: give the card just saved the next meaning of its word, without opening anything. */
  private async cycleSense(): Promise<void> {
    const last = this.lastCard;
    if (!last) return;
    try {
      const [entry] = await send({ type: 'entries', lang: this.lang, ids: [last.entryId] });
      if (!entry?.senses.length || !this.alive) return;
      const sense = (last.sense + 1) % entry.senses.length;
      await callModule({ type: 'reviews:setSense', id: last.id, sense, via: 'key' }); // W58 (AI-10): via
      if (this.lastCard?.id !== last.id) return;
      last.sense = sense;
      const keep = this.lastCard;
      this.showToast(t('overlay.sense.changed', { word: last.headword, n: sense + 1, count: entry.senses.length }), entry.senses[sense]!.glosses.join('; '), this.undo ? { label: t('overlay.undo'), key: 'undo', run: () => void this.undoMine() } : undefined);
      this.lastCard = keep;
    } catch (error) {
      this.showToast(t('overlay.sense.failed'), errorText(error));
    }
  }

  private showToast(title: string, detail?: string, action?: { label: string; run: () => void; key?: ShortcutAction }, ms = TOAST_MS, extras?: { note?: string; link?: { label: string; name: string; run: () => void } }): void {
    clearTimeout(this.toastTimer);
    const key = action?.key && this.keys.get(action.key);
    const button = action && h('button', 'undo', action.label, key ? h('kbd', undefined, key) : null);
    if (button)
      button.addEventListener('click', () => {
        this.toast.classList.remove('open');
        action!.run();
      });
    // W36 (MINE-24): a second button (open the reviews) and a note line (cards saved this session).
    const link = extras?.link && h('button', 'undo toast-link', extras.link.label);
    if (link) {
      link.setAttribute('aria-label', extras!.link!.name);
      link.addEventListener('click', () => {
        this.toast.classList.remove('open');
        extras!.link!.run();
      });
    }
    this.toast.replaceChildren(h('div', 'toast-text', h('b', undefined, title), detail && h('span', undefined, detail), extras?.note && h('span', 'toast-note', extras.note)), ...(button ? [button] : []), ...(link ? [link] : []));
    this.toast.classList.add('open');
    this.settle(); // W70
    this.toastTimer = window.setTimeout(() => {
      this.toast.classList.remove('open');
      this.undo = null;
      this.lastCard = null;
      this.lastResplit = null;
      this.lastChange = null;
    }, ms);
  }

  // ---------------------------------------------------------------- end of episode

  /**
   * KNOW-13: once the episode is over (it ended, or the learner paused in the credits after
   * the last line), list the words met in it that are still new. Never mid-playback.
   */
  private maybeSweep(ended = false): void {
    if (!this.watching.sweep || this.sweepOffered || !this.cues.length) return;
    const last = this.cues[this.cues.length - 1]!;
    const remaining = (this.video.duration || 0) - this.video.currentTime;
    if (!ended && !(this.nowMs > last.endMs && remaining < 180)) return;
    const words = this.stillNew();
    if (!words.length) return;
    this.sweepOffered = true;
    this.closePopup();
    this.sweep.show(words);
  }

  private stillNew(): SweepWord[] {
    const seen = new Map<string, SweepWord>();
    this.tokens.forEach((tokens, line) => {
      if (soundOnly(this.cues[line]?.text ?? '')) return; // W44 (SUB-20)
      for (const [i, t] of (tokens ?? []).entries()) {
        if (!t.isWord || !t.itemKey || seen.has(t.itemKey) || this.notVocabulary(line, i)) continue;
        const state = this.stateOf(t);
        if (state === 'new' || state === 'seen') seen.set(t.itemKey, { key: t.itemKey, text: t.lemma ?? t.text, gloss: t.gloss });
      }
    });
    return [...seen.values()];
  }

  private async markAll(keys: string[]): Promise<void> {
    try {
      const states = await send({ type: 'markItems', lang: this.lang, keys, state: 'known' });
      for (const [key, state] of Object.entries(states)) this.states.set(key, state);
      this.shown = -2;
      this.showToast(t('overlay.marked', { count: keys.length }));
    } catch (error) {
      this.showToast(t('overlay.markFailed'), errorText(error));
    }
  }

  // ---------------------------------------------------------------- end of the video: comprehension (DISC-01)

  /**
   * DISC-01: once the video is over (it ended, or the learner paused in the credits after the last line),
   * a small card with how much of it the learner understands now and did when they started watching. Only
   * after most of it was watched (lines seen while playing, not skipped to the end); never pauses anything.
   * The figures come from the same count as the toolbar popup's (`onboarding:videoComprehension`).
   */
  private maybeEndCard(ended = false): void {
    const since = this.options.watchStartedAt;
    if (since === undefined || this.endCardOffered || !this.cues.length) return;
    const last = this.cues[this.cues.length - 1]!;
    const remaining = (this.video.duration || 0) - this.video.currentTime;
    if (!ended && !(this.nowMs > last.endMs && remaining < 180)) return;
    if (this.exposed.size < this.cues.length * END_CARD_WATCHED) return;
    this.endCardOffered = true;
    this.endEpisode(); // W51 (MINE-13, MINE-22)
    this.flushExposures();
    const cues = this.cues;
    // W44 (SUB-20): lines that are only a sound are not counted.
    void comprehensionOfVideo(this.lang, cues.filter((c) => !soundOnly(c.text)).map((c) => c.text), since).then(
      ({ now, before }) => {
        if (!this.alive || this.cues !== cues || !now.total) return;
        const after = endCardPercent(now.ratio);
        this.showEndCard(before.total ? endCardPercent(before.ratio) : after, after);
      },
      () => {},
    );
  }

  /** Shown next to the sweep when both are up; closes by itself after a while. */
  private showEndCard(before: number, now: number): void {
    // W35 (DISC-04): with what happened in this session, and a way to the progress page.
    const s = this.watch.summary();
    this.endCard.show({ before, now, summary: { minutes: Math.round(s.watchedMs / 60_000), newWords: s.newCount, mined: s.mined.length, nowKnown: s.nowKnown.length } });
    clearTimeout(this.endCardTimer);
    this.endCardTimer = window.setTimeout(() => this.hideEndCard(), END_CARD_MS);
  }

  private hideEndCard(): void {
    clearTimeout(this.endCardTimer);
    this.endCard.hide();
  }

  // ---------------------------------------------------------------- popup

  private openPopup(token: Token, el: HTMLElement, pinned: boolean): void {
    const started = performance.now();
    clearTimeout(this.glanceTimer);
    this.line.querySelectorAll('.linked, .cursor').forEach((e) => e.classList.remove('linked', 'cursor'));
    const was = this.active?.token === token ? this.active.was : this.stateOf(token);
    if (this.senseChoice && this.senseChoice.token !== token) this.dropSenseChoice();
    if (this.phrase && this.phrase.token !== token) this.phrase = null; // W44 (SUB-17)
    this.active = { token, el, pinned, glanced: pinned, was };
    el.classList.add('cursor');
    for (const other of this.linkedTokens(token)) other.classList.add('linked');
    if (!pinned || this.phraseFrom?.start !== token.start) this.endPhrase(); // W70 (SUB-80)
    this.dock(pinned);
    this.fillPopup();
    coach.note('lookup'); // W47 (ONB-09)
    this.settle(); // W70
    perf.record('popup', performance.now() - started);
    if (!pinned) {
      this.glanceTimer = window.setTimeout(() => {
        if (this.active?.token !== token || this.active.glanced) return;
        this.active.glanced = true;
        this.record(token, 'glance');
      }, GLANCE_MS);
    }
  }

  /** A pinned popup moves into the side drawer (SUB-03); a quick one sits above its word. */
  private dock(pinned: boolean): void {
    // W70: beside the picture, inside it, or, when it is too small, as a sheet over the page (overlay/layout.ts).
    // A tapped word on such a picture (a phone) has its glance there too: over the line there is no room for a meaning.
    const place = pinned || (this.active && this.byTouch) ? dockAt({ frame: this.frameEl.getBoundingClientRect(), viewport: { width: this.view.innerWidth, height: this.view.innerHeight }, roomOutside: this.roomOutside() }) : undefined;
    const sheet = place?.dock.startsWith('sheet') ?? false;
    const dock = pinned || sheet ? place?.dock : undefined;
    const maxHeight = place?.maxHeight;
    const parent = dock ? this.drawer : this.frameEl;
    if (this.popup.el.parentElement !== parent) parent.append(this.popup.el);
    this.drawer.hidden = !dock;
    this.drawer.classList.toggle('outside', dock === 'outside');
    this.drawer.classList.toggle('sheet', sheet);
    if (sheet) {
      this.drawer.dataset.at = dock;
      this.drawer.style.setProperty('--sheet-max', `${maxHeight}px`);
      // The top layer: a player that cuts off what leaves it, or lies under the page, cannot hide the sheet.
      if (this.drawer.popover !== 'manual') this.drawer.popover = 'manual';
      if (!this.drawer.matches?.(':popover-open')) this.drawer.showPopover?.();
    } else if (this.drawer.popover) {
      this.drawer.hidePopover?.();
      this.drawer.popover = null;
    }
    this.frameEl.classList.toggle('drawer-open', dock === 'inside');
  }

  /**
   * W70: messages and tips move to a place no open panel, popup or line takes, and a popup over the line
   * makes room for a message that came up under it. Called whenever one of them opens, closes or grows.
   */
  private settle(): void {
    if (this.active && !this.active.pinned) this.popup.replace();
    const open = [...this.notes.children].some((e) => (e.classList.contains('toast') ? e.classList.contains('open') : e.classList.contains('coach') && !(e as HTMLElement).hidden));
    if (!open || !this.alive) return;
    const taken = [...this.frameEl.querySelectorAll<HTMLElement>(':scope > .popup.open, :scope > .panel:not([hidden]), :scope > .drawer:not([hidden]) > .popup, :scope > .stack')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    const style = this.notes.style;
    this.notes.classList.remove('tight');
    const find = () => placeNotes({
      frame: this.frameEl.getBoundingClientRect(),
      taken,
      width: 520,
      heightAt: (width) => {
        style.width = `${width}px`;
        return this.notes.offsetHeight;
      },
    });
    let place = find();
    if (!place.free) {
      // A picture too small for a tip beside the line and the word: the tip waits for a better moment.
      this.notes.classList.add('tight');
      place = find();
    }
    style.width = `${place.width}px`;
    style.left = `${place.left}px`;
    style.top = `${place.top}px`;
  }

  /** Elements showing the same word as `token`: a separated verb and its prefix, the other words of its expression. */
  private linkedTokens(token: Token): HTMLElement[] {
    const tokens = this.tokens[this.shown] ?? [];
    const index = tokens.indexOf(token);
    const head = token.partOf ?? index;
    return [...this.line.querySelectorAll<HTMLElement>('.word')].filter((el) => {
      const i = Number(el.dataset.index);
      return i !== index && (i === head || tokens[i]?.partOf === head || sameExpression(tokens[i], token));
    });
  }

  private closePopup(): void {
    clearTimeout(this.glanceTimer);
    this.dropSenseChoice();
    this.phrase = null; // W44 (SUB-17)
    this.active = null;
    this.guess.close(); // W64
    this.popup.hide();
    this.endPhrase(); // W70
    this.dock(false);
    this.settle(); // W70
    this.line.querySelectorAll('.linked, .cursor').forEach((e) => e.classList.remove('linked', 'cursor'));
  }

  /** W58 (AI-06): the follow-up chat under a pinned word's AI meaning (or picked words' explanation). */
  private wordChatFor(active: Active, phrase: { token: Token; words: number[]; ai?: string } | undefined): HTMLElement | undefined {
    const cue = this.cues[this.shown];
    const choice = phrase ? undefined : this.ai.choice(this.shown, active.token.partOf ?? this.targetFor(active, false)?.head ?? -1);
    if (!active.pinned || !cue || !(choice || phrase?.ai)) {
      this.wordChat.setContext(undefined);
      return undefined;
    }
    const text = cue.text.replace(/\n/g, ' ');
    const picked = phrase ? phrase.words.map((i) => this.tokens[this.shown]?.[i]).filter((t): t is Token => Boolean(t)) : [];
    const words = picked.length ? text.slice(Math.min(...picked.map((t) => t.start)), Math.max(...picked.map((t) => t.end))) : '';
    const about = phrase ? { kind: 'phrase' as const, text: words || active.token.text } : { kind: 'word' as const, word: active.token.lemma ?? active.token.text, gloss: choice!.gloss };
    this.wordChat.setContext({ lang: this.lang, lines: this.ai.linesFor(this.shown, this.cues), line: this.shown, text, about });
    return this.wordChat.el;
  }

  private fillPopup(): void {
    const active = this.active;
    if (!active) return;
    // Looking at a word marks it as looked up at once; the label still says what it was
    // before, or a first look would read "looked up before".
    const now = this.stateOf(active.token);
    const target = this.targetFor(active, false);
    const phrase = this.phrase?.token === active.token ? this.phrase : undefined; // W44 (SUB-17)
    const undoKey = this.keys.get('undo');
    // W64 (DICT-13): only in Study mode, and not for words picked together.
    const { token } = active;
    const gloss = phrase ? undefined : token.gloss;
    const guess = this.guess.view(
      this.watching.mode === 'study' && this.watching.guessFirst,
      active.was,
      active.pinned,
      gloss && token.itemKey && !this.notVocabulary(this.shown, (this.tokens[this.shown] ?? []).indexOf(token)) ? { lang: this.lang, key: token.itemKey, headword: token.lemma ?? token.text, ...(token.pos && { pos: token.pos }), gloss } : undefined,
    );
    this.popup.show(
      {
        token: active.token,
        pinned: active.pinned,
        state: now === 'lookedUp' ? active.was : now,
        keys: this.guess.asking && !active.pinned ? this.guessKeys() : this.popupKeys(active),
        guess, // W64
        // AI help's meaning for the word in this line (AI-01), when it is on and has answered.
        ai: phrase ? (phrase.ai ? { entryId: -1, sense: -1, gloss: phrase.ai } : undefined) : this.ai.choice(this.shown, active.token.partOf ?? target?.head ?? -1),
        aiChat: this.wordChatFor(active, phrase), // W58 (AI-06)
        undoKey: undoKey ? displayKey(undoKey) : undefined,
        touch: this.byTouch ? { actions: () => this.touchActions(active) } : undefined, // W70 (UX-06)
      },
      active.el,
    );
  }
}
