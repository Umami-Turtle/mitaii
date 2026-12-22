/**
 * W70 (PLAT-14): a small window that stays on top, with the video *and* mitaii's line. The browser's own
 * picture-in-picture shows only the video's picture, nothing of ours can be in it. Where the browser lets a page
 * put its own things into such a window (Document Picture-in-Picture: seen in Chromium 159 and Firefox 162; nowhere
 * inside a frame from another site), the video element and the overlay move there and back.
 *
 * Only the video moves, not the site's player: its buttons depend on the site's page. Clicking the picture and
 * the keys still play, pause and seek; keys go to the page as if pressed there, so mitaii's and the site's work.
 */

interface PipApi {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  readonly window: Window | null;
}

const api = (): PipApi | undefined => (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;

/** What the video wears in the small window, over whatever size and place the page gave it. */
const VIDEO_STYLE: [string, string][] = [['position', 'absolute'], ['inset', '0'], ['width', '100%'], ['height', '100%'], ['max-width', 'none'], ['max-height', 'none'], ['margin', '0'], ['transform', 'none'], ['object-fit', 'contain'], ['display', 'block'], ['visibility', 'visible'], ['opacity', '1']];

/** The small window's size: the video's shape, large enough for a line to read, small enough to stay out of the way. */
export function pipSize(video: { width: number; height: number }, screen: { width: number; height: number }): { width: number; height: number } {
  const ratio = video.width > 0 && video.height > 0 ? video.width / video.height : 16 / 9;
  const width = Math.round(Math.min(Math.max(480, screen.width * 0.38), 720));
  const height = Math.round(width / ratio);
  const most = Math.round(screen.height * 0.6);
  return height > most ? { width: Math.max(320, Math.round(most * ratio)), height: most } : { width, height };
}

export class SmallWindow {
  private win: Window | null = null;
  private place: HTMLElement | null = null;
  private home: { video: string | null; controls: boolean; host: ParentNode | null } | null = null;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly host: HTMLElement,
    /** The overlay's window changed: its clock and its layout follow. */
    private readonly moved: () => void,
  ) {}

  static get possible(): boolean {
    return Boolean(api()) && window.top === window;
  }

  get open(): boolean {
    return Boolean(this.win);
  }

  /** Switch. Must run from the learner's own key press. */
  async toggle(): Promise<'opened' | 'closed' | 'refused'> {
    if (this.win) {
      this.close();
      return 'closed';
    }
    try {
      if (!SmallWindow.possible) return 'refused';
      const win = await api()!.requestWindow(pipSize({ width: this.video.videoWidth, height: this.video.videoHeight }, { width: screen.availWidth, height: screen.availHeight }));
      this.enter(win);
      return 'opened';
    } catch {
      return 'refused';
    }
  }

  private enter(win: Window): void {
    const { video, host } = this;
    this.win = win;
    const doc = win.document;
    doc.title = document.title;
    doc.documentElement.lang = document.documentElement.lang;
    doc.body.style.cssText = 'margin:0;height:100vh;overflow:hidden;background:#000;position:relative;';
    const r = video.getBoundingClientRect();
    // The page keeps its shape: an empty box of the video's size stands in for it.
    const place = document.createElement('div');
    place.dataset.mitaii = 'place';
    place.style.cssText = `width:${r.width}px;height:${r.height}px;max-width:100%;background:#000;`;
    this.home = { video: video.getAttribute('style'), controls: video.controls, host: host.parentNode };
    const playing = !video.paused;
    video.before(place);
    this.place = place;
    video.controls = false;
    for (const [name, value] of VIDEO_STYLE) video.style.setProperty(name, value, 'important');
    doc.body.append(video, host);
    // Moving an element between documents pauses it.
    if (playing) void video.play().catch(() => {});
    doc.addEventListener('click', this.onClick, true);
    for (const type of ['keydown', 'keyup'] as const) win.addEventListener(type, this.onKey);
    win.addEventListener('pagehide', this.back, { once: true });
    window.addEventListener('pagehide', this.close, { once: true });
    this.moved();
  }

  /** A click on the picture plays or pauses, as on the site; the site's own listeners stayed behind in its page. */
  private onClick = (event: Event): void => {
    if (event.target !== this.video) return;
    event.stopImmediatePropagation();
    if (this.video.paused) void this.video.play().catch(() => {});
    else this.video.pause();
  };

  private onKey = (event: KeyboardEvent): void => {
    const target = event.composedPath()[0] as HTMLElement | undefined;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '')) return;
    const { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat } = event;
    // Enter and Space press a button of ours that has the focus, here as in the page.
    if ((key === 'Enter' || key === ' ') && /^(BUTTON|A)$/.test(target?.tagName ?? '')) return;
    const copy = new KeyboardEvent(event.type, { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat, bubbles: true, cancelable: true, composed: true });
    // An unhandled key presses nothing in the small window either.
    if (!(document.body ?? document).dispatchEvent(copy)) event.preventDefault();
  };

  close = (): void => {
    const win = this.win;
    this.back();
    win?.close();
  };

  /** Everything back to where it was; also when the window is closed by its own button. */
  private back = (): void => {
    const { win, place, home, video, host } = this;
    if (!win || !home) return;
    this.win = this.place = this.home = null;
    win.document.removeEventListener('click', this.onClick, true);
    window.removeEventListener('pagehide', this.close);
    const playing = !video.paused;
    if (home.video === null) video.removeAttribute('style');
    else video.setAttribute('style', home.video);
    video.controls = home.controls;
    // The site may have built its page anew meanwhile: then there is no place to go back to, and it plays on alone.
    if (place?.isConnected) place.replaceWith(video);
    if (home.host && (home.host as Element).isConnected) home.host.append(host);
    if (playing && video.isConnected) void video.play().catch(() => {});
    this.moved();
  };
}
