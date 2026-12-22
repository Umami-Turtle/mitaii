/**
 * The words of a manga page (MANGA-03 to MANGA-06, MINE-17): framework-free, like the reader's text
 * area. The page around it (entrypoints/manga) is React and draws each page's picture; this draws an
 * invisible, selectable text layer over each text block and does everything with its words:
 *
 * - Each block is a box over the bubble; each column (or line) is drawn where the line outline says,
 *   at the size that fills it, in transparent ink (vertical blocks with `writing-mode: vertical-rl`).
 *   The lettering is never covered: the art shows through. "Show the text" draws it visibly, to check.
 * - A page's blocks are analysed together when it is shown: each block's lines joined (MANGA-05), its
 *   furigana choosing readings (MANGA-04), as the reader does.
 * - Pointing at a word shows the word popup after the hover delay; a click pins the full panel; K, I, U
 *   mark; E saves a card whose sentence is the bubble's text and whose picture is the panel around the
 *   bubble, outlined; Shift+E the word alone; Z undoes; Esc closes.
 * - Unknown words are not painted over the art. A bubble holding words not yet known gets a thin mark
 *   at its top edge; its words are underlined only while the pointer or the keyboard is in it.
 * - The video's line keys (A, D) move from bubble to bubble in reading order (MANGA-06), across pages;
 *   its word keys ([, ]) move from word to word inside the bubble, showing each one's popup.
 */
import { GLANCE_MS, type Entry, type KnowledgeState, type Token } from '@mitaii/engine/view';
import { h } from '../dom.ts';
// The manga page's own texts: this view only runs in that page, never in a content script.
import { t } from '../i18n/index.ts';
import { isEditable } from '../dictionaries/page-text.ts';
import { mineTarget } from '../overlay/words.ts';
import { entryForScanReading, sameButSmallKana } from './kana.ts';
import { send, type AnalyzeResult, type MineUndo } from '../protocol.ts';
import type { MineRequest } from '../cards.ts';
import { actionFor, keyName, type ShortcutAction } from '../shortcuts.ts';
import { defaultKeyHints, WORD_POPUP_CSS, WordPopup } from '../word-popup.ts';
import { byFinger, TouchGestures, type TouchAt } from '../touch.ts';
import { wordActions } from '../touch-actions.ts';
import type { RubySpan } from '../reader/dom-text.ts';
import { aiPickOf, type PreparedSenses } from '../ai/text-senses.ts';
import type { SenseChoice } from '../ai/types.ts';
import { exposureKeys, NOT_VOCABULARY, piecesOf, rubyReading, UNKNOWN, withRubyReading } from '../reader/words.ts';
import { readingOrder, type Direction } from './order.ts';
import { bubblePicture } from './picture.ts';
import { fitFontSize, joinBlock, lineRects, rubySpansOf, type JoinedText } from './text.ts';
import { blockLines, type MangaPageText } from './types.ts';
import { followLens } from '../knowledge/grammar/lens.ts'; // W73
import { wordMarks } from '../knowledge/marks.ts'; // W54
import { applySpacing, knownShare, spacingGap, type SpacingMode } from '../lang-details/spacing.ts'; // W57 (LANG-54)
import { followWordSpacing } from '../lang-details/spacing-setting.ts'; // W61 (LANG-54)
import { callModule } from '../modules/types.ts';
import { warmOnReturn } from '../packs/warm.ts'; // W75 (PLAT-18)

const LINGER_MS = 300;
const UNDO_KEY = 'Z';

export interface MangaToast {
  text: string;
  detail?: string;
  undo?: () => void;
}

export interface MangaViewOptions {
  /** The element holding the pages (events are taken from it). */
  root: HTMLElement;
  lang: string;
  volumeId: string;
  /** The volume's name for the card ("Series 3"). */
  title: string;
  direction: Direction;
  hoverDelayMs: number;
  popupTheme: 'dark' | 'light';
  /** The video's keys, as the learner set them (`prevLine`, `nextLine`, `prevWord`, `nextWord` are used). */
  keys: Map<ShortcutAction, string>;
  onToast: (toast: MangaToast) => void;
  /** The address of a bubble, for the card's "open where it was read". */
  placeUrl: (page: number, block: number) => string;
  /** Bubble keys went past the last (first) bubble of a page: show this page. */
  goToPage: (page: number) => void;
  /** Pages in the volume. */
  pages: number;
  analyze?: (lang: string, lines: string[]) => Promise<AnalyzeResult>;
  /** W65 (AI-17): meanings AI help prepared for this text (never asks for new ones). */
  prepared?: Pick<PreparedSenses, 'choice'>;
  /**
   * W59 (MANGA-12): sound effects and side notes (blocks marked `side`) are drawn, marked as unsure;
   * otherwise they are left out of the page (not drawn, not analysed, skipped by the bubble keys).
   */
  sideText?: boolean;
}

