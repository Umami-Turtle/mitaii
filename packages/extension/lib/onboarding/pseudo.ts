/**
 * Made-up words that look real (pseudo-words) for the vocabulary check (ONB-02). Generated at run
 * time from each language's sound and writing patterns, then filtered against the dictionary so
 * none of them is a real word (`isReal` is the pack's own lookup, see `onboarding/packs.ts`).
 *
 * - German: one or two syllables from common onsets, vowels and endings, with a typical suffix;
 *   nouns capitalised. Anything containing a real word of four letters or more is dropped, so no
 *   pseudo-word reads as a compound of real words.
 * - Japanese: half kana words (verb-, adjective- and noun-like shapes; katakana like loanwords),
 *   half pairs of common kanji that the dictionary does not list as a word.
 * - Chinese: pairs of common content characters that the dictionary does not list as a word.
 *
 * - Spanish, French, Russian, Korean (W62): the start of one common word and the end of another. Arabic, Thai:
 *   a common word with one consonant changed.
 *
 * **Assumed**: that dictionary absence is enough. A kanji or hanzi pair can still be guessable
 * from its parts; pairs are drawn from content characters, and function characters are avoided.
 */
import { shuffled } from './vocab-test.ts';

/** What the dictionary says about a candidate. */
export interface DictionaryCheck {
  /** True when the dictionary lists this written form, in any case (lower, capitalised, as given). */
  has(text: string): boolean;
  /** Length (UTF-16) of the longest known text starting at `offset`, inflections included; 0 for none. */
  matchAt(text: string, offset: number): number;
}

const pick = <T>(items: readonly T[], random: () => number): T => items[Math.floor(random() * items.length)]!;

// ------------------------------------------------------------------ German

const DE_ONSETS = ['b', 'br', 'bl', 'd', 'dr', 'f', 'fl', 'fr', 'g', 'gl', 'gr', 'h', 'k', 'kl', 'kr', 'kn', 'l', 'm', 'n', 'p', 'pl', 'pr', 'pf', 'r', 's', 'sch', 'schl', 'schm', 'schn', 'schr', 'schw', 'sp', 'st', 'str', 't', 'tr', 'w', 'z', 'zw'];
const DE_VOWELS = ['a', 'e', 'i', 'o', 'u', 'au', 'ei', 'ie', 'ä', 'ö', 'ü'];
const DE_CODAS = ['', 'ch', 'cht', 'ck', 'f', 'ft', 'g', 'k', 'l', 'lt', 'm', 'mp', 'n', 'nd', 'ng', 'nk', 'nt', 'r', 'rn', 'rt', 's', 'st', 't', 'tz'];
const DE_NOUN_SUFFIXES = ['el', 'er', 'ung', 'heit', 'e', 'ling', 'nis'];
const DE_OTHER_SUFFIXES = ['en', 'ern', 'eln', 'ig', 'lich', 'isch', 'bar'];

function germanCandidate(random: () => number): string {
  const syllable = (coda: boolean) => pick(DE_ONSETS, random) + pick(DE_VOWELS, random) + (coda ? pick(DE_CODAS.filter(Boolean), random) : pick(DE_CODAS, random));
  // Two syllables now and then; the second one plain (no umlaut or diphthong).
  let stem = syllable(false);
  if (random() < 0.25) stem += pick(['b', 'd', 'g', 'l', 'm', 'n', 'r', 't'], random) + pick(['a', 'e', 'i', 'o', 'u'], random);
  // Endings that start with a vowel need a consonant before them ("Flond-ung", not "Flei-ung").
  if (/[aeiouäöü]$/.test(stem)) stem += pick(DE_CODAS.filter(Boolean), random);
  if (random() < 0.5) {
    const word = stem + pick(DE_NOUN_SUFFIXES, random);
    return word[0]!.toUpperCase() + word.slice(1);
  }
  const prefix = random() < 0.25 ? pick(['be', 'ver', 'ent', 'zer'], random) : '';
  return prefix + stem + pick(DE_OTHER_SUFFIXES, random);
}

