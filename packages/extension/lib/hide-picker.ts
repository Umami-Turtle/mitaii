/**
 * SUB-63: hiding a site's own subtitle element. The learner points at the site's captions
 * once ("hide this"); we remember a CSS selector for it per site and hide whatever matches
 * while our line is showing. Sites that draw captions as text tracks or through a known
 * player are handled without this; it is for captions a site draws in its own markup.
 */

/** Classes that look generated (hashes, CSS-in-JS) change between deployments; skip them. */
const UNSTABLE_CLASS = /(^|[-_])[a-z0-9]*\d[a-z0-9]{4,}$|^css-|^sc-|^jsx-|^_[a-zA-Z0-9]{5,}$/;

function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
}

/** One step of a selector: tag, a stable id, or the tag with its stable classes. */
function step(el: Element): string {
  if (el.id && !/\d{3,}/.test(el.id)) return `#${cssEscape(el.id)}`;
  const classes = [...el.classList].filter((c) => !UNSTABLE_CLASS.test(c)).slice(0, 3);
  return el.localName + classes.map((c) => `.${cssEscape(c)}`).join('');
}

/**
 * A selector that finds this element (and the few like it), as short as it can be while
 * not matching half the page: up to four ancestors are added until it is specific enough.
 */
export function selectorFor(el: Element, root: ParentNode = document): string {
  let selector = step(el);
  let node: Element | null = el.parentElement;
  for (let depth = 0; depth < 4 && node && node !== document.body && node !== document.documentElement; depth++) {
    const matches = root.querySelectorAll(selector);
    if (selector.startsWith('#') || (matches.length <= 3 && [...matches].includes(el))) break;
    selector = `${step(node)} > ${selector}`;
    if (selector.startsWith('#')) break;
    node = node.parentElement;
  }
  return selector;
}

/** Whether a stored selector is safe to use (it parses and does not match the whole page). */
export function usableSelector(selector: string | undefined, root: ParentNode = document): selector is string {
  if (!selector) return false;
  try {
    const hits = root.querySelectorAll(selector);
    return ![...hits].some((el) => el === document.body || el === document.documentElement || el.querySelector('video'));
  } catch {
    return false;
  }
}

/** Keeps the site's caption element hidden while switched on. */
export class CaptionHider {
  private readonly style = document.createElement('style');
  private selector: string | undefined;
  /** W71 (SUB-65): where the site profiles say the site and the known players draw them; used until the learner picks. */
  private known: readonly string[] = [];
  private on = false;

  constructor() {
    this.style.dataset.mitaii = 'hide-captions';
  }

  setSelector(selector: string | undefined): void {
    this.selector = usableSelector(selector) ? selector : undefined;
    this.apply();
  }

  setKnown(selectors: readonly string[]): void {
    this.known = selectors;
    this.apply();
  }

  setOn(on: boolean): void {
    this.on = on;
    this.apply();
  }

  destroy(): void {
    this.style.remove();
  }

  private apply(): void {
    // Looked at each time: what a name means on this page can change.
    const known = this.on ? this.known.filter((s) => s !== this.selector && usableSelector(s)) : [];
    if (!this.on || (!this.selector && !known.length)) {
      this.style.remove();
      return;
    }
    // A player's captions can be drawn with parts that say they are visible: see-through hides those too.
    this.style.textContent = [this.selector && `${this.selector} { visibility: hidden !important; }`, ...known.map((s) => `${s} { visibility: hidden !important; opacity: 0 !important; }`)].filter(Boolean).join('\n');
    if (!this.style.isConnected) (document.head ?? document.documentElement).append(this.style);
  }
}

/**
 * Let the learner point at the site's captions: an outline follows the pointer, a click
 * picks, Escape cancels. Resolves with a selector for the element, or undefined.
 */
export function pickElement(hint: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.dataset.mitaii = 'picker';
    box.style.cssText = `position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #ffb454;background:rgba(255,180,84,.18);border-radius:4px;transition:${matchMedia('(prefers-reduced-motion: reduce)').matches ? 'none' : 'all 60ms'};display:none;`;
    const label = document.createElement('div');
    label.dataset.mitaii = 'picker';
    label.textContent = hint;
    label.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:8px 14px;border-radius:8px;background:rgba(18,20,24,.96);color:#eef1f5;font:14px system-ui,sans-serif;pointer-events:none;box-shadow:0 6px 24px rgba(0,0,0,.5);';
    document.documentElement.append(box, label);
    let current: Element | null = null;

    const target = (x: number, y: number): Element | null => {
      for (const el of document.elementsFromPoint(x, y)) {
        if (el.closest('[data-mitaii]') || el instanceof HTMLVideoElement || el === document.body || el === document.documentElement) continue;
        return el;
      }
      return null;
    };
    const move = (e: MouseEvent) => {
      current = target(e.clientX, e.clientY);
      if (!current) {
        box.style.display = 'none';
        return;
      }
      const r = current.getBoundingClientRect();
      Object.assign(box.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    };
    const finish = (selector: string | undefined) => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('click', click, true);
      window.removeEventListener('keydown', key, true);
      box.remove();
      label.remove();
      resolve(selector);
    };
    const click = (e: MouseEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      finish(current ? selectorFor(current) : undefined);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      finish(undefined);
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('click', click, true);
    window.addEventListener('keydown', key, true);
  });
}
