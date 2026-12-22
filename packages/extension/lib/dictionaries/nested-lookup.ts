/**
 * W45 (DICT-17): nested lookup. Words of the learned language inside a definition or an example of the word
 * panel (a Japanese word in a cross-reference, a German word in a German definition, every word of an example
 * sentence) become small buttons; resting the pointer on one (or clicking it, or Enter on it) opens a small
 * lookup next to it: the word, its reading and its meaning. One level deep: the small lookup has no buttons
 * of its own. Esc closes it and puts the focus back where it was; so does its close button.
 *
 * Framework-free, for the word panel in a content script's shadow root and on the dictionary page. The word
 * is looked up in the background as a web page's word is (`dict:lookupAt`): the text around it and its place.
 */
import type { Token } from '@mitaii/engine/view';
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { callModule } from '../modules/types.ts';

/** How long the pointer rests on a word before its lookup opens, and how long it may be away before it closes. */
const OPEN_DELAY_MS = 300;
const CLOSE_DELAY_MS = 350;

/** What to mark inside a container: every word (text in the learned language) or only words in its script. */
export type NestedMode = 'all' | 'script';

/** Marks a container's text for nested lookup when the panel is drawn (`markNested` does the work). */
export function nestedText(text: string, mode: NestedMode, className = 'nested-text', lang?: string): HTMLElement {
  const el = h('span', className, text);
  el.dataset.nested = mode;
  // W75 (LANG-13): a meaning in another language the learner also learns is looked up in that one.
  if (lang) el.dataset.nestedLang = lang;
  return el;
}

const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const LETTER = /\p{L}/u;

/** Whether a word of `mode` text is worth a lookup in `lang`. */
export function lookupWorthy(word: string, lang: string, mode: NestedMode): boolean {
  if (mode === 'all') return LETTER.test(word);
  if (lang === 'ja') return HAN.test(word) || KANA.test(word);
  if (lang === 'zh' || lang === 'yue') return HAN.test(word);
  return false;
}

