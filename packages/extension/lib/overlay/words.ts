/**
 * Pure helpers for how the subtitle line draws and mines its words (no DOM, no browser APIs), so
 * the overlay stays small and these rules are tested on their own:
 *
 * - which thing a card key saves: the expression a word is part of, or the word alone (MINE-12);
 * - a compound's parts lined up with its letters, to colour each by what the learner knows (LANG-22);
 * - when a line has so many unknown words that its underlines fade (KNOW-05);
 * - the reading shown over a Chinese word, as pinyin or zhuyin (LANG-52);
 * - the drag across characters that makes them one word (LANG-50).
 */
import { pinyinMarks, pinyinToZhuyin, type KnowledgeState, type Token, type TokenPart } from '@mitaii/engine/view';

/** A line fades its styling when more than this share of its counted words is not known (KNOW-05). */
export const FADE_UNKNOWN_SHARE = 0.25;
/** A drag across the line becomes a re-split only after the pointer has moved this far (LANG-50). */
export const DRAG_START_PX = 6;
/** Languages written without spaces, where the learner can drag to re-split. */
const UNSPACED = /^(zh|ja|yue|wuu|lzh)(-|$)/i;

export function canResplit(lang: string): boolean {
  return UNSPACED.test(lang);
}

// ---------------------------------------------------------------- mining

export interface MineTarget {
  /** `expression`: the dictionary phrase the word is part of; `word`: the word (a separated verb as its verb). */
  kind: 'expression' | 'word';
  /** Index of the token the card is about (the verb of a separated prefix). */
  head: number;
  itemKey?: string;
  headword: string;
  reading?: string;
  pos?: string;
  gloss?: string;
  entryIds: number[];
  /** UTF-16 spans of the line to mark on the card. */
  marks: [number, number][];
  /** What the key hint calls it. */
  text: string;
}

/** True when the token is a separated verb or its prefix ("fängt … an"). */
function separable(tokens: Token[], head: number): boolean {
  return tokens[head]?.partOf != null || tokens.some((t) => t.partOf === head);
}

/**
 * What a card key saves for the word at `index`: the expression it is part of, unless `single` asks for
 * the word alone. A separated verb is always mined as its verb.
 */
export function mineTarget(tokens: Token[], index: number, single: boolean): MineTarget | undefined {
  const picked = tokens[index];
  if (!picked) return undefined;
  const head = picked.partOf ?? index;
  const token = tokens[head] ?? picked;
  const expression = token.expression;
  if (expression && !single && !separable(tokens, head)) {
    const marks = tokens.filter((t) => t.isWord && t.start >= expression.start && t.end <= expression.end).map((t): [number, number] => [t.start, t.end]);
    return {
      kind: 'expression',
      head,
      itemKey: expression.itemKey,
      headword: expression.lemma,
      reading: expression.reading,
      gloss: expression.gloss,
      entryIds: expression.entryIds,
      marks: marks.length ? marks : [[expression.start, expression.end]],
      text: expression.text,
    };
  }
  return {
    kind: 'word',
    head,
    itemKey: token.itemKey,
    headword: token.lemma ?? token.text,
    reading: token.reading,
    pos: token.pos,
    gloss: token.gloss,
    entryIds: token.entryIds ?? [],
    marks: tokens.filter((t, i) => i === head || t.partOf === head).map((t): [number, number] => [t.start, t.end]),
    text: token.text,
  };
}

/** Whether the non-word token at `index` sits inside an expression (the space in "auf jeden Fall"), to underline it too. */
export function insideExpression(tokens: Token[], index: number): boolean {
  const t = tokens[index];
  if (!t || t.isWord) return false;
  const before = tokens.slice(0, index).reverse().find((x) => x.isWord);
  const after = tokens.slice(index + 1).find((x) => x.isWord);
  const e = before?.expression;
  return Boolean(e && after?.expression && after.expression.start === e.start && after.expression.end === e.end && t.start >= e.start && t.end <= e.end);
}

/** Same expression (by its span in the line). */
export function sameExpression(a: Token | undefined, b: Token | undefined): boolean {
  return Boolean(a?.expression && b?.expression && a.expression.start === b.expression.start && a.expression.end === b.expression.end);
}

// ---------------------------------------------------------------- compounds

export interface AlignedPart {
  /** The letters of the word this part covers (with any linking letters, "Kranken", "versicherungs"). */
  text: string;
  part: TokenPart;
}

/** Linking letters between compound parts are at most this long ("ens", "es", "er", "n", "s"). */
const MAX_LINK = 3;

/**
 * A compound's parts lined up with the letters of the word, for colouring each part (LANG-22). The parts
 * carry dictionary forms ("Kranke", "Versicherung", "Karte"); the word has linking letters and dropped
 * endings ("Krankenversicherungskarte"). Undefined when the word has fewer than two parts with their own
 * item, or they cannot be lined up.
 */
