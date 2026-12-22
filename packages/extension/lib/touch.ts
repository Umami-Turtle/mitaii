/**
 * W70 (UX-06): a finger in place of the pointer. Hovering does not exist on a touch screen, so everywhere
 * words are looked up (the line over a video, the reader, manga, ordinary pages) a tap is a glance (what
 * hovering does) and a long press is depth (what a click does). After a long press the finger may move on
 * across words, or lift: the caller decides what that picks (SUB-80, a phrase).
 *
 * Browsers follow a tap with mouse events (over, move, down, up, click) for pages that know no touch.
 * `byFinger` tells those apart, so a tap is not also a hover and a click.
 *
 * Framework-free: it runs in video pages.
 */

/** A finger resting this long is a long press; Android's own takes 500 ms, so ours comes first. */
export const HOLD_MS = 450;
/** A finger wanders a little while it rests; further than this it is scrolling or dragging. */
export const SLOP_PX = 12;
/** The mouse events a browser makes up after a tap come within this time. */
const MADE_UP_MS = 900;

export interface TouchAt {
  x: number;
  y: number;
  /** What was under the finger when it came down. */
  target: EventTarget | null;
}

export interface TouchHandlers {
  /** Whether a touch here is about our words; everything else is left to the page. */
  wants(at: TouchAt): boolean;
  /** Down and up again without moving. */
  tap(at: TouchAt): void;
  /** Rested on a place. */
  hold(at: TouchAt): void;
  /** Moved on after a long press, still down: the place under the finger now. */
  drag?(at: TouchAt): void;
  /** Lifted after a long press; `moved`: it was dragged in between. */
  lift?(at: TouchAt, moved: boolean): void;
  /** Given up: the page scrolled, or a second finger came down. */
  cancel?(): void;
  /** A long press keeps the browser's own menu and text selection (ordinary pages: the text is theirs to copy). */
  keepMenu?: boolean;
}

let lastTouch = -Infinity;
let watching = false;

/** Notes every touch on the page, before anyone else hears of it. */
function watch(): void {
  if (watching) return;
  watching = true;
  const note = (event: Event) => {
    const { pointerType } = event as PointerEvent;
    if (pointerType === 'touch') lastTouch = performance.now();
    // A real mouse button went down: what follows is the mouse's (the made-up events come without this one).
    else if (pointerType === 'mouse' && event.type === 'pointerdown') lastTouch = -Infinity;
  };
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) window.addEventListener(type, note, { capture: true, passive: true });
}

/** A mouse event the browser made up after a tap (or a click that came from a finger). */
export function byFinger(event: Event): boolean {
  if ((event as PointerEvent).pointerType === 'touch') return true;
  return performance.now() - lastTouch < MADE_UP_MS;
}

/** The composed target of an event: inside our own shadow root too. */
const targetOf = (event: Event): EventTarget | null => event.composedPath()[0] ?? event.target;

export class TouchGestures {
  private down: (TouchAt & { id: number }) | null = null;
  private timer = 0;
  private held = false;
  private moved = false;
  private menuUntil = -Infinity;
  /** The very element touched: once it is drawn anew it is out of the page, and only it hears the finger's `touchmove`. */
  private touchedEl: EventTarget | null = null;

  constructor(
    private readonly el: HTMLElement | Document,
    private readonly on: TouchHandlers,
  ) {
    watch();
    const target = el as HTMLElement;
    target.addEventListener('pointerdown', this.onDown);
    // On the window: the word under the finger may be drawn anew while it is still down.
    window.addEventListener('pointermove', this.onMove, true);
    window.addEventListener('pointerup', this.onUp, true);
    window.addEventListener('pointercancel', this.onCancel, true);
    // Not passive: after a long press the finger picks words, it does not scroll the page.
    target.addEventListener('touchmove', this.onTouchMove, { passive: false });
    target.addEventListener('contextmenu', this.onMenu);
  }

  destroy(): void {
    this.stop();
    const target = this.el as HTMLElement;
    target.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove, true);
    window.removeEventListener('pointerup', this.onUp, true);
    window.removeEventListener('pointercancel', this.onCancel, true);
    target.removeEventListener('touchmove', this.onTouchMove);
    target.removeEventListener('contextmenu', this.onMenu);
  }

  private onDown = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch') return;
    // A second finger: pinching or scrolling, not pointing at a word.
    if (event.isPrimary === false) return this.onCancel();
    if (this.down) this.stop(); // the finger before went away unheard
    const at = { x: event.clientX, y: event.clientY, target: targetOf(event) };
    if (!this.on.wants(at)) return;
    this.down = { ...at, id: event.pointerId };
    this.touchedEl = at.target;
    this.touchedEl?.addEventListener('touchmove', this.onTouchMove, { passive: false });
    this.held = this.moved = false;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (!this.down) return;
      this.held = true;
      this.menuUntil = performance.now() + 1500;
      this.on.hold(this.fresh(this.down));
    }, HOLD_MS);
  };

  private onMove = (event: PointerEvent): void => {
    const d = this.down;
    if (!d || event.pointerId !== d.id) return;
    const far = Math.hypot(event.clientX - d.x, event.clientY - d.y) > SLOP_PX;
    if (!this.held) {
      if (far) this.stop();
      return;
    }
    this.menuUntil = performance.now() + 1500;
    if (far) this.moved = true;
    if (this.moved) this.on.drag?.({ x: event.clientX, y: event.clientY, target: targetOf(event) });
  };

  private onUp = (event: PointerEvent): void => {
    const d = this.down;
    if (!d || event.pointerId !== d.id) return;
    const { held, moved } = this;
    const at = { x: event.clientX, y: event.clientY, target: d.target };
    this.stop();
    if (!held) this.on.tap(this.fresh(d));
    else this.on.lift?.(at, moved);
  };

  /** A word drawn anew while the finger was down (its state changed) is out of the page: the one in its place, then. */
  private fresh<T extends TouchAt>(at: T): T {
    if (!(at.target instanceof Node) || at.target.isConnected) return at;
    const root = this.el.getRootNode() as Document | ShadowRoot;
    return { ...at, target: root.elementFromPoint?.(at.x, at.y) ?? at.target };
  }

  private onCancel = (): void => {
    const was = this.down && this.held;
    this.stop();
    if (was) this.on.cancel?.();
  };

  private onTouchMove = (event: Event): void => {
    if (this.held && this.on.drag && event.cancelable) event.preventDefault();
  };

  private onMenu = (event: Event): void => {
    if (!this.on.keepMenu && performance.now() < this.menuUntil) event.preventDefault();
  };

  private stop(): void {
    clearTimeout(this.timer);
    this.touchedEl?.removeEventListener('touchmove', this.onTouchMove);
    this.touchedEl = null;
    this.down = null;
    this.held = this.moved = false;
  }
}
