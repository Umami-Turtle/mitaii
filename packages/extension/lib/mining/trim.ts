/**
 * MINE-20 (W51): long lines cut to the clause around the word. A card keeps the whole line in
 * `scene.sentence` and the clause as `scene.clause` (offsets into it); cards show the clause and the
 * whole line behind a tap (lib/mining/SceneMore.tsx).
 *
 * Plain computation, no engine: clause marks are punctuation (Latin, Japanese and Chinese), plus, when
 * the engine's tokens for the line are given, the words that open or close a clause (Japanese
 * conjunctive particles, Chinese and German conjunctions). Tokens also keep a cut from falling inside a
 * word. Short lines, sentence cards and lines where the clause would be most of the line are left whole.
 */

/** What trimming needs of an engine token (a subset of `Token`). */
export interface TrimToken {
  text: string;
  start: number;
  end: number;
  isWord: boolean;
  pos?: string;
}

/** Languages written without spaces: lengths count characters, not words. */
const UNSPACED = new Set(['ja', 'zh', 'yue', 'th', 'lo', 'km', 'my', 'bo']);

/** A line longer than this (words, or characters for unspaced scripts) is trimmed. */
export const TRIM_OVER = { words: 14, chars: 30 } as const;
/** A clause shorter than this takes in its neighbour. */
const MIN_CLAUSE = { words: 4, chars: 8 } as const;
/** Trimming that keeps more than this share of the line is not worth a tap. */
const KEEP_WHOLE_SHARE = 0.85;

