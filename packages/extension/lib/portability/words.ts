/**
 * Imported words become knowledge: each word is analysed by the language engine (in the
 * background, which has the language packs) to find the item key subtitles will use for it, and
 * its new state is recorded as knowledge events, so the history stays replayable.
 *
 * An import never lowers what the learner already has: a word known in mitaii stays known when a
 * list says "learning", and nothing is recorded for a word whose state would not change.
 */
import type { KnowledgeEvent, KnowledgeRecord, KnowledgeState, Token } from '@mitaii/engine/view';
import { knowledgeFor, recordEvents } from '../db.ts';

export type ImportState = 'known' | 'learning' | 'ignored';

export interface WordInput {
  word: string;
  reading?: string;
}

/** Splits lines into tokens: the background's `analyze` from a page, the engine directly in tests. */
export type Analyzer = (lang: string, lines: string[]) => Promise<Token[][]>;

const ARTICLES: Record<string, RegExp> = {
  de: /^(der|die|das|ein|eine|einen|sich)\s+/i,
};

/** Hiragana for katakana, so readings compare whichever script a list used. */
export function hiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

/** The item key the engine gives a word written on its own, or undefined when it is not one word. */
export function keyFromTokens(tokens: Token[], reading?: string): string | undefined {
  const words = tokens.filter((t) => t.isWord && t.itemKey && t.partOf === undefined);
  if (words.length === 1) return words[0]!.itemKey;
  if (!words.length) return undefined;
  // Several words: a reading may say which one the list meant (rare); otherwise it is a phrase.
  if (reading) {
    const wanted = hiragana(reading);
    const match = words.filter((t) => t.reading && hiragana(t.reading) === wanted);
    if (match.length === 1) return match[0]!.itemKey;
  }
  return undefined;
}

export const wordId = (w: WordInput) => `${w.word}\t${w.reading ?? ''}`;

/** Item keys for words, by `wordId`; words that are not a single dictionary word are absent. */
export async function resolveKeys(lang: string, words: WordInput[], analyze: Analyzer, onProgress?: (done: number, total: number) => void): Promise<Map<string, string>> {
  const unique = [...new Map(words.map((w) => [wordId(w), w])).values()];
  const strip = ARTICLES[lang];
  const out = new Map<string, string>();
  const CHUNK = 400;
  for (let at = 0; at < unique.length; at += CHUNK) {
    const batch = unique.slice(at, at + CHUNK);
    const lines = batch.map((w) => (strip ? w.word.replace(strip, '') : w.word).trim());
    const analysed = await analyze(lang, lines);
    batch.forEach((w, i) => {
      const key = keyFromTokens(analysed[i] ?? [], w.reading);
      if (key) out.set(wordId(w), key);
    });
    onProgress?.(Math.min(at + CHUNK, unique.length), unique.length);
  }
  return out;
}

const RANK: Record<KnowledgeState, number> = { new: 0, seen: 1, lookedUp: 2, learning: 3, known: 4, ignored: 4 };

/** Whether importing `next` changes a word in state `current` (absent: never met). */
export function raises(current: KnowledgeRecord | undefined, next: ImportState, withCards = false): boolean {
  if (!current) return true;
  if (next === 'ignored') return current.state !== 'ignored' && current.state !== 'known';
  if (next === 'known') return current.state !== 'known' || !current.confirmed;
  // Without a card, "learning" is a lookup: worth recording only for a word not yet looked up.
  return withCards ? RANK[current.state] < RANK.learning : RANK[current.state] < RANK.lookedUp;
}

/**
 * An event marked as coming from an import; the engine reads only the fields it knows.
 * "Learning" is a flashcard event when the import brings the card (Anki); a word list has no card,
 * and the nearest event for "I am learning this" is a lookup (state: looked up), which also counts
 * as evidence that the word is not known yet.
 */
function importEvent(state: ImportState, at: number, source: string, withCards: boolean): KnowledgeEvent {
  const base: KnowledgeEvent =
    state === 'learning' ? (withCards ? { type: 'card', at, mature: false } : { type: 'lookup', at }) : { type: 'mark', at, state };
  return Object.assign(base, { source });
}

export interface ApplyResult {
  changed: Record<ImportState, number>;
  unchanged: number;
}

/**
 * Record the states. `source` is kept on each event (`import:anki`, `import:jpdb`...) so the
 * history shows where a change came from. `withCards`: the import also brings flashcards.
 */
export async function applyStates(lang: string, states: Map<string, ImportState>, source: string, at = Date.now(), withCards = false): Promise<ApplyResult> {
  const current = await knowledgeFor(lang, [...states.keys()]);
  const groups: Record<ImportState, string[]> = { known: [], learning: [], ignored: [] };
  let unchanged = 0;
  for (const [key, state] of states) {
    if (raises(current.get(key), state, withCards)) groups[state].push(key);
    else unchanged++;
  }
  for (const state of ['known', 'learning', 'ignored'] as const) {
    if (groups[state].length) await recordEvents(lang, groups[state], importEvent(state, at, source, withCards));
  }
  return { changed: { known: groups.known.length, learning: groups.learning.length, ignored: groups.ignored.length }, unchanged };
}