interface BlockState {
  index: number;
  el: HTMLElement;
  joined: JoinedText;
  tokens: Token[];
  classes?: (string | null)[];
  rubies: RubySpan[];
}

interface PageLayer {
  page: number;
  el: HTMLElement;
  layer: HTMLElement;
  img?: HTMLImageElement;
  text?: MangaPageText;
  order: number[];
  blocks: Map<number, BlockState>;
  analysed?: Promise<boolean>;
  generation: number;
}

interface Active {
  page: number;
  block: number;
  token: number;
  el: HTMLElement;
  pinned: boolean;
  state: KnowledgeState;
  glanced: boolean;
  /** W65 (AI-17): the meaning prepared for this sentence; null when there is none, absent before it is known. */
  ai?: SenseChoice | null;
}

const pct = (n: number) => `${(n * 100).toFixed(4)}%`;

export class MangaView {
  readonly host = h('div');
  private readonly popup: WordPopup;
  private readonly pages = new Map<number, PageLayer>();
  private readonly states = new Map<string, KnowledgeState>();
  /** W54 (SRS-15): words whose card is due today, drawn with a small dot. */
  private readonly due = new Set<string>();
  private readonly lookedUp = new Set<string>();
  private active: Active | null = null;
  private cursor: { page: number; block: number; word?: number } | null = null;
  private pendingFocus: { page: number; at: 'first' | 'last' } | null = null;
  private hoverTimer = 0;
  private lingerTimer = 0;
  private glanceTimer = 0;
  private mining = false;
  private options: MangaViewOptions;
  private readonly analyze: NonNullable<MangaViewOptions['analyze']>;

  /** W57 (LANG-54) */
  private wordSpacing: SpacingMode = 'auto';
  private stopSpacing: () => void;
  private readonly stopWarming: () => void; // W75 (PLAT-18)
  private readonly stopLens: () => void; // W73 (KNOW-17)
  /** W70 (UX-06): fingers, and whether the open word was opened with one. */
  private readonly fingers: TouchGestures;
  private byTouch = false;

  constructor(options: MangaViewOptions) {
    this.options = options;
    // W57, W61 (LANG-54): bubbles drawn before the setting was read, or before it was changed, are painted again.
    this.stopWarming = warmOnReturn(options.lang, callModule); // W75 (PLAT-18)
    this.stopSpacing = followWordSpacing((mode) => {
      this.wordSpacing = mode;
      for (const p of this.pages.values()) for (const entry of p.blocks.values()) this.paintBlock(entry);
    });
    this.stopLens = followLens(() => { for (const p of this.pages.values()) for (const entry of p.blocks.values()) this.paintBlock(entry); }); // W73 (KNOW-17)
    this.analyze = options.analyze ?? ((lang, lines) => send({ type: 'analyze', lang, lines }));
    this.host.dataset.mitaii = 'manga-popup';
    this.host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
    const shadow = this.host.attachShadow({ mode: 'open' });
    this.popup = new WordPopup(options.lang, this.host, {
      interactive: true,
      avoidFace: false,
      beside: () => {
        const a = this.active;
        return Boolean(a && this.pages.get(a.page)?.text?.blocks[a.block]?.vertical);
      },
      onRequestPin: () => this.pin(),
      onStateChange: (key, state) => this.setStates({ [key]: state }),
    });
    shadow.append(h('style', undefined, `:host{all:initial;font-family:system-ui,-apple-system,'Segoe UI','Noto Sans','Noto Sans CJK JP',sans-serif}${WORD_POPUP_CSS}`), this.popup.el);
    this.popup.el.lang = options.lang;
    this.host.dataset.theme = options.popupTheme;
    document.documentElement.append(this.host);
    const { root } = options;
    root.addEventListener('mouseover', this.onOver);
    root.addEventListener('mouseleave', this.onLeave);
    root.addEventListener('click', this.onClick);
    root.addEventListener('scroll', this.onScroll, { passive: true, capture: true });
    this.host.addEventListener('mouseover', () => clearTimeout(this.lingerTimer));
    this.host.addEventListener('mouseleave', () => this.linger());
    document.addEventListener('keydown', this.onKey, true);
    document.addEventListener('mousedown', this.onDown, true);
    this.fingers = new TouchGestures(root, {
      wants: (at) => Boolean(this.wordAt(at.target)),
      tap: (at) => this.touchWord(at, false),
      hold: (at) => this.touchWord(at, true),
    });
    document.addEventListener('pointerdown', this.onFingerDown, true);
  }

