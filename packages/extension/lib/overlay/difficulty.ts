/**
 * W53 (SUB-15): the difficulty map, a thin strip showing where the lines dense with words this learner
 * does not know are, along the whole video. Clicking a place jumps there; the hardest stretches are
 * buttons of their own, named for the keyboard and screen readers. It gets emptier as the learner
 * learns: a video they know well shows almost nothing.
 *
 * Shown where it does not fight the site's own controls: above mitaii's line for a moment after the
 * pointer moves over the video or while it is paused (when players show their own controls), and at
 * the top of the transcript whenever it is open.
 */
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { clock } from '../overlay-panels.ts';

/** One line's difficulty: words the learner does not know, of the words it has. */
export interface LineScore {
  /** Start and end on the video's clock. */
  startMs: number;
  endMs: number;
  unknown: number;
  words: number;
  /** Index of the line in the track. */
  index: number;
}

/** A line is hard with at least this many unknown words… */
export const HARD_UNKNOWN = 2;
/** …making up at least this share of its words, or with this many whatever their share. */
export const HARD_SHARE = 0.25;
export const HARD_ALWAYS = 4;
/** Hard lines this close together make one stretch. */
export const JOIN_MS = 8000;
/** At most this many stretches are buttons. */
export const MAX_SPOTS = 12;
/**
 * Spots closer than this share of the video are drawn as one: each is a button at least 24 px wide
 * (WCAG 2.2's target size), and the strip is about 280 px at its narrowest (in the transcript).
 */
export const MIN_SPOT_SHARE = 0.09;

/** Share of unknown words in a line, 0–1. */
export const densityOf = (s: Pick<LineScore, 'unknown' | 'words'>) => (s.words ? s.unknown / s.words : 0);

export function isHard(s: Pick<LineScore, 'unknown' | 'words'>): boolean {
  return s.unknown >= HARD_ALWAYS || (s.unknown >= HARD_UNKNOWN && densityOf(s) >= HARD_SHARE);
}

/** How strongly a line colours the strip, 0–1. */
export const hardness = (s: LineScore): number => Math.min(1, densityOf(s) * (isHard(s) ? 1.5 : 0.8));

/**
 * How hard each part of the video is, in `count` equal parts of `durationMs`: the densest line in each
 * part, 0–1 (0 where nothing is unknown). Lines without words count as nothing.
 */
export function strip(scores: readonly LineScore[], durationMs: number, count: number): number[] {
  const out = new Array<number>(count).fill(0);
  if (!(durationMs > 0)) return out;
  for (const s of scores) {
    if (!s.unknown) continue;
    const d = hardness(s);
    const from = Math.max(0, Math.floor((s.startMs / durationMs) * count));
    const to = Math.min(count - 1, Math.floor((Math.max(s.startMs, s.endMs - 1) / durationMs) * count));
    for (let i = from; i <= to; i++) out[i] = Math.max(out[i]!, d);
  }
  return out;
}

export interface HardSpot {
  /** Where the stretch starts and ends on the video's clock. */
  startMs: number;
  endMs: number;
  /** The first line of the stretch. */
  index: number;
  /** Unknown words in its lines, and how many lines. */
  unknown: number;
  lines: number;
}

/** The hardest stretches, in time order: hard lines close together joined, the `limit` with most unknown words kept. */
export function hardSpots(scores: readonly LineScore[], limit = MAX_SPOTS): HardSpot[] {
  const spots: HardSpot[] = [];
  for (const s of [...scores].sort((a, b) => a.startMs - b.startMs)) {
    if (!isHard(s)) continue;
    const last = spots[spots.length - 1];
    if (last && s.startMs - last.endMs <= JOIN_MS) {
      last.endMs = Math.max(last.endMs, s.endMs);
      last.unknown += s.unknown;
      last.lines++;
    } else {
      spots.push({ startMs: s.startMs, endMs: s.endMs, index: s.index, unknown: s.unknown, lines: 1 });
    }
  }
  return spots
    .sort((a, b) => b.unknown - a.unknown || a.startMs - b.startMs)
    .slice(0, limit)
    .sort((a, b) => a.startMs - b.startMs);
}

