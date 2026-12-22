/**
 * The reader's text area (READ-03, READ-01, READ-05, READ-16, READ-18): framework-free, for speed.
 * The page around it (entrypoints/reader) is React; this draws a chapter and does everything with its
 * words, as the subtitle overlay does with a line:
 *
 * - Paragraphs are drawn as plain text at once, and only analysed (split into words by the engine,
 *   coloured by what the learner knows) as they come near the screen, a few at a time, so a long text
 *   opens at once and stays fast. Paragraphs far off screen are not even laid out
 *   (`content-visibility: auto`, reader.css).
 * - Pointing at a word shows the word popup after the "hover delay" of the subtitle settings; a click
 *   pins the full panel; K, I, U mark the word; E saves a card with the sentence the word is in (the
 *   paragraph kept as context), Shift+E the word alone when it is part of an expression; Z undoes an
 *   automatic change the panel offers to take back; Esc closes.
 * - Furigana in the text choose the reading looked up (READ-18), and are hidden over words known when
 *   the learner wants. Readings mitaii adds over new words follow the "readings" subtitle setting.
 * - Paragraphs seen and then scrolled past count as read (READ-07); "Mark page as read" counts the
 *   words of what is on screen as met (READ-16), each paragraph once.
 *
 * Wave 10 (W52):
 * - READ-19 the word cursor: the video's word keys (`[` `]`) move from word to word and its line keys
 *   (A, D) from sentence to sentence, opening the quick popup on the word, so E, K and the rest work
 *   without a pointer; the popup says the word to screen readers.
 * - READ-05 pages: CSS columns, one screen wide (or, in vertical text, one screen tall, turned
 *   right to left), turned by keys, the wheel and the edges; the place is kept to the character
 *   (`exactPlace`, `goToPlace`) across a change of view, size or orientation.
 * - READ-07 highlights and bookmarks, drawn with the CSS Custom Highlight API (no change to the text's
 *   DOM); READ-11 the sentence and word read aloud, the same way.
 */
import { GLANCE_MS, type Entry, type KnowledgeState, type Token } from '@mitaii/engine/view';
import { actionFor, DEFAULT_SHORTCUTS, keyName, resolveKeys, type ShortcutAction } from '../shortcuts.ts';
import { browser } from 'wxt/browser';
import { h } from '../dom.ts';
// The reader page's own texts (reader.*): this view only runs in that page, never in a content script.
import { t } from '../i18n/index.ts';
import { isEditable } from '../dictionaries/page-text.ts';
import { mineTarget, readingText, type ChineseReading } from '../overlay/words.ts';
import { send, type AnalyzeResult, type MineUndo } from '../protocol.ts';
import type { MineRequest } from '../cards.ts';
import { defaultKeyHints, WORD_POPUP_CSS, WordPopup } from '../word-popup.ts';
import { byFinger, TouchGestures, type TouchAt } from '../touch.ts';
import { wordActions } from '../touch-actions.ts';
import { blockText, countChars, countWords, leafBlocks, offsetIn, rangeOf, rubySpans, type BlockText, type RubySpan } from './dom-text.ts';
import { MARK_COLOURS, type ReaderMark } from './types.ts';
import { cursorStep, romanOver } from '../overlay/direction.ts'; // W56 (LANG-07, LANG-11)
import { sanitizeNode, parseMarkup } from './sanitize.ts';
import { followLens } from '../knowledge/grammar/lens.ts'; // W73
import { wordMarks } from '../knowledge/marks.ts'; // W54
import { markedInLine } from '../lang-details/grammar.ts'; // W75 (LANG-70)
import { applySpacing, knownShare, spacingGap, type SpacingMode } from '../lang-details/spacing.ts'; // W57 (LANG-54)
import { followWordSpacing } from '../lang-details/spacing-setting.ts'; // W61 (LANG-54)
import { callModule } from '../modules/types.ts';
import { warmOnReturn } from '../packs/warm.ts'; // W75 (PLAT-18)
import { aiPickOf, type PreparedSenses } from '../ai/text-senses.ts';
import type { SenseChoice } from '../ai/types.ts';
import type { ParallelRow } from './parallel.ts';
import { entryForChineseReading, entryForReading, exposureKeys, NOT_VOCABULARY, perCharacter, piecesOf, rubyReading, sentenceAround, UNKNOWN, withChineseReading, withRubyReading } from './words.ts';

/** Paragraphs this close to the screen are analysed before they come into view. */
const AHEAD_PX = 1200;
/** At most this much text per analysis request, so the first paragraphs come back quickly. */
const BATCH_CHARS = 4000;
const BATCH_BLOCKS = 40;
/** A quick popup stays this long after the pointer leaves the word, so it can be reached. */
const LINGER_MS = 300;
const UNDO_KEY = 'Z';
const DEFAULT_KEYS = resolveKeys(DEFAULT_SHORTCUTS);
/** READ-05: a wheel turns one page per this much scrolling, and at most one page per `TURN_MS`. */
const WHEEL_PAGE = 40;
const TURN_MS = 320;

/** Names of the CSS highlights the reader draws (READ-07 marks, READ-11 reading aloud). */
const HIGHLIGHT_NAMES = [...MARK_COLOURS.map((c) => `mitaii-mark-${c}`), 'mitaii-mark-note', 'mitaii-speech', 'mitaii-speech-word'];
/** The CSS Custom Highlight API, where the browser has it (Chromium 105, Firefox 140). */
const highlights = (): HighlightRegistry | undefined => (typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : undefined);
const highlightOf = (ranges: Range[]): Highlight | undefined => (typeof Highlight === 'undefined' ? undefined : new Highlight(...ranges));

/** A place in the chapter shown, to the character (READ-05). */
export interface Place {
  block: number;
  offset: number;
}

/** A sentence of a paragraph, for reading aloud (READ-11). */
export interface Sentence {
  block: number;
  start: number;
  end: number;
  text: string;
}

/** What the learner selected in the text, for a highlight (READ-07). */
export interface Selected {
  block: number;
  start: number;
  endBlock: number;
  end: number;
  text: string;
}

export interface ReaderToast {
  text: string;
  detail?: string;
  /** Offered as a button. */
  undo?: () => void;
}

export interface ReaderViewOptions {
  /** The element that scrolls. */
  scroller: HTMLElement;
  /** Where the chapter's paragraphs go, inside the scroller. */
  content: HTMLElement;
  lang: string;
  docId: string;
  title: string;
  hoverDelayMs: number;
  /** Show readings over words not yet known (the subtitle "readings" setting). */
  readings: boolean;
  chineseReading: ChineseReading;
  /** W75 (LANG-70): stress and vowel marks on words not known yet, as in subtitles. */
  wordMarks?: boolean;
  /** The word popup's colours. */
  popupTheme: 'dark' | 'light';
  onToast: (toast: ReaderToast) => void;
  /**
   * The first paragraph on screen moved: its index, the share of the chapter before the place, and
   * the first character on screen in it (READ-05).
   */
  onPosition: (block: number, share: number, offset?: number) => void;
  /** Paragraphs seen and then scrolled past (each reported once per chapter shown). */
  onRead: (blocks: { index: number; chars: number; words: number }[]) => void;
  /** The address of this place in the text, for the card's "open where it was read". */
  placeUrl: (chapter: number, block: number) => string;
  /** The background calls; injectable for tests. */
  analyze?: (lang: string, lines: string[]) => Promise<AnalyzeResult>;
  /** W65 (AI-17): meanings AI help prepared for this text (never asks for new ones). */
  prepared?: Pick<PreparedSenses, 'choice'>;
  /** READ-05: turn pages instead of scrolling. */
  paged?: boolean;
  /** The learner's keys (the video's shortcuts, resolved); the defaults when absent. */
  keys?: Map<ShortcutAction, string>;
  /** READ-19: the word cursor moved to a word (undefined: it left). */
  onCursor?: (word: { block: number; start: number; text: string } | undefined) => void;
  /** READ-05: the page shown and the number of pages of the chapter (paged view only). */
  onPage?: (page: number, pages: number) => void;
  /** READ-11: a click on a word while reading aloud; true when it was taken (no popup then). */
  onWordClick?: (place: Place) => boolean;
  /** READ-07: the bookmark key (the video's "bookmark this line", B). */
  onBookmarkKey?: () => void;
  /** READ-05: at the end of the chapter, the next page asks for the next chapter (and the reverse). */
  onEdge?: (direction: 1 | -1) => void;
  /** Any sign of reading (scrolling, a key, pointing at a word), for the reading time (READ-07). */
  onActivity?: () => void;
}

interface Analysed {
  bt: BlockText;
  tokens: Token[];
  classes?: (string | null)[];
  rubies: RubySpan[];
}

interface Active {
  block: number;
  token: number;
  el: HTMLElement;
  pinned: boolean;
  /** The state when the popup opened: the popup shows it, not what this very look changed. */
  state: KnowledgeState;
  glanced: boolean;
  /** W65 (AI-17): the meaning prepared for this sentence; null when there is none, absent before it is known. */
  ai?: SenseChoice | null;
  /** Opened by the word cursor (READ-19): scrolling does not close it. */
  byCursor?: boolean;
}

/** A range's box, or nothing where ranges have no boxes (jsdom). */
function boxOf(range: Range | null | undefined): DOMRect | undefined {
  return range && typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : undefined;
}

