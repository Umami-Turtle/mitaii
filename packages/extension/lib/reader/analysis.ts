/**
 * Whole-text analysis (READ-08) and per-chapter estimates (READ-09), wave 10 (W52).
 *
 * When a text is opened for the first time (and until it is finished, if the page is closed before),
 * every paragraph is run through the same analyser as the page, a little at a time, after the words on
 * screen. What is kept is what does not change with the learner: per chapter, how often each word
 * occurs, and for each word its dictionary form, meaning and the first sentence it occurs in (for a
 * card in one click). How much of it the learner knows is worked out when it is shown, from the
 * learner's states at that moment, with the same rule as everywhere else (KNOW-18, the engine's
 * `linesComprehension`): the share of running words known, leaving out ignored words and, unless the
 * learner marked them, names, numbers and the like.
 *
 * The difficulty labels follow the reading research on lexical coverage (Hu & Nation 2000; Laufer &
 * Ravenhorst-Kalovski 2010): about 98% of running words known for comfortable reading alone, 95% as a
 * minimum with some help. `(evidence)` for the thresholds; the labels' words are ours.
 */
import type { KnowledgeState, Token } from '@mitaii/engine/view';
import { blockText, leafBlocks } from './dom-text.ts';
import { parseMarkup, sanitizeNode } from './sanitize.ts';
import { NOT_VOCABULARY, sentenceAround } from './words.ts';

/** Bumped when what is counted changes: older analyses are made again (2: stored pictures kept, so paragraphs number as on screen). */
export const ANALYSIS_VERSION = 2;
/**
 * At most this much text per request, so the words on screen are never kept waiting long: a jump in
 * the text waits at most for one such request (measured with wave9-read.mjs's 300 KB of Japanese).
 */
const BATCH_CHARS = 1200;
const BATCH_LINES = 20;
/** A short pause between requests, for the same reason. */
const PAUSE_MS = 25;

export interface WordExample {
  chapter: number;
  block: number;
  /** The sentence, and where the word is in it. */
  sentence: string;
  marks: [number, number][];
  /** The paragraph, when it holds more than the sentence. */
  context?: string;
}

export interface WordInfo {
  headword: string;
  reading?: string;
  gloss?: string;
  pos?: string;
  entryId?: number;
  /** A name, a number or the like: left out of the estimates unless the learner marked it. */
  auto?: boolean;
  example: WordExample;
}

export interface ChapterCounts {
  /** Occurrences per word (item key). */
  counts: Record<string, number>;
}

export interface BookAnalysis {
  id: string;
  version: number;
  /** The language it was analysed in: a change of language makes it again. */
  lang: string;
  /** One per chapter, null until analysed. */
  chapters: (ChapterCounts | null)[];
  words: Record<string, WordInfo>;
  done: boolean;
  updated: number;
  /** The share known when last shown, for the list of texts. */
  lastKnown?: number;
}

export function emptyAnalysis(id: string, lang: string, chapters: number): BookAnalysis {
  return { id, version: ANALYSIS_VERSION, lang, chapters: Array.from({ length: chapters }, () => null), words: {}, done: chapters === 0, updated: Date.now() };
}

/** Whether a stored analysis can be used (and continued) for this text. */
export function usable(a: BookAnalysis | undefined, lang: string, chapters: number): a is BookAnalysis {
  return Boolean(a && a.version === ANALYSIS_VERSION && a.lang === lang && a.chapters.length === chapters);
}

/** The paragraphs of a stored chapter as the reader numbers them (see `ReaderView.show`). */
export function chapterTexts(html: string): string[] {
  const { root } = sanitizeNode(parseMarkup(html).body, { remoteImages: true, hasResource: () => true });
  return leafBlocks(root).map((b) => blockText(b).text);
}

