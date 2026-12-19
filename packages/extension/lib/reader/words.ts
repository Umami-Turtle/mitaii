/**
 * Pure rules for the reader's words (no DOM), tested on their own:
 * - how a paragraph's text nodes are cut into word pieces to colour;
 * - the sentence a word is in, for the card (MINE in the reader);
 * - the reading furigana give a word, and the dictionary entry it picks (READ-18);
 * - the words "Mark page as read" counts (READ-16).
 */
import type { Entry, KnowledgeState, Token } from '@mitaii/engine/view';
import { toHiragana } from '../dictionaries/yomitan.ts';
import type { RubySpan } from './dom-text.ts';

/** Parts of speech that are never vocabulary (as in the overlay, KNOW-18). */
export const NOT_VOCABULARY = /^(name|propn|proper|num|number|symbol|punct)/i;
/** States drawn as "not yet known". */
export const UNKNOWN: ReadonlySet<KnowledgeState> = new Set(['new', 'seen', 'lookedUp']);

// ------------------------------------------------------------------ cutting text nodes

export interface Piece {
  /** Offsets in the text node. */
  start: number;
  end: number;
  /** Index of the word token this piece belongs to; absent for text between words. */
  token?: number;
}

/**
 * Cuts one text node (starting at `nodeStart` in the paragraph's text, `length` long) at the word
 * tokens' edges. A word split over two nodes (a ruby base and the kana after it, bold half-words)
 * gives a piece in each.
 */
export function piecesOf(nodeStart: number, length: number, tokens: readonly Token[]): Piece[] {
  const out: Piece[] = [];
  const nodeEnd = nodeStart + length;
  let at = nodeStart;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (!t.isWord || t.end <= nodeStart) continue;
    if (t.start >= nodeEnd) break;
    const s = Math.max(t.start, nodeStart);
    const e = Math.min(t.end, nodeEnd);
    if (s > at) out.push({ start: at - nodeStart, end: s - nodeStart });
    out.push({ start: s - nodeStart, end: e - nodeStart, token: i });
    at = e;
  }
  if (at < nodeEnd) out.push({ start: at - nodeStart, end: length });
  return out;
}

// ------------------------------------------------------------------ sentences

