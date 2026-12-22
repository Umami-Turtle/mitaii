/**
 * The line stays above the player's own controls while they show (W71): a translation lying on the progress bar can
 * neither be read nor clicked past. How far up from the bottom the controls reach is measured on the page:
 *
 * 1. the controls named in the site profiles (lib/adapters/profiles): the known players and sites;
 * 2. on any other player, a wide slider near the bottom, which is what a progress bar is;
 * 3. the browser's own controls (`<video controls>`) cannot be measured: their usual height, while they show.
 */
import { pageProfile } from '../adapters/profiles/use.ts';

/** How far up from the video its player is looked for. */
const LEVELS = 8;
/** Controls reaching further up than this share of the player are something else (a menu, a layer over the picture). */
const MAX_SHARE = 0.45;
/** Room between the controls and the line. */
const GAP = 6;
/** The browser's own controls stay this long after the pointer moved. */
const NATIVE_MS = 3200;
/** Their height: Firefox has one row; Chromium has the progress bar under its row of buttons. */
const NATIVE_HEIGHT = /Firefox\//.test(typeof navigator === 'undefined' ? '' : navigator.userAgent) ? 40 : 76;

const parentOf = (el: Element): Element | null => el.parentElement ?? ((el.getRootNode() as ShadowRoot).host ?? null);

function shows(el: Element): boolean {
  const box = el.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return false;
  return typeof el.checkVisibility !== 'function' || el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}

export class ControlsWatch {
  /** Every element a profile names, found around this video. */
  private found: HTMLElement[] = [];
  private lookedAt = -Infinity;

  constructor(private readonly video: HTMLVideoElement) {}

  /** Controls and progress bars around the video. Looked for again now and then: players are built late, and rebuilt. */
  private look(now: number): void {
    if (now - this.lookedAt < 2000 && this.found.every((el) => el.isConnected)) return;
    this.lookedAt = now;
    this.found = [];
    const names = pageProfile().names('controls').join(',');
    let el = parentOf(this.video);
    for (let i = 0; el && el !== document.body && el !== document.documentElement && i < LEVELS; i++, el = parentOf(el)) {
      // A box around several videos is the page, not one player.
      if (el.querySelectorAll('video').length > 1) return;
      const root: ParentNode = el.shadowRoot && !el.contains(this.video) ? el.shadowRoot : el;
      let hits: HTMLElement[] = [];
      try {
        hits = [...root.querySelectorAll<HTMLElement>(names)];
      } catch {
        // One of the names cannot be read here: go by the sliders.
      }
      if (!hits.length) hits = [...root.querySelectorAll<HTMLElement>('input[type="range"], [role="slider"]')].filter((s) => !s.closest('[data-mitaii]') && s.getBoundingClientRect().width > this.video.getBoundingClientRect().width * 0.35);
      if (!hits.length) continue;
      this.found = hits;
      return;
    }
    // A player over the whole window may keep its controls outside the video's box (Jellyfin): those with a known name.
    const box = this.video.getBoundingClientRect();
    if (box.width < innerWidth * 0.9 || box.height < innerHeight * 0.7) return;
    try {
      this.found = [...document.querySelectorAll<HTMLElement>(names)];
    } catch {
      // Nothing with these names, then.
    }
  }

  /**
   * Pixels from the bottom of `box` (where the overlay is) that the line must keep clear; 0 while no controls show.
   * `pointerAt`: when the pointer last moved over the video.
   */
  clear(box: DOMRect, now: number, pointerAt: number): number {
    if (!(box.height > 0)) return 0;
    this.look(now);
    let top = box.bottom;
    for (const el of this.found) {
      const r = el.getBoundingClientRect();
      // At the bottom of this player, and no more than a bar.
      if (r.bottom < box.bottom - box.height * MAX_SHARE || r.top > box.bottom || r.top < box.bottom - box.height * MAX_SHARE || r.right < box.left || r.left > box.right) continue;
      if (!shows(el)) continue;
      top = Math.min(top, r.top + (parseFloat(getComputedStyle(el).paddingTop) || 0));
    }
    if (this.video.controls && (this.video.paused || now - pointerAt < NATIVE_MS)) top = Math.min(top, box.bottom - NATIVE_HEIGHT);
    const clear = box.bottom - top;
    return clear > 0 ? Math.round(Math.min(clear, box.height * MAX_SHARE)) + GAP : 0;
  }
}