// ---------------------------------------------------------------- Japanese

const KANA_CV = 'かきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろがぎぐげござじずぜぞだでどばびぶべぼぱぴぷぺぽ'.split('');
const KATA_CV = 'カキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモラリルレロガギグゲゴザジズゼゾダデドバビブベボパピプペポ'.split('');

function kanaCandidate(random: () => number): string {
  const mora = () => pick(KANA_CV, random);
  switch (Math.floor(random() * 4)) {
    case 0: // verb-like: ねもらる
      return mora() + mora() + pick(['る', 'う', 'く', 'む', 'す'], random);
    case 1: // i-adjective-like: もさしい
      return mora() + mora() + pick(['い', 'しい'], random);
    case 2: {
      // loanword-like: ブロンタ, ザミーテ
      const k = () => pick(KATA_CV, random);
      return k() + (random() < 0.5 ? 'ー' : 'ン') + k() + (random() < 0.5 ? k() : '');
    }
    default: // noun-like: ぬもさ
      return mora() + mora() + mora();
  }
}

function pairCandidate(chars: readonly string[], random: () => number): string {
  const a = pick(chars, random);
  let b = pick(chars, random);
  for (let i = 0; i < 4 && b === a; i++) b = pick(chars, random);
  return a + b;
}

/** Characters too grammatical to pair: a pair with one reads as a phrase, not a made-up word. */
const FUNCTION_CHARS = new Set([...'呀嘛哈儿它著啦哦嗯呗坏几啥并由因非子份俺彼私君多少超化正両実見的了是在我和有不人也你为他这中与就们她到说要会对着那都个一以上下大小没很还么吗呢吧啊把被让给从向比又再才只已最更太等之其而或且但所如二三四五六七八九十百千万何今此该各每些哪谁什怎样能可得过来去出年日月时自己的']);

/** Single characters of the ranked list that are content words, for pairing (Chinese, Japanese kanji). */
export function pairCharacters(singles: readonly string[]): string[] {
  return [...new Set(singles.filter((ch) => /^[一-鿿]$/.test(ch) && !FUNCTION_CHARS.has(ch)))];
}

// ------------------------------------------- Spanish, French, Russian, Korean, Arabic, Thai (W62)

const VOWELS = /[aeiouyáéíóúàâèêëîïôùûüаеёиоуыэюя]/i;

/** Where a word can be cut so that both halves look like the language: after a vowel before a consonant. */
function cutsOf(word: string): number[] {
  const out: number[] = [];
  for (let i = 1; i < word.length - 1; i++) if (VOWELS.test(word[i - 1]!) && !VOWELS.test(word[i]!)) out.push(i);
  return out;
}

const THAI_CONSONANTS = [...'กขคงจชดตทนบปผพฟมยรลวสหอ'];
const THAI_CONSONANT = /[\u0E01-\u0E2E]/g;
const ARABIC_LETTERS = [...'بتثجحخدذرزسشصضطظعغفقكلمن'];

/**
 * A made-up word from the language's own common words: the start of one and the end of another (Spanish,
 * French, Russian by syllables, Korean by its blocks), or one consonant changed (Arabic, Thai).
 */
function splicedCandidate(lang: string, words: readonly string[], random: () => number): string | undefined {
  const a = pick(words, random);
  if (lang === 'ko') return a.slice(0, -1) + pick(words, random).slice(-1);
  if (lang === 'ar') {
    const at = 1 + Math.floor(random() * (a.length - 1));
    return ARABIC_LETTERS.includes(a[at]!) ? a.slice(0, at) + pick(ARABIC_LETTERS, random) + a.slice(at + 1) : undefined;
  }
  if (lang === 'th') {
    const places = [...a.matchAll(THAI_CONSONANT)].map((m) => m.index);
    if (!places.length) return undefined;
    const at = pick(places, random);
    return a.slice(0, at) + pick(THAI_CONSONANTS, random) + a.slice(at + 1);
  }
  const b = pick(words, random);
  const [from, to] = [cutsOf(a), cutsOf(b)];
  if (!from.length || !to.length) return undefined;
  const text = a.slice(0, from[0]!) + b.slice(pick(to, random));
  return text.length >= 4 && text.length <= 11 ? text : undefined;
}