/** Abbreviations whose full stop does not end a sentence (German first). */
const ABBREVIATIONS = /(?:^|[\s(.])(?:\p{L}|bzw|usw|etc|ca|Dr|Prof|Hr|Fr|Nr|St|vgl|ggf|evtl|inkl|bspw|Mr|Mrs|Ms|Jr|Sr|vs|e\.g|i\.e|z\.B|d\.h|u\.a)\.$/iu;
/** Closing quotes and brackets after a sentence's end mark (German closes with “ and ‘). */
const CLOSERS = '"\'»«”’“‘」』）)］]】〉》';

/**
 * The sentence holding `[start, end)` in a paragraph, as offsets: from after the previous sentence's end
 * to its own end mark and any closing quotes. Line breaks end sentences too.
 */
export function sentenceAround(text: string, start: number, end: number): [number, number] {
  const isEnd = (i: number): number | undefined => {
    const ch = text[i]!;
    if (ch === '\n') return i + 1;
    if (!/[.!?…。！？]/.test(ch)) return undefined;
    let j = i + 1;
    while (j < text.length && /[.!?…。！？]/.test(text[j]!)) j++;
    while (j < text.length && CLOSERS.includes(text[j]!)) j++;
    const cjk = /[。！？]/.test(ch);
    if (!cjk && j < text.length && !/\s/.test(text[j]!)) return undefined;
    if (ch === '.' && ABBREVIATIONS.test(text.slice(Math.max(0, i - 6), i + 1))) return undefined;
    return j;
  };
  let from = 0;
  for (let i = 0; i < start; i++) {
    const e = isEnd(i);
    if (e !== undefined && e <= start) {
      from = e;
      i = e - 1;
    }
  }
  let to = text.length;
  for (let i = Math.max(end - 1, from); i < text.length; i++) {
    const e = isEnd(i);
    if (e !== undefined && e >= end) {
      to = e;
      break;
    }
  }
  while (from < to && /\s/.test(text[from]!)) from++;
  while (to > from && /\s/.test(text[to - 1]!)) to--;
  return [from, to];
}

// ------------------------------------------------------------------ furigana (READ-18)

const HAN = /[\p{Script=Han}々〆ヶ]/u;

/**
 * The reading furigana give a word: its text with each ruby base replaced by the ruby's reading, in
 * hiragana. Only when every kanji of the word lies under furigana; undefined otherwise.
 */
export function rubyReading(token: Pick<Token, 'start' | 'end' | 'text'>, rubies: readonly RubySpan[]): string | undefined {
  const inside = rubies.filter((r) => r.start < token.end && r.end > token.start).sort((a, b) => a.start - b.start);
  if (!inside.length) return undefined;
  let out = '';
  let at = token.start;
  for (const r of inside) {
    // A ruby must sit wholly inside the word, or the word inside one ruby (jukujikun over a compound).
    if (r.start < token.start || r.end > token.end) return undefined;
    out += token.text.slice(at - token.start, r.start - token.start) + r.reading;
    at = r.end;
  }
  out += token.text.slice(at - token.start);
  if (HAN.test(out)) return undefined;
  return toHiragana(out);
}

/**
 * Of a word's dictionary entries, the one whose reading the furigana give: the same reading, or for an
 * inflected word ("開いた" read あいた), a reading that starts like it but for its last kana.
 */
export function entryForReading(token: Pick<Token, 'text' | 'lemma'>, reading: string, entries: readonly Entry[]): Entry | undefined {
  const r = toHiragana(reading);
  const exact = entries.find((e) => e.reading && toHiragana(e.reading) === r);
  if (exact) return exact;
  if (token.text === (token.lemma ?? token.text)) return undefined;
  return entries.find((e) => {
    const er = e.reading ? toHiragana(e.reading) : '';
    return er.length >= 2 && r.startsWith(er.slice(0, -1));
  });
}

/** The token as the furigana read it: the matching entry first, its item and meaning, the reading given. */
export function withRubyReading(token: Token, reading: string, entry: Entry | undefined): Token {
  if (!entry || entry.id === token.entryIds?.[0]) return { ...token, reading };
  const others = (token.entryIds ?? []).filter((id) => id !== entry.id);
  const gloss = entry.senses[0]?.glosses.slice(0, 3).join('; ');
  return {
    ...token,
    reading,
    lemma: entry.headword,
    entryIds: [entry.id, ...others],
    itemKey: entry.reading ? `${entry.headword}|${entry.reading}` : entry.headword,
    ...(gloss && { gloss }),
    pos: entry.pos[0] ?? token.pos,
  };
}

// ------------------------------------------------------------------ marking a page as read (READ-16)

/**
 * The words of a page that count as engaged exposure: each word once, without words looked up while
 * reading it (those already counted as looked up), ignored words, and names, numbers and the like.
 */
export function exposureKeys(
  paragraphs: readonly { tokens: readonly Token[]; classes?: readonly (string | null)[] }[],
  stateOf: (key: string) => KnowledgeState | undefined,
  lookedUp: ReadonlySet<string>,
): string[] {
  const keys = new Set<string>();
  for (const { tokens, classes } of paragraphs) {
    tokens.forEach((t, i) => {
      if (!t.isWord || !t.itemKey || t.partOf != null || lookedUp.has(t.itemKey)) return;
      const state = stateOf(t.itemKey);
      if (state === 'ignored') return;
      const marked = state && state !== 'new' && state !== 'seen';
      if (!marked && (classes?.[i] || NOT_VOCABULARY.test(t.pos ?? ''))) return;
      keys.add(t.itemKey);
    });
  }
  return [...keys];
}
