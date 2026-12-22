import { guessLanguage } from '../../../extension/lib/language-guess.ts';

/** Letters of a writing system, by the name `Intl.Locale` gives it. */
const LETTERS: Record<string, RegExp> = {
  Latn: /\p{Script=Latin}/u, Jpan: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u, Hans: /\p{Script=Han}/u, Hant: /\p{Script=Han}/u, Kore: /\p{Script=Hangul}/u,
  Cyrl: /\p{Script=Cyrillic}/u, Arab: /\p{Script=Arabic}/u, Hebr: /\p{Script=Hebrew}/u, Grek: /\p{Script=Greek}/u, Thai: /\p{Script=Thai}/u, Deva: /\p{Script=Devanagari}/u,
  Laoo: /\p{Script=Lao}/u, Khmr: /\p{Script=Khmer}/u, Mymr: /\p{Script=Myanmar}/u, Tibt: /\p{Script=Tibetan}/u, Geor: /\p{Script=Georgian}/u, Armn: /\p{Script=Armenian}/u,
};
/** Whether a text can be in a language at all: it has letters of its writing. */
const canBe = (text: string, lang: string) => LETTERS[new Intl.Locale(lang).maximize().script ?? '']?.test(text) ?? true;

/**
 * The language of a text from another program: the one it is clearly in, if the learner learns it, else
 * the one they are learning now. A single word is guessed by its letters only, for which the guess wants
 * more of them.
 */
export function languageOf(text: string, target: string, mine: readonly string[]): string {
  const letters = text.replace(/[^\p{L}]/gu, '');
  const guess = letters ? guessLanguage(letters.length < 20 ? `${text} `.repeat(Math.ceil(20 / letters.length)) : text) : undefined;
  if (guess && mine.includes(guess)) return guess;
  // German text while learning Japanese: too short to be sure of, but it is not Japanese.
  return canBe(text, target) ? target : (mine.find((lang) => canBe(text, lang)) ?? target);
}

/** Whether a word covers all of a text but its punctuation. */
export function isWhole(text: string, ranges: readonly [number, number][]): boolean {
  let rest = '';
  let at = 0;
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    rest += text.slice(at, from);
    at = to;
  }
  return !/[\p{L}\p{N}]/u.test(rest + text.slice(at));
}