/** Spots as drawn: those starting within `MIN_SPOT_SHARE` of the video of the one before become one. */
export function spreadSpots(spots: readonly HardSpot[], durationMs: number, share = MIN_SPOT_SHARE): HardSpot[] {
  const out: HardSpot[] = [];
  const near = durationMs * share;
  for (const s of spots) {
    const last = out[out.length - 1];
    if (last && s.startMs - last.startMs < near) {
      last.endMs = Math.max(last.endMs, s.endMs);
      last.unknown += s.unknown;
      last.lines += s.lines;
    } else out.push({ ...s });
  }
  return out;
}

/** The colour stops of the strip, as a CSS gradient over transparent. */
export function gradient(parts: readonly number[]): string {
  if (!parts.length || parts.every((p) => p === 0)) return 'none';
  const n = parts.length;
  const stops = parts.map((p, i) => {
    const alpha = p ? (0.25 + 0.75 * p).toFixed(2) : '0';
    const colour = `rgba(255, 140, 64, ${alpha})`;
    return `${colour} ${((i / n) * 100).toFixed(2)}% ${(((i + 1) / n) * 100).toFixed(2)}%`;
  });
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/** The strip in the overlay: drawn from the scores, a marker where the video is, buttons for the hard stretches. */
export class DifficultyMap {
  readonly el = h('div', 'diffmap');
  private readonly bar = h('div', 'diffmap-bar');
  private readonly now = h('div', 'diffmap-now');
  private readonly spotsEl = h('div', 'diffmap-spots');
  private duration = 0;
  private spots: HardSpot[] = [];

  constructor(
    /** Jump to a time on the video's clock. */
    private readonly onJump: (ms: number) => void,
  ) {
    this.el.setAttribute('role', 'group');
    this.bar.setAttribute('aria-hidden', 'true');
    this.now.setAttribute('aria-hidden', 'true');
    this.el.append(this.bar, this.spotsEl, this.now);
    this.el.hidden = true;
    this.retranslate();
    this.bar.addEventListener('click', (e) => {
      const r = this.bar.getBoundingClientRect();
      if (!r.width || !this.duration) return;
      this.onJump(Math.max(0, ((e.clientX - r.left) / r.width) * this.duration));
    });
  }

  retranslate(): void {
    this.el.setAttribute('aria-label', t('subTools.map.label'));
    this.bar.title = t('subTools.map.hint');
    this.drawSpots();
  }

  /** Whether there is anything to show (a video the learner knows shows nothing). */
  get empty(): boolean {
    return !this.spots.length && this.bar.style.backgroundImage === 'none';
  }

  update(scores: readonly LineScore[], durationMs: number): void {
    this.duration = durationMs;
    const parts = strip(scores, durationMs, 200);
    this.bar.style.backgroundImage = gradient(parts);
    this.spots = hardSpots(scores);
    this.drawSpots();
  }

  /** Where the video is, on the video's clock. */
  position(ms: number): void {
    if (!this.duration) return;
    this.now.style.left = `${Math.min(100, Math.max(0, (ms / this.duration) * 100)).toFixed(2)}%`;
  }

  private drawSpots(): void {
    this.spotsEl.replaceChildren(
      ...spreadSpots(this.spots, this.duration).map((s) => {
        const b = h('button', 'diffmap-spot');
        b.type = 'button';
        // Where and how long, as shares of the strip; the stylesheet keeps the button 24 px or more and inside the strip.
        b.style.setProperty('--at', `${((s.startMs / (this.duration || 1)) * 100).toFixed(2)}%`);
        b.style.setProperty('--w', `${(((s.endMs - s.startMs) / (this.duration || 1)) * 100).toFixed(2)}%`);
        b.setAttribute('aria-label', t('subTools.map.spot', { time: clock(s.startMs), count: s.unknown }));
        b.title = b.getAttribute('aria-label')!;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onJump(s.startMs);
        });
        return b;
      }),
    );
  }
}
