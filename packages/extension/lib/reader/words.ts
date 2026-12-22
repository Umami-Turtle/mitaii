/**
 * Pure rules for the reader's words (no DOM), tested on their own:
 * - how a paragraph's text nodes are cut into word pieces to colour;
 * - the sentence a word is in, for the card (MINE in the reader);
 * - the reading furigana give a word, and the dictionary entry it picks (READ-18);
 * - the words "Mark page as read" counts (READ-16).
 */
import { pinyinMarks, pinyinToZhuyin, type Entry, type KnowledgeState, type Token } from '@mitaii/engine/view';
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

// ------------------------------------------------------------------ W65: zhuyin and pinyin (READ-23)

/**
 * A reading over several characters at once, "zhōng guó" over 中国人's first two or a whole sentence,
 * cut to one character each when it has as many syllables as characters; words can then be read.
 */
export function perCharacter(rubies: readonly RubySpan[], text: string): RubySpan[] {
  return rubies.flatMap((r) => {
    const syllables = r.reading.split(/[\s\u3000'’·-]+/u).filter(Boolean);
    const chars = [...text.slice(r.start, r.end)];
    if (syllables.length < 2 || syllables.length !== chars.length || !chars.every((c) => HAN.test(c))) return [r];
    let at = r.start;
    return chars.map((c, i) => ({ start: at, end: (at += c.length), reading: syllables[i]! }));
  });
}

/** Zhuyin and pinyin as they are compared: small letters, no spaces, the first tone unmarked. */
const written = (reading: string) => reading.normalize('NFC').toLowerCase().replace(/[\s\u3000'’·ˉ-]+/gu, '').replace(/ɡ/g, 'g').replace(/[ăĕĭŏŭ]/g, (c) => 'ǎěǐǒǔ'['ăĕĭŏŭ'.indexOf(c)]!);
/** The same without tones: a book may write the tone as it is spoken (bú duì), dictionaries as it stands alone. */
const toneless = (reading: string) => written(reading).normalize('NFD').replace(/[\u0300\u0301\u0304\u030c]/g, '').normalize('NFC').replace(/[ˊˇˋ˙1-5]/g, '');

/**
 * Of a Chinese word's entries, the one the book's own zhuyin or pinyin gives: 行 under ㄏㄤˊ or háng is
 * not the 行 read xíng. Undefined when the readings do not decide it.
 */
export function entryForChineseReading(ruby: string, entries: readonly Entry[]): Entry | undefined {
  const forms = (e: Entry) => [pinyinMarks(e.reading ?? ''), pinyinToZhuyin(e.reading ?? ''), e.reading ?? ''];
  const own = written(ruby);
  if (!own) return undefined;
  const exact = entries.find((e) => e.reading && forms(e).some((f) => written(f) === own));
  if (exact) return exact;
  const bare = toneless(ruby);
  const near = entries.filter((e) => e.reading && forms(e).some((f) => toneless(f) === bare));
  // Without the tone, only when every entry left is read the same (a name and a word, say).
  return new Set(near.map((e) => written(pinyinMarks(e.reading!)))).size === 1 ? near[0] : undefined;
}

/** The token as the book's zhuyin or pinyin reads it: that entry first, with its meaning. */
export function withChineseReading(token: Token, entry: Entry): Token {
  if (entry.id === token.entryIds?.[0]) return token;
  const gloss = entry.senses[0]?.glosses.slice(0, 3).join('; ');
  return {
    ...token,
    reading: pinyinMarks(entry.reading ?? ''),
    lemma: entry.headword,
    entryIds: [entry.id, ...(token.entryIds ?? []).filter((id) => id !== entry.id)],
    itemKey: entry.headword,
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
