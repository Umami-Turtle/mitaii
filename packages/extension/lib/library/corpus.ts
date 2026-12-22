/**
 * W55: the learner's own corpus. Every source the learner watched or read (an episode, a subtitle file
 * kept for an episode, a book or text, a manga volume) is analysed once into a `SourceIndex`: each word's
 * count, the places it occurs, which words are names and numbers, and the text of each place. From it:
 *
 * - DISC-08, personal corpus search: every line, paragraph or bubble where a word (any of its forms),
 *   or a piece of text or a pattern, occurred, with the way back to that moment or page;
 * - DISC-05, series word lists, and DISC-02, difficulty labels: word counts per series;
 * - DISC-03, priming: an episode's most useful words with a line each;
 * - DICT-08 and DICT-11 in the word panel: how often a word appears in the learner's library, and lines
 *   the learner met it in ("you heard this in episode 4").
 *
 * The index is built in the background (`library:index`), except a book's paragraphs, which only an
 * extension page can read out of their HTML and sends along. Building is pure apart from `analyze`.
 */
import type { SceneSource } from '../cards.ts';
import type { Token } from '@mitaii/engine/view';

/** Bumped when what is stored changes: older indexes are made again. */
export const INDEX_VERSION = 1;
/** Places kept per word and source (enough for search and examples; the count is kept whole). */
export const MAX_PLACES = 40;
/** Text kept per source, in characters; a longer source keeps its places but not every paragraph's text. */
export const MAX_TEXT_CHARS = 2_000_000;
/** Lines analysed per request, so the background answers other messages in between. */
export const BATCH_LINES = 150;

export type SourceKind = 'episode' | 'subtitles' | 'book' | 'manga';

/** One unit of text: a subtitle line, a paragraph, a bubble. `at` locates it in its source (see `unitPlace`). */
export interface Unit {
  at: number;
  text: string;
  /** For video lines: on the video's clock. */
  startMs?: number;
  endMs?: number;
}

/** What a source is, for grouping and for going back to it. */
export interface SourceMeta {
  /** `ep:<watch id>`, `sub:<file id>`, `reader:<doc id>`, `manga:<volume id>`, `plan:<saved title>` (W73). */
  id: string;
  kind: SourceKind;
  lang: string;
  title: string;
  /** The series, show or book it belongs to (see `seriesId`), and its name as shown. */
  series: string;
  seriesTitle: string;
  season?: number;
  episode?: number;
  /** Volume number of a manga volume. */
  volume?: number;
  /** For an episode: the video, to open it at a moment. */
  video?: Omit<SceneSource, 'startMs' | 'endMs'>;
  /** For an episode: the watch session whose record holds the lines (the after-watching page, bulk cards). */
  episodeId?: string;
  /** When it was watched or opened last. */
  at: number;
  /** A subtitle file fetched ahead for an episode not watched yet. */
  upcoming?: boolean;
  fingerprint: string;
}

export interface SourceText extends SourceMeta {
  units: Unit[];
}

export interface SourceIndex extends SourceMeta {
  version: number;
  /** Running words counted (words with a knowledge key, separated verb prefixes not counted twice). */
  tokens: number;
  counts: Record<string, number>;
  /** Index into `units` of each place a word occurs, at most `MAX_PLACES`, in order. */
  places: Record<string, number[]>;
  /** Words the engine takes as names, numbers, interjections or junk (left out of estimates unless marked). */
  auto: string[];
  /** Each word's dictionary form, as shown. */
  heads: Record<string, string>;
  /** The units: where each is, its text (cut past `MAX_TEXT_CHARS`), and the video moment for lines. */
  units: Unit[];
  /** W73: running words the counts do not list (a public word count is cut at its rare end). */
  rest?: number;
  updated: number;
}

export interface AnalyzeOut {
  tokens: Token[][];
  classes?: (string | null)[][] | null;
}

/** FNV-1a over a source's text, enough to see that it changed. */
export function textFingerprint(lang: string, texts: Iterable<string>): string {
  let h = 0x811c9dc5;
  let n = 0;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 10;
    h = Math.imul(h, 0x01000193);
  };
  feed(lang);
  for (const t of texts) {
    feed(t);
    n++;
  }
  return `${n}:${(h >>> 0).toString(36)}`;
}

/** As `normalizeTitle` in sources/types.ts: lower case, no accents, no punctuation. */
export const normalizeTitle = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The id of a video series from its (guessed) series title. */
export const videoSeriesId = (lang: string, seriesTitle: string) => `video:${lang}:${normalizeTitle(seriesTitle)}`;

