/**
 * MINE-13, MINE-14 and MINE-18 (W51): what the after-watching page shows, worked out from the kept episode.
 * Pages only: asks the background to analyse the lines (as subtitles are), for the words' frequency ranks,
 * what the learner met before, and the lines of other kept episodes of the same series; then ranks the
 * words with `suggestWords` (lib/mining/value.ts). Everything is read; nothing is recorded.
 */
import type { Entry, KnowledgeState, Token } from '@mitaii/engine/view';
import type { ModuleMessage } from '../modules/types.ts';
import type { AnalyzeResult } from '../protocol.ts';
import type { BulkItem } from './bulk.ts';
import type { EpisodeRecord } from './episode.ts';
import { countWords, suggestWords, type Suggestion, type WordFacts } from './value.ts';

export interface EpisodeData {
  episode: EpisodeRecord;
  /** Lines whose saved line keeps its picture and sound. */
  moments: number[];
  autoMine: boolean;
}

export interface EpisodeView extends EpisodeData {
  tokens: (Token[] | undefined)[];
  states: Record<string, KnowledgeState>;
  suggestions: Suggestion[];
}

export interface EpisodeDeps {
  analyze: (lang: string, lines: string[]) => Promise<AnalyzeResult>;
  entries: (lang: string, ids: number[]) => Promise<(Entry | null | undefined)[]>;
  call: <T>(message: ModuleMessage) => Promise<T>;
}

const CHUNK = 300;
/** Lines of the other episodes read for the series counts, at most. */
const SERIES_LINES = 3000;

/** Analyse lines in chunks; a token the engine classes as a name, number or junk is not offered (KNOW-18). */
async function analyzeAll(lang: string, lines: string[], analyze: EpisodeDeps['analyze']) {
  const tokens: (Token[] | undefined)[] = [];
  const states: Record<string, KnowledgeState> = {};
  for (let at = 0; at < lines.length; at += CHUNK) {
    const part = lines.slice(at, at + CHUNK);
    const result = await analyze(lang, part).catch(() => undefined);
    part.forEach((_, i) => {
      const line = result?.lines[i];
      const classes = result?.classes?.[i];
      tokens.push(line?.map((t, j) => (classes?.[j] ? { ...t, isWord: false } : t)));
    });
    Object.assign(states, result?.states);
  }
  return { tokens, states };
}

export async function loadEpisodeView(id: string, deps: EpisodeDeps): Promise<EpisodeView | null> {
  const data = await deps.call<EpisodeData | null>({ type: 'mining:episode', id });
  if (!data) return null;
  const { episode } = data;
  const { tokens, states } = await analyzeAll(
    episode.lang,
    episode.lines.map((l) => l.text),
    deps.analyze,
  );
  const keys = new Set<string>();
  const entryIds = new Set<number>();
  for (const line of tokens)
    for (const t of line ?? []) {
      if (!t.isWord || !t.itemKey) continue;
      keys.add(t.itemKey);
      if (t.entryIds?.[0] != null) entryIds.add(t.entryIds[0]);
    }
  const ranks = new Map<number, number>();
  const ids = [...entryIds];
  for (let at = 0; at < ids.length; at += 500) {
    const found = await deps.entries(episode.lang, ids.slice(at, at + 500)).catch(() => []);
    for (const e of found) if (e?.freq) ranks.set(e.id, e.freq);
  }
  const facts = await deps.call<Record<string, WordFacts>>({ type: 'mining:wordFacts', lang: episode.lang, keys: [...keys] }).catch(() => ({}) as Record<string, WordFacts>);
  for (const line of tokens)
    for (const t of line ?? []) {
      const rank = t.entryIds?.[0] != null ? ranks.get(t.entryIds[0]) : undefined;
      if (t.itemKey && rank) facts[t.itemKey] = { ...facts[t.itemKey], rank };
    }
  const seriesLines = await deps.call<string[]>({ type: 'mining:seriesLines', id }).catch(() => []);
  const seriesCounts = seriesLines.length ? countWords((await analyzeAll(episode.lang, seriesLines.slice(0, SERIES_LINES), deps.analyze)).tokens) : {};
  // W73 (MINE-27): what is still ahead of the learner.
  const plannedCounts = (await deps.call<Record<string, number> | null>({ type: 'library:planned', lang: episode.lang, keys: [...keys] }).catch(() => null)) ?? {};
  const suggestions = suggestWords({ lang: episode.lang, tokens, states, facts, seriesCounts, plannedCounts, lookups: episode.lookups, withMoment: new Set(data.moments) });
  return { ...data, tokens, states, suggestions };
}

/** What "Make cards" sends: the ticked words at their best scenes, then the ticked lines as sentence cards. */
export function bulkItems(view: Pick<EpisodeView, 'tokens' | 'suggestions'>, words: ReadonlySet<string>, lines: ReadonlySet<number>): BulkItem[] {
  const items: BulkItem[] = [];
  for (const s of view.suggestions) {
    if (!words.has(s.key)) continue;
    const token = view.tokens[s.bestLine]?.[s.bestToken];
    items.push({
      kind: 'word',
      line: s.bestLine,
      itemKey: s.key,
      headword: s.headword,
      ...(s.reading && { reading: s.reading }),
      ...(s.pos && { pos: s.pos }),
      ...(s.gloss && { gloss: s.gloss }),
      ...(s.entryId != null && { entryId: s.entryId }),
      marks: token ? [[token.start, token.end]] : [],
    });
  }
  for (const line of [...lines].sort((a, b) => a - b)) items.push({ kind: 'sentence', line });
  return items;
}
