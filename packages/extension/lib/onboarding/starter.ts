/**
 * The starter deck (SRS-28, minimal, for ONB-03): the most common words of a language as review
 * cards without pictures or sound, made through the same path as a mined word (`reviews.ts`
 * `mine`), so each card has its dictionary meaning, its word is "learning", and taking it back
 * works like any card. Each card's one scene is the word itself, from the source "Starter deck".
 */
import type { KnowledgeRecord } from '@mitaii/engine';
import { cardId, type MineRequest } from '../cards.ts';
import { getCard } from '../cards-db.ts';
import { knowledgeFor } from '../db.ts';
import { entriesById } from '../languages.ts';
import { mine } from '../reviews.ts';
import type { RankedWord } from './wordlist.ts';

export const STARTER_SIZES = [50, 100, 300] as const;
export const STARTER_DEFAULT = 100;
export const STARTER_TITLE = 'Starter deck';

export interface StarterResult {
  added: number;
  /** Words passed over: known, ignored, learning, or already on a card. */
  skipped: number;
}

/** A word worth a starter card: not known, ignored or learning yet. */
function wanted(record: KnowledgeRecord | undefined): boolean {
  return !record || !['known', 'ignored', 'learning'].includes(record.state);
}

/** The scene a starter card is made with: the word alone, marked, from "Starter deck". */
export function starterRequest(lang: string, word: RankedWord, gloss?: string): MineRequest {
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
      sentence: word.headword,
      marks: [[0, word.headword.length]],
      source: { site: 'web', id: `starter:${lang}`, title: STARTER_TITLE, url: '', startMs: 0, endMs: 0 },
    },
  };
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
  for (const word of candidates) {
    if (chosen.length >= count) break;
    const existing = await getCard(cardId({ lang, kind: 'word', itemKey: word.key, headword: word.headword }));
    if (existing || !wanted(records.get(word.key))) {
      skipped++;
      continue;
    }
    chosen.push(word);
  }
  // Meanings in the learner's own language for the card's front-of-mind gloss.
  const entries = new Map((await entriesById(lang, chosen.map((w) => w.id)).catch(() => [])).map((e) => [e.id, e]));
  let added = 0;
  for (const word of chosen) {
    const gloss = entries.get(word.id)?.senses[0]?.glosses.join('; ');
    const result = await mine(starterRequest(lang, word, gloss));
    if (result.outcome === 'created') added++;
    else skipped++;
    onProgress?.(added, chosen.length);
  }
  return { added, skipped };
}
