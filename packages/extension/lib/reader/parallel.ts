/**
 * W65 (READ-14): a translation beside or under the text, matched paragraph by paragraph.
 *
 * - From a file: the learner's own copy of the translation (text, EPUB, PDF, web page). Chapters are
 *   matched first, then the paragraphs inside them, by length as Gale and Church do ("A Program for
 *   Aligning Sentences in Bilingual Corpora", 1993: a paragraph's translation is about as long as the
 *   paragraph, times one factor for the pair of languages), helped by what stays the same in both:
 *   numbers, names, headings, questions and quoted speech. One paragraph may be two in the other
 *   language, and some are in one text only.
 * - By machine: every paragraph for itself, so nothing has to be matched.
 *
 * What is found is kept with the text, a file per chapter (`parallel/<chapter>.json`), so backups and
 * exports carry it like a book's pictures.
 */
import { blockText, leafBlocks } from './dom-text.ts';
import { parseMarkup, sanitizeNode } from './sanitize.ts';
import { done, readerDb, result, updateDoc, type StoredFile } from './store.ts';
import type { ParallelFacts, ReaderDoc } from './types.ts';
import { sentenceAround } from './words.ts';

/** One paragraph of either text. */
export interface Paragraph {
  text: string;
  heading?: boolean;
}

/** The translation of paragraphs `first` to `last` (as the reader numbers them). */
export interface ParallelRow {
  first: number;
  last: number;
  text: string;
}

export function paragraphsOfChapter(html: string): Paragraph[] {
  const { root } = sanitizeNode(parseMarkup(html).body, { remoteImages: true, hasResource: () => true });
  return leafBlocks(root).map((b) => ({ text: blockText(b).text.replace(/\s+/g, ' ').trim(), ...(/^H\d$/i.test(b.tagName) && { heading: true }) }));
}

// ------------------------------------------------------------------ matching

interface Item {
  length: number;
  heading: boolean;
  question: boolean;
  speech: boolean;
  /** Numbers and names, which look the same in many translations, as numbers of their own (see `interned`). */
  same: number[];
  /** How many of them are written in digits. */
  digits: number[];
}

/** Each word that may look the same gets a number, so that comparing is quick. */
type Interned = Map<string, number>;

