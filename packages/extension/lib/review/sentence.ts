/**
 * OUT-01 (W64): the words of a session worth writing a sentence with, and whether a sentence has the
 * word in it. Only a correct use the AI service confirmed counts as evidence: that a word is there says
 * nothing about whether it is used well.
 */
import type { Rating } from '@mitaii/engine';
import type { Token } from '@mitaii/engine/view';
import type { Card } from '../cards.ts';

/** How many words of the session are offered. */
export const OFFERED = 3;

export interface PractisedWord {
  lang: string;
  key: string;
  headword: string;
  gloss?: string;
  rating: Rating;
}

/** A word card just answered; other cards are about a line or a pattern, not a word to use. */
export function practisedWord(card: Pick<Card, 'kind' | 'lang' | 'itemKey' | 'headword' | 'gloss'>, rating: Rating): PractisedWord | undefined {
  if (card.kind !== 'word' || !card.itemKey) return undefined;
  return { lang: card.lang, key: card.itemKey, headword: card.headword, gloss: card.gloss, rating };
}

const ORDER: Record<Rating, number> = { hard: 0, good: 1, easy: 2, again: 3 };

/** Words remembered in this session, the shaky ones first, then the latest. Forgotten ones wait. */
export function sentenceWords(words: Iterable<PractisedWord>): PractisedWord[] {
  return [...words]
    .reverse()
    .filter((w) => w.rating !== 'again')
    .sort((a, b) => ORDER[a.rating] - ORDER[b.rating])
    .slice(0, OFFERED);
}

export const hasWord = (tokens: readonly Token[], key: string): boolean => tokens.some((t) => t.isWord && t.itemKey === key);