/** A book's paragraph or a manga bubble as one number, and back. */
export const bookUnit = (chapter: number, block: number) => chapter * 100_000 + block;
export const mangaUnit = (page: number, block: number) => page * 1000 + block;
export function unitPlace(kind: SourceKind, at: number): { chapter?: number; block?: number; page?: number; line?: number } {
  if (kind === 'book') return { chapter: Math.floor(at / 100_000), block: at % 100_000 };
  if (kind === 'manga') return { page: Math.floor(at / 1000), block: at % 1000 };
  return { line: at };
}

/** Analyses a source's units and counts its words. */
export async function buildIndex(source: SourceText, analyze: (lang: string, lines: string[]) => Promise<AnalyzeOut>, now = Date.now()): Promise<SourceIndex> {
  const { units, ...meta } = source;
  const counts: Record<string, number> = {};
  const places: Record<string, number[]> = {};
  const heads: Record<string, string> = {};
  const auto = new Set<string>();
  const marked = new Set<string>();
  let tokens = 0;
  for (let from = 0; from < units.length; from += BATCH_LINES) {
    const part = units.slice(from, from + BATCH_LINES);
    const texts = part.map((u) => u.text);
    if (!texts.some((t) => t.trim())) continue;
    const out = await analyze(source.lang, texts);
    part.forEach((_, i) => {
      const line = out.tokens[i] ?? [];
      const classes = out.classes?.[i];
      const seen = new Set<string>();
      line.forEach((t, j) => {
        if (!t.isWord || !t.itemKey || t.partOf != null) return;
        const key = t.itemKey;
        tokens++;
        counts[key] = (counts[key] ?? 0) + 1;
        heads[key] ??= t.lemma ?? t.text;
        if (classes?.[j]) auto.add(key);
        else marked.add(key);
        if (seen.has(key)) return;
        seen.add(key);
        const list = (places[key] ??= []);
        if (list.length < MAX_PLACES) list.push(from + i);
      });
    });
  }
  // A word the engine classes as a name in one line and not in another counts as a word.
  for (const key of marked) auto.delete(key);
  let chars = 0;
  const kept = units.map((u) => {
    chars += u.text.length;
    return chars > MAX_TEXT_CHARS ? { ...u, text: '' } : u;
  });
  return { ...meta, version: INDEX_VERSION, tokens, counts, places, auto: [...auto], heads, units: kept, updated: now };
}

/** W73 (DISC-07): the index of a title known only by its word counts: no lines, so no scenes and no priming. */
export async function indexOfWords(meta: SourceMeta, words: readonly { text: string; count: number }[], rest: number, analyze: (lang: string, lines: string[]) => Promise<AnalyzeOut>, now = Date.now()): Promise<SourceIndex> {
  const counts: Record<string, number> = {};
  const heads: Record<string, string> = {};
  const auto = new Set<string>();
  const marked = new Set<string>();
  let tokens = 0;
  for (let from = 0; from < words.length; from += BATCH_LINES) {
    const part = words.slice(from, from + BATCH_LINES);
    const out = await analyze(meta.lang, part.map((w) => w.text));
    part.forEach(({ count }, i) => {
      // What the count calls one word may be several here ("には"): each then comes up that often.
      (out.tokens[i] ?? []).forEach((t, j) => {
        if (!t.isWord || !t.itemKey || t.partOf != null) return;
        tokens += count;
        counts[t.itemKey] = (counts[t.itemKey] ?? 0) + count;
        heads[t.itemKey] ??= t.lemma ?? t.text;
        (out.classes?.[i]?.[j] ? auto : marked).add(t.itemKey);
      });
    });
  }
  for (const key of marked) auto.delete(key);
  return { ...meta, version: INDEX_VERSION, tokens, counts, places: {}, auto: [...auto], heads, units: [], ...(rest > 0 && { rest }), updated: now };
}

// ------------------------------------------------------------------ search (DISC-08)

/** Lower case, no accents, full-width as half-width: how search compares text. */
export function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').normalize('NFC');
}