function itemOf(paragraphs: readonly Paragraph[], interned: Interned): Item {
  const text = paragraphs.map((p) => p.text).join(' ');
  const number = (s: string) => interned.get(s) ?? (interned.set(s, interned.size), interned.size - 1);
  const digits = [...new Set(text.normalize('NFKC').match(/\d+/g) ?? [])].map(number);
  // (German capitalises every noun; a noun that happens to look the same in both is as good a sign)
  const names = [...new Set((text.match(/\p{Lu}\p{Ll}{2,}/gu) ?? []).map((name) => name.toLowerCase()))].map(number);
  return { length: [...text].length, heading: paragraphs.length > 0 && paragraphs.every((p) => p.heading), question: /[?？]["'»«”’“‘」』）)]*$/.test(text), speech: /^["'»«„“”‚‘「『—–]/.test(text), same: [...digits, ...names], digits };
}

function joined(items: readonly Item[], from: number, count: number): Item {
  if (count === 1) return items[from]!;
  const all = items.slice(from, from + count);
  return { length: all.reduce((n, i) => n + i.length, 0), heading: all.every((i) => i.heading), question: all.at(-1)!.question, speech: all[0]!.speech, same: all.flatMap((i) => i.same), digits: all.flatMap((i) => i.digits) };
}

/** Steps through both texts: how many paragraphs of each, and what the step costs by itself. */
const STEPS: [number, number, number][] = [
  [1, 1, 0],
  [1, 0, 4.5],
  [0, 1, 4.5],
  [2, 1, 2.3],
  [1, 2, 2.3],
  [2, 2, 5],
  [3, 1, 3.6],
  [1, 3, 3.6],
];

/** How unlikely it is that `b` translates `a`, `ratio` being how much longer the translation is overall. */
function cost(a: Item, b: Item, ratio: number): number {
  const expected = a.length * ratio;
  const delta = Math.abs(b.length - expected) / Math.sqrt(6.8 * Math.max(4, (expected + b.length) / 2));
  // −log of the two-sided normal tail, near enough, and never so much that one odd paragraph moves the rest
  let c = Math.min(12, 0.5 * delta * delta + 0.35 * delta);
  if (a.heading !== b.heading) c += 2.5;
  if (a.question !== b.question) c += 0.6;
  if (a.speech !== b.speech) c += 0.6;
  let shared = 0;
  if (a.same.length && b.same.length) for (const x of a.same) if (b.same.includes(x)) shared++;
  let missing = 0;
  for (const x of a.digits) if (!b.digits.includes(x)) missing++;
  return Math.max(0, c + Math.min(2, missing) * 0.5 - Math.min(4, shared) * 1.2);
}

/** Pairs of runs: paragraphs `[a, a + na)` are translated by `[b, b + nb)`. */
export interface Bead {
  a: number;
  na: number;
  b: number;
  nb: number;
}

export function align(source: readonly Item[], target: readonly Item[]): Bead[] {
  const n = source.length;
  const m = target.length;
  if (!n || !m) return [];
  const total = (items: readonly Item[]) => items.reduce((s, i) => s + i.length, 0) || 1;
  const ratio = total(target) / total(source);
  // Only near the diagonal: a translation keeps the order, so far corners need not be tried.
  const band = Math.max(60, Math.ceil(Math.abs(n - m) + Math.max(n, m) * 0.12));
  const width = 2 * band + 1;
  const best = new Float64Array((n + 1) * width).fill(Infinity);
  const step = new Int8Array((n + 1) * width).fill(-1);
  const centre = (i: number) => Math.round((i * m) / n);
  const at = (i: number, j: number) => {
    const k = j - centre(i) + band;
    return k < 0 || k >= width ? -1 : i * width + k;
  };
  best[at(0, 0)] = 0;
  // Two or three paragraphs taken as one, made once.
  const runs = (items: readonly Item[]) => [1, 2, 3].map((count) => items.map((_, i) => (i + count <= items.length ? joined(items, i, count) : items[i]!)));
  const own = runs(source);
  const other = runs(target);
  for (let i = 0; i <= n; i++) {
    for (let j = Math.max(0, centre(i) - band); j <= Math.min(m, centre(i) + band); j++) {
      const from = best[at(i, j)]!;
      if (from === Infinity) continue;
      for (let s = 0; s < STEPS.length; s++) {
        const [na, nb, prior] = STEPS[s]!;
        if (i + na > n || j + nb > m) continue;
        const to = at(i + na, j + nb);
        if (to < 0 || from + prior >= best[to]!) continue;
        const c = from + prior + (na && nb ? cost(own[na - 1]![i]!, other[nb - 1]![j]!, ratio) : 0);
        if (c < best[to]!) {
          best[to] = c;
          step[to] = s;
        }
      }
    }
  }
  const out: Bead[] = [];
  for (let i = n, j = m; i > 0 || j > 0; ) {
    const s = step[at(i, j)]!;
    if (s < 0) return [];
    const [na, nb] = STEPS[s]!;
    i -= na;
    j -= nb;
    out.push({ a: i, na, b: j, nb });
  }
  return out.reverse();
}

function rowsOf(source: readonly Paragraph[], target: readonly Paragraph[]): ParallelRow[] {
  // Paragraphs without text (a picture) keep their number and take no part.
  const own = source.map((p, i) => ({ p, i })).filter(({ p }) => p.text);
  const other = target.filter((p) => p.text);
  const interned: Interned = new Map();
  return align(own.map(({ p }) => itemOf([p], interned)), other.map((p) => itemOf([p], interned)))
    .filter((bead) => bead.na && bead.nb)
    .map((bead) => ({ first: own[bead.a]!.i, last: own[bead.a + bead.na - 1]!.i, text: other.slice(bead.b, bead.b + bead.nb).map((p) => p.text).join('\n') }));
}

/** Matches a whole translation to a whole text: rows for each chapter of the text. */
export function matchTexts(source: readonly (readonly Paragraph[])[], target: readonly (readonly Paragraph[])[]): ParallelRow[][] {
  const out: ParallelRow[][] = source.map(() => []);
  const all = target.filter((c) => c.some((p) => p.text));
  const put = (chapters: readonly number[], translated: readonly (readonly Paragraph[])[]) => {
    const flat = chapters.flatMap((c) => source[c]!.map((p, block) => ({ p, c, block })));
    for (const row of rowsOf(flat.map((f) => f.p), translated.flat())) {
      const last = flat[row.last]!;
      const first = flat[row.first]!;
      out[last.c]!.push({ first: first.c === last.c ? first.block : 0, last: last.block, text: row.text });
    }
  };
  const filled = source.flatMap((c, i) => (c.some((p) => p.text) ? [i] : []));
  if (filled.length < 2 || all.length < 2) {
    put(filled, all);
    return out;
  }
  const interned: Interned = new Map();
  for (const bead of align(filled.map((i) => itemOf(source[i]!, interned)), all.map((c) => itemOf(c, interned)))) if (bead.na && bead.nb) put(filled.slice(bead.a, bead.a + bead.na), all.slice(bead.b, bead.b + bead.nb));
  return out;
}

// ------------------------------------------------------------------ by machine

/** A paragraph cut into sentences, each translated for itself: lengths a translator can take. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length; ) {
    while (at < text.length && /\s/.test(text[at]!)) at++;
    if (at >= text.length) break;
    const [, end] = sentenceAround(text, at, at + 1);
    const to = Math.max(end, at + 1);
    out.push(text.slice(at, to).replace(/\s+/g, ' ').trim());
    at = to;
  }
  return out.filter(Boolean);
}

/** Puts translated sentences together again, a row per paragraph. Paragraphs with a sentence missing are left out. */
export function machineRows(paragraphs: readonly Paragraph[], translated: (sentence: number) => string | undefined, lang: string): ParallelRow[] {
  const glue = /^(ja|zh)/.test(lang) ? '' : ' ';
  const rows: ParallelRow[] = [];
  let next = 0;
  paragraphs.forEach((p, i) => {
    const parts = sentencesOf(p.text).map(() => translated(next++));
    if (parts.length && parts.every((s) => s !== undefined)) rows.push({ first: i, last: i, text: parts.join(glue) });
  });
  return rows;
}

/** Translates with the browser's own translator, sentence by sentence; stops at the first that fails. */
export async function translateParagraphs(paragraphs: readonly Paragraph[], translate: (sentence: string) => Promise<string | undefined>, lang: string, onProgress: (done: number, total: number) => void = () => {}, signal?: AbortSignal): Promise<ParallelRow[]> {
  const sentences = paragraphs.flatMap((p) => sentencesOf(p.text));
  const out: (string | undefined)[] = [];
  for (const sentence of sentences) {
    if (signal?.aborted) break;
    const said = await translate(sentence);
    if (said === undefined) break;
    out.push(said);
    onProgress(out.length, sentences.length);
  }
  return machineRows(paragraphs, (i) => out[i], lang);
}

// ------------------------------------------------------------------ kept with the text

const PREFIX = 'parallel/';
const pathOf = (chapter: number) => `${PREFIX}${chapter}.json`;
/** Files of a text that are translations, not pictures. */
export const isParallelFile = (path: string): boolean => path.startsWith(PREFIX);

export function cleanRows(value: unknown): ParallelRow[] {
  return Array.isArray(value) ? value.filter((r): r is ParallelRow => Number.isInteger(r?.first) && Number.isInteger(r?.last) && r.first >= 0 && r.last >= r.first && typeof r?.text === 'string' && r.text.trim() !== '') : [];
}

export async function loadParallel(doc: string, chapter: number): Promise<ParallelRow[]> {
  const db = await readerDb();
  const row = await result(db.transaction('files').objectStore('files').get([doc, pathOf(chapter)]) as IDBRequest<StoredFile | undefined>);
  if (!row) return [];
  try {
    return cleanRows(JSON.parse(await row.blob.text()));
  } catch {
    return [];
  }
}

/** Every chapter's translation, to bring it back after "Remove". */
export async function allParallel(doc: string): Promise<{ chapter: number; rows: ParallelRow[] }[]> {
  const db = await readerDb();
  const files = await result(db.transaction('files').objectStore('files').getAll(IDBKeyRange.bound([doc, PREFIX], [doc, `${PREFIX}\uffff`])) as IDBRequest<StoredFile[]>);
  return Promise.all(files.map(async (f) => ({ chapter: Number(/(\d+)\.json$/.exec(f.path)?.[1] ?? 0), rows: cleanRows(JSON.parse(await f.blob.text())) })));
}

/** Keeps the translation of some chapters. With `replace`, any other translation of the text goes. */
export async function saveParallel(doc: string, facts: ParallelFacts, chapters: readonly { chapter: number; rows: readonly ParallelRow[] }[], replace = false): Promise<ReaderDoc | undefined> {
  const db = await readerDb();
  const tx = db.transaction('files', 'readwrite');
  const files = tx.objectStore('files');
  if (replace) files.delete(IDBKeyRange.bound([doc, PREFIX], [doc, `${PREFIX}\uffff`]));
  for (const { chapter, rows } of chapters) files.put({ doc, path: pathOf(chapter), blob: new Blob([JSON.stringify(rows)], { type: 'application/json' }) } satisfies StoredFile);
  await done(tx);
  return updateDoc(doc, (d) => ({ ...d, parallel: facts, edited: Date.now() }));
}

export async function removeParallel(doc: string): Promise<ReaderDoc | undefined> {
  const db = await readerDb();
  const tx = db.transaction('files', 'readwrite');
  tx.objectStore('files').delete(IDBKeyRange.bound([doc, PREFIX], [doc, `${PREFIX}\uffff`]));
  await done(tx);
  return updateDoc(doc, ({ parallel: _, ...d }) => ({ ...d, edited: Date.now() }));
}