/** Adds one analysed paragraph's words to a chapter's counts and to the word list. */
export function countParagraph(analysis: BookAnalysis, chapter: number, block: number, text: string, tokens: readonly Token[], classes?: readonly (string | null)[] | null): void {
  const counts = (analysis.chapters[chapter] ??= { counts: {} }).counts;
  const paragraph = text.replace(/\s+/g, ' ').trim();
  tokens.forEach((t, i) => {
    if (!t.isWord || !t.itemKey || t.partOf != null) return;
    counts[t.itemKey] = (counts[t.itemKey] ?? 0) + 1;
    if (analysis.words[t.itemKey]) return;
    const [from, to] = sentenceAround(text, t.start, t.end);
    const sentence = text.slice(from, to).replace(/\n/g, ' ');
    analysis.words[t.itemKey] = {
      headword: t.lemma ?? t.text,
      ...(t.reading && { reading: t.reading }),
      ...(t.gloss && { gloss: t.gloss }),
      ...(t.pos && { pos: t.pos }),
      ...(t.entryIds?.[0] !== undefined && { entryId: t.entryIds[0] }),
      ...((classes?.[i] || NOT_VOCABULARY.test(t.pos ?? '')) && { auto: true }),
      example: {
        chapter,
        block,
        sentence,
        marks: [[t.start - from, t.end - from]],
        ...(paragraph.length > sentence.trim().length + 2 && { context: paragraph.slice(0, 1500) }),
      },
    };
  });
}

export interface AnalyseDeps {
  /** A chapter's stored HTML. */
  chapter: (index: number) => Promise<string | undefined>;
  analyze: (lang: string, lines: string[]) => Promise<{ lines: Token[][]; classes?: (string | null)[][] | null }>;
  save: (analysis: BookAnalysis) => Promise<void>;
  /** Called after each chapter with the share of the text done. */
  onProgress?: (analysis: BookAnalysis, share: number) => void;
  /** True to stop (the page closed, the language changed). */
  stopped?: () => boolean;
  pause?: (ms: number) => Promise<void>;
  /** Resolves when the page's own words have been analysed (they go first). */
  ready?: () => Promise<void>;
}

/**
 * Analyses the chapters not analysed yet, saving after each one, so a closed page loses at most one
 * chapter's work. Returns the analysis, finished unless stopped.
 */
export async function analyseText(start: BookAnalysis, chapterChars: readonly number[], deps: AnalyseDeps): Promise<BookAnalysis> {
  const analysis = start;
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const total = chapterChars.reduce((a, b) => a + b, 0) || 1;
  const doneChars = () => chapterChars.reduce((n, c, i) => n + (analysis.chapters[i] ? c : 0), 0);
  for (let chapter = 0; chapter < analysis.chapters.length; chapter++) {
    if (analysis.chapters[chapter]) continue;
    if (deps.stopped?.()) return analysis;
    const texts = chapterTexts((await deps.chapter(chapter)) ?? '');
    analysis.chapters[chapter] = { counts: {} };
    let i = 0;
    while (i < texts.length) {
      const batch: number[] = [];
      let chars = 0;
      while (i < texts.length && (!batch.length || (chars + texts[i]!.length <= BATCH_CHARS && batch.length < BATCH_LINES))) {
        chars += texts[i]!.length;
        batch.push(i++);
      }
      const lines = batch.map((b) => texts[b]!);
      if (lines.some((l) => l.trim())) {
        await deps.ready?.();
        if (deps.stopped?.()) {
          analysis.chapters[chapter] = null;
          return analysis;
        }
        const result = await deps.analyze(analysis.lang, lines);
        if (deps.stopped?.()) {
          analysis.chapters[chapter] = null;
          return analysis;
        }
        batch.forEach((b, k) => countParagraph(analysis, chapter, b, texts[b]!, result.lines[k] ?? [], result.classes?.[k]));
        await pause(PAUSE_MS);
      }
    }
    analysis.updated = Date.now();
    analysis.done = analysis.chapters.every(Boolean);
    await deps.save(analysis);
    deps.onProgress?.(analysis, doneChars() / total);
  }
  analysis.done = true;
  return analysis;
}

// ------------------------------------------------------------------ what it means for the learner

