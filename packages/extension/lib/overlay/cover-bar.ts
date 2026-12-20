/**
 * W53 (SUB-14): the cover bar, a semi-opaque, blurred bar the learner lays over subtitles burned into
 * the picture in another language. Dragged to move, its corner dragged to resize, and with the
 * keyboard when focused (arrows move it, Shift with arrows resizes it, Delete puts it away). Where it
 * sits is remembered per site and per title (the title's place wins). It lies under mitaii's own line
 * and panels, so it never covers them.
 *
 * Geometry is in percent of the video's box, so it follows the video through resizes and fullscreen.
 */
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import type { CoverGeometry, CoverMemory, ToolboxMemory } from './toolbox.ts';

/** Where burned-in subtitles usually are: a band near the bottom. */
export const DEFAULT_COVER: CoverGeometry = { left: 10, top: 78, width: 80, height: 14 };
export const MIN_W = 5;
export const MIN_H = 3;
/** One arrow press moves or resizes the bar this far (percent of the video). */
export const KEY_STEP = 1;

const round = (n: number) => Math.round(n * 10) / 10;

/** Keeps the bar inside the video and at least a little visible. */
export function clampCover(g: CoverGeometry): CoverGeometry {
  const width = Math.min(100, Math.max(MIN_W, g.width));
  const height = Math.min(60, Math.max(MIN_H, g.height));
  return { width: round(width), height: round(height), left: round(Math.min(100 - width, Math.max(0, g.left))), top: round(Math.min(100 - height, Math.max(0, g.top))) };
}

export const siteSlot = (host: string) => `site:${host.replace(/^www\./, '').toLowerCase()}`;
export const titleSlot = (titleKey: string) => `title:${titleKey}`;

/** The bar for this title: as left on this title, else as on this site, else the default, put away. */
export function coverFor(memory: Pick<ToolboxMemory, 'cover'>, host: string, titleKey: string | undefined): CoverMemory {
  const kept = (titleKey && memory.cover[titleSlot(titleKey)]) || memory.cover[siteSlot(host)];
  return kept ? { ...clampCover(kept), on: Boolean(kept.on) } : { ...DEFAULT_COVER, on: false };
}

/** Remembers the bar for the title and as the site's default for its other titles. */
export function rememberCover(memory: Pick<ToolboxMemory, 'cover'>, host: string, titleKey: string | undefined, bar: CoverMemory): void {
  const value = { ...clampCover(bar), on: bar.on };
  memory.cover[siteSlot(host)] = value;
  if (titleKey) memory.cover[titleSlot(titleKey)] = value;
}

/** The bar moved by `dx`, `dy` percent. */
export function moveCover(g: CoverGeometry, dx: number, dy: number): CoverGeometry {
  return clampCover({ ...g, left: Math.min(100 - g.width, Math.max(0, g.left + dx)), top: Math.min(100 - g.height, Math.max(0, g.top + dy)) });
}

/** The bar's bottom-right corner moved by `dx`, `dy` percent. */
export function resizeCover(g: CoverGeometry, dx: number, dy: number): CoverGeometry {
  return clampCover({ ...g, width: Math.min(100 - g.left, g.width + dx), height: Math.min(100 - g.top, g.height + dy) });
}

/** What a key does to a focused bar: a new place, `hide`, or nothing (the key is not the bar's). */
export function coverKey(g: CoverGeometry, key: string, shift: boolean): CoverGeometry | 'hide' | undefined {
  if (key === 'Delete' || key === 'Backspace') return 'hide';
  const d: Record<string, [number, number]> = { ArrowLeft: [-KEY_STEP, 0], ArrowRight: [KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP] };
  const step = d[key];
  if (!step) return undefined;
  return shift ? resizeCover(g, step[0], step[1]) : moveCover(g, step[0], step[1]);
}

/** Keys a focused bar takes for itself. */
export const OWN_KEYS = 'ArrowLeft ArrowRight ArrowUp ArrowDown Delete Backspace';

/** Whether a key pressed in `el` is the element's own (`data-own-keys`: `true` for all keys, else a list), not the overlay's. */
export function ownsKey(el: Element | null | undefined, key: string): boolean {
  const own = el?.closest?.('[data-own-keys]')?.getAttribute('data-own-keys');
  return Boolean(own && (own === 'true' || own.split(' ').includes(key)));
}

/** The bar itself, drawn in the overlay's frame (under the line and panels). */
export class CoverBar {
  readonly el = h('div', 'cover');
  private readonly handle = h('span', 'cover-handle');
  private geometry: CoverGeometry = DEFAULT_COVER;

  constructor(
    /** The bar was moved, resized or put away by the learner: remember it. */
    private readonly onChange: (bar: CoverMemory) => void,
  ) {
    this.el.hidden = true;
    this.el.tabIndex = 0;
    // The overlay's keys leave these to a focused bar (lib/overlay.ts reads `data-own-keys`); Space still pauses.
    this.el.dataset.ownKeys = OWN_KEYS;
    this.el.setAttribute('role', 'group');
    this.handle.setAttribute('aria-hidden', 'true');
    this.el.append(this.handle);
    this.retranslate();
    this.el.addEventListener('pointerdown', (e) => this.drag(e, e.target === this.handle ? 'resize' : 'move'));
    this.el.addEventListener('keydown', (e) => {
      const next = coverKey(this.geometry, e.key, e.shiftKey);
      if (!next) return;
      e.preventDefault();
      e.stopPropagation();
      if (next === 'hide') return this.set(false);
      this.place(next);
      this.onChange({ ...this.geometry, on: true });
    });
  }

  retranslate(): void {
    this.el.setAttribute('aria-label', t('subTools.cover.label'));
    this.el.title = t('subTools.cover.hint');
  }

  get on(): boolean {
    return !this.el.hidden;
  }

  get current(): CoverGeometry {
    return { ...this.geometry };
  }

  /** Shows the bar as remembered (without saving anything). */
  show(bar: CoverMemory): void {
    this.place(bar);
    this.el.hidden = !bar.on;
  }

  /** Turns the bar on or off as the learner asked, and remembers it. */
  set(on: boolean): void {
    this.el.hidden = !on;
    this.onChange({ ...this.geometry, on });
  }

  private place(g: CoverGeometry): void {
    this.geometry = clampCover(g);
    const s = this.el.style;
    s.left = `${this.geometry.left}%`;
    s.top = `${this.geometry.top}%`;
    s.width = `${this.geometry.width}%`;
    s.height = `${this.geometry.height}%`;
  }

  private drag(event: PointerEvent, kind: 'move' | 'resize'): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const frame = this.el.parentElement?.getBoundingClientRect();
    if (!frame?.width || !frame.height) return;
    const from = { x: event.clientX, y: event.clientY, g: this.geometry };
    try {
      this.el.setPointerCapture(event.pointerId);
    } catch {
      // Still works while the pointer stays over the bar.
    }
    const move = (e: PointerEvent) => {
      const dx = ((e.clientX - from.x) / frame.width) * 100;
      const dy = ((e.clientY - from.y) / frame.height) * 100;
      this.place(kind === 'move' ? moveCover(from.g, dx, dy) : resizeCover(from.g, dx, dy));
    };
    const up = () => {
      this.el.removeEventListener('pointermove', move);
      this.el.removeEventListener('pointerup', up);
      this.el.removeEventListener('pointercancel', up);
      this.onChange({ ...this.geometry, on: true });
    };
    this.el.addEventListener('pointermove', move);
    this.el.addEventListener('pointerup', up);
    this.el.addEventListener('pointercancel', up);
  }
}