  destroy(): void {
    this.stopSpacing();
    this.stopWarming();
    this.stopLens();
    this.close();
    const { root } = this.options;
    root.removeEventListener('mouseover', this.onOver);
    root.removeEventListener('mouseleave', this.onLeave);
    root.removeEventListener('click', this.onClick);
    root.removeEventListener('scroll', this.onScroll, { capture: true });
    document.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('mousedown', this.onDown, true);
    this.fingers.destroy();
    document.removeEventListener('pointerdown', this.onFingerDown, true);
    this.popup.destroy();
    this.host.remove();
    this.pages.clear();
  }

  update(patch: Partial<Pick<MangaViewOptions, 'hoverDelayMs' | 'popupTheme' | 'keys' | 'direction' | 'title' | 'sideText'>>): void {
    const reorder = patch.direction !== undefined && patch.direction !== this.options.direction;
    const side = patch.sideText !== undefined && Boolean(patch.sideText) !== Boolean(this.options.sideText);
    this.options = { ...this.options, ...patch };
    if (patch.popupTheme) this.host.dataset.theme = patch.popupTheme;
    if (side) {
      // W59: side text shown or hidden: every page's layer is drawn again
      for (const p of [...this.pages.values()]) this.attach(p.page, p.el, p.img, p.text, true);
    } else if (reorder) for (const p of this.pages.values()) p.order = this.orderOf(p.text);
  }

  /** The blocks drawn, in reading order: side text only while it is shown (W59). */
  private orderOf(text: MangaPageText | undefined): number[] {
    if (!text) return [];
    const order = readingOrder(text.blocks, this.options.direction);
    return this.options.sideText ? order : order.filter((i) => !text.blocks[i]!.side);
  }

  // ---------------------------------------------------------------- pages

  /**
   * Draws the text layer of a page shown in `el` (its picture `img`), and analyses its words. Called
   * again with the same page (a new element, or new text), it draws it again.
   */
  attach(page: number, el: HTMLElement, img: HTMLImageElement | undefined, text: MangaPageText | undefined, again = false): void {
    const old = this.pages.get(page);
    if (old && old.el === el && old.text === text && !again) {
      // Only the picture arrived (or changed): the layer and its words stay as they are.
      old.img = img;
      return;
    }
    if (this.active?.page === page) this.close();
    let layer = el.querySelector<HTMLElement>(':scope > .mlayer');
    if (!layer) {
      layer = h('div', 'mlayer');
      el.append(layer);
    }
    const state: PageLayer = { page, el, layer, img, text, order: this.orderOf(text), blocks: new Map(), generation: (old?.generation ?? 0) + 1 };
    this.pages.set(page, state);
    this.draw(state);
    if (state.order.length) state.analysed = this.analysePage(state);
    if (this.pendingFocus?.page === page) {
      const at = this.pendingFocus.at;
      this.pendingFocus = null;
      const order = state.order;
      if (order.length) this.focusBlock(page, at === 'first' ? order[0]! : order.at(-1)!);
    } else if (this.cursor?.page === page) {
      this.focusBlock(page, this.cursor.block, false);
    }
  }

  /** Pages with a text layer now. */
  attached(): number[] {
    return [...this.pages.keys()];
  }

  detach(page: number): void {
    if (this.active?.page === page) this.close();
    this.pages.get(page)?.layer.remove();
    this.pages.delete(page);
  }

  /** The page's picture (for a card), when it is drawn. */
  image(page: number): HTMLImageElement | undefined {
    return this.pages.get(page)?.img;
  }