export class ReaderView {
  readonly host = h('div');
  private readonly popup: WordPopup;
  private blocks: HTMLElement[] = [];
  private chapter = 0;
  private readonly analysed = new Map<number, Analysed>();
  private readonly pending = new Set<number>();
  private readonly waiting = new Map<number, ((ok: boolean) => void)[]>();
  private inFlight = 0;
  /** A restored position is being held while the text above is drawn (see holdAt). */
  private holding = false;
  private heldBlock: number | undefined;
  private heldOffset = 0;
  private releaseHold: (() => void) | undefined;
  private lastPlace: Place | undefined;
  private resizer: ResizeObserver | undefined;
  private readonly states = new Map<string, KnowledgeState>();
  /** W54 (SRS-15): words whose card is due today, drawn with a small dot. */
  private readonly due = new Set<string>();
  /** Words glanced at or looked up while reading: "Mark page as read" leaves them out. */
  private readonly lookedUp = new Set<string>();
  private near: IntersectionObserver | undefined;
  private seenObserver: IntersectionObserver | undefined;
  private readonly seen = new Set<number>();
  private readonly reported = new Set<number>();
  private active: Active | null = null;
  private hoverTimer = 0;
  private lingerTimer = 0;
  private glanceTimer = 0;
  private scrollTimer = 0;
  private mining = false;
  private generation = 0;
  private options: ReaderViewOptions;
  private readonly analyze: NonNullable<ReaderViewOptions['analyze']>;
  private lastFirst = -1;
  /** READ-19: the word the cursor is on. */
  private cursor: { block: number; token: number } | null = null;
  private moving: Promise<void> = Promise.resolve();
  /** READ-07: this chapter's marks, drawn as highlights. */
  private marks: ReaderMark[] = [];
  /** READ-11: the sentence and word being read aloud. */
  private speech: { block: number; start: number; end: number; word?: [number, number] } | null = null;
  /** READ-05: pages. */
  private wheelSum = 0;
  private turnedAt = 0;
  private lastPage = -1;
  private lastPages = -1;
  /** W57 (LANG-54) */
  private wordSpacing: SpacingMode = 'auto';
  private stopSpacing: () => void;
  private readonly stopWarming: () => void; // W75 (PLAT-18)
  private readonly stopLens: () => void; // W73 (KNOW-17)
  /** W70 (UX-06): fingers, and whether the open word was opened with one. */
  private readonly fingers: TouchGestures;
  private byTouch = false;

  constructor(options: ReaderViewOptions) {
    this.options = options;
    // W57 (LANG-54): the word spacing setting (Settings → General), shared with the subtitle line.
    this.stopWarming = warmOnReturn(options.lang, callModule); // W75 (PLAT-18)
    this.stopSpacing = followWordSpacing((mode) => {
      this.wordSpacing = mode;
      for (const index of this.analysed.keys()) if (this.blocks[index]?.dataset.wrapped) this.paintBlock(index);
    });
    this.stopLens = followLens(() => { for (const index of this.analysed.keys()) this.paintBlock(index); }); // W73 (KNOW-17)
    this.analyze = options.analyze ?? ((lang, lines) => send({ type: 'analyze', lang, lines }));
    this.host.dataset.mitaii = 'reader-popup';
    this.host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
    const root = this.host.attachShadow({ mode: 'open' });
    this.popup = new WordPopup(options.lang, this.host, {
      interactive: true,
      avoidFace: false,
      beside: () => this.vertical(),
      onRequestPin: () => this.pin(),
      onStateChange: (key, state) => this.setStates({ [key]: state }),
    });
    root.append(h('style', undefined, `:host{all:initial;font-family:system-ui,-apple-system,'Segoe UI','Noto Sans','Noto Sans CJK JP',sans-serif}${WORD_POPUP_CSS}`), this.popup.el);
    this.popup.el.lang = options.lang;
    this.host.dataset.theme = options.popupTheme;
    document.documentElement.append(this.host);
    const { scroller } = options;
    scroller.addEventListener('mouseover', this.onOver);
    scroller.addEventListener('mouseleave', this.onLeave);
    scroller.addEventListener('click', this.onClick);
    scroller.addEventListener('scroll', this.onScroll, { passive: true });
    scroller.addEventListener('wheel', this.onWheel, { passive: false });
    this.host.addEventListener('mouseover', () => clearTimeout(this.lingerTimer));
    this.host.addEventListener('mouseleave', () => this.linger());
    document.addEventListener('keydown', this.onKey, true);
    document.addEventListener('mousedown', this.onDown, true);
    this.fingers = new TouchGestures(scroller, {
      wants: (at) => Boolean(this.wordAt(at.target)),
      tap: (at) => this.tapWord(at),
      hold: (at) => this.holdWord(at),
      keepMenu: true, // the text stays selectable, for marks (READ-07)
    });
    document.addEventListener('pointerdown', this.onFingerDown, true);
    document.addEventListener('selectionchange', this.onSelecting);
    this.applyPaged();
  }

  destroy(): void {
    this.stopSpacing();
    this.stopWarming();
    this.stopLens();
    this.reset();
    const { scroller } = this.options;
    scroller.removeEventListener('mouseover', this.onOver);
    scroller.removeEventListener('mouseleave', this.onLeave);
    scroller.removeEventListener('click', this.onClick);
    scroller.removeEventListener('scroll', this.onScroll);
    scroller.removeEventListener('wheel', this.onWheel);
    document.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('mousedown', this.onDown, true);
    this.fingers.destroy();
    document.removeEventListener('pointerdown', this.onFingerDown, true);
    document.removeEventListener('selectionchange', this.onSelecting);
    this.popup.destroy();
    this.host.remove();
    for (const name of HIGHLIGHT_NAMES) highlights()?.delete(name);
  }

  /** Settings that can change while reading. */
  update(patch: Partial<Pick<ReaderViewOptions, 'hoverDelayMs' | 'readings' | 'chineseReading' | 'wordMarks' | 'popupTheme' | 'title' | 'keys'>>): void {
    const readingsChanged = (patch.readings !== undefined && patch.readings !== this.options.readings) || (patch.chineseReading !== undefined && patch.chineseReading !== this.options.chineseReading)
      || (patch.wordMarks !== undefined && patch.wordMarks !== this.options.wordMarks);
    this.options = { ...this.options, ...patch };
    if (patch.popupTheme) this.host.dataset.theme = patch.popupTheme;
    if (readingsChanged) for (const index of this.analysed.keys()) this.paintBlock(index);
  }

  private reset(): void {
    this.generation++;
    this.holding = false;
    this.close();
    this.near?.disconnect();
    this.seenObserver?.disconnect();
    clearTimeout(this.scrollTimer);
    this.analysed.clear();
    this.pending.clear();
    for (const list of this.waiting.values()) for (const resolve of list) resolve(false);
    this.waiting.clear();
    this.seen.clear();
    this.reported.clear();
    this.lastFirst = -1;
    this.lastPage = -1;
    this.lastPages = -1;
    this.setCursor(null);
    this.speech = null;
  }

