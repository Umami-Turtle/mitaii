/**
 * Bookkeeping for a video read from the picture (W31): cues kept from earlier reading merged with the
 * ones being read now, the stretches of the video already read, and the cues as the overlay shows
 * them (the line still on screen held open until a later sample closes it). Pure, so it is tested
 * without a browser.
 */
import { textSimilarity } from './cues.ts';
import type { OcrCue } from './types.ts';
import type { Span } from './store.ts';

/** Two cues this close in time (seconds) with similar text are one line read twice. */
const JOIN_GAP = 0.35;

function overlap(a: OcrCue, b: OcrCue): number {
  return Math.min(a.end, b.end) - Math.max(a.start, b.start);
}

/**
 * Cues read before plus cues read now, as one list in time order. A line read in both (the edge of
 * an earlier stretch, a second viewing) is kept once, spanning both; two different lines that
 * mostly overlap keep the one the recogniser was surer of.
 */
export function mergeCues(kept: readonly OcrCue[], incoming: readonly OcrCue[], similarity = 0.7): OcrCue[] {
  const out = kept.map((c) => ({ ...c }));
  for (const cue of incoming) {
    const same = out.find((k) => overlap(k, cue) > -JOIN_GAP && textSimilarity(k.text, cue.text) >= similarity);
    if (same) {
      same.start = Math.min(same.start, cue.start);
      same.end = Math.max(same.end, cue.end);
      if (cue.score > same.score) {
        same.text = cue.text;
        same.score = cue.score;
      }
      continue;
    }
    const clash = out.findIndex((k) => overlap(k, cue) > 0.5 * Math.min(k.end - k.start, cue.end - cue.start));
    if (clash >= 0) {
      if (cue.score > out[clash]!.score) out[clash] = { ...cue };
      continue;
    }
    out.push({ ...cue });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Adds a stretch to the list of stretches read, joining those that touch (within `slack` seconds). */
export function addSpan(spans: readonly Span[], span: Span, slack = 1): Span[] {
  if (!(span.end > span.start)) return [...spans];
  const all = [...spans, span].sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const s of all) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end + slack) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/** The stretch already read that `time` lies in, with at least `ahead` seconds of it left; undefined otherwise. */
export function spanAt(spans: readonly Span[], time: number, ahead = 0.25): Span | undefined {
  return spans.find((s) => time >= s.start && time < s.end - ahead);
}

/**
 * The cues to show while reading: the last one, when the line was still on screen at the last sample,
 * stays open for `hold` seconds after it, so it does not blink off between samples; the next sample
 * closes it at its true end.
 */
export function showable(cues: readonly OcrCue[], lastSample: number, interval: number, hold = 4): OcrCue[] {
  const out = cues.map((c) => ({ ...c }));
  const last = out[out.length - 1];
  if (last && last.end >= lastSample && last.end <= lastSample + interval) last.end = lastSample + hold;
  return out;
}

/** What makes a list of cues look different to the learner: their texts and starts, and where closed cues end. */
export function cueSignature(cues: readonly OcrCue[], lastSample: number): string {
  return cues.map((c) => `${Math.round(c.start * 10)}|${c.end > lastSample ? 'open' : Math.round(c.end * 10)}|${c.text}`).join('\n');
}
