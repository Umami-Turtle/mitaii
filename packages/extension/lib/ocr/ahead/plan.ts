/**
 * Where the hidden copy should read next (W39). Pure, so the rules are tested without a browser.
 *
 * The copy reads forward from the first stretch not yet read at or after the playhead, up to
 * `window` seconds ahead of it, within what the copy can decode (for a file: all of it; for a Media
 * Source Extensions copy: what the site has buffered). It keeps going while it is ahead of playback
 * and inside that window; it jumps when playback overtook it (or the learner seeked) and when it runs
 * into a stretch already read; it rests when the window is full or nothing more is available.
 */
export interface Span {
  start: number;
  end: number;
}

export interface PlanInput {
  /** The real video's playhead. */
  now: number;
  /** Where the copy is. */
  position: number;
  /** Stretches already read (live and ahead), sorted. */
  covered: readonly Span[];
  /** What the copy can decode, sorted. */
  available: readonly Span[];
  /** How far ahead of the playhead to read, in seconds. */
  window: number;
  /** Seconds ahead of the playhead to start when playback overtook the copy (live reading has it). */
  lead?: number;
}

export type Plan = { action: 'continue' } | { action: 'seek'; to: number } | { action: 'rest'; why: 'full' | 'waiting' | 'done' };

/** How far past the first unread moment the copy may be and still carry on (seconds). */
export const RUN_LAG = 20;

/** Stretches closer than this are one (seconds). */
const SLACK = 0.3;

const inSpan = (spans: readonly Span[], t: number, ahead = 0) => spans.find((s) => t >= s.start - 1e-6 && t < s.end - ahead);

/** The first time at or after `t` not in `covered` (joined stretches are skipped in one go). */
export function firstUnread(covered: readonly Span[], t: number): number {
  let time = t;
  for (let moved = true; moved; ) {
    moved = false;
    for (const s of covered) {
      if (time >= s.start - SLACK && time < s.end) {
        time = s.end;
        moved = true;
      }
    }
  }
  return time;
}

export function plan(input: PlanInput): Plan {
  const { now, position, covered, available, window } = input;
  const lead = input.lead ?? 1.5;
  const limit = now + window;
  // Where reading should be: the first unread moment from the playhead (or a little ahead of it,
  // when playback is moving through unread video that live reading has in hand).
  const from = firstUnread(covered, now);
  const target = from <= now + 1e-6 ? now + lead : from;
  if (target >= limit) return { action: 'rest', why: 'full' };
  const where = inSpan(available, target, 0.05);
  const next = where ? target : available.find((s) => s.start > target && s.start < limit)?.start;
  if (next === undefined) return { action: 'rest', why: available.some((s) => s.end > target) ? 'full' : 'waiting' };

  // Keep reading where it is when it is ahead of the playhead, not inside a stretch already read, and
  // not too far past the first unread moment: what it read itself is counted as read only a moment
  // after (a line still on screen stays open), so it may run up to `RUN_LAG` seconds past that.
  // Ahead: at least at the target, or half a second past the playhead (live reading has the moment).
  const ahead = position >= now - 0.05 && position >= Math.min(next, now + 0.5) - 0.05;
  if (ahead && !inSpan(covered, position, SLACK) && position <= next + RUN_LAG) {
    if (position >= limit) return { action: 'rest', why: 'full' };
    if (!inSpan(available, position, 0.05)) return { action: 'rest', why: 'waiting' };
    return { action: 'continue' };
  }
  return { action: 'seek', to: next };
}
