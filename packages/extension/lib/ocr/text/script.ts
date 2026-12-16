/**
 * Which writing system a character belongs to, and which ones a subtitle language is written in.
 * The recogniser's alphabet holds Chinese, kana and Latin letters together, so a misread can put a
 * character of the wrong script into a line (a kana for a lookalike Chinese character, a Latin `l`
 * for the edge of a box); these sets say what belongs.
 */

export type Script = 'han' | 'kana' | 'hangul' | 'latin' | 'digit' | 'punct' | 'space' | 'other';

const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
const HANGUL = /\p{Script=Hangul}/u;
const LATIN = /\p{Script=Latin}/u;
const DIGIT = /\p{Nd}/u;
const PUNCT = /[\p{P}\p{S}]/u;
const SPACE = /\s/u;

export function scriptOf(ch: string): Script {
  if (HAN.test(ch)) return 'han';
  if (KANA.test(ch)) return 'kana';
  if (LATIN.test(ch)) return 'latin';
  if (DIGIT.test(ch)) return 'digit';
  if (SPACE.test(ch)) return 'space';
  if (PUNCT.test(ch)) return 'punct';
  if (HANGUL.test(ch)) return 'hangul';
  return 'other';
}

export type Family = 'zh' | 'ja' | 'ko' | 'latin' | 'other';

/** The writing family of a subtitle language (BCP 47 tag, `zh-Hant` included). */
export function familyOf(lang: string): Family {
  const primary = lang.toLowerCase().split(/[-_]/u)[0] ?? '';
  if (primary === 'zh' || primary === 'yue' || primary === 'cmn') return 'zh';
  if (primary === 'ja') return 'ja';
  if (primary === 'ko') return 'ko';
  if (['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'sv', 'da', 'no', 'nb', 'nn', 'fi', 'pl', 'cs', 'sk', 'sl', 'hr', 'ro', 'hu', 'tr', 'id', 'ms', 'vi', 'ca', 'eu', 'gl', 'et', 'lv', 'lt', 'is', 'ga', 'cy', 'af', 'sw', 'tl', 'sq', 'la', 'eo'].includes(primary)) return 'latin';
  return 'other';
}

/** Scripts a line in this family is written in (besides digits, punctuation and spaces, always allowed). */
export function lettersOf(family: Family): readonly Script[] {
  switch (family) {
    case 'zh':
      return ['han', 'latin'];
    case 'ja':
      return ['han', 'kana', 'latin'];
    case 'ko':
      return ['hangul', 'han', 'latin'];
    case 'latin':
      return ['latin'];
    default:
      return ['han', 'kana', 'hangul', 'latin', 'other'];
  }
}

/** Whether the family's own letters are CJK (spaces are not word gaps there). */
export const isCjk = (family: Family): boolean => family === 'zh' || family === 'ja';

/** How many characters of each script the text holds. */
export function countScripts(text: string): Record<Script, number> {
  const n: Record<Script, number> = { han: 0, kana: 0, hangul: 0, latin: 0, digit: 0, punct: 0, space: 0, other: 0 };
  for (const ch of text) n[scriptOf(ch)]++;
  return n;
}
