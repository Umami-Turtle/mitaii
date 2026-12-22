/**
 * Senses (KNOW-15, W54): an item is split only when the dictionary treats its meanings as different
 * words (homographs with their own entries, a different part of speech with its own entry); the
 * ordinary meanings of one entry stay one item. Item keys already carry the part of speech (German
 * `Laufen|noun` vs `laufen|verb`) and, for Japanese, the reading (`生|なま` vs `生|せい`), so most such
 * splits exist from the start. When the analyser starts telling apart two words that share a key
 * (German homographs of one part of speech, such as *die Bank* "bench" and *die Bank* "bank", once
 * keyed by their entry), the learner's history moves with `splitItem` and nothing is lost:
 *
 * - a flashcard goes to the item of the entry it was made from (`card.entryId`), with its card
 *   events (they are dated by the card's creation and answers);
 * - every other event (exposures, lookups, marks) cannot tell which word it was about, so it stays
 *   with the main item (`to` of the first target, the dictionary's first entry), which keeps the
 *   old state;
 * - notes stay with the main item; records are rebuilt from the moved logs.
 */
import { replayEvents, type KnowledgeEvent, type KnowledgeRecord } from '@mitaii/engine';
import type { Card } from '../cards.ts';
import { done, main } from '../db.ts';
import { engineReady } from '../languages.ts';
import { KNOWLEDGE_RULES } from './rules.ts';
import { wordsTouched } from '../sync/hooks.ts'; // W74 (DATA-11)

export interface SplitTarget {
  /** The new item's key. */
  key: string;
  /** The dictionary entries that are this word. */
  entryIds: number[];
}

/** W60: which target a card is about, when its entry id cannot tell (the entry was split too). */
export type ChooseTarget = (card: Card) => SplitTarget | undefined;

export interface SplitResult {
  events: number;
  cards: number;
  /** The rebuilt records, by key. */
  records: Record<string, KnowledgeRecord>;
}

type Row = KnowledgeEvent & { lang: string; key: string };

/**
 * Splits item `from` into `targets` (the first is the main one). Card events move with their card
 * when the card was made from one of a target's entries and is the only card of the item; with
 * several cards, card events stay with the main item (their times cannot be told apart safely).
 *
 * W60: `choose` picks the target of a card instead of its entry id. What a target's item already holds
 * (words met since the new dictionary came) stays and is counted in. One target other than `from` moves the item.
 */
export async function splitItem(lang: string, from: string, targets: readonly SplitTarget[], choose?: ChooseTarget): Promise<SplitResult> {
  if (!targets.length) throw new Error('splitItem: no target');
  const [db] = await Promise.all([main(), engineReady()]);
  const tx = db.transaction(['knowledge', 'events', 'cards', 'notes'], 'readwrite');
  const log = tx.objectStore('events');
  const out: SplitResult = { events: 0, cards: 0, records: {} };
  const main0 = targets[0]!.key;
  const cardsReq = tx.objectStore('cards').getAll();
  const keysReq = log.index('item').getAllKeys([lang, from]);
  const others = targets.filter((t) => t.key !== from).map((t) => ({ key: t.key, rows: log.index('item').getAll([lang, t.key]) })); // W60
  const rowsReq = log.index('item').getAll([lang, from]);
  const noteReq = tx.objectStore('notes').get([lang, from]);
  rowsReq.onsuccess = () => {
    const rows = rowsReq.result as Row[];
    const ids = keysReq.result;
    const cards = (cardsReq.result as Card[]).filter((c) => c.lang === lang && c.itemKey === from);
    const cardTarget = new Map<string, string>();
    for (const card of cards) {
      const chosen = choose?.(card);
      const target = (choose ? chosen : targets.find((t) => card.entryId != null && t.entryIds.includes(card.entryId)))?.key ?? main0;
      cardTarget.set(card.id, target);
      const entryId = chosen?.entryIds[0];
      tx.objectStore('cards').put({ ...card, itemKey: target, ...(entryId != null && { entryId }) });
      out.cards++;
    }
    const soleCard = cards.length === 1 ? cardTarget.get(cards[0]!.id) : undefined;
    const isCardEvent = (e: Row) => e.type === 'card' || e.type === 'cardRemoved' || e.type === 'earReview';
    const moved = new Map<string, Row[]>(others.map((o) => [o.key, o.rows.result as Row[]]));
    rows.forEach((row, i) => {
      const to = soleCard && isCardEvent(row) ? soleCard : main0;
      log.put({ ...row, key: to }, ids[i]!);
      moved.set(to, [...(moved.get(to) ?? []), { ...row, key: to }]);
      out.events++;
    });
    const store = tx.objectStore('knowledge');
    store.delete([lang, from]);
    for (const t of targets) {
      const events = [...(moved.get(t.key) ?? [])].sort((a, b) => a.at - b.at);
      const record = events.length ? replayEvents(lang, t.key, events, KNOWLEDGE_RULES) : undefined;
      if (record) {
        store.put(record);
        out.records[t.key] = record;
      }
    }
  };
  // Requests finish in the order they were made: the note's comes after the rows'.
  noteReq.onsuccess = () => {
    const note = noteReq.result as ({ lang: string; key: string } & Record<string, unknown>) | undefined;
    if (!note || main0 === from) return;
    tx.objectStore('notes').delete([lang, from]);
    // W60: a note the other item already has is kept, with this one under it.
    const there = tx.objectStore('notes').get([lang, main0]);
    there.onsuccess = () => {
      const kept = there.result as { text?: string } | undefined;
      const text = [kept?.text, note.text].filter((t) => typeof t === 'string' && t).join('\n');
      tx.objectStore('notes').put({ ...note, ...kept, key: main0, ...(text && { text }) });
    };
  };
  await done(tx);
  await wordsTouched([from, ...targets.map((t) => t.key)].map((key) => ({ lang, key }))); // W74
  return out;
}