  private draw(p: PageLayer): void {
    const text = p.text;
    p.layer.replaceChildren();
    if (!text) return;
    const W = text.width || 1;
    const H = text.height || 1;
    p.order.forEach((index, rank) => {
      const block = text.blocks[index]!;
      const [x1, y1, x2, y2] = block.box;
      const el = h('div', `mblock${block.vertical ? ' v' : ''}${block.corrected ? ' corrected' : ''}`);
      el.dataset.b = String(index);
      el.dataset.rank = String(rank + 1);
      el.lang = this.options.lang;
      el.tabIndex = -1;
      if (block.confidence !== undefined && block.confidence < 0.5) el.classList.add('doubtful');
      if (block.side) {
        // W59 (MANGA-12): a sound effect or a side note, read with little certainty
        el.classList.add('side');
        el.title = t('mangaMore.side.title');
      }
      Object.assign(el.style, { left: pct(x1 / W), top: pct(y1 / H), width: pct((x2 - x1) / W), height: pct((y2 - y1) / H) });
      const lines = blockLines(block);
      const rects = lineRects(block);
      const joined = joinBlock(block, this.options.lang);
      lines.forEach((line, li) => {
        const r = rects[li];
        if (!r) return;
        const part = joined.parts.find((x) => x.line === li);
        const shown = part ? line.slice(part.from, part.to) : line.trim();
        const lineEl = h('div', 'mline', shown);
        lineEl.dataset.l = String(li);
        const bw = Math.max(1, x2 - x1);
        const bh = Math.max(1, y2 - y1);
        const size = fitFontSize(r, [...shown].length, block.vertical);
        Object.assign(lineEl.style, {
          left: pct((r.x1 - x1) / bw),
          top: pct((r.y1 - y1) / bh),
          width: pct((r.x2 - r.x1) / bw),
          height: pct((r.y2 - r.y1) / bh),
          fontSize: `${((size / W) * 100).toFixed(4)}cqw`,
        });
        el.append(lineEl);
      });
      p.layer.append(el);
    });
  }

  /** Analyses a page's blocks (once per drawing); true when done. */
  private async analysePage(p: PageLayer): Promise<boolean> {
    const text = p.text;
    if (!text) return false;
    const generation = p.generation;
    const lang = this.options.lang;
    const joined = text.blocks.map((b) => joinBlock(b, lang));
    let result: AnalyzeResult;
    try {
      result = await this.analyze(lang, joined.map((j) => j.text));
    } catch (error) {
      this.options.onToast({ text: t('manga.analyzeFailed'), detail: error instanceof Error ? error.message : String(error) });
      return false;
    }
    if (this.pages.get(p.page) !== p || p.generation !== generation) return false;
    for (const [key, state] of Object.entries(result.states)) this.states.set(key, state);
    for (const key of result.due ?? []) this.due.add(key); // W54 (SRS-15)
    const fixes: Promise<void>[] = [];
    text.blocks.forEach((block, index) => {
      const el = p.layer.querySelector<HTMLElement>(`.mblock[data-b="${index}"]`);
      if (!el) return;
      const entry: BlockState = { index, el, joined: joined[index]!, tokens: result.lines[index] ?? [], classes: result.classes?.[index] ?? undefined, rubies: rubySpansOf(block, joined[index]!) };
      if (entry.rubies.length && /^ja(-|$)/i.test(lang)) fixes.push(this.applyRuby(entry));
      p.blocks.set(index, entry);
    });
    await Promise.all(fixes);
    if (this.pages.get(p.page) !== p || p.generation !== generation) return false;
    for (const entry of p.blocks.values()) this.wrap(entry);
    return true;
  }

