/**
 * W53 (SUB-74): mitaii's own fullscreen. When a site's fullscreen button makes the bare video element
 * fullscreen, the browser draws nothing over it, so mitaii's line disappears. This fullscreens instead
 * the site's player box around the video (so the site's controls come too), or, on a page with a bare
 * video, a box made around it just for this; the overlay moves in with it (lib/stage.ts follows the
 * fullscreen element). Leaving fullscreen puts everything back as it was.
 *
 * `playerBox` is pure geometry and tested on its own; `OwnFullscreen` does the DOM work.
 */

export interface Box {
  width: number;
  height: number;
}

/** An ancestor counts as the player when it is at most this much larger than the video, each way. */
const SLACK_W = 1.15;
const SLACK_H = 1.35;
const SLACK_PX = 60;

/** Whether a box of `outer` size is the player around a video of `video` size (controls and margins, not the page). */
export function aroundVideo(outer: Box, video: Box): boolean {
  if (!(video.width > 0 && video.height > 0)) return false;
  return outer.width <= video.width * SLACK_W + SLACK_PX && outer.height <= video.height * SLACK_H + SLACK_PX && outer.width >= video.width * 0.9 && outer.height >= video.height * 0.9;
}

/**
 * Of the video's ancestors (nearest first, with their sizes), the index of the one to fullscreen: the
 * outermost one still the size of the player; -1 when even the parent is the page (wrap the video).
 */
export function playerBox(ancestors: readonly Box[], video: Box): number {
  let best = -1;
  for (let i = 0; i < ancestors.length; i++) {
    if (!aroundVideo(ancestors[i]!, video)) break;
    best = i;
  }
  return best;
}

type FullscreenDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> };
type FullscreenEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

const fullscreenElement = () => document.fullscreenElement ?? (document as FullscreenDoc).webkitFullscreenElement ?? null;

/** Ancestors of `video` up to (not including) the body. */
function ancestorsOf(video: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let el = video.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) out.push(el);
  return out;
}

const sizeOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { width: r.width, height: r.height };
};

/** The fullscreen mitaii makes and undoes. */
export class OwnFullscreen {
  private wrapper: HTMLElement | null = null;
  private target: HTMLElement | null = null;
  /** The page's own inline values of the properties set while fullscreen, to put back. */
  private saved: [HTMLElement, string, string, string][] = [];

  constructor(private readonly video: HTMLVideoElement) {
    document.addEventListener('fullscreenchange', this.changed);
    document.addEventListener('webkitfullscreenchange', this.changed);
  }

  destroy(): void {
    document.removeEventListener('fullscreenchange', this.changed);
    document.removeEventListener('webkitfullscreenchange', this.changed);
    this.restore();
  }

  /** Whether the page is in fullscreen that mitaii made. */
  get active(): boolean {
    return Boolean(this.target && fullscreenElement() === this.target);
  }

  /** The bare video is fullscreen (the site's or the browser's own button): mitaii's line cannot show. */
  get bareVideo(): boolean {
    return fullscreenElement() === this.video;
  }

  /** Switch: leave any fullscreen, or enter mitaii's. Must run from the learner's key press. */
  async toggle(): Promise<'entered' | 'left' | 'refused'> {
    const current = fullscreenElement();
    if (current) {
      try {
        await (document.exitFullscreen?.() ?? (document as FullscreenDoc).webkitExitFullscreen?.());
      } catch {
        /* already left */
      }
      // Put back at once: the change event can come a moment after the fullscreen element is gone.
      this.changed();
      // From the bare video's fullscreen the key goes straight on into mitaii's.
      if (current !== this.video) return 'left';
    }
    return this.enter();
  }

  private async enter(): Promise<'entered' | 'refused'> {
    const ancestors = ancestorsOf(this.video);
    const pick = playerBox(ancestors.map(sizeOf), sizeOf(this.video));
    let target: HTMLElement;
    if (pick >= 0) target = ancestors[pick]!;
    else {
      // A bare video: a box around it. Moving the element out and back in the same task does not pause it.
      const box = document.createElement('div');
      box.dataset.mitaii = 'fullscreen';
      box.style.cssText = 'position:relative;display:inline-block;margin:0;padding:0;border:0;background:#000;';
      this.video.before(box);
      box.append(this.video);
      this.wrapper = box;
      target = box;
    }
    this.target = target;
    try {
      const request = target.requestFullscreen?.bind(target) ?? (target as FullscreenEl).webkitRequestFullscreen?.bind(target);
      if (!request) throw new Error('no fullscreen');
      await request();
      // The picture fills the screen whatever size the page gave it.
      for (const [prop, value] of [['width', '100%'], ['height', '100%'], ['object-fit', 'contain'], ['max-width', 'none'], ['max-height', 'none']]) this.set(this.video, prop!, value!);
      this.set(target, 'background', '#000');
      if (this.wrapper) this.wrapper.style.display = 'block';
      return 'entered';
    } catch {
      this.restore();
      return 'refused';
    }
  }

  private set(el: HTMLElement, prop: string, value: string): void {
    this.saved.push([el, prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
    el.style.setProperty(prop, value, 'important');
  }

  private changed = (): void => {
    if (this.target && fullscreenElement() !== this.target) this.restore();
  };

  /** Everything back as the page had it. */
  private restore(): void {
    this.target = null;
    for (const [el, prop, value, priority] of this.saved.reverse()) {
      if (value) el.style.setProperty(prop, value, priority);
      else el.style.removeProperty(prop);
    }
    this.saved = [];
    const box = this.wrapper;
    this.wrapper = null;
    if (box?.isConnected) {
      box.before(this.video);
      box.remove();
    }
  }
}
