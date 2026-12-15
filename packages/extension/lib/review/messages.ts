/**
 * Messages of the reviews module (`reviews:*`), answered in the background by `handler.ts`.
 * Pages call them with `callReviews`.
 */
import type { Rating } from '@mitaii/engine';
import type { Card, CardFlag } from '../cards.ts';
import type { FramesState } from '../frames.ts';
import { callModule } from '../modules/types.ts';
import type { AnswerResult, ReviewQueue } from '../protocol.ts';
import type { DueCounts } from './badge.ts';
import type { CardRow } from './browse.ts';
import type { LeechAction } from './leech.ts';
import type { Workload } from './workload.ts';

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
  /** Cards left for another day because a related card is shown today (SRS-21). */
  siblingsHeld?: number;
  /** Leeches waiting in the inbox (SRS-13). */
  leeches?: number;
}

/** An answer's result; `leech` when this answer made the card a leech (SRS-13). */
export type ReviewAnswer = AnswerResult & { leech?: boolean };

/** What the card browser can do to many cards at once (SRS-25). */
export type BulkAction = 'suspend' | 'unsuspend' | 'inbox' | 'tag' | 'untag' | 'delete';

export interface BulkResult {
  /** Cards changed (or deleted). */
  changed: number;
  /** For a delete: brings the cards back with `reviews:undoDelete`. */
  token?: number;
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
  | { type: 'reviews:dismiss'; id: string; flags: CardFlag[] }
  | { type: 'reviews:browse'; lang: string }
  | { type: 'reviews:bulk'; ids: string[]; action: BulkAction; tag?: string }
  | { type: 'reviews:undoDelete'; token: number }
  | { type: 'reviews:leech'; id: string; action: LeechAction; mnemonic?: string }
  | { type: 'reviews:workload'; lang: string; newPerDay?: number }
  | { type: 'reviews:dueCounts' }
  /** MINE-25: where moving frames into files stands; `run` moves what is left now and waits for it. */
  | { type: 'reviews:frames'; run?: boolean }
  /** Cards were changed outside the background (an Anki import or a restore in a page): count again. */
  | { type: 'reviews:changed' };

export interface ReviewResponses {
  'reviews:queue': SessionPlan;
  'reviews:answer': ReviewAnswer;
  'reviews:bury': { card: Card };
  'reviews:restore': { card: Card };
  'reviews:held': Card[];
  'reviews:edit': { card: Card };
  'reviews:setSense': { card: Card };
  'reviews:inbox': Card[];
  'reviews:dismiss': { card: Card };
  'reviews:browse': { rows: CardRow[]; now: number };
  'reviews:bulk': BulkResult;
  'reviews:undoDelete': { restored: number };
  'reviews:leech': { card: Card };
  'reviews:workload': Workload;
  'reviews:dueCounts': DueCounts;
  'reviews:frames': FramesState | null;
  'reviews:changed': null;
}

export function callReviews<T extends ReviewMessage>(message: T): Promise<ReviewResponses[T['type']]> {
  return callModule<ReviewResponses[T['type']]>(message);
}
