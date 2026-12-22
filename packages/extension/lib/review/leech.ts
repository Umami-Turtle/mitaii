/**
 * Leeches (SRS-13): a card forgotten again and again costs many reviews and teaches little. Once it
 * has been forgotten `LEECH_LAPSES` times (and again every `LEECH_EVERY` times more) it is flagged,
 * and the learner chooses what to do instead of grinding it:
 *
 * - `scene`: see the word in another scene (another one the card holds, or the next one mined);
 * - `mnemonic`: write a memory aid, shown with the answer;
 * - `park`: put it away for `PARK_DAYS`; it comes back by itself;
 * - `keep`: carry on as before.
 *
 * Pure functions on cards, so they are tested without storage.
 */
import type { CardMemory } from '@mitaii/engine';
import { bareScene, DAY_MS, type Card, type LeechInfo, type Scene } from '../cards.ts';

/** Forgotten this many times, a card becomes a leech (Anki uses 8 with learning steps; FSRS without them forgets sooner). */
export const LEECH_LAPSES = 6;
/** And again every this many lapses after that. */
export const LEECH_EVERY = 4;
export const PARK_DAYS = 30;

export type LeechAction = NonNullable<LeechInfo['handled']>;

/** Whether this answer (memory before and after) makes the card a leech. */
export function becomesLeech(before: CardMemory | undefined, after: CardMemory): boolean {
  if (!before || after.lapses <= before.lapses || after.lapses < LEECH_LAPSES) return false;
  return (after.lapses - LEECH_LAPSES) % LEECH_EVERY === 0;
}

/** The card marked as a leech, if the answer made it one; the same card otherwise. */
export function markLeech(card: Card, before: CardMemory | undefined, at: number): Card {
  if (!card.memory || !becomesLeech(before, card.memory)) return card;
  return { ...card, leech: { at, lapses: card.memory.lapses } };
}

/** A leech the learner has not dealt with yet. */
export function isOpenLeech(card: Pick<Card, 'leech'>): boolean {
  return Boolean(card.leech && !card.leech.handled);
}

/** The scene the card shows next: a pinned one, otherwise one that changes with each repetition (SRS-08). */
export function sceneToShow(card: Pick<Card, 'scenes' | 'memory' | 'pinnedScene' | 'headword'>): Scene {
  const pinned = card.pinnedScene && card.scenes.find((s) => s.id === card.pinnedScene);
  return pinned || (card.scenes[(card.memory?.reps ?? 0) % card.scenes.length] ?? bareScene(card)); // W74: a card without a line
}

/** The card after the learner's choice. `mnemonic` is the memory aid, for that choice. */
export function handleLeech(card: Card, action: LeechAction, now: number, mnemonic?: string): Card {
  const next: Card = { ...card, leech: { ...(card.leech ?? { at: now, lapses: card.memory?.lapses ?? 0 }), handled: action } };
  switch (action) {
    case 'scene': {
      // Another scene of the card, the one shown least lately; with only one, the next one mined.
      const current = sceneToShow(card);
      const others = card.scenes.filter((s) => s.id !== current.id);
      if (others.length) {
        next.pinnedScene = others[(card.memory?.reps ?? 0) % others.length]!.id;
        delete next.wantsScene;
      } else {
        next.wantsScene = true;
      }
      break;
    }
    case 'mnemonic': {
      const text = mnemonic?.trim();
      if (text) next.mnemonic = text;
      else delete next.mnemonic;
      break;
    }
    case 'park':
      next.status = 'suspended';
      next.parkedUntil = now + PARK_DAYS * DAY_MS;
      break;
    case 'keep':
      break;
  }
  return next;
}

/** A parked card whose time is up, brought back and due now; undefined while it is still parked. */
export function unpark(card: Card, now: number): Card | undefined {
  if (card.parkedUntil == null || card.parkedUntil > now) return undefined;
  const next: Card = { ...card, status: card.memory ? 'review' : 'new', due: card.memory ? Math.min(card.due, now) : card.due };
  delete next.parkedUntil;
  return next;
}

/** A card answered after its pinned scene was shown goes back to the usual rotation. */
export function afterAnswer(card: Card): Card {
  if (!card.pinnedScene) return card;
  const next = { ...card };
  delete next.pinnedScene;
  return next;
}

/** A scene was added to the card: shown first if the learner asked for a new one. */
export function withNewScene(card: Card, sceneId: string): Card {
  if (!card.wantsScene) return card;
  const next: Card = { ...card, pinnedScene: sceneId };
  delete next.wantsScene;
  return next;
}
