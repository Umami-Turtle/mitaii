/**
 * Rebuilds the learner's knowledge records from the event log and the review log (KNOW-02, DATA-02).
 *
 * Every record is derived from its item's events, so after a change to the knowledge rules, an
 * import that adds history, or a restore, the records can be recomputed and nothing is lost.
 * Call `rebuildKnowledge()` from the background service (it needs the engine). Records of items
 * with no events in the log and no flashcard are left as they are.
 *
 * Flashcards count the way live reviews count them (`lib/reviews.ts`): a `card` event when a word's
 * card is made, and one per answer, mature once an answer other than "again" leaves the card stable
 * for `MATURE_DAYS`. Live reviews write those events to the log as they happen; cards that came in
 * without them (an Anki import, a restore of the cards alone, a log that lost entries) get them
 * from the cards and the review log, and the missing events are added to the log so that later
 * replays of the item (an undo, a card removal) see them too. Which events are missing is the
 * engine's decision (`cardHistoryEvents`), shared with the desktop app's store (PLAT-08).
 */
import { cardHistoryEvents, replayEvents, type CardHistory, type KnowledgeEvent, type KnowledgeRecord, type KnowledgeRules } from '@mitaii/engine';
import type { Card, ReviewLogEntry } from './cards.ts';
import { done, main } from './db.ts';
import { KNOWLEDGE_RULES } from './knowledge/rules.ts';
import { engineReady } from './languages.ts';

export interface RebuildOptions {
  /** Only this language's items. */
  lang?: string;
  /** Rules to rebuild with; the extension's own by default. */
  rules?: KnowledgeRules;
  /** Count what would change without writing anything. */
  dryRun?: boolean;
}

export interface RebuildResult {
  /** Items with at least one event. */
  items: number;
  /** Events replayed, including those taken from flashcards. */
  events: number;
  /** Records that differed from what the log gives (and were rewritten, unless a dry run). */
  changed: number;
  /** Keys of the first few changed items, for diagnostics. */
  examples: string[];
  /** Flashcard events that were missing from the log (and were added to it, unless a dry run). */
  fromReviews: number;
}

type Stored = KnowledgeEvent & { lang: string; key: string };
/** A flashcard event added to the log by a rebuild; `source` tells it apart from a live one. */
type Backfilled = Stored & { type: 'card'; source: 'reviews' };

/** True when two records hold the same values, whatever order their fields were stored in. */
export function sameRecord(a: KnowledgeRecord | undefined, b: KnowledgeRecord | undefined): boolean {
  if (!a || !b) return a === b;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const x = (a as unknown as Record<string, unknown>)[k];
    const y = (b as unknown as Record<string, unknown>)[k];
    if (JSON.stringify(x) !== JSON.stringify(y)) return false;
  }
  return true;
}

const itemId = (lang: string, key: string) => `${lang}\u0000${key}`;

/** Word cards with their answers, as the engine reads them. Sentence cards (no item key) have none. */
export function cardHistories(cards: Card[], reviews: ReviewLogEntry[]): CardHistory[] {
  const words = new Map<string, CardHistory>();
  for (const card of cards) {
    if (card.itemKey) words.set(card.id, { lang: card.lang, key: card.itemKey, created: card.created, reviews: [] });
  }
  for (const review of reviews) {
    words.get(review.cardId)?.reviews.push({ at: review.at, rating: review.rating, stability: review.after?.stability ?? 0 });
  }
  return [...words.values()];
}

export async function rebuildKnowledge(options: RebuildOptions = {}): Promise<RebuildResult> {
  const rules = options.rules ?? KNOWLEDGE_RULES;
  const [db] = await Promise.all([main(), engineReady()]);
  const tx = db.transaction(['knowledge', 'events', 'cards', 'reviews'], options.dryRun ? 'readonly' : 'readwrite');
  const store = tx.objectStore('knowledge');
  const out: RebuildResult = { items: 0, events: 0, changed: 0, examples: [], fromReviews: 0 };
  const range = options.lang === undefined ? undefined : IDBKeyRange.bound([options.lang], [options.lang, []]);

  // Word cards per item, waiting to be merged with the item's log.
  const pending = new Map<string, CardHistory[]>();
  // Added to the log only once the walk over it is finished, so the walk never meets them.
  const missing: Backfilled[] = [];

  const flush = (lang: string, key: string, logged: Stored[]) => {
    const id = itemId(lang, key);
    const cards = pending.get(id);
    pending.delete(id);
    const extra: Backfilled[] = cards ? cardHistoryEvents(logged, cards).map((e) => ({ lang, key, ...e, source: 'reviews' })) : [];
    const events = [...logged, ...extra];
    out.items++;
    out.events += events.length;
    out.fromReviews += extra.length;
    missing.push(...extra);
    const rebuilt = replayEvents(lang, key, events, rules);
    if (!rebuilt) return;
    const req = store.get([lang, key]);
    req.onsuccess = () => {
      if (sameRecord(req.result as KnowledgeRecord | undefined, rebuilt)) return;
      out.changed++;
      if (out.examples.length < 10) out.examples.push(`${lang}:${key}`);
      if (!options.dryRun) store.put(rebuilt);
    };
  };

  // The `item` index walks the log grouped by item, each item's events in the order they were
  // recorded, so only one item's events are held at a time.
  const walkLog = () => {
    let group: Stored[] = [];
    const cursor = tx.objectStore('events').index('item').openCursor(range);
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) {
        if (group.length) flush(group[0]!.lang, group[0]!.key, group);
        // Items with a card but nothing in the log.
        for (const cards of [...pending.values()]) flush(cards[0]!.lang, cards[0]!.key, []);
        if (!options.dryRun) for (const e of missing) tx.objectStore('events').add(e);
        return;
      }
      const event = c.value as Stored;
      const first = group[0];
      if (first && (first.lang !== event.lang || first.key !== event.key)) {
        flush(first.lang, first.key, group);
        group = [];
      }
      group.push(event);
      c.continue();
    };
  };

  const cardsReq = tx.objectStore('cards').getAll();
  const reviewsReq =
    options.lang === undefined
      ? tx.objectStore('reviews').getAll()
      : tx.objectStore('reviews').index('at').getAll(IDBKeyRange.bound([options.lang, -Infinity], [options.lang, Infinity]));
  reviewsReq.onsuccess = () => {
    const cards = (cardsReq.result as Card[]).filter((c) => options.lang === undefined || c.lang === options.lang);
    for (const card of cardHistories(cards, reviewsReq.result as ReviewLogEntry[])) {
      const id = itemId(card.lang, card.key);
      const list = pending.get(id);
      if (list) list.push(card);
      else pending.set(id, [card]);
    }
    walkLog();
  };
  await done(tx);
  return out;
}