export function alignParts(text: string, parts: TokenPart[] | undefined): AlignedPart[] | undefined {
  if (!parts || parts.length < 2 || parts.filter((p) => p.itemKey).length < 2) return undefined;
  const lower = text.toLowerCase();
  const stem = (p: TokenPart) => {
    const t = p.text.toLowerCase();
    return t.length > 3 && t.endsWith('e') ? t.slice(0, -1) : t;
  };
  const out: AlignedPart[] = [];
  let at = 0;
  for (let k = 0; k < parts.length; k++) {
    const part = parts[k]!;
    const s = stem(part);
    if (!s || !lower.startsWith(s, at)) return undefined;
    if (k === parts.length - 1) {
      if (lower.length - (at + s.length) > MAX_LINK) return undefined;
      out.push({ text: text.slice(at), part });
      break;
    }
    const next = stem(parts[k + 1]!);
    const from = at + s.length;
    let found = -1;
    for (let j = from; j <= from + MAX_LINK && j < lower.length; j++) {
      if (lower.startsWith(next, j)) {
        found = j;
        break;
      }
    }
    if (found < 0) return undefined;
    out.push({ text: text.slice(at, found), part });
    at = found;
  }
  return out.length === parts.length ? out : undefined;
}

// ---------------------------------------------------------------- fading

export interface LineCount {
  unknown: number;
  total: number;
}

/**
 * Words of a line that are not known, counted the way `linesComprehension` counts them: each word once
 * (a separated prefix with its verb), leaving out ignored words and, through `excluded`, names, numbers,
 * interjections and junk the learner did not mark.
 */
export function countUnknown(tokens: readonly Token[], stateOf: (token: Token) => KnowledgeState, excluded: (index: number) => boolean): LineCount {
  let unknown = 0;
  let total = 0;
  tokens.forEach((t, i) => {
    if (!t.isWord || t.partOf != null || !t.itemKey) return;
    const state = stateOf(t);
    if (state === 'ignored' || excluded(i)) return;
    total += 1;
    if (state !== 'known') unknown += 1;
  });
  return { unknown, total };
}

/** KNOW-05: more than about a quarter of the line unknown, so its underlines say nothing; draw them faintly. */
export function fades(count: LineCount): boolean {
  return count.total > 0 && count.unknown / count.total > FADE_UNKNOWN_SHARE;
}

// ---------------------------------------------------------------- readings

export type ChineseReading = 'pinyin' | 'zhuyin';

/** The reading to show over a word (LANG-52): Chinese as tone-marked pinyin or as zhuyin; others, Jyutping too, as they are. */
export function readingText(reading: string, lang: string, chinese: ChineseReading): string {
  if (!/^zh(-|$)/i.test(lang)) return reading;
  return chinese === 'zhuyin' ? pinyinToZhuyin(reading) : pinyinMarks(reading);
}

// ---------------------------------------------------------------- drag to re-split

/** A stretch of the line under the pointer: one character, or a whole word when characters cannot be told apart. */
export type Span = [number, number];

/**
 * The drag gesture that makes a stretch of characters one word (LANG-50). It only becomes a drag after
 * the pointer has moved `DRAG_START_PX`, so a click still pins a word and hovering still opens its popup.
 */
export class ResplitGesture {
  private origin: { x: number; y: number; span: Span } | undefined;
  private current: Span | undefined;
  private started = false;

  /** The pointer went down over `span` (or over nothing that can be re-split). */
  down(x: number, y: number, span: Span | undefined): void {
    this.origin = span ? { x, y, span } : undefined;
    this.current = span;
    this.started = false;
  }

  /** The pointer moved; true while it is a drag. */
  move(x: number, y: number, span: Span | undefined): boolean {
    const o = this.origin;
    if (!o) return false;
    if (!this.started && Math.hypot(x - o.x, y - o.y) >= DRAG_START_PX) this.started = true;
    if (span) this.current = span;
    return this.started;
  }

  get dragging(): boolean {
    return this.started;
  }

  /** The stretch covered so far, from the first character to the last, end exclusive. */
  get span(): Span | undefined {
    const o = this.origin;
    if (!o || !this.current) return undefined;
    return [Math.min(o.span[0], this.current[0]), Math.max(o.span[1], this.current[1])];
  }

  /** The pointer went up: the stretch to make one word, if this was a drag across two or more characters. */
  up(): Span | undefined {
    const span = this.started ? this.span : undefined;
    this.cancel();
    return span && span[1] - span[0] >= 2 ? span : undefined;
  }

  cancel(): void {
    this.origin = undefined;
    this.current = undefined;
    this.started = false;
  }
}
