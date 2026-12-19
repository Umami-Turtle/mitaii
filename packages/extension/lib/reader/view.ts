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
 */
import { GLANCE_MS, type Entry, type KnowledgeState, type Token } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import { h } from '../dom.ts';
// The reader page's own texts (reader.*): this view only runs in that page, never in a content script.
import { t } from '../i18n/index.ts';
import { isEditable } from '../dictionaries/page-text.ts';
import { mineTarget, readingText, type ChineseReading } from '../overlay/words.ts';
import { send, type AnalyzeResult, type MineUndo } from '../protocol.ts';
import type { MineRequest } from '../cards.ts';
import { defaultKeyHints, WORD_POPUP_CSS, WordPopup } from '../word-popup.ts';
import { blockText, countChars, countWords, leafBlocks, rubySpans, type BlockText, type RubySpan } from './dom-text.ts';
import { sanitizeNode, parseMarkup } from './sanitize.ts';
import { entryForReading, exposureKeys, NOT_VOCABULARY, piecesOf, rubyReading, sentenceAround, UNKNOWN, withRubyReading } from './words.ts';

/** Paragraphs this close to the screen are analysed before they come into view. */
const AHEAD_PX = 1200;
/** At most this much text per analysis request, so the first paragraphs come back quickly. */
const BATCH_CHARS = 4000;
const BATCH_BLOCKS = 40;
/** A quick popup stays this long after the pointer leaves the word, so it can be reached. */
const LINGER_MS = 300;
const UNDO_KEY = 'Z';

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
  /** The word popup's colours. */
  popupTheme: 'dark' | 'light';
  onToast: (toast: ReaderToast) => void;
  /** The first paragraph on screen moved: its index and the share of the chapter before it. */
  onPosition: (block: number, share: number) => void;
  /** Paragraphs seen and then scrolled past (each reported once per chapter shown). */
  onRead: (blocks: { index: number; chars: number; words: number }[]) => void;
  /** The address of this place in the text, for the card's "open where it was read". */
  placeUrl: (chapter: number, block: number) => string;
  /** The background calls; injectable for tests. */
  analyze?: (lang: string, lines: string[]) => Promise<AnalyzeResult>;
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
  private readonly states = new Map<string, KnowledgeState>();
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

  constructor(options: ReaderViewOptions) {
    this.options = options;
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
  }

  destroy(): void {
    this.reset();
    const { scroller } = this.options;
    scroller.removeEventListener('mouseover', this.onOver);
    scroller.removeEventListener('mouseleave', this.onLeave);
    scroller.removeEventListener('click', this.onClick);
    scroller.removeEventListener('scroll', this.onScroll);
    scroller.removeEventListener('wheel', this.onWheel);
    document.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('mousedown', this.onDown, true);
    this.popup.destroy();
    this.host.remove();
  }

  /** Settings that can change while reading. */
  update(patch: Partial<Pick<ReaderViewOptions, 'hoverDelayMs' | 'readings' | 'chineseReading' | 'popupTheme' | 'title'>>): void {
    const readingsChanged = (patch.readings !== undefined && patch.readings !== this.options.readings) || (patch.chineseReading !== undefined && patch.chineseReading !== this.options.chineseReading);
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
  }

  /**
   * Draws a chapter (clean HTML from the store, cleaned once more here) and goes to a paragraph or an
   * anchor. `files` gives the book's pictures as object URLs; pictures from the web load only with `remoteImages`.
   */
  show(html: string, chapter: number, options: { files?: Map<string, string>; remoteImages?: boolean; block?: number; anchor?: string } = {}): void {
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
        const alt = img.alt.trim();
        const note = h('span', undefined, `[${alt}]`);
        note.setAttribute('data-missing-picture', '');
        img.replaceWith(...(alt ? [note] : []));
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
    const target = options.anchor ? this.options.content.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(options.anchor)}"]`) : options.block ? this.blocks[Math.min(options.block, this.blocks.length - 1)] : undefined;
    if (target) this.holdAt(target);
    else this.toStart();
  }

  /**
   * Goes to a paragraph and stays there while the paragraphs around it are laid out for the first time
   * (they are drawn lazily, so the text above may still grow): until it has stayed put for a second
   * (at most 8 s), or until the learner scrolls, types or clicks.
   */
  private holdAt(target: HTMLElement): void {
    const generation = this.generation;
    const scroller = this.options.scroller;
    let stop = false;
    const quit = () => {
      if (stop) return;
      stop = true;
      for (const type of ['wheel', 'keydown', 'pointerdown', 'touchstart'] as const) scroller.removeEventListener(type, quit);
      if (generation === this.generation) {
        this.holding = false;
        this.trackPosition();
      }
    };
    for (const type of ['wheel', 'keydown', 'pointerdown', 'touchstart'] as const) scroller.addEventListener(type, quit, { passive: true });
    const started = performance.now();
    let fixed = started;
    let size = -1;
    this.holding = true;
    const held = (target.closest<HTMLElement>('[data-b]') ?? target.querySelector<HTMLElement>('[data-b]'))?.dataset.b;
    this.heldBlock = held === undefined ? undefined : Number(held);
    const scrolled = () => (this.vertical() ? scroller.scrollLeft : scroller.scrollTop);
    const offset = () => {
      const view = scroller.getBoundingClientRect();
      const r = target.getBoundingClientRect();
      return this.vertical() ? view.right - r.right : r.top - view.top;
    };
    let lastScroll = 0;
    let lastOff = 0;
    const step = () => {
      if (stop || generation !== this.generation || !target.isConnected) return quit();
      const now = performance.now();
      const off = offset();
      // Scrolled by something else (a scroll bar, a script) while the paragraph moved with the
      // scrolling: the learner has moved on. (When the text above grows instead, the browser's own
      // scroll anchoring changes the scroll position but the paragraph stays put.)
      const moved = scrolled() - lastScroll;
      if (Math.abs(moved) > 2 && Math.abs(off - lastOff + moved) < 2 && Math.abs(off) > 2) return quit();
      if (Math.abs(off) > 2) {
        target.scrollIntoView({ block: 'start', inline: 'start' });
        fixed = now;
      }
      lastScroll = scrolled();
      lastOff = offset();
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
    target.scrollIntoView({ block: 'start', inline: 'start' });
    lastScroll = scrolled();
    lastOff = offset();
    requestAnimationFrame(step);
  }

  /** Scrolls to the chapter's beginning (the right edge in vertical text). */
  toStart(): void {
    const s = this.options.scroller;
    this.blocks[0]?.scrollIntoView({ block: 'start', inline: 'start' });
    if (!this.blocks.length) s.scrollTo({ top: 0, left: 0 });
  }

  /** Scrolls to a paragraph (after a change of layout, such as vertical text). */
  goTo(block: number): void {
    const target = this.blocks[Math.min(Math.max(0, block), this.blocks.length - 1)];
    if (target) this.holdAt(target);
  }

  /** The first paragraph on screen. */
  get currentBlock(): number {
    // While a restored position settles, the paragraph on screen may not be the one being restored.
    if (this.holding && this.heldBlock !== undefined) return this.heldBlock;
    return Math.max(0, this.firstOnScreen());
  }

  get blockCount(): number {
    return this.blocks.length;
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
      const rubyFixes: Promise<void>[] = [];
      batch.forEach((index, k) => {
        const bt = texts[k]!;
        const block = this.blocks[index]!;
        const entry: Analysed = { bt, tokens: result!.lines[k] ?? [], classes: result!.classes?.[k] ?? undefined, rubies: rubySpans(block, bt) };
        if (entry.rubies.length && /^ja(-|$)/i.test(this.options.lang)) rubyFixes.push(this.applyRuby(entry));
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
    const changes: { index: number; reading: string }[] = [];
    entry.tokens.forEach((token, index) => {
      if (!token.isWord) return;
      const reading = rubyReading(token, entry.rubies);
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
      const fixed = withRubyReading(token, reading, entryForReading(token, reading, own));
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
  }

  /** Colours every word of a paragraph by its state, and shows or hides readings. */
  private paintBlock(index: number): void {
    const entry = this.analysed.get(index);
    const block = this.blocks[index];
    if (!entry || !block) return;
    for (const span of block.querySelectorAll<HTMLElement>('span.w')) this.paint(span, entry);
    this.paintRuby(block, entry);
  }

  private paint(span: HTMLElement, entry: Analysed): void {
    const i = Number(span.dataset.t);
    const token = entry.tokens[i];
    if (!token) return;
    const state = this.stateOf(token);
    const auto = (state === 'new' || state === 'seen') && this.notVocabulary(entry, i);
    const classes = ['w', auto ? 'auto' : state];
    if (token.expression) classes.push('expr');
    if (this.active && this.active.token === i && Number(span.closest<HTMLElement>('[data-b]')?.dataset.b) === this.active.block) classes.push('on');
    span.className = classes.join(' ');
    // Readings over words not yet known (the subtitle setting), where the text has no furigana of its own.
    if (span.dataset.whole) {
      const want = this.options.readings && !auto && UNKNOWN.has(state) && token.reading && /\p{Script=Han}/u.test(token.text) && !span.closest('ruby') && /^(ja|zh|yue)(-|$)/i.test(this.options.lang)
        ? readingText(token.reading, this.options.lang, this.options.chineseReading)
        : undefined;
      const has = span.querySelector('ruby[data-gen]');
      if (want && has?.querySelector('rt')?.textContent !== want) {
        const ruby = h('ruby', undefined, token.text, h('rt', undefined, want));
        ruby.setAttribute('data-gen', '');
        span.replaceChildren(ruby);
      } else if (!want && has) span.replaceChildren(token.text);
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

  private onLeave = (): void => {
    clearTimeout(this.hoverTimer);
    if (this.active && !this.active.pinned) this.linger();
  };

  private onClick = (event: MouseEvent): void => {
    const word = this.wordAt(event.target);
    if (!word) return;
    clearTimeout(this.hoverTimer);
    const a = this.active;
    if (a && a.block === word.block && a.token === word.token) {
      if (!a.pinned) this.pin();
    } else {
      this.open(word, true);
    }
  };

  private onDown = (event: MouseEvent): void => {
    if (!this.active?.pinned) return;
    const path = event.composedPath();
    if (path.includes(this.host)) return;
    if (this.wordAt(event.target)) return;
    this.close();
  };

  private onScroll = (): void => {
    if (this.active && !this.active.pinned) this.close();
    else if (this.active) this.showPopup();
    clearTimeout(this.scrollTimer);
    this.scrollTimer = window.setTimeout(() => this.trackPosition(), 150);
  };

  /** Vertical text scrolls sideways: a mouse wheel's up and down moves it along. */
  private onWheel = (event: WheelEvent): void => {
    const s = this.options.scroller;
    if (!s.classList.contains('vertical') || Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.ctrlKey) return;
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

  private open(word: { el: HTMLElement; block: number; token: number }, pinned: boolean): void {
    const token = this.tokenOf(word);
    if (!token) return;
    this.close();
    clearTimeout(this.lingerTimer);
    this.active = { ...word, pinned, state: this.stateOf(token), glanced: pinned };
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
    this.popup.show({ token, pinned: a.pinned, state: a.state, keys: () => defaultKeyHints(a.pinned), undoKey: UNDO_KEY }, a.el.isConnected ? a.el : (this.spansOf(a)[0] ?? a.el));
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
    void send({ type: 'event', lang: this.options.lang, key, event: { type, at: Date.now() } }).then(
      (record) => this.setStates({ [key]: record.state }),
      () => {},
    );
  }

  private onKey = (event: KeyboardEvent): void => {
    if (!this.active || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditable(event.composedPath()[0] ?? event.target)) return;
    const key = event.key.toLowerCase();
    const mark = key === 'k' ? 'known' : key === 'i' ? 'ignored' : key === 'u' ? 'new' : undefined;
    if (key === 'escape') this.close();
    else if (mark) void this.mark(mark);
    else if (key === 'e') void this.mine(event.shiftKey);
    else if (key === UNDO_KEY.toLowerCase() && this.popup.canUndo) void this.popup.undo();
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

  /** Whether a paragraph is wholly behind the reader (above, or right of the screen in vertical text). */
  private past(rect: DOMRect, view: DOMRect): boolean {
    return this.vertical() ? rect.left >= view.right - 1 : rect.bottom <= view.top + 1;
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
    return this.vertical() ? Math.abs(s.scrollLeft) + s.clientWidth >= s.scrollWidth - 4 : s.scrollTop + s.clientHeight >= s.scrollHeight - 4;
  }

  /** Paragraphs at least partly on screen. */
  visibleBlocks(): number[] {
    const view = this.options.scroller.getBoundingClientRect();
    const out: number[] = [];
    for (let i = Math.max(0, this.firstOnScreen()); i < this.blocks.length; i++) {
      const r = this.blocks[i]!.getBoundingClientRect();
      const inside = this.vertical() ? r.right > view.left && r.left < view.right : r.bottom > view.top && r.top < view.bottom;
      if (inside) out.push(i);
      else if (this.vertical() ? r.right <= view.left : r.top >= view.bottom) break;
    }
    return out;
  }

  private trackPosition(): void {
    // While a position is being restored, the text above may still grow: nothing is saved then.
    if (this.holding) return;
    const first = this.firstOnScreen();
    if (first < 0) return;
    if (first !== this.lastFirst) {
      this.lastFirst = first;
      const chars = this.blocks.map((b) => b.textContent?.length ?? 0);
      const total = chars.reduce((x, y) => x + y, 0) || 1;
      this.options.onPosition(first, chars.slice(0, first).reduce((x, y) => x + y, 0) / total);
    }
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
