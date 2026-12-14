/**
 * Messages of the reviews module (`reviews:*`), answered in the background by `handler.ts`.
 * Pages call them with `callReviews`.
 */
import type { Rating } from '@mitaii/engine';
import type { Card, CardFlag } from '../cards.ts';
import { callModule } from '../modules/types.ts';
import type { AnswerResult, ReviewQueue } from '../protocol.ts';

/** A review session as planned for today. */
export interface SessionPlan extends ReviewQueue {
  /** Overdue reviews left for the coming days, so a backlog is spread out. */
  heldBack: number;
  /** Days until the backlog is cleared at the current daily time: 0 with no backlog, null when the daily time leaves no room for it. */
  catchUpDays: number | null;
  /** Estimated minutes for the cards in `ids`. */
  minutes: number;
  /** The learner's daily time; 0 for no limit. */
  minutesPerDay: number;
  /** Minutes already spent on reviews today. */
  spentMinutes: number;
  secondsPerReview: number;
  /** Cards with open inbox flags. */
  inbox: number;
  /** Two answers instead of four. */
  simpleMode: boolean;
}

/** What the learner can change on a card in place. `undefined` leaves a field as it is. */
export interface CardChanges {
  gloss?: string;
  notes?: string;
  /** The scene whose sentence or translation changes. */
  sceneId?: string;
  sentence?: string;
  translation?: string;
}

export type ReviewMessage =
  | { type: 'reviews:queue'; lang: string; extraNew?: number; extraReviews?: number }
  | { type: 'reviews:answer'; id: string; rating: Rating; ms?: number }
  | { type: 'reviews:bury'; id: string }
  | { type: 'reviews:restore'; id: string }
  | { type: 'reviews:held'; lang: string }
  | { type: 'reviews:edit'; id: string; changes: CardChanges }
  | { type: 'reviews:setSense'; id: string; sense: number }
  | { type: 'reviews:inbox'; lang: string }
  | { type: 'reviews:dismiss'; id: string; flags: CardFlag[] };

export interface ReviewResponses {
  'reviews:queue': SessionPlan;
  'reviews:answer': AnswerResult;
  'reviews:bury': { card: Card };
  'reviews:restore': { card: Card };
  'reviews:held': Card[];
  'reviews:edit': { card: Card };
  'reviews:setSense': { card: Card };
  'reviews:inbox': Card[];
  'reviews:dismiss': { card: Card };
}

export function callReviews<T extends ReviewMessage>(message: T): Promise<ReviewResponses[T['type']]> {
  return callModule<ReviewResponses[T['type']]>(message);
}
