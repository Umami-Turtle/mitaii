/**
 * Sibling control (SRS-21): related cards are not shown on the same day, so one does not give the
 * other away and the learner does not answer the same line twice in a row.
 *
 * - Cards made from the same line (a word card and the line's sentence card, or two words of one
 *   line) are siblings whatever their state.
 * - Japanese and Chinese words that share a character are siblings while one of them is new: two
 *   new words with the same kanji on one day are easily confused. Reviews are not held back for a
 *   shared character, or common characters would hold back half the day.
 *
 * Cards answered earlier today count too. A card held back simply waits for the next day.
 */
import type { Card } from '../cards.ts';

const squash = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
const HAN = /\p{Script=Han}/u;
const CHARACTER_LANGS = new Set(['ja', 'zh']);

export interface SiblingKeys {
  lines: string[];
  characters: string[];
}

export function siblingKeys(card: Pick<Card, 'lang' | 'kind' | 'headword' | 'scenes'>): SiblingKeys {
  const lines = [...new Set(card.scenes.map((s) => squash(s.sentence)).filter(Boolean))].map((l) => `${card.lang}\t${l}`);
  const characters = card.kind === 'word' && CHARACTER_LANGS.has(card.lang) ? [...new Set([...card.headword].filter((c) => HAN.test(c)))].map((c) => `${card.lang}\t${c}`) : [];
  return { lines, characters };
}

export interface SiblingCandidate {
  id: string;
  card: Pick<Card, 'lang' | 'kind' | 'headword' | 'scenes'>;
  /** Never answered: shared characters count for it. */
  fresh: boolean;
}

/**
 * Of the cards planned for today, in the order they would be shown, the ones to keep and the ones
 * held back because a sibling comes first (or was answered today).
 */
export function spreadSiblings<T extends SiblingCandidate>(planned: T[], answeredToday: SiblingCandidate[] = []): { kept: T[]; held: T[] } {
  /** Each key, with the cards already shown today that have it (a card is never its own sibling). */
  const lines = new Map<string, Set<string>>();
  const characters = new Map<string, Set<string>>();
  const freshCharacters = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, id: string) => {
    let ids = map.get(key);
    if (!ids) map.set(key, (ids = new Set()));
    ids.add(id);
  };
  const other = (map: Map<string, Set<string>>, key: string, id: string) => [...(map.get(key) ?? [])].some((x) => x !== id);
  const take = (c: SiblingCandidate) => {
    const keys = siblingKeys(c.card);
    for (const l of keys.lines) add(lines, l, c.id);
    for (const k of keys.characters) {
      add(characters, k, c.id);
      if (c.fresh) add(freshCharacters, k, c.id);
    }
  };
  for (const c of answeredToday) take(c);
  const kept: T[] = [];
  const held: T[] = [];
  for (const c of planned) {
    const keys = siblingKeys(c.card);
    const sameLine = keys.lines.some((l) => other(lines, l, c.id));
    // A new word waits for one sharing a character with anything today; a review only for a new one.
    const sameCharacter = keys.characters.some((k) => other(c.fresh ? characters : freshCharacters, k, c.id));
    if (sameLine || sameCharacter) {
      held.push(c);
      continue;
    }
    kept.push(c);
    take(c);
  }
  return { kept, held };
}
