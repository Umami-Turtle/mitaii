/**
 * W56: how a line in the learned language is laid out, for the subtitle overlay, the reader and the
 * pages that show lines. Pure and framework-free, so the overlay (shadow root, no page CSS) and the
 * React pages share it.
 *
 * - LANG-07: Arabic, Hebrew, Persian, Urdu and the other languages written right to left get
 *   `dir="rtl"` on their line. The browser's bidirectional algorithm then places numbers and Latin
 *   words inside the line correctly; the word cursor keys follow the reading direction, so `[` still
 *   moves the cursor to the left on screen and `]` to the right.
 * - LANG-11: the romanisation shown above a word (Russian, Korean, Arabic, Thai, Greek…), like furigana:
 *   only over words the learner does not know yet, while readings are on, so it fades as they learn.
 *   The engine works it out (`crates/mitaii-core/src/lang/romanize.rs`); here only whether to show it.
 *
 * The list of right-to-left languages mirrors `right_to_left` in `crates/mitaii-core/src/lang/generic.rs`.
 */
import type { KnowledgeState, Token } from '@mitaii/engine/view';

const RIGHT_TO_LEFT = new Set(['ar', 'arz', 'apc', 'ary', 'acm', 'fa', 'prs', 'ur', 'ps', 'sd', 'ug', 'ckb', 'he', 'yi', 'dv', 'syr', 'nqo', 'bal', 'glk', 'mzn', 'lrc']);

const primary = (lang: string | undefined) => (lang ?? '').toLowerCase().split(/[-_]/)[0] ?? '';

/** Whether a language (a BCP 47 tag) is written right to left. */
export function isRightToLeft(lang: string | undefined): boolean {
  const tag = (lang ?? '').toLowerCase();
  // A script subtag decides first: Azerbaijani in Arabic letters, Kurdish in Latin letters.
  if (/-arab\b|-hebr\b|-thaa\b|-syrc\b|-nkoo\b/.test(tag)) return true;
  if (/-latn\b|-cyrl\b/.test(tag)) return false;
  return RIGHT_TO_LEFT.has(primary(lang));
}

/** The `dir` value for a line in `lang`. */
export function textDirection(lang: string | undefined): 'rtl' | 'ltr' {
  return isRightToLeft(lang) ? 'rtl' : 'ltr';
}

/**
 * The step through the line's words (in reading order) for a cursor key that means "left" (-1) or
 * "right" (+1) on screen: in a right-to-left line, the word on the left is the next one.
 */
export function cursorStep(screenDelta: -1 | 1, dir: string | undefined): -1 | 1 {
  return dir === 'rtl' ? (-screenDelta as -1 | 1) : screenDelta;
}

/** Words written in Han characters or kana take furigana or pinyin, not a romanisation. */
const HAN_OR_KANA = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** States that count as "not known yet" for reading aids. */
const UNFAMILIAR: ReadonlySet<KnowledgeState> = new Set<KnowledgeState>(['new', 'seen', 'lookedUp', 'learning']);

/**
 * The romanisation to draw above a word, or undefined: readings must be on, the word not known yet
 * (or `everyWord` asked for every word), and the engine must have one for it.
 */
export function romanOver(token: Pick<Token, 'roman' | 'text' | 'isWord'>, state: KnowledgeState, readings: boolean, everyWord = false): string | undefined {
  if (!readings || !token.isWord || !token.roman || HAN_OR_KANA.test(token.text)) return undefined;
  if (!everyWord && !UNFAMILIAR.has(state)) return undefined;
  return token.roman;
}

/** Scripts whose words take a romanisation, by language, with the scheme used (shown in Settings). */
export const ROMANIZATION_SCHEMES: Record<string, string> = {
  ru: 'BGN/PCGN',
  be: 'BGN/PCGN',
  uk: 'Ukrainian national system (2010)',
  bg: 'Streamlined System (2009)',
  sr: 'Serbian Latin alphabet',
  mk: 'Macedonian official (2008)',
  el: 'ELOT 743',
  ko: 'Revised Romanization of Korean',
  ka: 'Georgian national system (2002)',
};

/** Languages whose romanisation is the dictionary's own (Wiktionary's), shown for the exact word only. */
export const DICTIONARY_ROMANIZATION = ['ar', 'fa', 'ur', 'ps', 'he', 'yi', 'th', 'lo', 'km', 'my', 'bo', 'hi', 'bn', 'pa', 'gu', 'mr', 'ne', 'ta', 'te', 'kn', 'ml', 'si', 'am', 'hy', 'ckb', 'sd', 'ug', 'dv'];

/** Whether words of `lang` can get a romanisation at all. */
export function hasRomanization(lang: string | undefined): boolean {
  const code = primary(lang);
  return code in ROMANIZATION_SCHEMES || DICTIONARY_ROMANIZATION.includes(code);
}
