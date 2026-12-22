/**
 * Lookup on ordinary web pages (DICT-14): point at a word while holding a key (Shift by default),
 * or just point on sites set to always-on, and the same word popup as over videos appears.
 * Clicking the popup opens the full panel; K, I and U mark the word as over a video; Z undoes an
 * automatic change the panel offers to take back (KNOW-14); Esc closes. The popup follows the
 * "Panel theme" setting (UX-02).
 *
 * With a finger (W70, UX-06), a long press on a word opens the full panel, and a tap is a glance where the
 * page is written in the learned language (or the site is always on); taps on links and buttons stay the page's.
 *
 * The page's own text is never changed: the word is marked with the CSS Custom Highlight API where the
 * browser has it, and the popup lives in a shadow root of its own.
 */
import { GLANCE_MS, type KnowledgeState } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { keyHint } from '../shortcuts.ts';
import { callModule } from '../modules/types.ts';
import { send } from '../protocol.ts';
import { loadWatching, normalizeWatching, type WatchSettings } from '../watching.ts';
import { WORD_POPUP_CSS, WordPopup } from '../word-popup.ts';
import type { PageLookup as Found } from './handler.ts';
import { caretAt, isEditable, textAround, type TextWindow } from './page-text.ts';
import type { LookupModifier } from './settings.ts';
import { recordLookup } from './history-client.ts';
import { sentenceAround } from './history-text.ts';
import { byFinger, TouchGestures, type TouchAt } from '../touch.ts';
import { pageUsesTap, wordActions } from '../touch-actions.ts';

/** The popup's key hints on web pages, in the interface language. */
export const LOOKUP_KEYS = {
  get quick() {
    return [t('overlay.hint.more'), keyHint('K', t('overlay.hint.known')), keyHint('I', t('overlay.hint.ignore'))].join(t('common.separator'));
  },
  get pinned() {
    return [keyHint('K', t('overlay.hint.known')), keyHint('I', t('overlay.hint.ignore')), keyHint('U', t('overlay.hint.unknown')), keyHint('Escape', t('overlay.hint.close'))].join(t('common.separator'));
  },
  /** Undoes the automatic change the pinned panel offers to take back. */
  undo: 'Z',
};

const HIGHLIGHT = 'mitaii-lookup';
/** Pointer still for this long before the text under it is looked up. */
const SETTLE_MS = 40;
/** A quick popup stays this long after the pointer leaves the word, so it can be reached. */
const LINGER_MS = 300;

export interface PageLookupOptions {
  lang: string;
  modifier: LookupModifier;
  /** Point without holding a key. */
  alwaysOn: boolean;
  /** The background lookup; injectable for tests. */
  lookupAt?: (lang: string, text: string, offset: number) => Promise<Found | null>;
}

interface Current {
  window: TextWindow;
  found: Found;
  range: Range;
  pinned: boolean;
  state: KnowledgeState;
  glanced: boolean;
}

type HighlightRegistry = { set(name: string, h: unknown): void; delete(name: string): void };
const highlights = (): HighlightRegistry | undefined => (globalThis.CSS as unknown as { highlights?: HighlightRegistry } | undefined)?.highlights;
const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;

export class PageLookup {
  private readonly host = h('div');
  private readonly popup: WordPopup;
  private current: Current | null = null;
  private pointer: { x: number; y: number; target: EventTarget | null } | null = null;
  private settleTimer = 0;
  private lingerTimer = 0;
  private glanceTimer = 0;
  private request = 0;
  /** W70 (UX-06): fingers, and whether the open word was opened with one. */
  private readonly fingers: TouchGestures;
  private byTouch = false;
  private readonly lookup: NonNullable<PageLookupOptions['lookupAt']>;

  constructor(private readonly options: PageLookupOptions) {
    this.lookup = options.lookupAt ?? ((lang, text, offset) => callModule<Found | null>({ type: 'dict:lookupAt', lang, text, offset }));
    this.host.dataset.mitaii = 'lookup';
    this.host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
    const root = this.host.attachShadow({ mode: 'open' });
    this.popup = new WordPopup(options.lang, this.host, {
      interactive: true,
      onRequestPin: () => this.pin(),
      avoidFace: false,
      onStateChange: (key, state) => {
        if (this.current?.found.token.itemKey === key) this.current.state = state;
      },
    });
    root.append(h('style', undefined, `:host{all:initial;font-family:system-ui,-apple-system,'Segoe UI','Noto Sans','Noto Sans CJK JP',sans-serif}${WORD_POPUP_CSS}`), this.popup.el);
    this.host.dataset.theme = 'dark';
    void loadWatching().then((w) => this.applyTheme(w), () => {});
    browser.storage.onChanged.addListener(this.onStorage);
    this.popup.el.lang = options.lang;
    document.documentElement.append(this.host);
    if (highlights() && !document.getElementById('mitaii-lookup-style')) {
      const style = h('style', undefined, `::highlight(${HIGHLIGHT}){background-color:rgba(108,182,255,0.35);color:inherit}`);
      style.id = 'mitaii-lookup-style';
      (document.head ?? document.documentElement).append(style);
    }
    document.addEventListener('mousemove', this.onMove, { capture: true, passive: true });
    document.addEventListener('keydown', this.onKey, true);
    document.addEventListener('mousedown', this.onDown, true);
    this.fingers = new TouchGestures(document, {
      wants: (at) => !this.ours(at.target) && !pageUsesTap(at.target) && Boolean(caretAt(document, at.x, at.y)),
      tap: (at) => void this.touchWord(at, false),
      hold: (at) => void this.touchWord(at, true),
      keepMenu: true, // the page's text stays the reader's to select and copy
    });
    document.addEventListener('pointerdown', this.onFingerDown, true);
    window.addEventListener('scroll', this.onScroll, { capture: true, passive: true });
  }

