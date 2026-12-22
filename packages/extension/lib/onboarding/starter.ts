/**
 * The starter deck (SRS-28, minimal, for ONB-03): the most common words of a language as review
 * cards without pictures or sound, made through the same path as a mined word (`reviews.ts`
 * `mine`), so each card has its dictionary meaning, its word is "learning", and taking it back
 * works like any card. Each card's scenes are short example sentences from Tatoeba where the language
 * has them (SRS-32, review/examples.ts), up to two so that they take turns, with the author credited and
 * the recording where its licence allows; otherwise the word itself. The source is "Starter deck".
 */
import type { KnowledgeRecord } from '@mitaii/engine';
import { cardId, type MineRequest } from '../cards.ts';
import { getCard } from '../cards-db.ts';
import { knowledgeFor } from '../db.ts';
import { analyzeLines, entriesById } from '../languages.ts';
import type { MineResult } from '../protocol.ts';
import { mine } from '../reviews.ts';
import type { RankedWord } from './wordlist.ts';
// W64 (SRS-32): example sentences.
import { saveSceneAudio } from '../capture/store.ts';
import { loadGlossSettings, ownLanguage } from '../gloss-language.ts';
import { loadExamples, type Example, type Examples } from '../review/examples.ts';

export const STARTER_SIZES = [50, 100, 300] as const;
export const STARTER_DEFAULT = 100;
export const STARTER_TITLE = 'Starter deck';

export interface StarterResult {
  added: number;
  /** Words passed over: known, ignored, learning, or already on a card. */
  skipped: number;
  /** W64 (SRS-32): added cards that show an example sentence; absent when the language has none here. */
  withExample?: number;
}

/** A word worth a starter card: not known, ignored or learning yet. */
function wanted(record: KnowledgeRecord | undefined): boolean {
  return !record || !['known', 'ignored', 'learning'].includes(record.state);
}

/** Words this common lend their rank to rare nouns spelled like one of their forms. **Assumed.** */
const LENDS = 100;

/**
 * W64: German nouns that only look common: frequency lists count lower-case text, so "Des" (D-flat) stands
 * where "des" does and "Habe" (belongings) where "habe" does. Returns the keys of nouns whose lower-case
 * spelling is a form of one of the most common words; "Frage" or "Leben" are common in their own right.
 */
export async function borrowedRanks(lang: string, words: readonly RankedWord[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (lang !== 'de') return out;
  const nouns = words.filter((w) => w.pos[0] === 'noun');
  const tokens = await analyzeLines(lang, nouns.map((w) => w.headword.toLowerCase())).catch(() => []);
  const lender = nouns.map((w, i) => {
    const t = tokens[i]?.[0];
    const id = t && t.end === w.headword.length && t.lemma && t.lemma.toLowerCase() !== w.headword.toLowerCase() ? t.entryIds?.[0] : undefined;
    return { key: w.key, id };
  });
  const ids = [...new Set(lender.map((l) => l.id).filter((id): id is number => id !== undefined))];
  const ranks = new Map((await entriesById(lang, ids).catch(() => [])).map((e) => [e.id, e.freq]));
  for (const { key, id } of lender) if (id !== undefined && (ranks.get(id) || Infinity) <= LENDS) out.add(key);
  return out;
}

/** The scene a starter card is made with, from "Starter deck": an example sentence, or the word alone, marked. */
export function starterRequest(lang: string, word: RankedWord, gloss?: string, example?: Example): MineRequest {
  return {
    lang,
    kind: 'word',
    itemKey: word.key,
    headword: word.headword,
    reading: word.reading,
    pos: word.pos[0],
    gloss,
    entryId: word.id,
    scene: {
      sentence: example?.sentence ?? word.headword,
      marks: example?.marks ?? [[0, word.headword.length]],
      ...(example?.translation && { translation: example.translation }),
      ...(example && { credit: example.credit }),
      source: { site: 'web', id: `starter:${lang}`, title: STARTER_TITLE, url: '', startMs: 0, endMs: 0 },
    },
  };
}

/** Stores an example's recording with the scene just made from it. */
async function keepRecording(examples: Examples | undefined, example: Example | undefined, made: MineResult): Promise<void> {
  const clip = example && examples?.clip(example);
  if (clip && made.undo) await saveSceneAudio(made.undo.cardId, made.undo.sceneId, clip).catch(() => false);
}

/**
 * Adds cards for the `count` most common fair words (see `isTestWord`) the learner does not know
 * yet, most common first. Words with a card already, or known, ignored or learning, are skipped
 * and counted, and do not take a place: the deck still gets `count` new cards where it can.
 */
export async function addStarterDeck(lang: string, candidates: readonly RankedWord[], count: number, onProgress?: (done: number, total: number) => void): Promise<StarterResult> {
  const records = await knowledgeFor(
    lang,
    candidates.map((w) => w.key),
  );
  const chosen: RankedWord[] = [];
  let skipped = 0;
  const borrowed = await borrowedRanks(lang, candidates.slice(0, count * 3 + 300)); // W64
  for (const word of candidates) {
    if (chosen.length >= count) break;
    if (borrowed.has(word.key)) continue;
    const existing = await getCard(cardId({ lang, kind: 'word', itemKey: word.key, headword: word.headword }));
    if (existing || !wanted(records.get(word.key))) {
      skipped++;
      continue;
    }
    chosen.push(word);
  }
  // Meanings in the learner's own language for the card's front-of-mind gloss.
  const entries = new Map((await entriesById(lang, chosen.map((w) => w.id)).catch(() => [])).map((e) => [e.id, e]));
  const examples: Examples | undefined = chosen.length ? await loadExamples(lang, ownLanguage(await loadGlossSettings(), lang)).catch(() => undefined) : undefined;
  let added = 0;
  let withExample = 0;
  for (const word of chosen) {
    const gloss = entries.get(word.id)?.senses[0]?.glosses.join('; ');
    const sentences = examples?.of(word.key) ?? [];
    const result = await mine(starterRequest(lang, word, gloss, sentences[0]));
    if (result.outcome === 'created') {
      added++;
      if (sentences[0]) withExample++;
      await keepRecording(examples, sentences[0], result);
      // The second sentence is a second scene, so that the card does not always look the same (SRS-08).
      if (sentences[1]) await keepRecording(examples, sentences[1], await mine(starterRequest(lang, word, gloss, sentences[1])));
    } else skipped++;
    onProgress?.(added, chosen.length);
  }
  return { added, skipped, ...(examples && { withExample }) };
}
