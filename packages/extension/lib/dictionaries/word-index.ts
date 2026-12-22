/**
 * W65 (DICT-18, DICT-32): the search index of an imported dictionary, made while it is imported (or, for
 * one imported before, the first time it is searched) and kept as one record a dictionary:
 *
 * - `terms`: every headword and its reading, one line a row (`term⇥reading`), for patterns that start
 *   with a wildcard, which the database's own indexes cannot answer;
 * - `words`, `starts`, `postings`: the words of the meanings, sorted, each with the rows it is in (the
 *   gaps between row numbers as varints) and whether a meaning starts with it or is only that word.
 *
 * JMdict's 5 to 10 MB of meanings become 2 to 3 MB read once, instead of a read of every row.
 */
import type { TermRow } from './types.ts';

export const INDEX_VERSION = 1;

export interface WordIndexRecord {
  dict: string;
  version: number;
  /** Rows in it. */
  rows: number;
  terms: string;
  words: string;
  starts: Uint32Array;
  postings: Uint8Array;
}

/** What a word is to a meaning: somewhere in it, its first word, all of it. */
const FIRST = 1;
const WHOLE = 2;

/** Words that say nothing about a meaning: “to eat” is looked up as “eat”. */
const EMPTY = new Set('a an the to of in on or and be for with sb sth der die das ein eine einen einem den dem und oder zu im in jmdn jmdm etw sich le la les un une de des du el los las en'.split(' '));