/** Languages whose pseudo-words come from their own common words. */
const SPLICED: ReadonlySet<string> = new Set(['es', 'fr', 'ru', 'ko', 'ar', 'th']);

/** Words fit for `splicedCandidate`: lower-case words of ordinary length. */
export function spliceWords(lang: string, words: readonly string[]): string[] {
  if (!SPLICED.has(lang)) return [];
  const [min, max] = lang === 'ko' ? [2, 4] : lang === 'th' ? [3, 8] : lang === 'ar' ? [3, 6] : [4, 10];
  return words.filter((w) => w.length >= min && w.length <= max && w === w.toLowerCase());
}

// ------------------------------------------------------------------ filter

/** Chance also spells rude words ("cunt" from French halves); none is shown, whatever language it is rude in. */
const RUDE = /cunt|fuck|shit|cock|dick|twat|nigg|fagg|slut|whore|rape|fick|fotz|hure|nutt|arsch|schei[sß]|put[aeo]|merd|encul|niqu|salop|bite|coñ|verga|mierd|joder|polla|ху[йеяи]|пизд|бля|[её]б[аеиу]|씨발|병신|보지|자지/i;

/** True when a candidate is (or contains) a real word, so it cannot serve as a pseudo-word. */
export function looksReal(lang: string, text: string, dict: DictionaryCheck): boolean {
  if (dict.has(text) || dict.has(text.toLowerCase())) return true;
  const longest = dict.matchAt(text, 0);
  if (lang === 'ja' || lang === 'zh') {
    // A pair the dictionary has (as a word, or the start of a longer one) is out; for kana, so is
    // a word that is mostly a real one.
    if (/^[一-鿿]{2}$/.test(text)) return longest >= 2;
    return longest >= Math.ceil(text.length * 0.6);
  }
  if (longest >= Math.ceil(text.length * 0.6)) return true;
  // No real word of four letters or more anywhere inside (it would read as a compound).
  for (let i = 0; i < text.length; i++) {
    for (let j = i + 4; j <= text.length; j++) {
      if ((i > 0 || j < text.length) && dict.has(text.slice(i, j))) return true;
    }
  }
  return false;
}

export interface PseudoOptions {
  random: () => number;
  count: number;
  /** Common single characters, for Japanese and Chinese pairs (see `pairCharacters`). */
  characters?: readonly string[];
  /** W62: the language's common words, for languages that make theirs from them (see `spliceWords`). */
  words?: readonly string[];
  /** Words the check also shows; a pseudo-word never repeats one. */
  avoid?: ReadonlySet<string>;
}

/** Up to `count` pseudo-words for `lang`, none of them in the dictionary; empty for other languages. */
export function pseudoWords(lang: string, dict: DictionaryCheck, options: PseudoOptions): string[] {
  const { random, count } = options;
  const chars = pairCharacters(options.characters ?? []);
  const words = spliceWords(lang, options.words ?? []);
  const candidate = (): string | undefined => {
    if (words.length >= 20) return splicedCandidate(lang, words, random) ?? '';
    if (lang === 'de') return germanCandidate(random);
    if (lang === 'zh') return chars.length >= 2 ? pairCandidate(chars, random) : undefined;
    if (lang === 'ja') return chars.length >= 2 && random() < 0.5 ? pairCandidate(chars, random) : kanaCandidate(random);
    return undefined;
  };
  const out = new Set<string>();
  for (let tries = 0; out.size < count && tries < count * 60; tries++) {
    const text = candidate();
    if (text === undefined) break;
    if (!text || out.has(text) || options.avoid?.has(text) || RUDE.test(text) || looksReal(lang, text, dict)) continue;
    out.add(text);
  }
  return shuffled([...out], random);
}
