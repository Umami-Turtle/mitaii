/**
 * W63 (ACQ-09, SUB-23): times inside a line, where a track has them: YouTube's automatic captions time every
 * word, karaoke lines every syllable.
 *
 * - The word being said is marked in the line (off by default; always for a karaoke line that is the line).
 * - A card's sound and clip end when the last word does, not when the caption goes: automatic captions
 *   stay up until the next one, however long the pause.
 */
import type { Cue, Token } from '@mitaii/engine/view';

/** A timed word found in the line's text (UTF-16 offsets, end exclusive). */
export interface WordSpan {
  start: number;
  end: number;
  startMs: number;
}

/** Each timed word's place in the line's text, in order; words a clean-up took out of the text are skipped. */
export function wordSpans(text: string, words: Cue['words']): WordSpan[] {
  const out: WordSpan[] = [];
  let from = 0;
  for (const w of words ?? []) {
    const word = w.text.trim();
    const at = word ? text.indexOf(word, from) : -1;
    if (at < 0) continue;
    from = at + word.length;
    out.push({ start: at, end: from, startMs: w.startMs });
  }
  return out;
}

/** Index of the word being said at `nowMs`: the last that has started, or -1 before the first. */
export function currentWord(spans: readonly WordSpan[], nowMs: number): number {
  let i = spans.length - 1;
  while (i >= 0 && spans[i]!.startMs > nowMs) i--;
  return i;
}

/** How long a word takes to say, at the slow end: about 90 ms a letter, a Chinese or Japanese character 260 ms. */
function longestSaid(word: string): number {
  let ms = 350;
  for (const c of word) ms += /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c) ? 260 : 90;
  return ms;
}

/**
 * When a line's speech starts and ends, from its words' times: the first word to the last one said. Only
 * ever tighter than the caption's own times, and only where every part of the line is timed.
 */
export function spokenSpan(cue: Pick<Cue, 'startMs' | 'endMs' | 'text' | 'words'>): { startMs: number; endMs: number } {
  const spans = wordSpans(cue.text, cue.words);
  const first = spans[0];
  const last = spans[spans.length - 1];
  if (!first || !last || spans.length < 2) return { startMs: cue.startMs, endMs: cue.endMs };
  // Text before the first or after the last timed word (more than punctuation) has no time of its own.
  const letters = (s: string) => /[\p{L}\p{N}]/u.test(s);
  const startMs = letters(cue.text.slice(0, first.start)) ? cue.startMs : Math.max(cue.startMs, Math.min(first.startMs, cue.endMs));
  const said = last.startMs + longestSaid(cue.text.slice(last.start, last.end));
  const endMs = letters(cue.text.slice(last.end)) ? cue.endMs : Math.min(cue.endMs, said);
  return endMs - startMs >= 300 ? { startMs, endMs } : { startMs: cue.startMs, endMs: cue.endMs };
}

/** Marks the word being said among the line's elements (each carries its token's index). */
export class SpokenMark {
  private spans: WordSpan[] = [];
  private tokens: readonly Token[] = [];
  private now = -2;

  constructor(private readonly line: HTMLElement) {}

  /** The line showing changed, or was drawn again. `tokens` missing: nothing to mark. */
  set(cue: Cue | undefined, tokens: readonly Token[] | undefined): void {
    this.tokens = tokens ?? [];
    this.spans = cue && tokens ? wordSpans(cue.text, cue.words) : [];
    this.now = -2;
  }

  tick(nowMs: number, on: boolean): void {
    if (!this.spans.length) return;
    const i = on ? currentWord(this.spans, nowMs) : -1;
    if (i === this.now) return;
    this.now = i;
    const span = this.spans[i];
    for (const el of this.line.querySelectorAll<HTMLElement>('.word')) {
      const t = this.tokens[Number(el.dataset.index)];
      el.classList.toggle('saying', Boolean(span && t && t.start < span.end && t.end > span.start));
    }
  }
}