  destroy(): void {
    clearTimeout(this.settleTimer);
    clearTimeout(this.lingerTimer);
    clearTimeout(this.glanceTimer);
    document.removeEventListener('mousemove', this.onMove, true);
    document.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('mousedown', this.onDown, true);
    this.fingers.destroy();
    document.removeEventListener('pointerdown', this.onFingerDown, true);
    window.removeEventListener('scroll', this.onScroll, true);
    browser.storage.onChanged.removeListener(this.onStorage);
    this.close();
    this.popup.destroy();
    this.host.remove();
    document.getElementById('mitaii-lookup-style')?.remove();
  }

  get isOpen(): boolean {
    return this.current !== null;
  }

  private applyTheme(w: WatchSettings): void {
    this.host.dataset.theme = w.theme;
  }

  private onStorage = (changes: Record<string, { newValue?: unknown }>, area: string): void => {
    if (area === 'local' && changes.watching) this.applyTheme(normalizeWatching(changes.watching.newValue as Partial<WatchSettings> | undefined));
  };

  private held(event: MouseEvent | KeyboardEvent): boolean {
    if (this.options.alwaysOn) return true;
    return event.getModifierState(this.options.modifier);
  }

  private overPopup(event: Event): boolean {
    return event.composedPath().includes(this.host);
  }

  private onMove = (event: MouseEvent): void => {
    if (byFinger(event)) return; // W70
    this.pointer = { x: event.clientX, y: event.clientY, target: event.target };
    if (this.overPopup(event)) {
      clearTimeout(this.lingerTimer);
      return;
    }
    if (this.current?.pinned) return;
    clearTimeout(this.settleTimer);
    if (!this.held(event)) {
      if (this.current) this.linger();
      return;
    }
    this.settleTimer = window.setTimeout(() => void this.probe(), SETTLE_MS);
  };

