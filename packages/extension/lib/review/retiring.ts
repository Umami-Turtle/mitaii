/** SRS-22, background side: the suggestions, and retiring or bringing back cards (see retire.ts). */
import type { KnowledgeRecord } from '@mitaii/engine';
import type { Card } from '../cards.ts';
import { cardsOf, changeCards, updateCard } from '../cards-db.ts';
import { knowledgeFor } from '../db.ts';
import { cardsChanged } from './changes.ts';
import { retired, retireSuggestions, unretired, type RetireSuggestion } from './retire.ts';

export async function suggestRetiring(lang: string, now = Date.now()): Promise<RetireSuggestion[]> {
  const cards = await cardsOf(lang);
  const keys = cards.filter((c) => c.kind === 'word' && c.itemKey && (c.memory?.stability ?? 0) > 0).map((c) => c.itemKey!);
  const records = keys.length ? await knowledgeFor(lang, keys).catch(() => new Map<string, KnowledgeRecord>()) : new Map<string, KnowledgeRecord>();
  return retireSuggestions(cards, records, now);
}

/** Retire the cards the learner confirmed, or pass over the suggestion (`ignore`) for a while. */
export async function retireCards(ids: string[], ignore = false, now = Date.now()): Promise<{ changed: number }> {
  const changed = await changeCards(ids, (c) => (ignore ? { ...c, retireIgnored: now } : c.retired ? undefined : retired(c, now)));
  for (const lang of new Set(changed.map((c) => c.lang))) cardsChanged(lang);
  return { changed: changed.length };
}

/** Retired cards of a language, most recent first, to bring back from the cards page. */
export async function retiredCards(lang: string): Promise<RetiredCard[]> {
  return (await cardsOf(lang))
    .filter((c) => c.retired)
    .sort((a, b) => b.retired! - a.retired!)
    .map((c) => ({ id: c.id, headword: c.headword, reading: c.reading, gloss: c.gloss, retired: c.retired! }));
}

export interface RetiredCard {
  id: string;
  headword: string;
  reading?: string;
  gloss?: string;
  retired: number;
}

export async function unretireCard(id: string, now = Date.now()): Promise<{ card: Card }> {
  const card = await updateCard(id, (c) => unretired(c, now));
  cardsChanged(card.lang);
  return { card };
}
