/**
 * W57: characters the learner knows (LANG-36), and what the character page shows of one (LANG-35, LANG-55).
 *
 * A character is known when a word the learner knows is written with it: the known-kanji set is derived
 * from the known words, never asked for. A new word whose characters are all known is easier to learn
 * (`learnability`), which word lists and the value of a card can use.
 *
 * Pure functions, shared by the background (handler.ts), the character page and the tests.
 */
import type { KnowledgeRecord } from '@mitaii/engine/view';

const HAN = /\p{Script=Han}/u;

/** The written word of a knowledge item: Japanese keys are "word|reading", German "word|pos", Chinese the word. */
export function wordOfKey(key: string): string {
  const bar = key.indexOf('|');
  return bar < 0 ? key : key.slice(0, bar);
}

/** The reading in a Japanese key ("生|なま" → "なま"), if any. */
export function readingOfKey(key: string): string | undefined {
  const bar = key.indexOf('|');
  return bar < 0 ? undefined : key.slice(bar + 1) || undefined;
}

/** The distinct Han characters of a word, in order. */
export function hanOf(word: string): string[] {
  return [...new Set([...word].filter((c) => HAN.test(c)))];
}

/** Records that count as known for the known-character set: the learner knows the word, said so or assumed. */
export const countsAsKnown = (r: Pick<KnowledgeRecord, 'state'>): boolean => r.state === 'known';

/** Every character of the known words, with the known words that use it (keys), in the order met. */
export function knownCharacters(records: readonly Pick<KnowledgeRecord, 'key' | 'state'>[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of records) {
    if (!countsAsKnown(r)) continue;
    for (const c of hanOf(wordOfKey(r.key))) {
      const words = out.get(c);
      if (words) {
        if (!words.includes(r.key)) words.push(r.key);
      } else out.set(c, [r.key]);
    }
  }
  return out;
}

export interface Learnability {
  /** The word's Han characters. */
  chars: string[];
  /** Those the learner already knows from other words. */
  known: string[];
  /**
   * 0–1: how much of the word's writing is already known. 1 for a word of known characters (or none:
   * kana, Latin), 0 when every character is new. A word list or card value can weigh new words by it.
   */
  score: number;
}

/** How easy a new word is to learn from its characters (LANG-36). */
export function learnability(word: string, known: ReadonlySet<string> | ReadonlyMap<string, unknown>): Learnability {
  const chars = hanOf(word);
  const knownChars = chars.filter((c) => known.has(c));
  return { chars, known: knownChars, score: chars.length ? knownChars.length / chars.length : 1 };
}

/** What the character page shows of one character's stroke order (from the pack's `strokes.json`). */
export interface StrokeData {
  /** Strokes in writing order, as SVG path data. */
  strokes: string[];
  /** The parts the character is built from. */
  parts: string[];
  /** How the character came to be (Make Me a Hanzi, Chinese). */
  hint?: string;
  viewBox: string;
  /** "KanjiVG 20260714", "Make Me a Hanzi". */
  source: string;
  license: string;
}

/** The pack's `strokes.json`, as written by `crates/mitaii-pack/src/strokes.rs`. */
export interface StrokeFile {
  format: number;
  source: string;
  license: string;
  viewBox: string;
  /** Strokes, parts, how it came to be, and characters easily taken for it (DICT-23; packs from wave 12 on). */
  chars: Record<string, { s: string[]; p?: string[]; h?: string; l?: string[] }>;
}

/** One character's stroke data from the file, or undefined. */
export function strokesOf(file: StrokeFile | undefined, char: string): StrokeData | undefined {
  const c = file?.chars[char];
  if (!file || !c?.s.length) return undefined;
  return { strokes: c.s, parts: c.p ?? [], hint: c.h, viewBox: file.viewBox, source: file.source, license: file.license };
}

/** A known word that uses the character, for the page. */
export interface KnownWord {
  key: string;
  word: string;
  reading?: string;
}

/** Everything the character page shows (`depth:character`). */
export interface CharacterInfo {
  char: string;
  lang: string;
  /** False when the language has no pack yet. */
  pack: boolean;
  strokes?: StrokeData;
  /** KANJIDIC facts (Japanese): on and kun readings, meanings, numbers. */
  kanji?: { on: string[]; kun: string[]; meanings: string[]; strokes?: number; grade?: number; jlpt?: number; frequency?: number };
  /** The pack's entry for the character as a word: reading(s) and meaning. */
  word?: { reading?: string; meanings: string[] };
  /** Characters easily taken for it (末 for 未), with what tells them apart: how each is read and what it means (DICT-23). */
  alike: { char: string; reading?: string; meaning?: string }[];
  /** Known words written with it. */
  knownWords: KnownWord[];
  /** Common words written with it that the learner does not know yet. */
  otherWords: { word: string; reading?: string; gloss: string }[];
}

/** A character in one line, for telling look-alikes apart: a reading of each kind (or its pinyin) and the first meanings. */
export function readingAndMeaning(info: Pick<CharacterInfo, 'kanji' | 'word'>): { reading?: string; meaning?: string } {
  const { kanji, word } = info;
  const readings = kanji ? [kanji.on[0], kanji.kun[0]?.replace(/\..*$/, '').replace(/-/g, '')].filter(Boolean).join('、') : '';
  const meanings = kanji?.meanings.length ? kanji.meanings : (word?.meanings ?? []);
  return { reading: readings || word?.reading, meaning: meanings.slice(0, 2).join(', ') || undefined };
}

/** The known-character set's size, for the progress page (`depth:knownChars`). */
export interface KnownCharsSummary {
  lang: string;
  count: number;
  /** The characters, most used first (by how many known words use them). */
  chars: string[];
}

/** Known characters, most used first. */
export function knownCharsSummary(lang: string, known: Map<string, string[]>): KnownCharsSummary {
  const chars = [...known.entries()].sort((a, b) => b[1].length - a[1].length).map(([c]) => c);
  return { lang, count: chars.length, chars };
}