  /**
   * Draws a chapter (clean HTML from the store, cleaned once more here) and goes to a place (a
   * paragraph, to the character when `offset` is given) or an anchor. `files` gives the book's pictures
   * as object URLs; pictures from the web load only with `remoteImages`.
   */
  show(html: string, chapter: number, options: { files?: Map<string, string>; remoteImages?: boolean; block?: number; offset?: number; anchor?: string; atEnd?: boolean } = {}): void {
    this.reset();
    this.chapter = chapter;
    const { root } = sanitizeNode(parseMarkup(html).body, { remoteImages: true, hasResource: (p) => Boolean(options.files?.has(p)) }, document);
    for (const img of root.querySelectorAll('img')) {
      const res = img.getAttribute('data-res');
      const inline = img.getAttribute('data-inline');
      const remote = img.getAttribute('data-remote');
      const src = res ? options.files?.get(res) : inline ?? (remote && options.remoteImages ? remote : undefined);
      if (src) {
        img.src = src;
        img.loading = 'lazy';
        img.decoding = 'async';
        if (remote) img.referrerPolicy = 'no-referrer';
      } else {
        // Not shown (a picture from the web not asked for): its description, left out of the text read.
        // Kept even when empty, so the paragraphs are numbered the same with pictures shown or not.
        const alt = img.alt.trim();
        const note = h('span', undefined, alt ? `[${alt}]` : '');
        note.setAttribute('data-missing-picture', '');
        img.replaceWith(note);
      }
    }
    this.options.content.replaceChildren(...root.childNodes);
    this.blocks = leafBlocks(this.options.content);
    this.blocks.forEach((b, i) => {
      b.dataset.b = String(i);
      b.classList.add('rblock');
    });
    const generation = this.generation;
    this.near = new IntersectionObserver(
      (entries) => {
        if (generation !== this.generation) return;
        for (const e of entries) if (e.isIntersecting) this.queue(Number((e.target as HTMLElement).dataset.b));
        this.flush();
      },
      { root: this.options.scroller, rootMargin: `${AHEAD_PX}px` },
    );
    this.seenObserver = new IntersectionObserver(
      (entries) => {
        if (generation !== this.generation) return;
        for (const e of entries) if (e.isIntersecting) this.seen.add(Number((e.target as HTMLElement).dataset.b));
        this.trackPosition();
      },
      { root: this.options.scroller },
    );
    for (const b of this.blocks) {
      this.near.observe(b);
      this.seenObserver.observe(b);
    }
    this.applyPaged();
    this.paintMarks();
    this.placeParallel();
    const anchored = options.anchor ? this.options.content.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(options.anchor)}"]`) : null;
    const anchorBlock = anchored ? Number((anchored.closest<HTMLElement>('[data-b]') ?? anchored.querySelector<HTMLElement>('[data-b]'))?.dataset.b) : NaN;
    if (!Number.isNaN(anchorBlock)) this.holdAt(anchorBlock, 0);
    else if (options.atEnd && this.blocks.length) this.toEnd();
    else if (options.block || options.offset) this.holdAt(Math.min(options.block ?? 0, this.blocks.length - 1), options.offset ?? 0);
    else this.toStart();
  }

  /**
   * Goes to a place and stays there while the paragraphs around it are laid out for the first time
   * (they are drawn lazily, so the text above may still grow): until it has stayed put for a second
   * (at most 8 s), or until the learner scrolls, types, clicks or turns a page.
   */
  private holdAt(block: number, offset = 0): void {
    const target = this.blocks[block];
    if (!target) return;
    this.releaseHold?.();
    const generation = this.generation;
    const scroller = this.options.scroller;
    let stop = false;
    const quit = () => {
      if (stop) return;
      stop = true;
      if (this.releaseHold === quit) this.releaseHold = undefined;
      for (const type of ['wheel', 'keydown', 'pointerdown', 'touchstart'] as const) scroller.removeEventListener(type, quit);
      if (generation === this.generation) {
        this.holding = false;
        this.trackPosition();
      }
    };
    this.releaseHold = quit;
    for (const type of ['wheel', 'keydown', 'pointerdown', 'touchstart'] as const) scroller.addEventListener(type, quit, { passive: true });
    const started = performance.now();
    let fixed = started;
    let size = -1;
    this.holding = true;
    this.heldBlock = block;
    this.heldOffset = offset;
    const scrolled = () => (this.paged() ? 0 : this.vertical() ? scroller.scrollLeft : scroller.scrollTop);
    // How far the place is from where it should be (0 when it is first on screen).
    const away = () => {
      if (this.paged()) return this.pageOfPlace(block, offset) === this.page ? 0 : 100;
      const view = scroller.getBoundingClientRect();
      const r = this.placeRect(block, offset);
      return this.vertical() ? view.right - r.right : r.top - view.top;
    };
    let lastScroll = 0;
    let lastOff = 0;
    const step = () => {
      if (stop || generation !== this.generation || !target.isConnected) return quit();
      const now = performance.now();
      const off = away();
      // Scrolled by something else (a scroll bar, a script) while the place moved with the scrolling:
      // the learner has moved on. (When the text above grows instead, the browser's own scroll
      // anchoring changes the scroll position but the place stays put.)
      const moved = scrolled() - lastScroll;
      if (!this.paged() && Math.abs(moved) > 2 && Math.abs(off - lastOff + moved) < 2 && Math.abs(off) > 2) return quit();
      if (Math.abs(off) > 2) {
        this.scrollToPlace(block, offset);
        fixed = now;
      }
      lastScroll = scrolled();
      lastOff = away();
      // The text is still being drawn while its size changes.
      const grown = this.vertical() ? scroller.scrollWidth : scroller.scrollHeight;
      if (grown !== size) {
        size = grown;
        fixed = now;
      }
      // Held until the text has stayed put for a second with nothing left to analyse nearby.
      const settled = now - fixed > 1000 && this.inFlight === 0 && !this.pending.size;
      if (!settled && now - started < 8000) requestAnimationFrame(step);
      else quit();
    };
    this.scrollToPlace(block, offset);
    lastScroll = scrolled();
    lastOff = away();
    requestAnimationFrame(step);
  }

  /** Scrolls to the chapter's beginning (the right edge in vertical text, the first page). */
  toStart(): void {
    const s = this.options.scroller;
    if (this.paged()) return this.goToPage(0);
    this.blocks[0]?.scrollIntoView({ block: 'start', inline: 'start' });
    if (!this.blocks.length) s.scrollTo({ top: 0, left: 0 });
  }

  /** The chapter's last page (paging back from the next chapter). */
  toEnd(): void {
    if (this.paged()) return this.goToPage(Number.MAX_SAFE_INTEGER);
    this.blocks.at(-1)?.scrollIntoView({ block: 'end', inline: 'end' });
  }

  /** Scrolls to a paragraph (after a change of layout, such as vertical text). */
  goTo(block: number): void {
    this.holdAt(Math.min(Math.max(0, block), this.blocks.length - 1), 0);
  }

  /** READ-05: goes back to a place to the character, after a change of view, size or orientation. */
  goToPlace(place: Place): void {
    this.holdAt(Math.min(Math.max(0, place.block), this.blocks.length - 1), Math.max(0, place.offset));
  }

  /** READ-05: the layout changed (view, size, orientation, line length): pages again, same place. */
  relayout(place: Place): void {
    this.applyPaged();
    this.goToPlace(place);
    this.reportPage();
  }

  /** Tells the page which page is shown and how many there are, when either changed. */
  private reportPage(): void {
    if (!this.paged()) return;
    const page = this.page;
    const pages = this.pages;
    // A larger text can keep the page shown but make more of them: that is news too.
    if (page !== this.lastPage || pages !== this.lastPages) {
      this.lastPage = page;
      this.lastPages = pages;
      this.options.onPage?.(page, pages);
    }
  }

  /**
   * Tells the place now, without waiting for scrolling to stop: the page is being left or hidden
   * (a timer may not run again, and a background tab's timers are slowed).
   */
  flushPosition(): void {
    clearTimeout(this.scrollTimer);
    this.trackPosition();
  }

  /** The first paragraph on screen. */
  get currentBlock(): number {
    // While a restored position settles, the paragraph on screen may not be the one being restored.
    if (this.holding && this.heldBlock !== undefined) return this.heldBlock;
    return Math.max(0, this.firstOnScreen());
  }

  /** READ-05: the first character on screen, as a place that survives any change of layout. */
  exactPlace(): Place {
    if (this.holding && this.heldBlock !== undefined) return { block: this.heldBlock, offset: this.heldOffset };
    const block = Math.max(0, this.firstOnScreen());
    const el = this.blocks[block];
    if (!el) return { block: 0, offset: 0 };
    const bt = blockText(el);
    const view = this.options.scroller.getBoundingClientRect();
    let lo = 0;
    let hi = bt.text.length;
    // The first character not wholly behind the reader (they are in reading order).
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const r = boxOf(rangeOf(el, mid, mid + 1, bt));
      if (r && (r.width || r.height) && this.past(r, view)) lo = mid + 1;
      else hi = mid;
    }
    return { block, offset: lo >= bt.text.length ? 0 : lo };
  }

  /** Words near the screen still being analysed (READ-08's whole-text analysis waits for them). */
  get busy(): boolean {
    return this.inFlight > 0 || this.pending.size > 0;
  }

  get blockCount(): number {
    return this.blocks.length;
  }

  // ---------------------------------------------------------------- READ-05: pages

  private paged(): boolean {
    return this.options.scroller.classList.contains('paged');
  }

  /** How far one page turn moves: the screen's width (its height in vertical text, where pages run down). */
  private stride(): number {
    const s = this.options.scroller;
    return Math.max(1, this.vertical() ? s.clientHeight : s.clientWidth);
  }

  /** Sizes the columns so one fills the screen; follows the screen's size, keeping the place. */
  private applyPaged(): void {
    const s = this.options.scroller;
    const c = this.options.content;
    if (!this.paged()) {
      c.style.removeProperty('--r-col');
      c.style.removeProperty('--r-gap');
      this.resizer?.disconnect();
      this.resizer = undefined;
      return;
    }
    const font = parseFloat(getComputedStyle(c).fontSize) || 20;
    const gap = Math.round(Math.min(72, Math.max(24, font * 2)));
    const size = this.stride();
    c.style.setProperty('--r-gap', `${gap}px`);
    c.style.setProperty('--r-col', `${Math.max(80, size - gap)}px`);
    if (!this.resizer && typeof ResizeObserver !== 'undefined') {
      let last = `${s.clientWidth}x${s.clientHeight}`;
      this.resizer = new ResizeObserver(() => {
        const now = `${s.clientWidth}x${s.clientHeight}`;
        if (now === last || !this.paged()) return;
        last = now;
        const place = this.lastPlace ?? this.exactPlace();
        this.applyPaged();
        this.goToPlace(place);
        this.reportPage();
      });
      this.resizer.observe(s);
    }
  }

  /** The page shown (0 first). */
  get page(): number {
    const s = this.options.scroller;
    if (!this.paged()) return 0;
    return Math.max(0, Math.round((this.vertical() ? s.scrollTop : Math.abs(s.scrollLeft)) / this.stride()));
  }

  /** Pages in this chapter. */
  get pages(): number {
    if (!this.paged()) return 1;
    const last = this.blocks.at(-1);
    const rects = last ? [...last.getClientRects()] : [];
    const r = rects.at(-1);
    return r ? Math.max(1, this.pageOfRect(r) + 1) : 1;
  }

  private pageOfRect(r: DOMRect): number {
    const s = this.options.scroller;
    const view = s.getBoundingClientRect();
    const along = this.vertical() ? r.top - view.top + s.scrollTop : r.left - view.left + Math.abs(s.scrollLeft);
    return Math.max(0, Math.floor((along + 1) / this.stride()));
  }

  private pageOfPlace(block: number, offset: number): number {
    return this.pageOfRect(this.placeRect(block, offset));
  }

  /** The box of a place's character (the paragraph's first box when it has no text there). */
  private placeRect(block: number, offset: number): DOMRect {
    const el = this.blocks[block];
    if (!el) return new DOMRect();
    const r = boxOf(rangeOf(el, offset, offset + 1));
    if (r && (r.width || r.height)) return r;
    return el.getClientRects()[0] ?? el.getBoundingClientRect();
  }

  /** Shows the place first on screen: scrolled to the top (the right in vertical text), or its page. */
  private scrollToPlace(block: number, offset = 0): void {
    const el = this.blocks[block];
    if (!el) return;
    if (this.paged()) return this.goToPage(this.pageOfPlace(block, offset), false);
    if (!offset) {
      el.scrollIntoView({ block: 'start', inline: 'start' });
      return;
    }
    const s = this.options.scroller;
    const r = this.placeRect(block, offset);
    const view = s.getBoundingClientRect();
    if (this.vertical()) s.scrollLeft += r.right - view.right;
    else s.scrollTop += r.top - view.top;
  }

  /** Turns to a page of this chapter. */
  goToPage(page: number, track = true): void {
    const s = this.options.scroller;
    const target = Math.min(Math.max(0, page), this.pages - 1) * this.stride();
    if (this.vertical()) s.scrollTop = target;
    else s.scrollLeft = target;
    if (track) this.trackPosition();
  }

  /** Next (1) or previous (-1) page; at the chapter's edge, the next or previous chapter. */
  turn(direction: 1 | -1): void {
    this.releaseHold?.();
    this.options.onActivity?.();
    if (!this.paged()) {
      const s = this.options.scroller;
      const by = (this.vertical() ? s.clientWidth : s.clientHeight) * 0.9 * direction;
      if (this.vertical()) s.scrollBy({ left: -by });
      else s.scrollBy({ top: by });
      return;
    }
    const next = this.page + direction;
    if (next < 0 || next >= this.pages) return this.options.onEdge?.(direction);
    this.goToPage(next);
  }

  /** Characters per paragraph of the chapter shown, for the progress bar. */
  blockChars(): number[] {
    return this.blocks.map((b) => countChars(blockText(b).text));
  }

  // ---------------------------------------------------------------- analysis

  private queue(index: number): void {
    if (Number.isNaN(index) || this.analysed.has(index)) return;
    this.pending.add(index);
  }

  /** Sends the next batch of paragraphs to the analyser: those closest to the screen first. */
  private flush(): void {
    if (this.inFlight >= 2 || !this.pending.size) return;
    const first = Math.max(0, this.firstOnScreen());
    const order = [...this.pending].sort((a, b) => Math.abs(a - first) - Math.abs(b - first));
    const batch: number[] = [];
    let chars = 0;
    for (const index of order) {
      const text = blockText(this.blocks[index]!).text;
      if (batch.length && (chars + text.length > BATCH_CHARS || batch.length >= BATCH_BLOCKS)) break;
      batch.push(index);
      chars += text.length;
    }
    for (const i of batch) this.pending.delete(i);
    void this.run(batch);
  }

  private async run(batch: number[]): Promise<void> {
    const generation = this.generation;
    this.inFlight++;
    const texts = batch.map((i) => blockText(this.blocks[i]!));
    let result: AnalyzeResult | undefined;
    try {
      result = await this.analyze(this.options.lang, texts.map((x) => x.text));
    } catch (error) {
      if (generation === this.generation) this.options.onToast({ text: t('reader.analyzeFailed'), detail: error instanceof Error ? error.message : String(error) });
    }
    this.inFlight--;
    if (generation !== this.generation) return;
    if (result) {
      for (const [key, state] of Object.entries(result.states)) this.states.set(key, state);
      for (const key of result.due ?? []) this.due.add(key); // W54 (SRS-15)
      const rubyFixes: Promise<void>[] = [];
      batch.forEach((index, k) => {
        const bt = texts[k]!;
        const block = this.blocks[index]!;
        const entry: Analysed = { bt, tokens: result!.lines[k] ?? [], classes: result!.classes?.[k] ?? undefined, rubies: rubySpans(block, bt) };
        if (entry.rubies.length && /^(ja|zh)(-|$)/i.test(this.options.lang)) rubyFixes.push(this.applyRuby(entry));
        this.analysed.set(index, entry);
      });
      await Promise.all(rubyFixes);
      if (generation !== this.generation) return;
      for (const index of batch) {
        this.wrap(index);
        for (const resolve of this.waiting.get(index) ?? []) resolve(true);
        this.waiting.delete(index);
      }
    } else {
      for (const index of batch) {
        for (const resolve of this.waiting.get(index) ?? []) resolve(false);
        this.waiting.delete(index);
      }
    }
    this.flush();
  }

  /** Analyses these paragraphs now if they are not yet (for "Mark page as read"); true when all are. */
  private async ensure(indices: number[]): Promise<boolean> {
    const missing = indices.filter((i) => !this.analysed.has(i));
    if (!missing.length) return true;
    const waits = missing.map((i) => new Promise<boolean>((resolve) => this.waiting.set(i, [...(this.waiting.get(i) ?? []), resolve])));
    for (const i of missing) this.queue(i);
    this.flush();
    return (await Promise.all(waits)).every(Boolean);
  }

  /**
   * READ-18: a word under furigana is read as the furigana say. When the engine chose another reading,
   * the dictionary entry with the furigana's reading is put first, with its own item and meaning.
   */
  private async applyRuby(entry: Analysed): Promise<void> {
    // W65 (READ-23): in Chinese, zhuyin or pinyin over the words
    const chinese = /^zh(-|$)/i.test(this.options.lang);
    const rubies = chinese ? perCharacter(entry.rubies, entry.bt.text) : entry.rubies;
    const changes: { index: number; reading: string }[] = [];
    entry.tokens.forEach((token, index) => {
      if (!token.isWord || (chinese && (token.entryIds?.length ?? 0) < 2)) return;
      const reading = rubyReading(token, rubies);
      if (reading && reading !== token.reading) changes.push({ index, reading });
    });
    if (!changes.length) return;
    const ids = [...new Set(changes.flatMap((c) => entry.tokens[c.index]!.entryIds ?? []))];
    let entries: Entry[] = [];
    try {
      entries = ids.length ? await send({ type: 'entries', lang: this.options.lang, ids }) : [];
    } catch {
      // Without entries, the reading still changes.
    }
    const byId = new Map(entries.map((e) => [e.id, e]));
    const newKeys: string[] = [];
    for (const { index, reading } of changes) {
      const token = entry.tokens[index]!;
      const own = (token.entryIds ?? []).map((id) => byId.get(id)).filter((e): e is Entry => Boolean(e));
      const chosen = chinese ? entryForChineseReading(reading, own) : entryForReading(token, reading, own);
      if (chinese && !chosen) continue;
      const fixed = chinese ? withChineseReading(token, chosen!) : withRubyReading(token, reading, chosen);
      entry.tokens[index] = fixed;
      if (fixed.itemKey && fixed.itemKey !== token.itemKey && !this.states.has(fixed.itemKey)) newKeys.push(fixed.itemKey);
    }
    if (newKeys.length) {
      try {
        this.setStates(await send({ type: 'states', lang: this.options.lang, keys: newKeys }), false);
      } catch {
        // Drawn as new until the next look.
      }
    }
  }

  private stateOf(token: Token): KnowledgeState {
    return (token.itemKey && this.states.get(token.itemKey)) || 'new';
  }

  private notVocabulary(entry: Analysed, index: number): boolean {
    const token = entry.tokens[index];
    if (!token) return true;
    const state = token.itemKey ? this.states.get(token.itemKey) : undefined;
    if (state && state !== 'new' && state !== 'seen') return false;
    return Boolean(entry.classes?.[index]) || NOT_VOCABULARY.test(token.pos ?? '');
  }

  /** Cuts a paragraph's text nodes into word pieces (once), then colours them. */
  private wrap(index: number): void {
    const entry = this.analysed.get(index);
    const block = this.blocks[index];
    if (!entry || !block || block.dataset.wrapped) return;
    block.dataset.wrapped = '1';
    for (const seg of entry.bt.segments) {
      const pieces = piecesOf(seg.start, seg.node.data.length, entry.tokens);
      if (!pieces.some((p) => p.token !== undefined)) continue;
      const frag = document.createDocumentFragment();
      for (const p of pieces) {
        const text = seg.node.data.slice(p.start, p.end);
        if (p.token === undefined) {
          frag.append(text);
          continue;
        }
        const token = entry.tokens[p.token]!;
        const span = h('span', 'w', text);
        span.dataset.t = String(p.token);
        if (token.itemKey) span.dataset.k = token.itemKey;
        // A piece that is the whole word can carry a reading over it.
        if (p.start + seg.start === token.start && p.end + seg.start === token.end) span.dataset.whole = '1';
        frag.append(span);
      }
      seg.node.replaceWith(frag);
    }
    this.paintBlock(index);
    // The text nodes were cut into words: highlights over this paragraph are drawn again.
    if (this.marks.some((m) => m.block <= index && (m.endBlock ?? m.block) >= index)) this.paintMarks();
    if (this.speech?.block === index) this.paintSpeech();
  }

  /** Colours every word of a paragraph by its state, and shows or hides readings. */
  private paintBlock(index: number): void {
    const entry = this.analysed.get(index);
    const block = this.blocks[index];
    if (!entry || !block) return;
    for (const span of block.querySelectorAll<HTMLElement>('span.w')) this.paint(span, entry);
    this.paintRuby(block, entry);    this.paintSpacing(block, entry); // W57 (LANG-54)
  }

  /** W57 (LANG-54): thin spaces between Japanese and Chinese words, fading as the paragraph is known. */
  private paintSpacing(block: HTMLElement, entry: Analysed): void {
    const known = knownShare(
      entry.tokens.length,
      (i) => Boolean(entry.tokens[i]?.isWord) && !this.notVocabulary(entry, i),
      (i) => { const st = this.stateOf(entry.tokens[i]!); return st === 'known' || st === 'ignored'; },
    );
    applySpacing(block, spacingGap(this.wordSpacing, this.options.lang, known, entry.tokens));
  }

  private paint(span: HTMLElement, entry: Analysed): void {
    const i = Number(span.dataset.t);
    const token = entry.tokens[i];
    if (!token) return;
    const state = this.stateOf(token);
    const auto = (state === 'new' || state === 'seen') && this.notVocabulary(entry, i);
    const classes = ['w', auto ? 'auto' : state];
    if (token.expression) classes.push('expr');
    classes.push(...wordMarks(entry.tokens, i, (k) => this.states.get(k), this.due)); // W54: expression bracket (KNOW-16), due dot (SRS-15)
    const block = Number(span.closest<HTMLElement>('[data-b]')?.dataset.b);
    if (this.active && this.active.token === i && block === this.active.block) classes.push('on');
    if (this.cursor && this.cursor.token === i && block === this.cursor.block) classes.push('cursor');
    span.className = classes.join(' ');
    // Readings over words not yet known (the subtitle setting), where the text has no furigana of its own.
    if (span.dataset.whole) {
      const want = this.options.readings && !auto && UNKNOWN.has(state) && token.reading && /\p{Script=Han}/u.test(token.text) && !span.closest('ruby') && /^(ja|zh|yue)(-|$)/i.test(this.options.lang)
        ? readingText(token.reading, this.options.lang, this.options.chineseReading)
        : !auto && !span.closest('ruby:not([data-gen])') ? romanOver(token, state, this.options.readings && UNKNOWN.has(state)) : undefined; // W56 (LANG-11)
      const has = span.querySelector('ruby[data-gen]');
      if (want && has?.querySelector('rt')?.textContent !== want) {
        const base = h('span', undefined, token.text);
        const ruby = h('ruby', undefined, base, h('rt', undefined, want));
        ruby.setAttribute('data-gen', '');
        span.replaceChildren(ruby);
      } else if (!want && has) span.replaceChildren(token.text);
      // W75 (LANG-70): молоко́, كِتَاب. The marks are drawn over the word by reader.css: the text itself, and so every
      // place in it, stays as the book has it.
      const marked = markedInLine(this.options.lang, token, auto ? 'known' : state, this.options.wordMarks !== false);
      const on = span.querySelector<HTMLElement>('ruby[data-gen] > span') ?? span;
      for (const el of [span, on]) {
        if (marked && el === on) el.dataset.marked = marked;
        else delete el.dataset.marked;
      }
    }
  }

  /** READ-18: furigana over words the learner knows are marked, for "hide readings over known words". */
  private paintRuby(block: HTMLElement, entry: Analysed): void {
    for (const ruby of block.querySelectorAll('ruby:not([data-gen])')) {
      const words = [...ruby.querySelectorAll<HTMLElement>('span.w')];
      const known = words.length > 0 && words.every((w) => {
        const token = entry.tokens[Number(w.dataset.t)];
        return token ? this.stateOf(token) === 'known' : false;
      });
      ruby.classList.toggle('known', known);
    }
  }

  /** New states from the background: recolour the words they concern. */
  setStates(states: Record<string, KnowledgeState>, paint = true): void {
    const changed = Object.entries(states).filter(([key, state]) => this.states.get(key) !== state);
    for (const [key, state] of changed) this.states.set(key, state);
    if (!paint || !changed.length) return;
    const keys = new Set(changed.map(([key]) => key));
    for (const [index, entry] of this.analysed) {
      if (entry.tokens.some((tk) => tk.itemKey && keys.has(tk.itemKey))) this.paintBlock(index);
    }
  }

  // ---------------------------------------------------------------- pointing at words

  private wordAt(target: EventTarget | null): { el: HTMLElement; block: number; token: number } | null {
    const el = target instanceof Element ? target.closest<HTMLElement>('span.w') : null;
    if (!el) return null;
    const block = Number(el.closest<HTMLElement>('[data-b]')?.dataset.b);
    const token = Number(el.dataset.t);
    if (Number.isNaN(block) || Number.isNaN(token) || !this.analysed.get(block)?.tokens[token]) return null;
    return { el, block, token };
  }

  private onOver = (event: MouseEvent): void => {
    if (byFinger(event)) return; // W70
    const word = this.wordAt(event.target);
    const a = this.active;
    if (a?.pinned) return;
    clearTimeout(this.hoverTimer);
    if (!word) {
      if (a) this.linger();
      return;
    }
    if (a && a.block === word.block && a.token === word.token) {
      clearTimeout(this.lingerTimer);
      return;
    }
    this.hoverTimer = window.setTimeout(() => this.open(word, false), this.options.hoverDelayMs);
  };

  private onLeave = (event: MouseEvent): void => {
    if (byFinger(event)) return; // W70
    clearTimeout(this.hoverTimer);
    if (this.active && !this.active.pinned) this.linger();
  };

  private onClick = (event: MouseEvent): void => {
    const word = this.wordAt(event.target);
    if (!word || byFinger(event)) return; // W70: a finger's tap came already (`tapWord`)
    // A drag that selected text is for a highlight (READ-07), not a look-up.
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim()) return;
    this.options.onActivity?.();
    clearTimeout(this.hoverTimer);
    const token = this.tokenOf(word);
    if (token && this.options.onWordClick?.({ block: word.block, offset: token.start })) return;
    this.setCursor({ block: word.block, token: word.token });
    const a = this.active;
    if (a && a.block === word.block && a.token === word.token) {
      if (!a.pinned) this.pin();
    } else {
      this.open(word, true);
    }
  };

  private onDown = (event: MouseEvent): void => {
    if (!this.active?.pinned || byFinger(event)) return;
    const path = event.composedPath();
    if (path.includes(this.host)) return;
    if (this.wordAt(event.target)) return;
    this.close();
  };

  // ---------------------------------------------------------------- W70: fingers (UX-06)

  /** A tap: a glance, as pointing does with a mouse. On the same word again: put away. */
  private tapWord(at: TouchAt): void {
    const word = this.wordAt(at.target);
    if (!word) return;
    this.options.onActivity?.();
    const token = this.tokenOf(word);
    if (token && this.options.onWordClick?.({ block: word.block, offset: token.start })) return;
    const a = this.active;
    if (a && a.block === word.block && a.token === word.token) return this.close();
    this.setCursor({ block: word.block, token: word.token });
    this.open(word, false, false, true);
  }

  /** A long press: depth, as a click does with a mouse. */
  private holdWord(at: TouchAt): void {
    const word = this.wordAt(at.target);
    if (!word) return;
    this.setCursor({ block: word.block, token: word.token });
    this.open(word, true, false, true);
  }

  /** A tap anywhere else puts the word away. */
  private onFingerDown = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' || !this.active || event.composedPath().includes(this.host) || this.wordAt(event.target)) return;
    this.close();
  };

  /** Whether what is selected lies inside the word a long press opened (the browser selects it too). */
  private onlyHeldWord(sel: Selection | null): boolean {
    const a = this.active;
    if (!a || !this.byTouch || !sel?.rangeCount) return false;
    const spans = this.spansOf(a);
    return [sel.anchorNode, sel.focusNode].every((node) => spans.some((s) => s.contains(node))) || sel.toString().trim() === this.tokenOf(a)?.text;
  }

  /** The selection was drawn on past the held word: it is for a mark now, the panel makes room. */
  private onSelecting = (): void => {
    const sel = document.getSelection();
    if (!this.active || !this.byTouch || !sel || sel.isCollapsed || !this.options.content.contains(sel.anchorNode) || this.onlyHeldWord(sel)) return;
    this.close();
  };

  private onScroll = (): void => {
    if (this.active && !this.active.pinned && !this.active.byCursor) this.close();
    else if (this.active) this.showPopup();
    clearTimeout(this.scrollTimer);
    this.scrollTimer = window.setTimeout(() => this.trackPosition(), 150);
  };

  /**
   * Vertical text scrolls sideways: a mouse wheel's up and down moves it along. In pages (READ-05),
   * the wheel turns one page at a time.
   */
  private onWheel = (event: WheelEvent): void => {
    const s = this.options.scroller;
    this.options.onActivity?.();
    if (event.ctrlKey) return;
    if (this.paged()) {
      event.preventDefault();
      const vertical = Math.abs(event.deltaY) >= Math.abs(event.deltaX);
      const delta = vertical ? event.deltaY : this.vertical() ? -event.deltaX : event.deltaX;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? WHEEL_PAGE : 1;
      this.wheelSum += delta * unit;
      if (Math.abs(this.wheelSum) < WHEEL_PAGE) return;
      const direction = this.wheelSum > 0 ? 1 : -1;
      this.wheelSum = 0;
      const now = performance.now();
      if (now - this.turnedAt < TURN_MS) return;
      this.turnedAt = now;
      this.turn(direction);
      return;
    }
    if (!s.classList.contains('vertical') || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? s.clientWidth : 1;
    s.scrollBy({ left: -event.deltaY * unit });
    event.preventDefault();
  };

  private linger(): void {
    clearTimeout(this.lingerTimer);
    this.lingerTimer = window.setTimeout(() => {
      if (this.active && !this.active.pinned) this.close();
    }, LINGER_MS);
  }

  private tokenOf(a: Pick<Active, 'block' | 'token'>): Token | undefined {
    return this.analysed.get(a.block)?.tokens[a.token];
  }

  private spansOf(a: Pick<Active, 'block' | 'token'>): HTMLElement[] {
    return [...(this.blocks[a.block]?.querySelectorAll<HTMLElement>(`span.w[data-t="${a.token}"]`) ?? [])];
  }

  private open(word: { el: HTMLElement; block: number; token: number }, pinned: boolean, byCursor = false, byTouch = false): void {
    const token = this.tokenOf(word);
    if (!token) return;
    this.close();
    this.byTouch = byTouch; // W70
    clearTimeout(this.lingerTimer);
    this.options.onActivity?.();
    this.active = { ...word, pinned, state: this.stateOf(token), glanced: pinned, byCursor };
    for (const s of this.spansOf(this.active)) s.classList.add('on');
    this.showPopup();
    if (pinned) this.record(token, 'lookup');
    else {
      const active = this.active;
      this.glanceTimer = window.setTimeout(() => {
        if (this.active !== active || active.glanced) return;
        active.glanced = true;
        this.record(token, 'glance');
      }, GLANCE_MS);
    }
  }

  private pin(): void {
    const a = this.active;
    const token = a && this.tokenOf(a);
    if (!a || !token || a.pinned) return;
    a.pinned = true;
    if (!a.glanced) clearTimeout(this.glanceTimer);
    a.glanced = true;
    this.record(token, 'lookup');
    this.showPopup();
  }

  private showPopup(): void {
    const a = this.active;
    const token = a && this.tokenOf(a);
    if (!a || !token) return;
    const show = () => this.popup.show({ token, pinned: a.pinned, state: a.state, keys: () => defaultKeyHints(a.pinned), undoKey: UNDO_KEY, ...(a.ai && { ai: a.ai }), ...(this.byTouch && { touch: { actions: () => this.touchActions(a, token) } }) }, a.el.isConnected ? a.el : (this.spansOf(a)[0] ?? a.el));
    show();
    // W65 (AI-17): the meaning AI help chose for this sentence, when the text was prepared
    const entry = this.analysed.get(a.block);
    if (a.ai !== undefined || !entry || !this.options.prepared) return;
    void this.options.prepared.choice(entry.bt.text, entry.tokens, entry.tokens[a.token]!.partOf ?? a.token).then((choice) => {
      if (this.active !== a || a.ai) return;
      a.ai = choice ?? null;
      if (choice) show();
    });
  }

  private touchActions(a: Active, token: Token) {
    const entry = this.analysed.get(a.block);
    const target = entry && mineTarget(entry.tokens, a.token, false);
    return wordActions({
      state: a.state,
      ...(token.itemKey && { mark: (to) => void this.mark(to) }),
      ...(target && { save: { ...(target.kind === 'expression' && { text: target.headword }), run: () => void this.mine() } }),
      close: () => this.close(),
    });
  }

  close(): void {
    clearTimeout(this.hoverTimer);
    clearTimeout(this.lingerTimer);
    clearTimeout(this.glanceTimer);
    if (this.active) for (const s of this.spansOf(this.active)) s.classList.remove('on');
    this.active = null;
    this.popup.hide();
  }

  get isOpen(): boolean {
    return this.active !== null;
  }

  private record(token: Token, type: 'glance' | 'lookup'): void {
    const key = token.itemKey;
    if (!key) return;
    this.lookedUp.add(key);
    void send({ type: 'event', lang: this.options.lang, key, event: { type, at: Date.now() }, ...(type === 'lookup' && { line: this.sentenceKeys(token) }) }).then( // W54 (KNOW-08): the sentence's words
      (record) => this.setStates({ [key]: record.state }),
      () => {},
    );
  }

  /** W54 (KNOW-08): the item keys of the vocabulary words in the sentence around `token` (of the open word's paragraph). */
  private sentenceKeys(token: Token): string[] {
    const entry = this.active ? this.analysed.get(this.active.block) : undefined;
    if (!entry || !entry.tokens.includes(token)) return [];
    const [start, end] = sentenceAround(entry.bt.text, token.start, token.end);
    const keys = new Set<string>();
    entry.tokens.forEach((t, i) => {
      if (t.isWord && t.itemKey && t.start >= start && t.end <= end && !this.notVocabulary(entry, i)) keys.add(t.itemKey);
    });
    return [...keys];
  }

  /** Keys that belong to a control (a button, a list, a field), not to the text. */
  private forControl(target: EventTarget | null): boolean {
    const el = target instanceof Element ? target : null;
    if (!el || el === document.body || el === document.documentElement || el === this.options.scroller) return false;
    if (this.options.scroller.contains(el) && !el.closest('a, button, [role="button"]')) return false;
    return Boolean(el.closest('button, a[href], [role="button"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="slider"], [role="tab"], [role="switch"], [role="radio"], [role="checkbox"], [data-slot="select-content"], [data-slot="segmented-control"]'));
  }

  private onKey = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const target = event.composedPath()[0] ?? event.target;
    if (isEditable(target)) return;
    const inPopup = event.composedPath().includes(this.host);
    const control = !inPopup && this.forControl(target);
    const key = event.key.toLowerCase();
    const pressed = keyName(event);
    // READ-05: turning pages (and, scrolling, a screen at a time), when the text has the keys.
    if (!control && !inPopup) {
      const back = this.vertical() && this.paged() ? 'arrowright' : 'arrowleft';
      const ahead = this.vertical() && this.paged() ? 'arrowleft' : 'arrowright';
      const turn =
        key === 'pagedown' || (key === ' ' && !event.shiftKey) || (this.paged() && (key === ahead || key === 'arrowdown')) ? 1
        : key === 'pageup' || (key === ' ' && event.shiftKey) || (this.paged() && (key === back || key === 'arrowup')) ? -1
        : 0;
      if (turn && (this.paged() || key === 'pagedown' || key === 'pageup' || key === ' ')) {
        this.turn(turn);
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    if (control) return;
    const action = actionFor(this.options.keys ?? DEFAULT_KEYS, pressed);
    this.options.onActivity?.();
    if (key === 'escape') {
      if (!this.active) return;
      this.close();
    } else if (action === 'nextWord' || action === 'prevWord') void this.moveWord(cursorStep(action === 'nextWord' ? 1 : -1, this.options.content.closest('[dir]')?.getAttribute('dir') ?? undefined)); // W56: follows the reading direction
    else if (action === 'nextLine' || action === 'prevLine') void this.moveSentence(action === 'nextLine' ? 1 : -1);
    else if (action === 'bookmarkLine' && this.options.onBookmarkKey) this.options.onBookmarkKey();
    else if (action === 'revealTranslation' && this.revealHere()) void 0; // W65 (READ-14)
    else if (!this.active) return;
    else if (action === 'markKnown') void this.mark('known');
    else if (action === 'markIgnored') void this.mark('ignored');
    else if (action === 'markNew') void this.mark('new');
    else if (action === 'mine' || action === 'mineWord') void this.mine(action === 'mineWord');
    else if (action === 'pinWord' && !this.active.pinned) this.pin();
    else if ((action === 'undo' || key === UNDO_KEY.toLowerCase()) && this.popup.canUndo) void this.popup.undo();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  private async mark(state: 'known' | 'ignored' | 'new'): Promise<void> {
    const a = this.active;
    const token = a && this.tokenOf(a);
    const key = token?.itemKey;
    if (!a || !key) return;
    try {
      const record = await send({ type: 'event', lang: this.options.lang, key, event: { type: 'mark', at: Date.now(), state } });
      this.setStates({ [key]: record.state });
      if (this.active === a) {
        a.state = record.state;
        this.showPopup();
      }
    } catch {
      // The word keeps its old state.
    }
  }

  // ---------------------------------------------------------------- W65 (READ-14): the translation beside the text

  private parallel: { rows: readonly ParallelRow[]; lang: string; mode: 'beside' | 'under' | 'off'; clear: boolean } | undefined;
  /** Translations the learner asked to see, by their first paragraph; the rest stay blurred. */
  private readonly revealed = new Set<number>();

  /** The chapter's translation and how it is shown. The place on screen is kept by the caller (`relayout`). */
  setParallel(parallel: { rows: readonly ParallelRow[]; lang: string; mode: 'beside' | 'under' | 'off'; clear: boolean } | undefined): void {
    if (parallel?.rows !== this.parallel?.rows) this.revealed.clear();
    this.parallel = parallel;
    this.placeParallel();
  }

  private placeParallel(): void {
    const { content } = this.options;
    for (const el of content.querySelectorAll('[data-parallel]')) el.remove();
    const p = this.parallel;
    // Beside needs room for two columns; in a narrow window the translation goes under its paragraph.
    const narrow = this.options.scroller.clientWidth > 0 && this.options.scroller.clientWidth < 640 && !this.vertical();
    const mode = !p?.rows.length ? 'off' : p.mode === 'beside' && narrow ? 'under' : p.mode;
    content.classList.toggle('with-beside', mode === 'beside');
    if (!p || mode === 'off') return;
    for (const row of p.rows) {
      const first = this.blocks[row.first];
      const last = this.blocks[row.last];
      if (!first || !last) continue;
      const el = h('div', 'parallel', row.text);
      el.setAttribute('data-parallel', String(row.first));
      el.lang = p.lang;
      el.dir = 'auto';
      const shown = p.clear || this.revealed.has(row.first);
      el.classList.toggle('veiled', !shown);
      if (!shown) el.setAttribute('aria-hidden', 'true');
      el.addEventListener('click', () => this.reveal(row.first));
      // Inside the paragraph, where the reader's own text leaves it out (dom-text.ts): so numbers of
      // paragraphs, marks and places stay as they are.
      if (mode === 'beside') first.prepend(el);
      else last.append(el);
    }
  }

  /** Shows a paragraph's translation, or blurs it again. */
  private reveal(first: number): void {
    const el = this.options.content.querySelector<HTMLElement>(`[data-parallel="${first}"]`);
    if (!el || this.parallel?.clear) return;
    const show = !this.revealed.has(first);
    if (show) this.revealed.add(first);
    else this.revealed.delete(first);
    el.classList.toggle('veiled', !show);
    if (show) el.removeAttribute('aria-hidden');
    else el.setAttribute('aria-hidden', 'true');
  }

  /** The translation of the paragraph pointed at, of the word looked up, or of the first one on screen. */
  revealHere(): boolean {
    if (!this.parallel || this.parallel.mode === 'off') return false;
    const pointed = this.options.content.querySelector<HTMLElement>('.rblock:hover');
    const block = pointed ? Number(pointed.dataset.b) : (this.active?.block ?? this.currentBlock);
    // (a paragraph without one of its own: the nearest after it on screen)
    const row = this.parallel.rows.find((r) => r.last >= block);
    if (row) this.reveal(row.first);
    return Boolean(row);
  }

  // ---------------------------------------------------------------- cards

  /**
   * Saves a card for the open word with the sentence it is in; the paragraph goes with it as context
   * when it holds more than that sentence. A word inside an expression saves the expression unless
   * `single` (Shift+E); a separated verb saves its verb.
   */
  async mine(single = false): Promise<void> {
    const a = this.active;
    const entry = a && this.analysed.get(a.block);
    if (!a || !entry || this.mining) return;
    const target = mineTarget(entry.tokens, a.token, single);
    if (!target) return;
    const text = entry.bt.text;
    const spans = target.marks.length ? target.marks : [[entry.tokens[a.token]!.start, entry.tokens[a.token]!.end] as [number, number]];
    const [from, to] = sentenceAround(text, Math.min(...spans.map((m) => m[0])), Math.max(...spans.map((m) => m[1])));
    const sentence = text.slice(from, to).replace(/\n/g, ' ');
    const marks = target.marks.map(([s, e]): [number, number] => [s - from, e - from]).filter(([s, e]) => s >= 0 && e <= sentence.length);
    const paragraph = text.replace(/\s+/g, ' ').trim();
    const card: MineRequest = {
      lang: this.options.lang,
      kind: 'word',
      itemKey: target.itemKey,
      headword: target.headword,
      reading: target.reading,
      pos: target.pos,
      gloss: target.gloss,
      entryId: target.entryIds[0],
      ...aiPickOf(target.kind === 'word' ? a.ai : undefined),
      scene: {
        sentence,
        marks,
        ...(paragraph.length > sentence.trim().length + 2 && { context: paragraph }),
        source: { site: 'reader', id: this.options.docId, title: this.options.title, url: this.options.placeUrl(this.chapter, a.block), startMs: 0, endMs: 0 },
      },
    };
    this.mining = true;
    try {
      const result = await send({ type: 'mine', card });
      const name = card.headword;
      if (result.outcome === 'duplicate') {
        this.options.onToast({ text: t('reader.card.duplicate', { name }) });
        return;
      }
      if (result.card.itemKey && result.state) this.setStates({ [result.card.itemKey]: result.state });
      const undo: MineUndo | undefined = result.undo;
      this.options.onToast({
        text: result.outcome === 'sceneAdded' ? t('reader.card.sceneAdded', { name, n: result.card.scenes.length }) : t('reader.card.saved', { name }),
        detail: card.gloss,
        undo: undo
          ? () =>
              void send({ type: 'unmine', undo }).then(
                ({ state }) => {
                  if (result.card.itemKey && state) this.setStates({ [result.card.itemKey]: state });
                  this.options.onToast({ text: t('reader.card.removed') });
                },
                () => {},
              )
          : undefined,
      });
    } catch (error) {
      this.options.onToast({ text: t('reader.card.failed'), detail: error instanceof Error ? error.message : String(error) });
    } finally {
      this.mining = false;
    }
  }

  // ---------------------------------------------------------------- position, reading, marking

  private vertical(): boolean {
    return this.options.scroller.classList.contains('vertical');
  }

  /**
   * Whether a box is wholly behind the reader: above (scrolling; pages of vertical text, which run
   * down), right of the screen (scrolling vertical text), or left of it (pages of horizontal text).
   */
  private past(rect: DOMRect, view: DOMRect): boolean {
    if (this.paged()) return this.vertical() ? rect.bottom <= view.top + 1 : rect.right <= view.left + 1;
    return this.vertical() ? rect.left >= view.right - 1 : rect.bottom <= view.top + 1;
  }

  /** Whether a box is wholly ahead of the screen (not reached yet). */
  private ahead(rect: DOMRect, view: DOMRect): boolean {
    if (this.paged()) return this.vertical() ? rect.top >= view.bottom - 1 : rect.left >= view.right - 1;
    return this.vertical() ? rect.right <= view.left + 1 : rect.top >= view.bottom - 1;
  }

  /** Index of the first paragraph not yet wholly behind the reader (binary search: they are in order). */
  private firstOnScreen(): number {
    if (!this.blocks.length) return -1;
    const view = this.options.scroller.getBoundingClientRect();
    let lo = 0;
    let hi = this.blocks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.past(this.blocks[mid]!.getBoundingClientRect(), view)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private atEnd(): boolean {
    const s = this.options.scroller;
    if (this.paged()) return this.page >= this.pages - 1;
    return this.vertical() ? Math.abs(s.scrollLeft) + s.clientWidth >= s.scrollWidth - 4 : s.scrollTop + s.clientHeight >= s.scrollHeight - 4;
  }

  /** Paragraphs at least partly on screen. */
  visibleBlocks(): number[] {
    const view = this.options.scroller.getBoundingClientRect();
    const out: number[] = [];
    for (let i = Math.max(0, this.firstOnScreen()); i < this.blocks.length; i++) {
      const r = this.blocks[i]!.getBoundingClientRect();
      if (this.ahead(r, view)) break;
      if (!this.past(r, view)) out.push(i);
    }
    return out;
  }

  private trackPosition(): void {
    // While a position is being restored, the text above may still grow: nothing is saved then.
    if (this.holding) return;
    const first = this.firstOnScreen();
    if (first < 0) return;
    const place = this.exactPlace();
    const moved = first !== this.lastFirst || place.offset !== this.lastPlace?.offset;
    this.lastPlace = place;
    if (moved) {
      this.lastFirst = first;
      const chars = this.blocks.map((b) => b.textContent?.length ?? 0);
      const total = chars.reduce((x, y) => x + y, 0) || 1;
      this.options.onPosition(first, (chars.slice(0, first).reduce((x, y) => x + y, 0) + Math.min(place.offset, chars[first] ?? 0)) / total, place.offset);
    }
    this.reportPage();
    const end = this.atEnd();
    const read: { index: number; chars: number; words: number }[] = [];
    for (const index of this.seen) {
      if (this.reported.has(index)) continue;
      if (index < first || end) {
        const text = blockText(this.blocks[index]!).text;
        this.reported.add(index);
        read.push({ index, chars: countChars(text), words: countWords(text, this.options.lang) });
      }
    }
    if (read.length) this.options.onRead(read.sort((x, y) => x.index - y.index));
  }

  // ---------------------------------------------------------------- READ-19: the word cursor

  /** Puts the cursor on a word (or takes it away), drawing it and telling the page. */
  private setCursor(next: { block: number; token: number } | null): void {
    const before = this.cursor;
    this.cursor = next;
    for (const c of [before, next]) {
      if (!c) continue;
      const entry = this.analysed.get(c.block);
      if (entry) for (const span of this.spansOf(c)) this.paint(span, entry);
    }
    if (!next) return this.options.onCursor?.(undefined);
    const token = this.tokenOf(next);
    if (token) this.options.onCursor?.({ block: next.block, start: token.start, text: token.text });
  }

  /** The word the cursor is on: paragraph and the character it starts at (READ-11 starts there). */
  get cursorPlace(): Place | undefined {
    const token = this.cursor && this.tokenOf(this.cursor);
    return this.cursor && token ? { block: this.cursor.block, offset: token.start } : undefined;
  }

  /** The next (1) or previous (-1) word; the cursor starts on the first word on screen. */
  moveWord(direction: 1 | -1): Promise<void> {
    this.moving = this.moving.then(() => this.step(direction, 'word')).catch(() => {});
    return this.moving;
  }

  /** The first word of the next (1) or previous (-1) sentence (the video's line keys). */
  moveSentence(direction: 1 | -1): Promise<void> {
    this.moving = this.moving.then(() => this.step(direction, 'sentence')).catch(() => {});
    return this.moving;
  }

  /** Puts the cursor on the word at a place, or the first word after it (READ-11, a click). */
  async cursorTo(place: Place): Promise<void> {
    const found = await this.wordFrom(place.block, place.offset, 1, true);
    if (found) this.landOn(found);
  }

  private async step(direction: 1 | -1, unit: 'word' | 'sentence'): Promise<void> {
    this.releaseHold?.();
    const generation = this.generation;
    let at = this.cursor && this.tokenOf(this.cursor) ? this.cursor : null;
    // With no cursor yet, the word being pointed at, else the first word on screen, is the start.
    if (!at) {
      const a = this.active;
      if (a) at = { block: a.block, token: a.token };
      else {
        const place = this.exactPlace();
        const first = await this.wordFrom(place.block, place.offset, 1, true);
        if (first && generation === this.generation) this.landOn(first);
        return;
      }
      if (unit === 'word') {
        this.landOn(at);
        return;
      }
    }
    const token = this.tokenOf(at)!;
    let found: { block: number; token: number } | null;
    if (unit === 'word') {
      found = await this.wordFrom(at.block, direction > 0 ? token.end : token.start, direction);
    } else {
      const text = this.analysed.get(at.block)!.bt.text;
      const [from, to] = sentenceAround(text, token.start, token.end);
      if (direction > 0) found = await this.wordFrom(at.block, to, 1);
      else {
        const before = await this.wordFrom(at.block, from, -1);
        const bt = before && this.analysed.get(before.block);
        const beforeToken = bt && bt.tokens[before.token];
        found = beforeToken ? await this.wordFrom(before.block, sentenceAround(bt.bt.text, beforeToken.start, beforeToken.end)[0], 1, true) : null;
      }
    }
    if (found && generation === this.generation) this.landOn(found);
  }

  /**
   * The first word from a place onwards (1) or the last one before it (-1), analysing paragraphs on
   * the way. `inclusive`: a word starting at the place counts.
   */
  private async wordFrom(block: number, offset: number, direction: 1 | -1, inclusive = false): Promise<{ block: number; token: number } | null> {
    const generation = this.generation;
    for (let b = block, steps = 0; b >= 0 && b < this.blocks.length && steps < 400; b += direction, steps++) {
      if (!(await this.ensure([b])) || generation !== this.generation) return null;
      const entry = this.analysed.get(b);
      if (!entry) continue;
      const words = entry.tokens.map((t, i) => ({ t, i })).filter(({ t, i }) => t.isWord && this.blocks[b]!.querySelector(`span.w[data-t="${i}"]`));
      const here = b !== block ? words : words.filter(({ t }) => (direction > 0 ? (inclusive ? t.end > offset : t.start >= offset) : t.start < offset));
      const pick = direction > 0 ? here[0] : here.at(-1);
      if (pick) return { block: b, token: pick.i };
    }
    return null;
  }

  /** Puts the cursor on a word, shows it on screen and opens its quick popup. */
  private landOn(at: { block: number; token: number }): void {
    const el = this.spansOf(at)[0];
    if (!el) return;
    this.setCursor(at);
    this.ensureVisible(at.block, this.tokenOf(at)?.start ?? 0);
    if (!(this.active?.block === at.block && this.active.token === at.token)) this.open({ el, block: at.block, token: at.token }, false, true);
    else this.active.byCursor = true;
    this.showPopup();
  }

  /** Brings a place on screen if it is not (scrolling a little, or turning to its page). */
  private ensureVisible(block: number, offset: number): void {
    const r = this.placeRect(block, offset);
    const view = this.options.scroller.getBoundingClientRect();
    const inside = r.top >= view.top && r.bottom <= view.bottom && r.left >= view.left && r.right <= view.right;
    if (inside) return;
    if (this.paged()) return this.goToPage(this.pageOfPlace(block, offset));
    const s = this.options.scroller;
    // A third of the way in, so the text after it shows too.
    if (this.vertical()) s.scrollLeft += r.right - (view.right - view.width / 3);
    else s.scrollTop += r.top - (view.top + view.height / 3);
  }

  // ---------------------------------------------------------------- READ-07: highlights and bookmarks

  /** The marks of the chapter shown, drawn over the text. */
  setMarks(marks: readonly ReaderMark[]): void {
    this.marks = marks.filter((m) => m.chapter === this.chapter);
    this.paintMarks();
  }

  /** A range from a place in one paragraph to a place in the same or a later one. */
  private rangeBetween(fromBlock: number, start: number, toBlock: number, end: number): Range | null {
    const a = this.blocks[fromBlock];
    const b = this.blocks[toBlock];
    if (!a || !b) return null;
    const from = rangeOf(a, start, start);
    const to = rangeOf(b, end, end);
    if (!from || !to) return null;
    const range = document.createRange();
    range.setStart(from.startContainer, from.startOffset);
    range.setEnd(to.endContainer, to.endOffset);
    return range;
  }

  private paintMarks(): void {
    for (const b of this.options.content.querySelectorAll('[data-bookmark]')) b.removeAttribute('data-bookmark');
    const byColour = new Map<string, Range[]>();
    const notes: Range[] = [];
    for (const m of this.marks) {
      if (m.kind === 'bookmark') {
        this.blocks[m.block]?.setAttribute('data-bookmark', m.note ? 'note' : '');
        continue;
      }
      const range = this.rangeBetween(m.block, m.start, m.endBlock ?? m.block, m.end);
      if (!range) continue;
      const colour = m.colour ?? 'yellow';
      byColour.set(colour, [...(byColour.get(colour) ?? []), range]);
      if (m.note) notes.push(range.cloneRange());
    }
    const registry = highlights();
    if (!registry) return;
    for (const colour of MARK_COLOURS) {
      const h = highlightOf(byColour.get(colour) ?? []);
      if (h) registry.set(`mitaii-mark-${colour}`, h);
    }
    const n = highlightOf(notes);
    if (n) registry.set('mitaii-mark-note', n);
  }

  /** What is selected in the text, as places (READ-07); undefined when nothing is. */
  selection(): Selected | undefined {
    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || this.onlyHeldWord(sel)) return undefined; // W70
    const range = sel.getRangeAt(0);
    if (!this.options.content.contains(range.commonAncestorContainer)) return undefined;
    const blockOf = (node: Node): number | undefined => {
      const el = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest<HTMLElement>('[data-b]');
      return el ? Number(el.dataset.b) : undefined;
    };
    const touched = this.blocks.map((b, i) => (range.intersectsNode(b) ? i : -1)).filter((i) => i >= 0);
    const block = blockOf(range.startContainer) ?? touched[0];
    const endBlock = blockOf(range.endContainer) ?? touched.at(-1);
    if (block === undefined || endBlock === undefined) return undefined;
    const startText = blockText(this.blocks[block]!);
    const endText = endBlock === block ? startText : blockText(this.blocks[endBlock]!);
    const start = blockOf(range.startContainer) === block ? (offsetIn(this.blocks[block]!, range.startContainer, range.startOffset, startText) ?? 0) : 0;
    const end = blockOf(range.endContainer) === endBlock ? (offsetIn(this.blocks[endBlock]!, range.endContainer, range.endOffset, endText) ?? endText.text.length) : endText.text.length;
    const parts: string[] = [];
    for (let b = block; b <= endBlock; b++) {
      const t = b === block ? startText.text : b === endBlock ? endText.text : blockText(this.blocks[b]!).text;
      parts.push(t.slice(b === block ? start : 0, b === endBlock ? end : undefined));
    }
    const text = parts.join('\n').trim();
    if (!text || (block === endBlock && end <= start)) return undefined;
    return { block, start, endBlock, end, text };
  }

  /** The box of a place on screen (for the toolbar over a selection). */
  boxOf(block: number, offset: number): DOMRect {
    return this.placeRect(block, offset);
  }

  /** The text of a paragraph from a place, for a bookmark's words. */
  textAt(block: number, offset = 0): string {
    const el = this.blocks[block];
    return el ? blockText(el).text.slice(offset) : '';
  }

  // ---------------------------------------------------------------- READ-11: reading aloud

  /** The sentence at a place, or the first one after it; undefined past the chapter's end. */
  sentenceAt(place: Place): Sentence | undefined {
    for (let b = Math.max(0, place.block), first = true; b < this.blocks.length; b++, first = false) {
      const text = blockText(this.blocks[b]!).text;
      let at = first ? Math.min(place.offset, text.length) : 0;
      while (at < text.length && /\s/.test(text[at]!)) at++;
      if (at >= text.length) continue;
      const [start, end] = sentenceAround(text, at, at + 1);
      if (end > start) return { block: b, start, end, text: text.slice(start, end) };
    }
    return undefined;
  }

  /** The sentence after (1) or before (-1) one. */
  sentenceNext(sentence: Pick<Sentence, 'block' | 'start' | 'end'>, direction: 1 | -1): Sentence | undefined {
    if (direction > 0) return this.sentenceAt({ block: sentence.block, offset: sentence.end });
    for (let b = sentence.block, first = true; b >= 0; b--, first = false) {
      const text = blockText(this.blocks[b]!).text;
      let at = first ? sentence.start - 1 : text.length - 1;
      while (at >= 0 && /\s/.test(text[at]!)) at--;
      if (at < 0) continue;
      const [start, end] = sentenceAround(text, at, at + 1);
      if (end > start) return { block: b, start, end, text: text.slice(start, end) };
    }
    return undefined;
  }

  /** The words of a sentence as offsets in its paragraph (analysed first; letters runs if that fails). */
  async wordsIn(sentence: Pick<Sentence, 'block' | 'start' | 'end'>): Promise<[number, number][]> {
    const ok = await this.ensure([sentence.block]);
    const entry = ok ? this.analysed.get(sentence.block) : undefined;
    if (entry) return entry.tokens.filter((t) => t.isWord && t.start >= sentence.start && t.end <= sentence.end).map((t): [number, number] => [t.start, t.end]);
    const text = blockText(this.blocks[sentence.block]!).text;
    return [...text.slice(sentence.start, sentence.end).matchAll(/[\p{L}\p{N}]+/gu)].map((m): [number, number] => [sentence.start + m.index!, sentence.start + m.index! + m[0].length]);
  }

  /** W54 (KNOW-19): the item keys of the vocabulary words of a sentence, for reading aloud's "heard". */
  async keysIn(sentence: Pick<Sentence, 'block' | 'start' | 'end'>): Promise<string[]> {
    const entry = (await this.ensure([sentence.block])) ? this.analysed.get(sentence.block) : undefined;
    if (!entry) return [];
    const keys = new Set<string>();
    entry.tokens.forEach((t, i) => {
      if (t.isWord && t.itemKey && t.start >= sentence.start && t.end <= sentence.end && !this.notVocabulary(entry, i)) keys.add(t.itemKey);
    });
    return [...keys];
  }

  /** Draws the sentence and the word being read aloud (word offsets in the paragraph), or nothing. */
  setSpeech(speech: { block: number; start: number; end: number; word?: [number, number] } | null): void {
    this.speech = speech;
    this.paintSpeech();
    if (speech) this.ensureVisible(speech.block, speech.word?.[0] ?? speech.start);
  }

  private paintSpeech(): void {
    const registry = highlights();
    if (!registry) return;
    const sp = this.speech;
    const sentence = sp && this.rangeBetween(sp.block, sp.start, sp.block, sp.end);
    const word = sp?.word && this.rangeBetween(sp.block, sp.word[0], sp.block, sp.word[1]);
    const a = highlightOf(sentence ? [sentence] : []);
    const b = highlightOf(word ? [word] : []);
    if (a) registry.set('mitaii-speech', a);
    if (b) registry.set('mitaii-speech-word', b);
  }

  /** The chapter shown. */
  get chapterShown(): number {
    return this.chapter;
  }

  /**
   * READ-16: the words of the paragraphs on screen not counted before (`marked`), as engaged exposure.
   * Returns the paragraphs counted now and the number of words.
   */
  async markRead(marked: ReadonlySet<number>): Promise<{ blocks: number[]; words: number }> {
    const fresh = this.visibleBlocks().filter((i) => !marked.has(i));
    if (!fresh.length) return { blocks: [], words: 0 };
    const ok = await this.ensure(fresh);
    if (!ok) throw new Error(t('reader.analyzeFailed'));
    const keys = exposureKeys(
      fresh.map((i) => this.analysed.get(i)!).filter(Boolean),
      (key) => this.states.get(key),
      this.lookedUp,
    );
    if (keys.length) this.setStates(await send({ type: 'exposures', lang: this.options.lang, keys }));
    return { blocks: fresh, words: keys.length };
  }
}