/** Ends a sentence: the clause never runs across it unless it must. */
const SENTENCE_END = /[.!?…。！？；;]/;
/** Ends a clause inside a sentence. */
const CLAUSE_END = /[,:،、，：—–]/;
/** Quotes and brackets that open a new part. */
const OPENERS = /[「『（(“"«‹]/;
const CLOSERS = /[」』）)”"»›]/;

/** Japanese particles that end a clause when followed by more of the line. */
const JA_CLAUSE_PARTICLES = new Set(['が', 'けど', 'けれど', 'けれども', 'から', 'ので', 'のに', 'し', 'て', 'で', 'ば', 'たら', 'ながら', 'と']);
/** Chinese words that open a clause. */
const ZH_OPENERS = ['但是', '可是', '所以', '因为', '而且', '然后', '不过', '如果', '虽然', '还是', '于是', '因此'];
/** German conjunctions that may open a clause without a comma before them. */
const DE_OPENERS = new Set(['und', 'aber', 'oder', 'denn', 'sondern', 'doch']);

const isUnspaced = (lang: string) => UNSPACED.has(lang.split('-')[0]!.toLowerCase());

/** Length of a piece of text in the unit that matters for its language. */
export function lineLength(text: string, lang: string): number {
  if (isUnspaced(lang)) return [...text.replace(/[\s\p{P}]/gu, '')].length;
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Places (offsets) where a clause may start, besides 0. */
function boundaries(sentence: string, lang: string, tokens?: readonly TrimToken[]): { at: number; strong: boolean }[] {
  const out = new Map<number, boolean>();
  const add = (at: number, strong: boolean) => {
    if (at <= 0 || at >= sentence.length) return;
    out.set(at, (out.get(at) ?? false) || strong);
  };
  for (let i = 0; i < sentence.length; i++) {
    const ch = sentence[i]!;
    if (SENTENCE_END.test(ch) || CLAUSE_END.test(ch) || CLOSERS.test(ch)) {
      // A run of marks ("?!", "…」") ends together; a decimal point or "z.B." does not end anything.
      let end = i + 1;
      while (end < sentence.length && (SENTENCE_END.test(sentence[end]!) || CLOSERS.test(sentence[end]!))) end++;
      if (ch === '.' && /\d/.test(sentence[i - 1] ?? '') && /\d/.test(sentence[i + 1] ?? '')) continue;
      if (ch === '.' && /\p{L}/u.test(sentence[i + 1] ?? '')) continue;
      add(end, SENTENCE_END.test(ch));
      i = end - 1;
    } else if (OPENERS.test(ch)) {
      add(i, false);
    }
  }
  const base = lang.split('-')[0]!.toLowerCase();
  if (tokens?.length) {
    tokens.forEach((tk, i) => {
      const next = tokens[i + 1];
      if (base === 'ja' && JA_CLAUSE_PARTICLES.has(tk.text) && (!tk.pos || /particle|助詞|conj/i.test(tk.pos)) && next?.isWord) add(tk.end, false);
      if (base === 'zh' && ZH_OPENERS.includes(tk.text)) add(tk.start, false);
      if (base === 'de' && DE_OPENERS.has(tk.text.toLowerCase()) && i > 2) add(tk.start, false);
    });
  } else if (base === 'zh') {
    for (const word of ZH_OPENERS) for (let at = sentence.indexOf(word, 1); at > 0; at = sentence.indexOf(word, at + 1)) add(at, false);
  }
  // Never cut inside a token.
  if (tokens?.length) for (const at of [...out.keys()]) if (tokens.some((tk) => tk.start < at && at < tk.end)) out.delete(at);
  return [...out.entries()].sort((a, b) => a[0] - b[0]).map(([at, strong]) => ({ at, strong }));
}

/** The clause without the spaces and the joining punctuation around it. */
function tidy(sentence: string, start: number, end: number): [number, number] {
  while (start < end && /[\s,、，:：;；—–\-]/.test(sentence[start]!)) start++;
  while (end > start && /[\s,、，:：—–\-]/.test(sentence[end - 1]!)) end--;
  return [start, end];
}

/**
 * The clause around the marked word, or undefined when the line should be shown whole: it is short,
 * nothing is marked, or the clause would be most of it.
 */
export function trimClause(sentence: string, marks: readonly [number, number][], lang: string, tokens?: readonly TrimToken[]): [number, number] | undefined {
  if (!marks.length || !sentence.trim()) return undefined;
  const unit: 'words' | 'chars' = isUnspaced(lang) ? 'chars' : 'words';
  const total = lineLength(sentence, lang);
  if (total <= TRIM_OVER[unit]) return undefined;
  const from = Math.min(...marks.map((m) => m[0]));
  const to = Math.max(...marks.map((m) => m[1]));
  if (from < 0 || to > sentence.length || from >= to) return undefined;

  const cuts = [0, ...boundaries(sentence, lang, tokens).map((b) => b.at), sentence.length];
  const strongAt = new Set(boundaries(sentence, lang, tokens).filter((b) => b.strong).map((b) => b.at));
  const pieces = cuts.slice(0, -1).map((start, i) => ({ start, end: cuts[i + 1]! }));
  // The pieces the word sits in.
  let first = pieces.findIndex((p) => p.end > from);
  let last = pieces.findIndex((p) => p.end >= to);
  if (first < 0 || last < 0) return undefined;
  const size = (a: number, b: number) => lineLength(sentence.slice(pieces[a]!.start, pieces[b]!.end), lang);
  // Grow while too short: towards the smaller neighbour, staying inside the sentence when possible.
  for (;;) {
    if (size(first, last) >= MIN_CLAUSE[unit]) break;
    const canBack = first > 0 && !strongAt.has(pieces[first]!.start);
    const canOn = last < pieces.length - 1 && !strongAt.has(pieces[last]!.end);
    const back = canBack ? size(first - 1, first - 1) : Infinity;
    const on = canOn ? size(last + 1, last + 1) : Infinity;
    if (back === Infinity && on === Infinity) {
      // The sentence itself is that short: take in the next or previous sentence's first clause.
      if (last < pieces.length - 1) last++;
      else if (first > 0) first--;
      else break;
      continue;
    }
    if (on <= back) last++;
    else first--;
  }
  const [start, end] = tidy(sentence, pieces[first]!.start, pieces[last]!.end);
  if (start >= end || start > from || end < to) return undefined;
  if (lineLength(sentence.slice(start, end), lang) >= total * KEEP_WHOLE_SHARE) return undefined;
  return [start, end];
}

/** What a scene shows: its clause with the marks moved into it, or the whole line. */
export function shownPart(scene: { sentence: string; marks: [number, number][]; clause?: [number, number] }, whole = false): { text: string; marks: [number, number][]; trimmed: boolean; before: boolean; after: boolean } {
  const c = scene.clause;
  if (whole || !c || c[0] < 0 || c[1] > scene.sentence.length || c[0] >= c[1]) return { text: scene.sentence, marks: scene.marks, trimmed: false, before: false, after: false };
  const marks = scene.marks.filter(([s, e]) => s >= c[0] && e <= c[1]).map(([s, e]): [number, number] => [s - c[0], e - c[0]]);
  return { text: scene.sentence.slice(c[0], c[1]), marks, trimmed: true, before: c[0] > 0, after: c[1] < scene.sentence.length };
}