/** A text pattern: `*` stands for any run of letters, `?` for one; otherwise the text as written. */
export function patternOf(query: string): RegExp | undefined {
  const q = fold(query.trim());
  if (!q) return undefined;
  if (!/[*?]/.test(q)) return undefined;
  const body = q
    .split('')
    .map((c) => (c === '*' ? '[\\p{L}\\p{N}]*' : c === '?' ? '[\\p{L}\\p{N}]' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(body, 'u');
}

export interface Hit {
  source: string;
  /** Index into the source's units. */
  unit: number;
}

export interface SearchQuery {
  /** Item keys of the word looked for (from analysing the query), searched in every form. */
  keys?: readonly string[];
  /** Dictionary forms to match too (a lemma typed as it is). */
  heads?: readonly string[];
  /** Text or a pattern with `*` and `?`, matched in the lines themselves. */
  text?: string;
}

/** Every unit that matches, source by source in the given order (newest first), units in order. */
export function searchIndexes(indexes: readonly SourceIndex[], query: SearchQuery, limit = 500): { hits: Hit[]; total: number } {
  const keys = new Set(query.keys ?? []);
  const heads = new Set((query.heads ?? []).map(fold));
  const pattern = query.text ? patternOf(query.text) : undefined;
  const needle = query.text && !pattern ? fold(query.text.trim()) : '';
  const hits: Hit[] = [];
  let total = 0;
  for (const index of indexes) {
    const found = new Set<number>();
    for (const [key, head] of Object.entries(index.heads)) {
      if (!keys.has(key) && !(heads.size && heads.has(fold(head)))) continue;
      for (const u of index.places[key] ?? []) found.add(u);
    }
    if (needle || pattern)
      index.units.forEach((u, i) => {
        if (!u.text) return;
        const t = fold(u.text);
        if (needle ? t.includes(needle) : pattern!.test(t)) found.add(i);
      });
    total += found.size;
    for (const unit of [...found].sort((a, b) => a - b)) if (hits.length < limit) hits.push({ source: index.id, unit });
  }
  return { hits, total };
}

// ------------------------------------------------------------------ the word in the learner's library (DICT-08, DICT-11)

export interface WordCount {
  /** Times in everything indexed. */
  total: number;
  /** Sources it occurs in. */
  sources: number;
  /** Times in the series given (the one being watched or read), with its name. */
  series?: { id: string; title: string; count: number };
}

/** How often a word occurs in the learner's library, and in one series of it. */
export function wordCount(indexes: readonly SourceIndex[], key: string, series?: string): WordCount {
  let total = 0;
  let sources = 0;
  let inSeries = 0;
  let title = '';
  for (const index of indexes) {
    const n = index.counts[key] ?? 0;
    if (!n) continue;
    total += n;
    sources++;
    if (series && index.series === series) {
      inSeries += n;
      title = index.seriesTitle;
    }
  }
  return { total, sources, ...(series && inSeries > 0 && { series: { id: series, title, count: inSeries } }) };
}

/** Lines to show as the learner's own examples: the current series first, then the newest sources; one per source. */
export function ownExamples(indexes: readonly SourceIndex[], key: string, options: { series?: string; except?: { source: string; text?: string }; limit?: number } = {}): Hit[] {
  const limit = options.limit ?? 3;
  const ranked = [...indexes].filter((i) => (i.counts[key] ?? 0) > 0).sort((a, b) => Number(b.series === options.series) - Number(a.series === options.series) || b.at - a.at);
  const out: Hit[] = [];
  const texts = new Set<string>();
  if (options.except?.text) texts.add(fold(options.except.text));
  for (const index of ranked) {
    for (const unit of index.places[key] ?? []) {
      const text = index.units[unit]?.text;
      if (!text || texts.has(fold(text))) continue;
      if (options.except && options.except.source === index.id && !options.except.text) continue;
      texts.add(fold(text));
      out.push({ source: index.id, unit });
      break;
    }
    if (out.length >= limit) break;
  }
  return out;
}

/** Where a word is in a line: the spans of tokens with its key. */
export function marksOf(tokens: readonly Token[], key: string): [number, number][] {
  return tokens.filter((t) => t.itemKey === key && t.isWord).map((t) => [t.start, t.end]);
}

// ------------------------------------------------------------------ series

/** Sources of one series, one per episode: an episode watched wins over a subtitle file for it. */
export function seriesSources<T extends SourceMeta>(indexes: readonly T[], series: string): T[] {
  const mine = indexes.filter((i) => i.series === series);
  const watched = new Set(mine.filter((i) => i.kind === 'episode' && i.episode != null).map((i) => `${i.season ?? 0}|${i.episode}`));
  return mine.filter((i) => i.kind !== 'subtitles' || i.episode == null || !watched.has(`${i.season ?? 0}|${i.episode}`));
}

/** Word counts of several sources added up. */
export function mergeCounts(indexes: readonly Pick<SourceIndex, 'counts' | 'auto' | 'rest'>[]): { counts: Map<string, number>; auto: Set<string>; rest: number } {
  const counts = new Map<string, number>();
  const auto = new Set<string>();
  for (const index of indexes) {
    for (const [key, n] of Object.entries(index.counts)) counts.set(key, (counts.get(key) ?? 0) + n);
    for (const key of index.auto) auto.add(key);
  }
  return { counts, auto, rest: indexes.reduce((n, i) => n + (i.rest ?? 0), 0) };
}
