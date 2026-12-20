/**
 * Word lists for a volume and a series (MANGA-10): every word with how often it occurs, a bubble it
 * occurs in, which are not yet known, an estimate of how hard the volume is for this learner, and the
 * words worth learning before reading it (the unknown words that come up most).
 *
 * A list is built once from the analysed text and kept until the text changes (a correction or new
 * pages read from the pictures change its fingerprint). What the learner knows is not stored in it: it
 * is asked for each time the list is shown, so the list follows the learner.
 */
import type { KnowledgeState, Token } from '@mitaii/engine/view';
import { NOT_VOCABULARY, UNKNOWN } from '../reader/words.ts';
import { blockLines, type MangaPageText } from './types.ts';

/** Where a word occurs: a bubble on a page, and the bubble's text with the word marked. */
export interface WordPlace {
  page: number;
  block: number;
  sentence: string;
  marks: [number, number][];
}

export interface WordRow {
  itemKey: string;
  headword: string;
  reading?: string;
  pos?: string;
  gloss?: string;
  entryId?: number;
  count: number;
  /** The first bubble it occurs in. */
  first: WordPlace;
  /** For a series list: the volume of `first`. */
  volume?: string;
}

export interface MangaWordList {
  volume: string;
  /** Of the text the list was built from (see `textFingerprint`). */
  fingerprint: string;
  lang: string;
  at: number;
  words: WordRow[];
  /** Words in the text that count as vocabulary (names, numbers and the like left out). */
  tokens: number;
  /** Characters of text in the volume (without spaces). */
  chars: number;
  /** Pages with text when the list was built. */
  pages: number;
}

/** A short fingerprint of a volume's text as the learner reads it (corrections included). */
export function textFingerprint(texts: ReadonlyMap<number, MangaPageText>, lang: string): string {
  let h = 0x811c9dc5;
  const add = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  add(lang);
  for (const index of [...texts.keys()].sort((a, b) => a - b)) {
    add(`#${index}`);
    for (const block of texts.get(index)!.blocks) add(`|${blockLines(block).join('\n')}`);
  }
  return h.toString(36);
}

/** One analysed bubble, as the list is built from. */
export interface AnalysedBubble {
  page: number;
  block: number;
  text: string;
  tokens: readonly Token[];
  classes?: readonly (string | null)[];
}

/** Counts the words of the analysed bubbles. Names, numbers and other non-words are left out. */
export function buildWordList(volume: string, lang: string, fingerprint: string, bubbles: readonly AnalysedBubble[], pages: number, at = Date.now()): MangaWordList {
  const rows = new Map<string, WordRow>();
  let tokens = 0;
  let chars = 0;
  for (const b of bubbles) {
    chars += [...b.text].filter((c) => !/\s/.test(c)).length;
    b.tokens.forEach((t, i) => {
      if (!t.isWord || !t.itemKey || t.partOf != null) return;
      if (b.classes?.[i] || NOT_VOCABULARY.test(t.pos ?? '')) return;
      tokens++;
      const row = rows.get(t.itemKey);
      if (row) {
        row.count++;
        return;
      }
      rows.set(t.itemKey, {
        itemKey: t.itemKey,
        headword: t.lemma ?? t.text,
        ...(t.reading && { reading: t.reading }),
        ...(t.pos && { pos: t.pos }),
        ...(t.gloss && { gloss: t.gloss }),
        ...(t.entryIds?.[0] !== undefined && { entryId: t.entryIds[0] }),
        count: 1,
        first: { page: b.page, block: b.block, sentence: b.text, marks: [[t.start, t.end]] },
      });
    });
  }
  const words = [...rows.values()].sort((a, b) => b.count - a.count || a.first.page - b.first.page || a.first.block - b.first.block);
  return { volume, fingerprint, lang, at, words, tokens, chars, pages };
}

/** A series' list: the volumes' lists added up, each word's first bubble from the earliest volume. */
export function mergeWordLists(lists: readonly MangaWordList[]): MangaWordList | undefined {
  if (!lists.length) return undefined;
  const rows = new Map<string, WordRow>();
  for (const list of lists) {
    for (const w of list.words) {
      const row = rows.get(w.itemKey);
      if (row) row.count += w.count;
      else rows.set(w.itemKey, { ...w, volume: w.volume ?? list.volume });
    }
  }
  return {
    volume: lists.map((l) => l.volume).join('+'),
    fingerprint: lists.map((l) => l.fingerprint).join('+'),
    lang: lists[0]!.lang,
    at: Math.max(...lists.map((l) => l.at)),
    words: [...rows.values()].sort((a, b) => b.count - a.count),
    tokens: lists.reduce((n, l) => n + l.tokens, 0),
    chars: lists.reduce((n, l) => n + l.chars, 0),
    pages: lists.reduce((n, l) => n + l.pages, 0),
  };
}

/** How hard a text is for this learner. */
export type DifficultyLevel = 'easy' | 'fine' | 'hard' | 'veryHard' | 'unknown';

export interface Difficulty {
  /** Share of the running words the learner knows or is learning, 0–1. */
  coverage: number;
  /** Different words not known yet. */
  unknownWords: number;
  /** Running words not known yet. */
  unknownTokens: number;
  level: DifficultyLevel;
}

const isUnknown = (state: KnowledgeState | undefined) => !state || UNKNOWN.has(state);

/**
 * The share of running words the learner knows, and what that means. The thresholds follow the
 * reading-research rule of thumb (Hu and Nation 2000; Schmitt, Jiang and Grabe 2011): about 98 % of
 * words known reads with ease, 95 % reads with some help, below 90 % is hard going. An estimate: the
 * learner's knowledge is itself a guess for words never looked up.
 */
export function difficultyOf(list: Pick<MangaWordList, 'words' | 'tokens'>, stateOf: (key: string) => KnowledgeState | undefined): Difficulty {
  let unknownTokens = 0;
  let unknownWords = 0;
  for (const w of list.words) {
    const state = stateOf(w.itemKey);
    if (state === 'ignored') continue;
    if (isUnknown(state)) {
      unknownTokens += w.count;
      unknownWords++;
    }
  }
  const counted = list.words.reduce((n, w) => n + (stateOf(w.itemKey) === 'ignored' ? 0 : w.count), 0);
  if (!counted) return { coverage: 0, unknownWords: 0, unknownTokens: 0, level: 'unknown' };
  const coverage = 1 - unknownTokens / counted;
  const level: DifficultyLevel = coverage >= 0.98 ? 'easy' : coverage >= 0.95 ? 'fine' : coverage >= 0.9 ? 'hard' : 'veryHard';
  return { coverage, unknownWords, unknownTokens, level };
}

/** Unknown words of a list ranked by how often they occur (first bubble as the tie-break). */
/** Grammar words (particles, auxiliaries, conjunctions): learnt by reading, not worth a card ahead. */
const GRAMMAR = /^(particle|prt|aux|auxiliary|conj|conjunction|copula|cop|det|determiner|article|pron|pronoun|interj)/i;

export function worthLearning(list: Pick<MangaWordList, 'words'>, stateOf: (key: string) => KnowledgeState | undefined, limit = 30): WordRow[] {
  return list.words
    .filter((w) => !GRAMMAR.test(w.pos ?? ''))
    .filter((w) => w.count >= 2 || list.words.length < 40)
    .filter((w) => isUnknown(stateOf(w.itemKey)))
    .sort((a, b) => b.count - a.count || a.first.page - b.first.page || a.first.block - b.first.block)
    .slice(0, limit);
}
