/**
 * W63 (SUB-82): the difficulty map on the site's own progress bar, so the learner sees where the hard
 * stretches are exactly where they already look to move through the video. A thin strip along the top edge
 * of the bar, drawn with the same colours as the map above the line (difficulty.ts). It takes no clicks:
 * the bar stays the site's. It comes and goes with the bar, since it lives inside it.
 *
 * Only bars known by name, where the bar's width is the whole video: YouTube, Video.js and Plyr.
 */
import { h } from '../dom.ts';
import { hardness, type LineScore } from './difficulty.ts';

/** The bars known, as the element whose left and right edges are the video's start and end. */
const BARS = ['.ytp-progress-bar', '.vjs-progress-holder', '.plyr__progress'];
/** How far up from the video its player is looked for. */
const LEVELS = 6;

export function findBar(video: HTMLElement): HTMLElement | undefined {
  let el = video.parentElement;
  for (let i = 0; el && el !== document.body && i < LEVELS; i++, el = el.parentElement) {
    // A box around several videos is the page, not one player.
    if (el.querySelectorAll('video').length > 1) return undefined;
    const bar = el.querySelector<HTMLElement>(BARS.join(','));
    if (bar) return bar;
  }
  return undefined;
}

/**
 * Whether the strip says anything: to a beginner nearly every line is hard, and a bar coloured wherever
 * someone talks only gets in the way. At least a sixth of the lines have to be clearly easier than the
 * hardest one. The lines are compared, not the parts of the strip: silence is no easy stretch.
 */
export function telling(scores: readonly LineScore[]): boolean {
  const lines = scores.filter((s) => s.words).map(hardness);
  const hardest = Math.max(0, ...lines);
  return hardest > 0 && lines.filter((d) => d <= hardest * 0.6).length >= lines.length / 6;
}

export class SiteBar {
  private readonly el = h('div');
  private bar: HTMLElement | undefined;

  constructor(private readonly video: HTMLElement) {
    this.el.dataset.mitaii = 'difficulty';
    this.el.setAttribute('aria-hidden', 'true');
    // In the page, outside the overlay's shadow root: everything it needs is said here.
    this.el.style.cssText = 'all:initial;position:absolute;left:0;right:0;bottom:100%;height:3px;margin-bottom:1px;border-radius:2px;pointer-events:none;z-index:40;';
  }

  /** Draws the strip (a CSS gradient, or `none`), finding the bar again when the site replaced it. */
  draw(image: string): void {
    if (image === 'none') return this.clear();
    if (!this.bar?.isConnected) this.bar = findBar(this.video);
    if (!this.bar) return;
    if (this.el.parentElement !== this.bar) {
      if (getComputedStyle(this.bar).position === 'static') return; // would be placed by something else
      this.bar.append(this.el);
    }
    if (this.el.style.backgroundImage !== image) this.el.style.backgroundImage = image;
  }

  clear(): void {
    this.el.remove();
  }
}