  /** MANGA-04: a word under furigana is read as they say, with that reading's dictionary entry first. */
  private async applyRuby(entry: BlockState): Promise<void> {
    const changes: { index: number; reading: string }[] = [];
    entry.tokens.forEach((token, index) => {
      if (!token.isWord) return;
      const reading = rubyReading(token, entry.rubies);
      if (reading && reading !== token.reading && !(token.reading && sameButSmallKana(reading, token.reading))) changes.push({ index, reading });
    });
    if (!changes.length) return;
    const ids = [...new Set(changes.flatMap((c) => entry.tokens[c.index]!.entryIds ?? []))];
    let entries: Entry[] = [];
    try {
      entries = ids.length ? await send({ type: 'entries', lang: this.options.lang, ids }) : [];
    } catch {
      // The reading still changes.
    }
    const byId = new Map(entries.map((e) => [e.id, e]));
    const newKeys: string[] = [];
    for (const { index, reading } of changes) {
      const token = entry.tokens[index]!;
      const own = (token.entryIds ?? []).map((id) => byId.get(id)).filter((e): e is Entry => Boolean(e));
      const scan = entryForScanReading(token, reading, own);
      const fixed = withRubyReading(token, scan.reading, scan.entry);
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

  /** Cuts each line's text into word pieces, then colours them. */
  private wrap(entry: BlockState): void {
    for (const part of entry.joined.parts) {
      const lineEl = entry.el.querySelector<HTMLElement>(`.mline[data-l="${part.line}"]`);
      const text = lineEl?.textContent ?? '';
      if (!lineEl || !text) continue;
      const pieces = piecesOf(part.start, text.length, entry.tokens);
      if (!pieces.some((x) => x.token !== undefined)) continue;
      const frag = document.createDocumentFragment();
      for (const piece of pieces) {
        const s = text.slice(piece.start, piece.end);
        if (piece.token === undefined) {
          frag.append(s);
          continue;
        }
        const span = h('span', 'w', s);
        span.dataset.t = String(piece.token);
        const token = entry.tokens[piece.token]!;
        if (token.itemKey) span.dataset.k = token.itemKey;
        frag.append(span);
      }
      lineEl.replaceChildren(frag);
    }
    this.paintBlock(entry);
  }

  private stateOf(token: Token): KnowledgeState {
    return (token.itemKey && this.states.get(token.itemKey)) || 'new';
  }

  private notVocabulary(entry: BlockState, index: number): boolean {
    const token = entry.tokens[index];
    if (!token) return true;
    const state = token.itemKey ? this.states.get(token.itemKey) : undefined;
    if (state && state !== 'new' && state !== 'seen') return false;
    return Boolean(entry.classes?.[index]) || NOT_VOCABULARY.test(token.pos ?? '');
  }

  /** Colours a block's words, and marks the bubble when it holds words not yet known. */
  private paintBlock(entry: BlockState): void {
    let unknown = 0;
    const counted = new Set<number>();
    for (const span of entry.el.querySelectorAll<HTMLElement>('span.w')) {
      const i = Number(span.dataset.t);
      const token = entry.tokens[i];
      if (!token) continue;
      const state = this.stateOf(token);
      const auto = (state === 'new' || state === 'seen') && this.notVocabulary(entry, i);
      const classes = ['w', auto ? 'auto' : state];
      if (token.expression) classes.push('expr');
      classes.push(...wordMarks(entry.tokens, i, (k) => this.states.get(k), this.due)); // W54: expression bracket (KNOW-16), due dot (SRS-15)
      const a = this.active;
      if (a && a.token === i && a.block === entry.index && entry.el.closest('.mpage') === this.pages.get(a.page)?.el) classes.push('on');
      span.className = classes.join(' ');
      if (!auto && UNKNOWN.has(state) && !counted.has(i)) {
        counted.add(i);
        unknown++;
      }
    }
    if (unknown) entry.el.dataset.new = String(unknown);
    else delete entry.el.dataset.new;    // W57 (LANG-54): thin spaces between words, shown while the text layer is shown (manga.css).
    const known = knownShare(
      entry.tokens.length,
      (i) => Boolean(entry.tokens[i]?.isWord) && !this.notVocabulary(entry, i),
      (i) => { const st = this.stateOf(entry.tokens[i]!); return st === 'known' || st === 'ignored'; },
    );
    applySpacing(entry.el, spacingGap(this.wordSpacing, this.options.lang, known, entry.tokens));
  }

  /** New states from the background: recolour the blocks they concern. */
  setStates(states: Record<string, KnowledgeState>, paint = true): void {
    const changed = Object.entries(states).filter(([key, state]) => this.states.get(key) !== state);
    for (const [key, state] of changed) this.states.set(key, state);
    if (!paint || !changed.length) return;
    const keys = new Set(changed.map(([key]) => key));
    for (const p of this.pages.values()) for (const entry of p.blocks.values()) if (entry.tokens.some((tk) => tk.itemKey && keys.has(tk.itemKey))) this.paintBlock(entry);
  }

  // ---------------------------------------------------------------- pointing at words

  private wordAt(target: EventTarget | null): { el: HTMLElement; page: number; block: number; token: number } | null {
    const el = target instanceof Element ? target.closest<HTMLElement>('span.w') : null;
    if (!el) return null;
    const page = Number(el.closest<HTMLElement>('[data-p]')?.dataset.p);
    const block = Number(el.closest<HTMLElement>('.mblock')?.dataset.b);
    const token = Number(el.dataset.t);
    if ([page, block, token].some(Number.isNaN) || !this.pages.get(page)?.blocks.get(block)?.tokens[token]) return null;
    return { el, page, block, token };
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
    if (a && a.page === word.page && a.block === word.block && a.token === word.token) {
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
    if (!word) {
      // A click on a bubble outside its words puts the keyboard's place there (to correct it, say).
      const blockEl = event.target instanceof Element ? event.target.closest<HTMLElement>('.mblock') : null;
      const page = Number(blockEl?.closest<HTMLElement>('[data-p]')?.dataset.p);
      const block = Number(blockEl?.dataset.b);
      if (blockEl && !Number.isNaN(page) && !Number.isNaN(block)) {
        event.stopPropagation();
        this.focusBlock(page, block, false);
      }
      return;
    }
    event.stopPropagation();
    if (byFinger(event)) return; // W70: a finger's tap came already (`touchWord`)
    clearTimeout(this.hoverTimer);
    const a = this.active;
    if (a && a.page === word.page && a.block === word.block && a.token === word.token) {
      if (!a.pinned) this.pin();
    } else this.open(word, true);
  };

  private onDown = (event: MouseEvent): void => {
    if (!this.active?.pinned || byFinger(event)) return;
    if (event.composedPath().includes(this.host)) return;
    if (this.wordAt(event.target)) return;
    this.close();
  };

  /** W70 (UX-06): a tap is a glance (on the same word again: put away), a long press is depth. */
  private touchWord(at: TouchAt, hold: boolean): void {
    const word = this.wordAt(at.target);
    if (!word) return;
    const a = this.active;
    if (!hold && a && a.page === word.page && a.block === word.block && a.token === word.token) return this.close();
    this.cursor = { page: word.page, block: word.block, word: word.token };
    this.open(word, hold, true);
  }

  /** A tap anywhere else puts the word away. */
  private onFingerDown = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' || !this.active || event.composedPath().includes(this.host) || this.wordAt(event.target)) return;
    this.close();
  };

  private onScroll = (): void => {
    if (this.active && !this.active.pinned) this.close();
    else if (this.active) this.showPopup();
  };

  private linger(): void {
    clearTimeout(this.lingerTimer);
    this.lingerTimer = window.setTimeout(() => {
      if (this.active && !this.active.pinned) this.close();
    }, LINGER_MS);
  }

  private entryOf(a: Pick<Active, 'page' | 'block'>): BlockState | undefined {
    return this.pages.get(a.page)?.blocks.get(a.block);
  }

  private tokenOf(a: Pick<Active, 'page' | 'block' | 'token'>): Token | undefined {
    return this.entryOf(a)?.tokens[a.token];
  }

  private spansOf(a: Pick<Active, 'page' | 'block' | 'token'>): HTMLElement[] {
    return [...(this.entryOf(a)?.el.querySelectorAll<HTMLElement>(`span.w[data-t="${a.token}"]`) ?? [])];
  }

  private open(word: { el: HTMLElement; page: number; block: number; token: number }, pinned: boolean, byTouch = false): void {
    const token = this.tokenOf(word);
    if (!token) return;
    this.close();
    this.byTouch = byTouch; // W70
    clearTimeout(this.lingerTimer);
    this.active = { ...word, pinned, state: this.stateOf(token), glanced: pinned };
    if (pinned) this.cursor = { page: word.page, block: word.block, word: word.token };
    for (const s of this.spansOf(this.active)) s.classList.add('on');
    this.entryOf(word)?.el.classList.add('open');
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
    const entry = this.entryOf(a);
    if (a.ai !== undefined || !entry || !this.options.prepared) return;
    void this.options.prepared.choice(entry.joined.text, entry.tokens, entry.tokens[a.token]!.partOf ?? a.token).then((choice) => {
      if (this.active !== a || a.ai) return;
      a.ai = choice ?? null;
      if (choice) show();
    });
  }

  private touchActions(a: Active, token: Token) {
    const entry = this.entryOf(a);
    const target = entry && mineTarget(entry.tokens, a.token, false);
    return wordActions({
      state: a.state,
      ...(token.itemKey && { mark: (to) => void this.mark(to) }),
      ...(target && { save: { ...(target.kind === 'expression' && { text: target.headword }), run: () => void this.mine(false) } }),
      close: () => this.close(),
    });
  }

  close(): void {
    clearTimeout(this.hoverTimer);
    clearTimeout(this.lingerTimer);
    clearTimeout(this.glanceTimer);
    if (this.active) {
      for (const s of this.spansOf(this.active)) s.classList.remove('on');
      this.entryOf(this.active)?.el.classList.remove('open');
    }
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
    // W54 (KNOW-08): a lookup sends the bubble's words, for sentence inference.
    const bubble = this.active ? this.entryOf(this.active) : undefined;
    const line = type === 'lookup' && bubble ? [...new Set(bubble.tokens.filter((t, i) => t.isWord && t.itemKey && !this.notVocabulary(bubble, i)).map((t) => t.itemKey!))] : undefined;
    void send({ type: 'event', lang: this.options.lang, key, event: { type, at: Date.now() }, ...(line && { line }) }).then(
      (record) => this.setStates({ [key]: record.state }),
      () => {},
    );
  }

  // ---------------------------------------------------------------- keys

  private onKey = (event: KeyboardEvent): void => {
    if (isEditable(event.composedPath()[0] ?? event.target)) return;
    const action = event.ctrlKey || event.metaKey || event.altKey ? undefined : actionFor(this.options.keys, keyName(event));
    if (action === 'prevLine' || action === 'nextLine') {
      this.moveBubble(action === 'nextLine' ? 1 : -1);
    } else if (action === 'prevWord' || action === 'nextWord') {
      void this.moveWord(action === 'nextWord' ? 1 : -1);
    } else {
      if (!this.active || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const mark = key === 'k' ? 'known' : key === 'i' ? 'ignored' : key === 'u' ? 'new' : undefined;
      if (key === 'escape') this.close();
      else if (mark) void this.mark(mark);
      else if (key === 'e') void this.mine(event.shiftKey);
      else if (key === UNDO_KEY.toLowerCase() && this.popup.canUndo) void this.popup.undo();
      else return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  private async mark(state: 'known' | 'ignored' | 'new'): Promise<void> {
    const a = this.active;
    const key = a && this.tokenOf(a)?.itemKey;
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

  /** Pages drawn now, in page order. */
  private shownPages(): number[] {
    return [...this.pages.keys()].sort((a, b) => a - b);
  }

  /** Puts the keyboard's place on a block (focus visible), and scrolls it into view. */
  focusBlock(page: number, block: number, scroll = true): void {
    for (const el of this.options.root.querySelectorAll('.mblock.cursor')) el.classList.remove('cursor');
    const p = this.pages.get(page);
    const el = p?.layer.querySelector<HTMLElement>(`.mblock[data-b="${block}"]`);
    this.cursor = { page, block };
    if (!el) return;
    el.classList.add('cursor');
    el.focus({ preventScroll: true });
    if (scroll) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Shows a bubble as the one a card came from. */
  highlight(page: number, block: number): void {
    const el = this.pages.get(page)?.layer.querySelector<HTMLElement>(`.mblock[data-b="${block}"]`);
    if (!el) return;
    el.classList.add('target');
    this.focusBlock(page, block);
    window.setTimeout(() => el.classList.remove('target'), 6000);
  }

  /** The bubble the keyboard is on, if any. */
  get current(): { page: number; block: number } | undefined {
    return this.cursor ? { page: this.cursor.page, block: this.cursor.block } : undefined;
  }

  /** MANGA-06: to the next or previous bubble in reading order, across pages. */
  moveBubble(delta: 1 | -1): void {
    this.close();
    const shown = this.shownPages();
    if (!shown.length) return;
    let { page, block } = this.cursor && this.pages.has(this.cursor.page) ? this.cursor : { page: delta > 0 ? shown[0]! : shown.at(-1)!, block: -1 };
    for (let guard = 0; guard < 4; guard++) {
      const order = this.pages.get(page)?.order ?? [];
      const at = order.indexOf(block);
      const next = at < 0 ? (delta > 0 ? 0 : order.length - 1) : at + delta;
      if (next >= 0 && next < order.length) return this.focusBlock(page, order[next]!);
      // Past this page: the next page shown, or ask for it to be shown.
      const target = page + delta;
      if (target < 0 || target >= this.options.pages) return;
      if (this.pages.has(target)) {
        page = target;
        block = -1;
        continue;
      }
      this.pendingFocus = { page: target, at: delta > 0 ? 'first' : 'last' };
      this.options.goToPage(target);
      return;
    }
  }

  /** To the next or previous word of the bubble the keyboard is on, with its popup. */
  async moveWord(delta: 1 | -1): Promise<void> {
    if (!this.cursor) this.moveBubble(1);
    const c = this.cursor;
    if (!c) return;
    const p = this.pages.get(c.page);
    if (!p) return;
    if (!p.blocks.has(c.block) && p.analysed) await p.analysed;
    const entry = p.blocks.get(c.block);
    if (!entry) return;
    const words = entry.tokens.map((tk, i) => (tk.isWord && tk.itemKey ? i : -1)).filter((i) => i >= 0);
    if (!words.length) return;
    const at = c.word === undefined ? (delta > 0 ? -1 : words.length) : words.indexOf(c.word);
    const next = words[Math.min(words.length - 1, Math.max(0, at + delta))]!;
    c.word = next;
    const el = entry.el.querySelector<HTMLElement>(`span.w[data-t="${next}"]`);
    if (el) this.open({ el, page: c.page, block: c.block, token: next }, false);
  }

  // ---------------------------------------------------------------- cards

  /**
   * MINE-17: saves a card for the open word: the bubble's text as the sentence, the panel around the
   * bubble (outlined) as the picture, the bubble's address to come back to.
   */
  async mine(single = false): Promise<void> {
    const a = this.active;
    const entry = a && this.entryOf(a);
    const p = a && this.pages.get(a.page);
    const block = p?.text?.blocks[a?.block ?? -1];
    if (!a || !entry || !p?.text || !block || this.mining) return;
    const target = mineTarget(entry.tokens, a.token, single);
    if (!target) return;
    const sentence = entry.joined.text;
    const token = entry.tokens[a.token]!;
    const marks = (target.marks.length ? target.marks : [[token.start, token.end] as [number, number]]).filter(([s, e]) => s >= 0 && e <= sentence.length);
    this.mining = true;
    try {
      const [x1, y1, x2, y2] = block.box;
      const frame = p.img ? await bubblePicture(p.img, p.text, { x1, y1, x2, y2 }).catch(() => undefined) : undefined;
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
        scene: { sentence, marks, source: { site: 'manga', id: this.options.volumeId, title: this.options.title, url: this.options.placeUrl(a.page, a.block), startMs: 0, endMs: 0 } },
        ...(frame && { frame }),
      };
      await mineCard(card, this.options.onToast, (key, state) => this.setStates({ [key]: state }));
    } finally {
      this.mining = false;
    }
  }

  // ---------------------------------------------------------------- marking pages as read

  /** The words of these pages not looked up, as met (each word once); returns how many. */
  async markRead(pages: readonly number[]): Promise<number> {
    const entries: BlockState[] = [];
    for (const page of pages) {
      const p = this.pages.get(page);
      if (!p?.text?.blocks.length) continue;
      if (p.analysed && !(await p.analysed)) throw new Error(t('manga.analyzeFailed'));
      entries.push(...p.blocks.values());
    }
    const keys = exposureKeys(entries, (key) => this.states.get(key), this.lookedUp);
    if (keys.length) this.setStates(await send({ type: 'exposures', lang: this.options.lang, keys }));
    return keys.length;
  }
}

/** Saves a card and tells the learner, with Undo. Shared by the page and the word list. */
export async function mineCard(card: MineRequest, onToast: (toast: MangaToast) => void, onState?: (key: string, state: KnowledgeState) => void): Promise<void> {
  try {
    const result = await send({ type: 'mine', card });
    const name = card.headword;
    if (result.outcome === 'duplicate') return onToast({ text: t('manga.card.duplicate', { name }) });
    if (result.card.itemKey && result.state) onState?.(result.card.itemKey, result.state);
    const undo: MineUndo | undefined = result.undo;
    onToast({
      text: result.outcome === 'sceneAdded' ? t('manga.card.sceneAdded', { name, n: result.card.scenes.length }) : t('manga.card.saved', { name }),
      detail: card.frame ? card.gloss : [card.gloss, t('manga.card.noPicture')].filter(Boolean).join(' · '),
      undo: undo
        ? () =>
            void send({ type: 'unmine', undo }).then(
              ({ state }) => {
                if (result.card.itemKey && state) onState?.(result.card.itemKey, state);
                onToast({ text: t('manga.card.removed') });
              },
              () => {},
            )
        : undefined,
    });
  } catch (error) {
    onToast({ text: t('manga.card.failed'), detail: error instanceof Error ? error.message : String(error) });
  }
}