/** The words of a text as [start, end) UTF-16 ranges. */
export function wordsOf(text: string, lang: string): [number, number][] {
  const out: [number, number][] = [];
  try {
    const segmenter = new Intl.Segmenter(lang, { granularity: 'word' });
    for (const s of segmenter.segment(text)) if (s.isWordLike) out.push([s.index, s.index + s.segment.length]);
  } catch {
    const re = /[\p{L}\p{M}\p{N}]+/gu;
    for (let m = re.exec(text); m; m = re.exec(text)) out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

/** Turns the words of every `[data-nested]` element under `root` into lookup buttons. */
export function markNested(root: ParentNode, learned: string): void {
  root.querySelectorAll<HTMLElement>('[data-nested]').forEach((container, index) => {
    if (container.dataset.nestedDone) return;
    container.dataset.nestedDone = '1';
    const mode = container.dataset.nested === 'all' ? 'all' : 'script';
    const lang = container.dataset.nestedLang ?? learned;
    const text = container.textContent ?? '';
    const words = wordsOf(text, lang).filter(([a, b]) => lookupWorthy(text.slice(a, b), lang, mode));
    if (!words.length) return;
    container.dataset.nestedIndex = String(index);
    container.setAttribute('lang', lang);
    const parts: (Node | string)[] = [];
    let at = 0;
    for (const [start, end] of words) {
      if (start > at) parts.push(text.slice(at, start));
      const word = text.slice(start, end);
      const button = h('button', 'nested-word', word);
      button.type = 'button';
      button.dataset.offset = String(start);
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-label', t('dictPanel.nestedLabel', { word }));
      parts.push(button);
      at = end;
    }
    if (at < text.length) parts.push(text.slice(at));
    container.replaceChildren(...parts);
  });
}

interface Open {
  /** Which word: its container's index and its offset, so a redraw of the panel finds it again. */
  key: string;
  word: string;
  /** Opened by a click or a key: it stays until closed. */
  sticky: boolean;
  /** Where the focus goes back to when it closes (opened from the keyboard). */
  returnFocus: boolean;
}

export interface NestedOptions {
  /** The learned language. */
  lang: () => string;
  /** Hovering opens nothing; a click does (the learner's "click only" setting). */
  clickOnly?: () => boolean;
}

/** The small lookup over a panel's words. Listens on `root` (the panel); the lookup itself is drawn next to it. */
export class NestedLookup {
  readonly el = h('div', 'nested-popup');
  private open: Open | null = null;
  private openTimer = 0;
  private closeTimer = 0;
  private seq = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly options: NestedOptions,
  ) {
    this.el.setAttribute('role', 'dialog');
    this.el.tabIndex = -1;
    root.addEventListener('mouseover', this.onOver);
    root.addEventListener('mouseout', this.onOut);
    root.addEventListener('click', this.onClick);
    root.addEventListener('keydown', this.onKey);
    this.el.addEventListener('keydown', this.onKey);
    this.el.addEventListener('mouseenter', () => clearTimeout(this.closeTimer));
    this.el.addEventListener('mouseleave', () => this.scheduleClose());
    // Clicks in the small lookup are its own (the overlay must not take them for the video's).
    this.el.addEventListener('click', (event) => event.stopPropagation());
    this.el.addEventListener('pointerdown', (event) => event.stopPropagation());
  }

  get isOpen(): boolean {
    return this.open !== null;
  }

  /** Closes the small lookup; true when one was open. The focus goes back to its word when it came from the keyboard. */
  close(): boolean {
    clearTimeout(this.openTimer);
    clearTimeout(this.closeTimer);
    const open = this.open;
    if (!open) return false;
    this.open = null;
    this.seq++;
    const hadFocus = this.el.contains((this.el.getRootNode() as Document | ShadowRoot).activeElement ?? null);
    this.el.remove();
    if (open.returnFocus || hadFocus) this.wordEl(open.key)?.focus({ preventScroll: true });
    return true;
  }

  destroy(): void {
    this.close();
    this.root.removeEventListener('mouseover', this.onOver);
    this.root.removeEventListener('mouseout', this.onOut);
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('keydown', this.onKey);
  }

  private wordEl(key: string): HTMLElement | null {
    const [index, offset] = key.split(':');
    return this.root.querySelector<HTMLElement>(`[data-nested-index="${index}"] .nested-word[data-offset="${offset}"]`);
  }

  private keyOf(word: HTMLElement): string | undefined {
    const index = word.closest<HTMLElement>('[data-nested-index]')?.dataset.nestedIndex;
    return index === undefined ? undefined : `${index}:${word.dataset.offset}`;
  }

  private wordAt(target: EventTarget | null): HTMLElement | null {
    return (target as Element | null)?.closest?.<HTMLElement>('.nested-word') ?? null;
  }

  private onOver = (event: MouseEvent): void => {
    const word = this.wordAt(event.target);
    if (!word) return;
    clearTimeout(this.closeTimer);
    if (this.options.clickOnly?.()) return;
    const key = this.keyOf(word);
    if (!key || this.open?.key === key) return;
    if (this.open?.sticky) return;
    clearTimeout(this.openTimer);
    this.openTimer = window.setTimeout(() => void this.show(word, { sticky: false, returnFocus: false }), this.open ? 0 : OPEN_DELAY_MS);
  };

  private onOut = (event: MouseEvent): void => {
    if (!this.wordAt(event.target)) return;
    clearTimeout(this.openTimer);
    if (this.open && !this.open.sticky) this.scheduleClose();
  };

  private scheduleClose(): void {
    if (this.open?.sticky) return;
    clearTimeout(this.closeTimer);
    this.closeTimer = window.setTimeout(() => {
      if (!this.open?.sticky) this.close();
    }, CLOSE_DELAY_MS);
  }

  private onClick = (event: MouseEvent): void => {
    const word = this.wordAt(event.target);
    if (!word) return;
    event.preventDefault();
    clearTimeout(this.openTimer);
    // A click from Enter or Space has no pointer position: the focus moves into the lookup and comes back.
    const keyboard = event.detail === 0;
    if (this.open && this.open.key === this.keyOf(word) && this.open.sticky && !keyboard) {
      this.close();
      return;
    }
    void this.show(word, { sticky: true, returnFocus: keyboard });
  };

  private onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !this.open) return;
    event.preventDefault();
    event.stopPropagation();
    this.close();
  };

  private async show(word: HTMLElement, how: Pick<Open, 'sticky' | 'returnFocus'>): Promise<void> {
    const key = this.keyOf(word);
    const container = word.closest<HTMLElement>('[data-nested-index]');
    if (!key || !container) return;
    const text = container.textContent ?? '';
    const offset = Number(word.dataset.offset);
    const lang = container.dataset.nestedLang ?? this.options.lang();
    const seq = ++this.seq;
    this.open = { key, word: word.textContent ?? '', ...how };
    this.draw(word, { loading: true });
    if (how.returnFocus) this.el.focus({ preventScroll: true });
    let token: Token | undefined;
    try {
      token = (await callModule<{ token: Token } | null>({ type: 'dict:lookupAt', lang, text, offset }))?.token;
    } catch {
      token = undefined;
    }
    if (seq !== this.seq || !this.open) return;
    const current = this.wordEl(key) ?? word;
    this.draw(current, { token });
    if (how.returnFocus) this.el.focus({ preventScroll: true });
  }

  private draw(word: HTMLElement, state: { loading?: boolean; token?: Token }): void {
    const open = this.open!;
    const lang = word.closest<HTMLElement>('[data-nested-lang]')?.dataset.nestedLang ?? this.options.lang();
    const token = state.token;
    const headword = token?.lemma ?? token?.text ?? open.word;
    const close = h('button', 'nested-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', t('dictPanel.nestedClose'));
    close.addEventListener('click', () => {
      // Back to the word, wherever the lookup was opened from.
      if (this.open) this.open.returnFocus = true;
      this.close();
    });
    const head = h('div', 'nested-head', h('b', undefined, headword), token?.reading && token.reading !== headword ? h('span', 'reading', token.reading) : null, close);
    head.querySelector('b')?.setAttribute('lang', lang);
    head.querySelector('.reading')?.setAttribute('lang', lang);
    const body = state.loading ? t('dictPanel.nestedLoading') : token?.gloss || (token?.entryIds?.length ? '' : t('dictPanel.nestedNone'));
    this.el.replaceChildren(head, h('div', 'nested-gloss', body), h('small', 'nested-hint', t('dictPanel.nestedHint')));
    this.el.setAttribute('aria-label', t('dictPanel.nestedLabel', { word: headword }));
    // The panel's theme (light or dark) when it carries one itself.
    if (this.root.dataset.theme) this.el.dataset.theme = this.root.dataset.theme;
    else delete this.el.dataset.theme;
    // Next to the panel, in the same root: inside it the panel's scrolling would cut it off.
    const parent = (this.root.parentElement ?? this.root) as HTMLElement;
    if (this.el.parentElement !== parent) parent.append(this.el);
    this.place(word, parent);
  }

  private place(word: HTMLElement, parent: HTMLElement): void {
    const box = parent.getBoundingClientRect();
    const at = word.getBoundingClientRect();
    const style = this.el.style;
    style.left = '0px';
    style.top = '0px';
    const width = this.el.offsetWidth;
    const height = this.el.offsetHeight;
    // The panel's parent may be positioned at the page's corner (absolute) or be the page itself (static).
    const origin = getComputedStyle(parent).position === 'static' ? { left: -window.scrollX, top: -window.scrollY } : { left: box.left - parent.scrollLeft, top: box.top - parent.scrollTop };
    const room = { right: Math.min(window.innerWidth, box.right > box.left ? box.right : window.innerWidth), bottom: window.innerHeight };
    let left = Math.min(at.left, room.right - width - 4);
    left = Math.max(4, left);
    let top = at.bottom + 4;
    if (top + height > room.bottom - 4 && at.top - height - 4 > 4) top = at.top - height - 4;
    style.left = `${Math.round(left - origin.left)}px`;
    style.top = `${Math.round(top - origin.top)}px`;
  }
}
