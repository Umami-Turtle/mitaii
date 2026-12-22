/**
 * When a line on screen counts as the learner meeting its words (KNOW-09). Passive exposure is
 * very weak evidence, so it only counts while the learner is plausibly watching: the video plays,
 * the tab is visible, the player is on screen (not scrolled away to read comments), the line is
 * drawn and readable (not blurred for listening practice, not hidden for an advert), and the window
 * has focus. A player inside a frame cannot see whether its window has focus (only whether the
 * frame itself does), so there visibility has to do.
 *
 * Framework-free: the subtitle overlay imports it into every video page.
 */

export interface ExposureConditions {
  playing: boolean;
  /** `document.visibilityState === 'visible'`. */
  visible: boolean;
  /** Some of the player is inside the viewport. */
  onScreen: boolean;
  /** The line's text is blurred (listening practice). */
  masked: boolean;
  /** The overlay is hidden (an advert plays). */
  hidden: boolean;
  /** `document.hasFocus()`. */
  focused: boolean;
  /** The page is inside a frame, where the window's focus cannot be seen. */
  inFrame: boolean;
}

export function exposureCounts(c: ExposureConditions): boolean {
  return c.playing && c.visible && c.onScreen && !c.masked && !c.hidden && (c.focused || c.inFrame);
}

/** Whether an element's box is at least partly inside the viewport. */
export function onScreen(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const w = window.innerWidth || document.documentElement.clientWidth;
  const h = window.innerHeight || document.documentElement.clientHeight;
  return r.right > 0 && r.bottom > 0 && r.left < w && r.top < h;
}

/** The conditions as the page shows them now, for a video and its overlay's state. */
export function pageConditions(video: HTMLVideoElement, state: { masked: boolean; hidden: boolean }): ExposureConditions {
  let inFrame = false;
  try {
    inFrame = window.top !== window;
  } catch {
    inFrame = true;
  }
  return {
    playing: !video.paused && !video.ended,
    // W70 (PLAT-14): in the small window on top, that window counts, not the page it came from.
    visible: video.ownerDocument !== document || document.visibilityState === 'visible',
    onScreen: onScreen(video),
    masked: state.masked,
    hidden: state.hidden,
    focused: video.ownerDocument !== document || document.hasFocus(),
    inFrame,
  };
}
