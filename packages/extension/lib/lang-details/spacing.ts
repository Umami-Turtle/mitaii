/**
 * W57 (LANG-54): a thin space between the words of a Japanese or Chinese line, where the script
 * writes none, so a beginner sees where one word ends. It fades as the learner knows more:
 *
 * - "auto" (the default) measures each line, paragraph or speech bubble on its own: the share of its
 *   words the learner knows. Below 60 % the gap is full; it narrows to nothing at 90 %. A new learner
 *   sees every line spaced; a strong one sees spaces only where a line is still hard.
 * - "on" always spaces the words, "off" never does.
 *
 * LANG-40 (W61): a Japanese line written in kana alone (children's books, old games, a child speaking)
 * keeps the full gap on "auto" however much of it is known: kanji show where words begin, and without
 * them practised readers are helped by gaps too, which they are not in ordinary mixed text.
 *
 * The gap is a CSS margin between two word elements (`--mt-word-gap`), set on the line's element with
 * the class `mt-spaced`; the text itself is never changed, so copying, selection offsets and the
 * reader's places stay the same. Used by the subtitle line, the reader and the manga text layer.
 */

export type SpacingMode = 'auto' | 'on' | 'off';

export const SPACING_MODES: readonly SpacingMode[] = ['auto', 'on', 'off'];

/** The full gap, in em of the line's text. */
export const FULL_GAP_EM = 0.3;
/** Known share at and below which "auto" gives the full gap. */
export const FULL_BELOW = 0.6;
/** Known share at and above which "auto" gives none. */
export const NONE_ABOVE = 0.9;

/** Languages written without spaces between words. */
export function writesWithoutSpaces(lang: string): boolean {
  return /^(ja|zh|yue|wuu|lzh)(-|$)/i.test(lang);
}

export function normalizeSpacing(value: unknown): SpacingMode {
  return value === 'on' || value === 'off' ? value : 'auto';
}

/** Kana a line must have to count as text in kana alone: a lone はい or そうだね needs no gaps. */
const KANA_LINE = 8;

/** LANG-40: a line of Japanese with no kanji to show where its words begin. */
export function kanaOnly(text: string): boolean {
  return !/\p{Script=Han}/u.test(text) && (text.match(/[\p{Script=Hiragana}\p{Script=Katakana}ー]/gu)?.length ?? 0) >= KANA_LINE;
}

/**
 * The gap in em for a line whose share of known words is `known` (0 to 1; undefined when the line has
 * no words to count, which "auto" treats as fully known). `words` are the line's words, to tell a line
 * in kana alone.
 */
export function spacingGap(mode: SpacingMode, lang: string, known: number | undefined, words: readonly { text: string }[] = []): number {
  if (mode === 'off' || !writesWithoutSpaces(lang)) return 0;
  if (mode === 'on') return FULL_GAP_EM;
  if (/^ja\b/i.test(lang) && kanaOnly(words.map((w) => w.text).join(''))) return FULL_GAP_EM;
  if (known === undefined) return 0;
  if (known <= FULL_BELOW) return FULL_GAP_EM;
  if (known >= NONE_ABOVE) return 0;
  const left = (NONE_ABOVE - known) / (NONE_ABOVE - FULL_BELOW);
  return Math.round(FULL_GAP_EM * left * 100) / 100;
}

/**
 * The share of a line's words the learner knows. `counts(i)` says whether word `i` is counted at all
 * (names, numbers and particles the engine calls not vocabulary are not), `known(i)` whether it is
 * known (known or ignored).
 */
export function knownShare(words: number, counts: (i: number) => boolean, known: (i: number) => boolean): number | undefined {
  let counted = 0;
  let k = 0;
  for (let i = 0; i < words; i++) {
    if (!counts(i)) continue;
    counted++;
    if (known(i)) k++;
  }
  return counted ? k / counted : undefined;
}

/** Sets (or clears) the gap on a line's element. */
export function applySpacing(el: HTMLElement, gapEm: number): void {
  if (gapEm > 0) {
    el.style.setProperty('--mt-word-gap', `${gapEm}em`);
    el.classList.add('mt-spaced');
  } else if (el.classList.contains('mt-spaced')) {
    el.classList.remove('mt-spaced');
    el.style.removeProperty('--mt-word-gap');
  }
}
