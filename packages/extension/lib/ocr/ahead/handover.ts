/**
 * W41: how live reading (live.ts `PictureReading`) and reading ahead share a stretch of the video.
 * Pure, so the rules are tested without a browser.
 *
 * Live reading no longer rests where reading ahead has been: it keeps watching the band's mask there
 * (the mask costs a millisecond or two a frame; reading costs hundreds), and for each change it sees:
 * - when reading ahead has a line starting at the same moment (`aheadCueFor`), that line is used: no
 *   read, and the line was on screen from its first frame;
 * - otherwise (reading ahead saw no change there, read nothing, or was unsure) it reads the band
 *   itself, as it would without reading ahead.
 * A line read live in a stretch read ahead wins over what reading ahead had there (`withLive`): the
 * line read ahead is cut back where they overlap, and the live line ends where the next line read
 * ahead begins.
 */
import { normaliseText, textSimilarity } from '../cues.ts';
import { mergeCues, spanAt } from '../track.ts';
import type { OcrCue } from '../types.ts';

export interface Span {
  start: number;
  end: number;
}

/**
 * Seconds between a change live reading sees and the start of a line read ahead for them to be the
 * same change. Reading ahead puts an edge within half a frame step (0.1 s) of the change; the copy's
 * clock may be a frame or two off (docs/burned-in-subtitles.md section 11.4); a fade starts a little
 * earlier for the mask live reading compares.
 */
export const AHEAD_MATCH = 0.35;
/** A line read ahead less sure than this is read again live. */
export const AHEAD_SURE = 0.8;
/** Lines at least this similar are the same line (as cues.ts and track.ts). */
const SAME = 0.7;

/**
 * How much later than the moment live reading saw a change settle a line read ahead may start and
 * still be that change: reading ahead puts an edge up to half a frame step (0.1 s) after the change.
 */
export const AHEAD_LATE = 0.15;

/**
 * The line read ahead that a change live reading saw is: one that starts within `match` seconds of
 * the change's start, is on screen when the change settled (`time`), and was read surely. "On screen"
 * matters for a short line reading ahead missed: on the owner's video "才女" (18.83–19.2 s) was
 * matched to the next line read ahead (from 19.13 s) and never shown.
 */
export function aheadCueFor(cues: readonly OcrCue[], start: number, time: number, match = AHEAD_MATCH, sure = AHEAD_SURE): OcrCue | undefined {
  let best: OcrCue | undefined;
  for (const c of cues) {
    if (!c.text || c.score < sure || c.end <= time || c.start > time + AHEAD_LATE || Math.abs(c.start - start) > match) continue;
    if (!best || Math.abs(c.start - start) < Math.abs(best.start - start)) best = c;
  }
  return best;
}

/**
 * Cues kept (read ahead, or before) and the cues of a live run, as one list:
 * - a live line ends at the latest where the next different line kept begins. Its end is held open
 *   while it is on screen (live.ts `HOLD`), and without this it would overlap the next line read
 *   ahead and lose to it (`mergeCues` keeps the surer of two clashing lines): the lines read live
 *   just before a stretch read ahead never showed.
 * In a stretch read ahead (`spans`), live lines win:
 * - a live line that is a line kept (the same text) ends where that one ends: reading ahead saw the
 *   change there (live reading may still be reading the next change, which holds its line up);
 * - a kept line of other text overlapping a live line is cut back to before or after it, or dropped
 *   when little is left;
 * - but a live line that is only a piece of the kept line it overlaps ("我是一" of 我是一个被诅咒的王子:
 *   live reading's small picture of a 640 px video read part of it) is left out.
 * Otherwise the cues merge as `mergeCues` merges them.
 */
export function withLive(kept: readonly OcrCue[], live: readonly OcrCue[], spans: readonly Span[]): OcrCue[] {
  // Without reading ahead in this session, as live reading always merged.
  if (!spans.length) return mergeCues(kept, live);
  const winners: OcrCue[] = [];
  const others: OcrCue[] = [];
  for (const cue of live) {
    const c = { ...cue };
    const next = c.text ? kept.find((k) => k.start > c.start + AHEAD_MATCH && k.start < c.end && textSimilarity(k.text, c.text) < SAME) : undefined;
    if (next) c.end = Math.max(c.start + 0.1, next.start);
    if (!c.text || !spans.length || spanAt(spans, c.start, 0) === undefined) {
      others.push(c);
      continue;
    }
    const piece = normaliseText(c.text);
    if (kept.some((k) => k.start < c.end && k.end > c.start && k.text.length > c.text.length && normaliseText(k.text).includes(piece))) continue;
    const same = kept.find((k) => k.start < c.end && k.end > c.start && textSimilarity(k.text, c.text) >= SAME);
    if (same && c.end > same.end && c.start < same.end) c.end = Math.max(c.start + 0.1, same.end);
    winners.push(c);
  }
  let out: OcrCue[] = kept.map((k) => ({ ...k }));
  for (const w of winners) {
    const next: OcrCue[] = [];
    for (const k of out) {
      if (k.end <= w.start || k.start >= w.end || textSimilarity(k.text, w.text) >= SAME) {
        next.push(k);
        continue;
      }
      // The part before the live line and the part after it; the longer one stays if long enough.
      const before = w.start - k.start;
      const after = k.end - w.end;
      if (before >= after && before >= 0.3) next.push({ ...k, end: w.start });
      else if (after > before && after >= 0.3) next.push({ ...k, start: w.end });
    }
    out = next;
  }
  return mergeCues(mergeCues(out, winners), others);
}