/** Letters of a word that are kept: a sentence written without spaces is found by how it starts. */
const LONGEST_WORD = 32;
const PARTS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]+|[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu;

/** Letters as they are compared: lower case, without accents, ß as ss. */
export function fold(text: string): string {
  const plain = text.toLowerCase();
  // (most of an English dictionary is plain ASCII: nothing to take off)
  if (ASCII.test(plain)) return plain;
  return plain.normalize('NFD').replace(/(?<=[\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, '').normalize('NFC').replace(/ß/g, 'ss');
}

/** The same for text of ASCII letters alone, which is most of it, and four times as fast. */
const ASCII_PARTS = /[a-z0-9]+(?:'[a-z]+)*/g;
// eslint-disable-next-line no-control-regex
const ASCII = /^[\x00-\x7f]*$/;

/** The words of a folded text, without the empty ones (unless there are no others). */
export function meaningWords(folded: string): string[] {
  const all: string[] = folded.match(ASCII.test(folded) ? ASCII_PARTS : PARTS) ?? [];
  for (let i = 0; i < all.length; i++) if (all[i]!.length > LONGEST_WORD) all[i] = all[i]!.slice(0, LONGEST_WORD);
  const telling = all.filter((w) => !EMPTY.has(w));
  return telling.length ? telling : all;
}

/** A list of numbers that grows. */
class Numbers {
  data = new Uint32Array(1 << 14);
  length = 0;
  push(n: number): void {
    if (this.length === this.data.length) {
      const next = new Uint32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = n;
  }
}

/** Collects a dictionary's rows, in order, and makes its index of them. */
export class WordIndexBuilder {
  private terms: string[] = [];
  private ids = new Map<string, number>();
  private word = new Numbers();
  private at = new Numbers();
  private rows = 0;

  add(rows: readonly Pick<TermRow, 'i' | 'term' | 'reading' | 'glosses'>[]): void {
    for (const row of rows) {
      // (a row's number is its line: numbers are given out one by one while importing)
      while (this.rows < row.i) {
        this.terms.push('\t');
        this.rows++;
      }
      this.terms.push(`${clean(row.term)}\t${row.reading === row.term ? '' : clean(row.reading)}`);
      this.rows++;
      const mine = new Map<string, number>();
      for (const gloss of row.glosses) {
        // (an article of an encyclopaedia is found by its start)
        const text = fold(gloss.length > 600 ? gloss.slice(0, 600) : gloss);
        const words = meaningWords(text);
        for (let i = 0; i < words.length; i++) mine.set(words[i]!, (mine.get(words[i]!) ?? 0) | (i === 0 ? FIRST : 0));
        // “dog; hound” and “dog (animal)” say dog as plainly as “dog” does
        const cut = text.search(/[;,；，、(]/);
        if (words.length && (cut < 0 ? words.length === 1 : cut < 40 && meaningWords(text.slice(0, cut)).length === 1)) mine.set(words[0]!, mine.get(words[0]!)! | WHOLE);
      }
      for (const [w, how] of mine) {
        let id = this.ids.get(w);
        if (id === undefined) this.ids.set(w, (id = this.ids.size));
        this.word.push(id);
        this.at.push(row.i * 4 + how);
      }
    }
  }

  /** The index of everything added. `pause` gives the page a turn between its steps. */
  async finish(dict: string, pause: () => Promise<void> = async () => {}): Promise<WordIndexRecord> {
    const words = [...this.ids.keys()].sort();
    await pause();
    // the places of each word, by a counting sort: they were collected in the order of the rows
    const order = new Uint32Array(words.length);
    words.forEach((w, i) => (order[this.ids.get(w)!] = i));
    const first = new Uint32Array(words.length + 1);
    for (let i = 0; i < this.word.length; i++) first[order[this.word.data[i]!]! + 1]!++;
    for (let i = 0; i < words.length; i++) first[i + 1]! += first[i]!;
    await pause();
    const next = first.slice();
    const sorted = new Uint32Array(this.word.length);
    for (let i = 0; i < this.word.length; i++) sorted[next[order[this.word.data[i]!]!]!++] = this.at.data[i]!;
    await pause();
    const out = new Uint8Array(sorted.length * 5);
    const starts = new Uint32Array(words.length + 1);
    let end = 0;
    for (let w = 0; w < words.length; w++) {
      starts[w] = end;
      let last = 0;
      for (let i = first[w]!; i < first[w + 1]!; i++) {
        const row = sorted[i]! >>> 2;
        let n = (row - last) * 4 + (sorted[i]! & 3);
        last = row;
        for (; n > 127; n = Math.floor(n / 128)) out[end++] = (n & 127) | 128;
        out[end++] = n;
      }
    }
    starts[words.length] = end;
    await pause();
    return { dict, version: INDEX_VERSION, rows: this.rows, terms: this.terms.join('\n'), words: words.join('\n'), starts, postings: out.slice(0, end) };
  }
}

const clean = (s: string) => s.replace(/[\t\n]/g, ' ');

/** An index ready to be searched. */
export class WordIndex {
  private words: string[];
  private lines?: Uint32Array;

  readonly record: WordIndexRecord;

  constructor(record: WordIndexRecord) {
    this.record = record;
    this.words = record.words ? record.words.split('\n') : [];
  }

  /** Rows whose headword or reading matches a `*`/`?` pattern, at most `limit`. */
  matching(pattern: string, limit: number): number[] {
    const { terms } = this.record;
    const body = pattern.replace(/＊/g, '*').replace(/？/g, '?');
    const literal = body.split(/[*?]+/).sort((a, b) => b.length - a.length)[0]!;
    if (!literal || !terms) return [];
    const re = new RegExp(`(?:^|\\t)${[...body].map((c) => (c === '*' ? '[^\\t]*' : c === '?' ? '[^\\t]' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('')}(?:\\t|$)`, 'u');
    const out: number[] = [];
    for (let at = terms.indexOf(literal); at >= 0 && out.length < limit; ) {
      const from = terms.lastIndexOf('\n', at) + 1;
      const next = terms.indexOf('\n', at);
      const to = next < 0 ? terms.length : next;
      if (re.test(terms.slice(from, to))) out.push(this.lineAt(from));
      if (next < 0) break;
      at = terms.indexOf(literal, next);
    }
    return out;
  }

  /** The row whose line starts at `offset`. */
  private lineAt(offset: number): number {
    if (!this.lines) {
      const { terms, rows } = this.record;
      const lines = new Uint32Array(rows);
      for (let row = 1, at = terms.indexOf('\n'); at >= 0; at = terms.indexOf('\n', at + 1)) lines[row++] = at + 1;
      this.lines = lines;
    }
    let [lo, hi] = [0, this.lines.length - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lines[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Where `word` is, or would be, among the words. */
  private place(word: string): number {
    let [lo, hi] = [0, this.words.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.words[mid]! < word) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** The rows of one word (or of every word starting with it), each with how plainly it says it. */
  private rowsOf(word: string, starting: boolean): Map<number, number> {
    const out = new Map<number, number>();
    const { starts, postings } = this.record;
    for (let w = this.place(word), n = 0; w < this.words.length && n < 400; w++, n++) {
      const whole = this.words[w] === word;
      if (!whole && !(starting && this.words[w]!.startsWith(word))) break;
      let row = 0;
      for (let at = starts[w]!; at < starts[w + 1]!; ) {
        let value = 0;
        let shift = 1;
        for (;;) {
          const b = postings[at++]!;
          value += (b & 127) * shift;
          if (b < 128) break;
          shift *= 128;
        }
        row += Math.floor(value / 4);
        // the word itself before one that only starts so: 4 + how, against 0
        const how = whole ? 4 + (value & 3) : 0;
        if (how >= (out.get(row) ?? -1)) out.set(row, how);
      }
      if (!starting) break;
    }
    return out;
  }

  /** Rows whose meanings have every word of the query (the last may be only begun), plainest first, at most `limit`. */
  meaning(query: string, limit: number): number[] {
    const words = [...new Set(meaningWords(fold(query)))];
    if (!words.length || words.every((w) => /^[\p{L}\p{N}]$/u.test(w) && !/\p{Script=Han}/u.test(w))) return [];
    const typed = words.at(-1)!;
    // the rarest word first keeps the lists short
    const lists = words.map((w) => this.rowsOf(w, w === typed && w.length >= 2)).sort((a, b) => a.size - b.size);
    const [least, ...rest] = lists;
    const found: [number, number][] = [];
    for (const [row, how] of least!) {
      let sum = how;
      if (rest.every((list) => {
        const other = list.get(row);
        if (other === undefined) return false;
        sum += other;
        return true;
      }))
        found.push([row, sum]);
    }
    return found.sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, limit).map(([row]) => row);
  }
}

/** How plainly a row's meanings say the query, for the order of the results: 0 is a meaning that is just it. */
export function plainness(glosses: readonly string[], query: string): number {
  const want = meaningWords(fold(query)).join(' ');
  let best = 4;
  for (const [i, gloss] of glosses.entries()) {
    const text = fold(gloss.slice(0, 600));
    const parts = text.replace(/\([^)]*\)/g, ' ').split(/[;,；，、]/);
    const heads = parts.map((p) => meaningWords(p).join(' '));
    const all = ` ${meaningWords(text).join(' ')} `;
    const here = heads[0] === want ? 0 : heads.includes(want) ? 1 : all.startsWith(` ${want} `) ? 2 : all.includes(` ${want} `) ? 3 : 4;
    best = Math.min(best, here + (i > 0 ? 0.5 : 0));
  }
  return best;
}
