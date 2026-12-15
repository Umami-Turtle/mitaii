/**
 * The card browser's background side (SRS-25): the list, and actions on many cards at once
 * (suspend, bring back, put in the inbox, tag, delete with undo).
 */
import type { Card } from '../cards.ts';
import { cardRecords, cardsById, cardsOf, changeCards, deleteRecords, putRecords } from '../cards-db.ts';
import { recordEvents } from '../db.ts';
import { cardsChanged } from './changes.ts';
import { cardRow, cleanTag, type CardRow } from './browse.ts';
import { withFlags } from './flags.ts';
import type { BulkAction, BulkResult } from './messages.ts';
import * as trash from './trash.ts';
import { MATURE_DAYS } from '../cards.ts';

export async function browseCards(lang: string, now = Date.now()): Promise<{ rows: CardRow[]; now: number }> {
  return { rows: (await cardsOf(lang)).map((c) => cardRow(c, now)), now };
}

function suspended(card: Card, yes: boolean): Card | undefined {
  if (yes) return card.status === 'suspended' ? undefined : { ...card, status: 'suspended' };
  if (card.status !== 'suspended') return undefined;
  const next: Card = { ...card, status: card.memory ? 'review' : 'new' };
  delete next.parkedUntil;
  return next;
}

export async function bulk(ids: string[], action: BulkAction, tag?: string, now = Date.now()): Promise<BulkResult> {
  if (action === 'delete') return deleteCards(ids, now);
  const label = tag ? cleanTag(tag) : '';
  if ((action === 'tag' || action === 'untag') && !label) throw new Error('a tag needs a name');
  let changed: Card[];
  switch (action) {
    case 'suspend':
    case 'unsuspend':
      changed = await changeCards(ids, (c) => suspended(c, action === 'suspend'));
      break;
    case 'tag':
      changed = await changeCards(ids, (c) => (c.tags?.includes(label) ? undefined : { ...c, tags: [...(c.tags ?? []), label] }));
      break;
    case 'untag':
      changed = await changeCards(ids, (c) => {
        if (!c.tags?.includes(label)) return undefined;
        const next: Card = { ...c, tags: c.tags.filter((t) => t !== label) };
        if (!next.tags!.length) delete next.tags;
        return next;
      });
      break;
    case 'inbox': {
      // Flags are worked out against the language's other cards (the duplicate check), read first.
      const others = new Map<string, Card[]>();
      for (const lang of new Set((await cardsById(ids)).map((c) => c.lang))) others.set(lang, await cardsOf(lang));
      changed = await changeCards(ids, (c) => {
        const next: Card = { ...c, inboxed: now };
        if (c.dismissed?.includes('marked')) next.dismissed = c.dismissed.filter((f) => f !== 'marked');
        return withFlags(next, others.get(c.lang));
      });
      break;
    }
    default:
      throw new Error(`unknown action ${String(action)}`);
  }
  for (const lang of new Set(changed.map((c) => c.lang))) cardsChanged(lang);
  return { changed: changed.length };
}

/**
 * Delete cards with everything stored for them. A copy goes to the trash first, so the delete
 * can be undone; what the cards said about their words is taken back (KNOW-25), as when mining is
 * undone.
 */
async function deleteCards(ids: string[], now: number): Promise<BulkResult> {
  const records = await cardRecords(ids);
  if (!records.cards.length) return { changed: 0 };
  const token = await trash.keep(records, now);
  await deleteRecords(records);
  for (const card of records.cards) if (card.itemKey) await recordEvents(card.lang, [card.itemKey], { type: 'cardRemoved', at: now });
  for (const lang of new Set(records.cards.map((c) => c.lang))) cardsChanged(lang);
  return { changed: records.cards.length, token };
}

/** Bring deleted cards back as they were. */
export async function undoDelete(token: number, now = Date.now()): Promise<{ restored: number }> {
  const records = await trash.kept(token);
  if (!records) throw new Error('those cards can no longer be brought back');
  await putRecords(records);
  await trash.drop(token);
  for (const card of records.cards) {
    if (card.itemKey) await recordEvents(card.lang, [card.itemKey], { type: 'card', at: now, mature: (card.memory?.stability ?? 0) >= MATURE_DAYS });
  }
  for (const lang of new Set(records.cards.map((c) => c.lang))) cardsChanged(lang);
  return { restored: records.cards.length };
}
