/**
 * ONB-09: which coach mark to show, and when. Pure: the overlay reports what happens (a line with
 * words appeared, a word was looked up, a key action ran) and the plan answers with the tip to show,
 * if any. One tip at a time, each only when it is relevant:
 *
 * - `hover`: a line with words has been showing for a while and nothing was looked up yet;
 * - `save`: right after the first lookup (the card key saves the word that is open);
 * - `lines`, `hide`, `keys`: on a later line, a while after the previous tip went away.
 *
 * A tip is done once the learner does what it teaches (a lookup, the card key, a line key, the
 * hiding key, the key list) or presses "Got it"; a tip ignored in two sessions is not shown again.
 * Done tips are never shown again; a later tip whose action the learner already uses is skipped.
 */
import { TIPS, type CoachState, type Tip } from './state.ts';

export type CoachEvent = 'line' | 'lookup' | string;

/** The events that mean the learner knows what a tip teaches. */
export const COMPLETES: Record<Tip, readonly string[]> = {
  hover: ['lookup', 'pinWord', 'prevWord', 'nextWord'],
  save: ['mine', 'mineWord'],
  lines: ['playPause', 'prevLine', 'nextLine', 'replayLine'],
  hide: ['revealLine'],
  keys: ['cheatSheet'],
};

/** What brings a tip up. */
const TRIGGER: Record<Tip, 'line' | 'lookup'> = { hover: 'line', save: 'lookup', lines: 'line', hide: 'line', keys: 'line' };

/** Tips on a line wait this long after the session's first line: a learner who hovers at once never sees the hover tip. */
export const HOVER_WAIT_MS = 8000;
/** Quiet time between one tip going away and the next one on a line. */
export const GAP_MS = 20000;
/** Sessions a tip may be shown in before it counts as done. */
export const MAX_SHOWS = 2;

export interface Decision {
  /** The tip to show now. */
  show?: Tip;
  /** The tip showing should go away (its action was used). */
  hide?: boolean;
  /** The stored state changed. */
  changed: boolean;
}

export class CoachPlan {
  showing: Tip | undefined;
  private readonly shownNow = new Set<Tip>();
  private firstLineAt: number | undefined;
  private quietSince = -Infinity;

  constructor(
    public state: CoachState,
    /** Whether the tip can be shown at all (its keys exist and are switched on). */
    private readonly available: (tip: Tip) => boolean = () => true,
  ) {}

  private done(tip: Tip): boolean {
    return this.state.done.includes(tip);
  }

  private markDone(tip: Tip): void {
    if (!this.done(tip)) this.state = { ...this.state, done: [...this.state.done, tip] };
  }

  /** The next tip to teach: not done, not shown yet in this session, and possible with the keys set. */
  next(): Tip | undefined {
    if (this.state.off) return undefined;
    return TIPS.find((tip) => !this.done(tip) && !this.shownNow.has(tip) && this.available(tip));
  }

  note(event: CoachEvent, now: number): Decision {
    let changed = false;
    let hide = false;
    for (const tip of TIPS) {
      if (this.done(tip) || !COMPLETES[tip].includes(event)) continue;
      this.markDone(tip);
      changed = true;
      if (this.showing === tip) {
        this.showing = undefined;
        this.quietSince = now;
        hide = true;
      }
    }
    if (event === 'line') this.firstLineAt ??= now;
    if (this.showing || this.state.off) return { hide, changed };
    const tip = this.next();
    if (!tip || TRIGGER[tip] !== event) return { hide, changed };
    // A tip on a line never comes with the first lines of a session, nor soon after another tip.
    if (event === 'line' && (now - (this.firstLineAt ?? now) < HOVER_WAIT_MS || now - this.quietSince < GAP_MS)) return { hide, changed };
    this.showing = tip;
    this.shownNow.add(tip);
    const shown = (this.state.shown[tip] ?? 0) + 1;
    this.state = { ...this.state, shown: { ...this.state.shown, [tip]: shown } };
    if (shown >= MAX_SHOWS) this.markDone(tip);
    return { show: tip, hide, changed: true };
  }

  /** The tip went away by itself (its time ran out). */
  closed(now: number): void {
    this.showing = undefined;
    this.quietSince = now;
  }

  /** "Got it": this tip is done. */
  dismiss(now: number): Tip | undefined {
    const tip = this.showing;
    if (tip) this.markDone(tip);
    this.closed(now);
    return tip;
  }

  /** "No more tips". */
  stop(): void {
    this.state = { ...this.state, off: true };
    this.showing = undefined;
  }
}