export type Difficulty = 'easy' | 'comfortable' | 'stretch' | 'hard';

export function difficultyOf(ratio: number): Difficulty {
  if (ratio >= 0.98) return 'easy';
  if (ratio >= 0.95) return 'comfortable';
  if (ratio >= 0.9) return 'stretch';
  return 'hard';
}

/** Taken as unknown in the lists: not known, not being learnt with a card, not ignored. */
export const UNLEARNT: ReadonlySet<KnowledgeState | undefined> = new Set([undefined, 'new', 'seen', 'lookedUp']);

export interface Estimate {
  /** Word occurrences counted (without those left out). */
  total: number;
  known: number;
  ratio: number;
  /** Every word occurrence, left out or not ("running words"). */
  running: number;
  /** Different words counted. */
  distinct: number;
}

type StateOf = (key: string) => KnowledgeState | undefined;

/** Whether a word is left out of the estimate: ignored, or a name or number not marked by the learner. */
export function leftOut(info: Pick<WordInfo, 'auto'> | undefined, state: KnowledgeState | undefined): boolean {
  if (state === 'ignored') return true;
  return Boolean(info?.auto) && (state === undefined || state === 'new' || state === 'seen');
}

/** How much of the given chapters (all of them by default) the learner knows. */
export function estimate(analysis: BookAnalysis, stateOf: StateOf, chapters?: readonly number[]): Estimate {
  const merged = mergedCounts(analysis, chapters);
  let total = 0;
  let known = 0;
  let running = 0;
  let distinct = 0;
  for (const [key, n] of merged) {
    running += n;
    const state = stateOf(key);
    if (leftOut(analysis.words[key], state)) continue;
    total += n;
    distinct++;
    if (state === 'known') known += n;
  }
  return { total, known, running, distinct, ratio: total ? known / total : 0 };
}

function mergedCounts(analysis: BookAnalysis, chapters?: readonly number[]): Map<string, number> {
  const merged = new Map<string, number>();
  const which = chapters ?? analysis.chapters.map((_, i) => i);
  for (const i of which) for (const [key, n] of Object.entries(analysis.chapters[i]?.counts ?? {})) merged.set(key, (merged.get(key) ?? 0) + n);
  return merged;
}

export interface ListedWord {
  key: string;
  count: number;
  /** In the whole text. */
  bookCount: number;
  info: WordInfo;
}

/** READ-08: the words not known yet that come up most in the whole text (at least twice). */
export function recurringUnknown(analysis: BookAnalysis, stateOf: StateOf, limit = 30): ListedWord[] {
  const all = mergedCounts(analysis);
  return [...all]
    .filter(([key, n]) => n >= 2 && UNLEARNT.has(stateOf(key)) && !leftOut(analysis.words[key], stateOf(key)) && analysis.words[key])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key, n]) => ({ key, count: n, bookCount: n, info: analysis.words[key]! }));
}

/**
 * READ-09: words worth learning before a chapter: not known yet, and either recurring in the chapter
 * (twice or more) or common in the text as a whole (three times or more); the chapter's own
 * frequency first.
 */
export function worthLearningBefore(analysis: BookAnalysis, chapter: number, stateOf: StateOf, limit = 8): ListedWord[] {
  const here = analysis.chapters[chapter]?.counts ?? {};
  const all = mergedCounts(analysis);
  return Object.entries(here)
    .filter(([key, n]) => UNLEARNT.has(stateOf(key)) && !leftOut(analysis.words[key], stateOf(key)) && analysis.words[key] && (n >= 2 || (all.get(key) ?? 0) >= 3))
    .map(([key, n]) => ({ key, count: n, bookCount: all.get(key) ?? n, info: analysis.words[key]! }))
    .sort((a, b) => b.count * 2 + b.bookCount - (a.count * 2 + a.bookCount) || a.key.localeCompare(b.key))
    .slice(0, limit);
}

/** Every word key the analysis found (for asking the learner's states). */
export function analysedKeys(analysis: BookAnalysis): string[] {
  return Object.keys(analysis.words);
}