  private onKey = (event: KeyboardEvent): void => {
    // Pressing the key while already pointing at a word looks it up at once.
    if (event.key === this.options.modifier && !this.current?.pinned) {
      if (this.pointer) void this.probe();
      return;
    }
    // Typing in the popup's note box comes from inside its shadow root: the first target in the path is the real one.
    if (!this.current || isEditable(event.composedPath()[0] ?? event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    const mark = key === 'k' ? 'known' : key === 'i' ? 'ignored' : key === 'u' ? 'new' : undefined;
    if (key === 'escape' && this.popup.closeNested()) { /* W45 (DICT-17): the word looked up inside the panel closes first */ }
    else if (key === 'escape') this.close();
    else if (mark) void this.mark(mark);
    else if (key === LOOKUP_KEYS.undo.toLowerCase() && this.popup.canUndo) void this.popup.undo();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  private onDown = (event: MouseEvent): void => {
    if (this.current?.pinned && !this.overPopup(event) && !byFinger(event)) this.close();
  };

  // ---------------------------------------------------------------- W70: fingers (UX-06)

  private ours(target: EventTarget | null): boolean {
    const root = target instanceof Node ? target.getRootNode() : null;
    const el = root instanceof ShadowRoot ? root.host : target;
    return el instanceof Element && Boolean(el.closest('[data-mitaii]'));
  }

  /** A tap that is not on a word puts the open one away. */
  private onFingerDown = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' || !this.current || this.overPopup(event)) return;
    if (pageUsesTap(event.target) || !caretAt(document, event.clientX, event.clientY)) this.close();
  };

  /** Whether the text says it is in another language: a tap there is not about our words. */
  private otherLanguage(target: EventTarget | null): boolean {
    const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
    const said = (el?.closest('[lang]')?.getAttribute('lang') ?? '').toLowerCase().split('-')[0]!;
    const plain = (code: string) => (code === 'nb' || code === 'nn' ? 'no' : code);
    return said !== '' && plain(said) !== plain(this.options.lang.split('-')[0]!);
  }

  private async touchWord(at: TouchAt, hold: boolean): Promise<void> {
    const open = this.current;
    if (!hold && !this.options.alwaysOn && this.otherLanguage(at.target)) return open ? this.close() : undefined;
    const caret = caretAt(document, at.x, at.y);
    const win = caret && textAround(caret);
    const id = ++this.request;
    const found = win ? await this.lookup(this.options.lang, win.text, win.offset).catch(() => null) : null;
    if (id !== this.request) return;
    const same = open && win && found && open.window.caret.node === win.caret.node && open.found.token.start - open.window.offset + open.window.caret.offset === found.token.start - win.offset + win.caret.offset;
    if (open) this.close();
    // On the same word again: put away.
    if (!found || !win || (same && !hold)) return;
    this.show(win, found, true);
    if (hold) this.pin();
  }

  private onScroll = (): void => {
    if (!this.current) return;
    if (!this.current.pinned) this.close();
    else this.render();
  };

  private linger(): void {
    clearTimeout(this.lingerTimer);
    this.lingerTimer = window.setTimeout(() => {
      if (!this.current?.pinned) this.close();
    }, LINGER_MS);
  }

  /** Looks up the word under the pointer. */
  async probe(): Promise<void> {
    const p = this.pointer;
    if (!p || isEditable(p.target)) return;
    if (p.target instanceof Element && p.target.closest('[data-mitaii]')) return;
    const caret = caretAt(document, p.x, p.y);
    if (!caret) {
      if (this.current) this.linger();
      return;
    }
    // Still on the word already shown.
    const c = this.current;
    if (c && c.window.caret.node === caret.node) {
      const at = c.window.offset + (caret.offset - c.window.caret.offset);
      if (c.found.ranges.some(([s, e]) => at >= s && at < e)) {
        clearTimeout(this.lingerTimer);
        return;
      }
    }
    const win = textAround(caret);
    const id = ++this.request;
    const found = await this.lookup(this.options.lang, win.text, win.offset).catch(() => null);
    if (id !== this.request || this.current?.pinned) return;
    if (!found) {
      if (this.current) this.linger();
      return;
    }
    this.show(win, found, false);
  }

  private show(win: TextWindow, found: Found, byTouch: boolean): void {
    const range = win.range(found.token.start, found.token.end);
    if (!range) return;
    this.byTouch = byTouch; // W70
    clearTimeout(this.lingerTimer);
    this.current = { window: win, found, range, pinned: false, state: found.state, glanced: false };
    this.highlight();
    this.render();
    clearTimeout(this.glanceTimer);
    const token = found.token;
    this.glanceTimer = window.setTimeout(() => {
      if (this.current?.found.token !== token || this.current.glanced) return;
      this.current.glanced = true;
      this.record({ type: 'glance', at: Date.now() });
    }, GLANCE_MS);
  }

  private pin(): void {
    const c = this.current;
    if (!c || c.pinned) return;
    c.pinned = true;
    c.glanced = true;
    this.record({ type: 'lookup', at: Date.now() });
    const token = c.found.token;
    recordLookup({ lang: this.options.lang, word: token.lemma || token.text, text: token.text, reading: token.reading, key: token.itemKey, sentence: sentenceAround(c.window.text, c.window.offset), title: document.title, url: location.href.split('#')[0]! }); // W45 (DICT-16)
    this.render();
  }

  close(): void {
    clearTimeout(this.glanceTimer);
    clearTimeout(this.lingerTimer);
    this.current = null;
    this.request++;
    this.popup.hide();
    highlights()?.delete(HIGHLIGHT);
  }

  private render(): void {
    const c = this.current;
    if (!c) return;
    this.popup.show({ token: c.found.token, pinned: c.pinned, state: c.state, keys: c.pinned ? () => LOOKUP_KEYS.pinned : () => LOOKUP_KEYS.quick, undoKey: LOOKUP_KEYS.undo, ...(this.byTouch && { touch: { actions: () => this.touchActions(c) } }) }, c.range);
  }

  private touchActions(c: Current) {
    return wordActions({ state: c.state, ...(c.found.token.itemKey && { mark: (to) => void this.mark(to) }), close: () => this.close() });
  }

  private highlight(): void {
    const c = this.current;
    const registry = highlights();
    if (!c || !registry || !HighlightCtor) return;
    const ranges = c.found.ranges.map(([s, e]) => c.window.range(s, e)).filter((r): r is Range => Boolean(r));
    registry.set(HIGHLIGHT, new HighlightCtor(...ranges));
  }

  private record(event: { type: 'glance' | 'lookup'; at: number }): void {
    const key = this.current?.found.token.itemKey;
    if (key) void send({ type: 'event', lang: this.options.lang, key, event }).catch(() => {});
  }

  private async mark(state: 'known' | 'ignored' | 'new'): Promise<void> {
    const c = this.current;
    const key = c?.found.token.itemKey;
    if (!c || !key) return;
    try {
      const record = await send({ type: 'event', lang: this.options.lang, key, event: { type: 'mark', at: Date.now(), state } });
      if (this.current === c) {
        c.state = record.state;
        this.render();
      }
    } catch {
      // The popup keeps the old state; nothing else to undo.
    }
  }
}
