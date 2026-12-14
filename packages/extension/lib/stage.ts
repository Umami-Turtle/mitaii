/**
 * A box kept exactly over a video element, for sites where we cannot put the overlay
 * inside the site's own player: it follows the video through resizes, scrolling and
 * layout changes, and moves into the fullscreen element when the site goes fullscreen.
 */
export class Stage {
  readonly el = document.createElement('div');
  private frame = 0;
  private alive = true;
  private readonly resize: ResizeObserver;
  private last = '';

  constructor(private readonly video: HTMLVideoElement) {
    this.el.dataset.mitaii = 'stage';
    this.el.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647;margin:0;padding:0;border:0;';
    this.place();
    this.resize = new ResizeObserver(() => this.update());
    this.resize.observe(video);
    document.addEventListener('fullscreenchange', this.place);
    document.addEventListener('webkitfullscreenchange', this.place);
    window.addEventListener('scroll', this.update, { capture: true, passive: true });
    window.addEventListener('resize', this.update, { passive: true });
    this.loop();
  }

  destroy(): void {
    this.alive = false;
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    document.removeEventListener('fullscreenchange', this.place);
    document.removeEventListener('webkitfullscreenchange', this.place);
    window.removeEventListener('scroll', this.update, { capture: true });
    window.removeEventListener('resize', this.update);
    this.el.remove();
  }

  /**
   * True when the site made the bare video element fullscreen: the browser then draws
   * only the video, and nothing of ours can appear over it.
   */
  get coveredByFullscreen(): boolean {
    return document.fullscreenElement === this.video;
  }

  /** Put the box where the browser will draw it: inside the fullscreen element if there is one. */
  private place = (): void => {
    const full = document.fullscreenElement;
    const parent = full && full !== this.video && full.contains(this.video) ? full : document.body ?? document.documentElement;
    if (this.el.parentNode !== parent) parent.append(this.el);
    this.last = '';
    this.update();
  };

  private update = (): void => {
    if (!this.alive) return;
    const r = this.video.getBoundingClientRect();
    const key = `${r.left},${r.top},${r.width},${r.height}`;
    if (key === this.last) return;
    this.last = key;
    Object.assign(this.el.style, {
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      display: r.width && r.height ? '' : 'none',
    });
  };

  /** Layout can change without any event we can hear (a site's own animations), so check every frame. */
  private loop = (): void => {
    if (!this.alive) return;
    this.update();
    this.frame = requestAnimationFrame(this.loop);
  };
}
