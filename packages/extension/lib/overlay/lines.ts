/**
 * Pure rules for the watching tools of wave 9 (W44), kept apart from the overlay so they are tested on
 * their own (no DOM, no browser APIs):
 *
 * - SUB-20: lines that only describe sound ("[music]", "(laughs)", "♪…♪") and the speaker named for a line;
 * - SUB-16: which line "Didn't catch that" goes back to;
 * - SUB-08: which line listen-first shows, and whether one is being heard but held back;
 * - the previous and next line keys stepping over sound-only lines;
 * - SUB-17: a Shift-drag across the line, made whole words, and what the card key saves for it.
 */
import { findCueIndex, type Cue, type Token } from '@mitaii/engine/view';
import type { MineTarget } from './words.ts';

/** Brackets that hold notes for the hard of hearing rather than speech (the engine's cleanup knows the same). */
const NOTE = /[[(（［【〔][^\])）］】〕]*[\])）］】〕]/g;
const MUSIC = /[♪♫♬♩]/g;

/**
 * True for a line that holds no speech: only notes in brackets ("[music]", "(laughs)", "（拍手）"), music
 * symbols, and punctuation ("♪…♪", "♪ ~ ♪"). A sung line ("♪ la la la ♪") has words, so it is speech.
 */
export function soundOnly(text: string): boolean {
  const left = text.replace(NOTE, '').replace(MUSIC, '');
  return text.trim().length > 0 && !/[\p{L}\p{N}]/u.test(left);
}

/**
 * The speakers of a WebVTT cue's raw text, from its voice tags (`<v Maria>`, `<v.loud Maria>`), as the
 * Rust parser keeps them: distinct names joined with ", ". For cues the browser parsed (`VTTCue.text`).
 */
export function vttVoices(raw: string): string | undefined {
  const names: string[] = [];
  for (const m of raw.matchAll(/<v(?:\.[^\s>]*)?\s+([^>]+)>/g)) {
    const name = m[1]!.trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names.length ? names.join(', ') : undefined;
}

/**
 * The name to show before a line, from the cue's `speaker` (the ASS/SSA Name field, a WebVTT voice, or a
 * "NAME:" prefix the cleanup took off). Names written in capitals ("MARIA", "MANN 2") are shown as words
 * ("Maria", "Mann 2"), which reads more quietly; other scripts are left as they are.
 */
export function speakerLabel(cue: Pick<Cue, 'speaker'> | undefined): string | undefined {
  const name = cue?.speaker?.trim();
  if (!name) return undefined;
  if (/\p{Ll}/u.test(name) || !/\p{Lu}/u.test(name)) return name;
  return name.replace(/\p{Lu}[\p{Lu}'’]*/gu, (w) => w[0] + w.slice(1).toLowerCase());
}

/** The line before (-1) or after (+1) `from`, stepping over sound-only lines; out of range when there is none. */
export function stepLine(cues: readonly Cue[], from: number, delta: -1 | 1): number {
  let i = from + delta;
  while (i >= 0 && i < cues.length && soundOnly(cues[i]!.text)) i += delta;
  return i;
}

/** "Didn't catch that": a line counts as heard once it has played this long. */
export const MISSED_HEARD_MS = 1000;
/** A second press within this time goes back one more line. */
export const MISSED_AGAIN_MS = 2000;
/** With no line to go back to, go back this far. */
export const MISSED_BACK_MS = 5000;

/**
 * The line "Didn't catch that" goes back to: the last spoken line that started at least `MISSED_HEARD_MS`
 * before now (so pressing it just as the next line begins still means the one before), or, after a press
 * a moment ago (`again`), the spoken line before that one. -1 when there is none.
 */
export function missedTarget(cues: readonly Cue[], nowMs: number, again?: number): number {
  if (again !== undefined && again >= 0) return stepLine(cues, again, -1);
  let i = cues.length - 1;
  while (i >= 0 && cues[i]!.startMs > nowMs - MISSED_HEARD_MS) i--;
  while (i >= 0 && soundOnly(cues[i]!.text)) i--;
  return i;
}

/** Listen-first: a line that has ended stays up this long while no other line plays. */
export const LISTEN_KEEP_MS = 6000;

export interface ListenView {
  /** The line to show, or -1. */
  show: number;
  /** A line being heard whose text is held back until it ends (or the learner asks for it). */
  held: number;
}

/**
 * SUB-08, listen-first: the line playing appears only once it has ended, or at once when the learner asked
 * for it (`early`: the show key, "Didn't catch that"). While a line plays held back, the line heard before
 * it stays up; with nothing playing, the line heard last stays up for `LISTEN_KEEP_MS`. Sound-only lines
 * are not held back (there is nothing to listen for), nor are the lines `atOnce` names (songs, SUB-79).
 */
export function listenView(cues: readonly Cue[], nowMs: number, early: ReadonlySet<number>, playing = findCueIndex(cues as Cue[], nowMs), atOnce: (index: number) => boolean = () => false): ListenView {
  if (playing >= 0 && (early.has(playing) || soundOnly(cues[playing]!.text) || atOnce(playing))) return { show: playing, held: -1 };
  // The line heard last: the latest to end at or before now.
  let last = -1;
  for (let i = 0; i < cues.length && cues[i]!.startMs <= nowMs; i++) {
    if (cues[i]!.endMs <= nowMs && (last < 0 || cues[i]!.endMs >= cues[last]!.endMs)) last = i;
  }
  const keep = last >= 0 && (playing >= 0 || nowMs - cues[last]!.endMs <= LISTEN_KEEP_MS);
  return { show: keep ? last : -1, held: playing };
}

// ---------------------------------------------------------------- SUB-17: a phrase picked with Shift-drag

/**
 * A dragged stretch of the line widened to the whole words it touches (UTF-16 offsets, end exclusive),
 * with the indexes of those words. Undefined when it touches no word.
 */
export function snapToWords(tokens: readonly Token[], span: readonly [number, number]): { span: [number, number]; words: number[] } | undefined {
  const words: number[] = [];
  tokens.forEach((t, i) => {
    if (t.isWord && t.start < span[1] && t.end > span[0]) words.push(i);
  });
  if (!words.length) return undefined;
  return { span: [tokens[words[0]!]!.start, tokens[words[words.length - 1]!]!.end], words };
}

/** The knowledge key of a phrase no dictionary knows: its text in lower case, marked as a phrase. */
export function phraseKey(text: string): string {
  return `${text.trim().replace(/\s+/g, ' ').toLowerCase()}|phrase`;
}

/**
 * What the card key saves for a phrase picked with Shift-drag: one expression, its words marked in the
 * line. `found` is what the lookup found for the phrase's text (its dictionary form, meanings, key).
 */
export function phraseTarget(tokens: readonly Token[], words: readonly number[], found: Token): MineTarget {
  const marks = words.map((i): [number, number] => [tokens[i]!.start, tokens[i]!.end]);
  return {
    kind: 'expression',
    head: words[0] ?? 0,
    itemKey: found.itemKey ?? phraseKey(found.text),
    headword: found.lemma ?? found.text,
    reading: found.reading,
    pos: found.pos,
    gloss: found.gloss,
    entryIds: found.entryIds ?? [],
    marks,
    text: found.text,
  };
}
