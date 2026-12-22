/**
 * DATA-11 (W74): the merge rules for the same learner's data changed in several places. Pure: no
 * database, no browser, no clock of its own. Everything that syncs (a folder, WebDAV, our server) and
 * everything that is synced goes through these few functions, so their properties are the guarantee:
 *
 * - **Commutative, associative, idempotent** (`test/sync/merge.test.ts` checks them on random
 *   histories): devices may read each other's files in any order, twice, or merged into one, and end
 *   with the same data.
 * - **Last write wins per part of an item.** An item (a card, a note, a saved line) is a set of named
 *   parts, each with the time it was last changed and by which device; the newer one stays. A card's
 *   schedule, meaning, notes and tags are parts of their own, and so is each of its scenes, so two
 *   devices that change different things about a card keep both changes.
 * - **Deletions are tombstones**, compared by time like any change. A change made after a deletion brings
 *   the item back; when in doubt (the same moment) the data stays.
 * - **History is only added to.** An answer or a lookup is an item of its own, named by what it is, so
 *   the same one from two places is one, and different ones are all kept. It goes only when the learner
 *   took it back (undo, deleting the card).
 * - **Exposures** ("this word was on screen", thousands a day) have an owner, the device that saw them.
 *   Only the owner may fold old ones into a summary (`Fold`), so the same exposure is never counted both
 *   by itself and in a summary.
 * - **Counters** (minutes read, tones heard rightly) keep each device's own share as a part named after
 *   the device; the total is their sum, so nobody's minutes overwrite another's.
 *
 * Times are the devices' clocks. A change is always dated after the change it replaces, so a clock that
 * runs behind never makes an edit lose against the very thing it changed.
 */

/** When something changed, and on which device. */
export interface Stamp {
  t: number;
  d: string;
}

/** One part of an item: `h` is the hash of its value; without `h` the part was removed. */
export interface Part extends Stamp {
  h?: string;
  /** The value. Kept where it is needed: in the files, and here for items not stored locally. */
  v?: unknown;
}

export interface ItemState {
  /** The collection (`cards`, `reviews`, …). */
  c: string;
  /** The item's id in it. */
  i: string;
  /** When the whole item was deleted. */
  del?: Stamp;
  p: Record<string, Part>;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The order parts are compared in: time, then data before a removal, then device, then content. */
export function comparePart(a: Part, b: Part): number {
  return a.t - b.t || Number(a.h !== undefined) - Number(b.h !== undefined) || cmp(a.d, b.d) || cmp(a.h ?? '', b.h ?? '');
}

const compareStamp = (a: Stamp, b: Stamp) => a.t - b.t || cmp(a.d, b.d);

/** The later of two parts; of two equal ones, the one that carries its value. */
export function laterPart(a: Part, b: Part): Part {
  const order = comparePart(a, b);
  return order > 0 ? a : order < 0 ? b : a.v !== undefined ? a : b;
}

/** Everything both states know, part by part. */
export function mergeItem(a: ItemState, b: ItemState): ItemState {
  const p: Record<string, Part> = { ...a.p };
  for (const [name, part] of Object.entries(b.p)) p[name] = Object.hasOwn(p, name) ? laterPart(p[name]!, part) : part;
  const del = a.del && b.del ? (compareStamp(a.del, b.del) >= 0 ? a.del : b.del) : (a.del ?? b.del);
  return { c: a.c, i: a.i, ...(del && { del }), p };
}

/** Parts named `s:…` are members of a set (a card's scenes); the others are fields every item needs. */
export const SET_PREFIX = 's:';
const inSet = (name: string) => name.startsWith(SET_PREFIX);

const partLives = (item: ItemState, part: Part) => part.h !== undefined && (!item.del || part.t >= item.del.t);

/** Whether the item exists: some part of it was written after it was last deleted. */
export function isLive(item: ItemState): boolean {
  return Object.values(item.p).some((part) => partLives(item, part));
}

/**
 * The parts the item has, or undefined when it is deleted. An item a later change brought back has its
 * fields again even where they are older than the deletion, but only the set members added since: a scene
 * mined on one device for a card deleted on another comes with its card, not with the card's old scenes.
 */
export function visibleParts(item: ItemState): Record<string, Part> | undefined {
  if (!isLive(item)) return undefined;
  const out: Record<string, Part> = {};
  for (const [name, part] of Object.entries(item.p)) if (part.h !== undefined && (!inSet(name) || partLives(item, part))) out[name] = part;
  return out;
}

/** Whether two states stand for the same thing, values aside. */
export function sameState(a: ItemState | undefined, b: ItemState | undefined): boolean {
  if (!a || !b) return a === b;
  if (Boolean(a.del) !== Boolean(b.del) || (a.del && b.del && compareStamp(a.del, b.del) !== 0)) return false;
  const names = Object.keys(a.p);
  return names.length === Object.keys(b.p).length && names.every((n) => b.p[n] !== undefined && comparePart(a.p[n]!, b.p[n]!) === 0);
}

/** An item as a device has it now: the hash of each part. */
export interface Observed {
  parts: Record<string, string>;
  /** When a part is known to have changed (a card's last answer, a note's date). */
  when?: Record<string, number>;
}

/** Changes this close to a part's last one keep its place in time (a card's due date nudged by minutes). */
const SAME_MOMENT_MS = 1000;

/**
 * What a device found when it looked at an item, against the state it knew: the same state object when
 * nothing changed, else a new one with what changed dated. `now` is when it looked; a change dates from
 * `when` where that is known, and always after what it replaces. No item (`local` undefined) where the
 * state has one means the learner deleted it.
 */
export function observe(state: ItemState | undefined, c: string, i: string, local: Observed | undefined, now: number, device: string): ItemState | undefined {
  const visible = state && visibleParts(state);
  if (!local) {
    if (!state || !visible) return state;
    const last = Math.max(...Object.values(state.p).map((p) => p.t));
    return { ...state, del: { t: Math.max(now, last + 1), d: device } };
  }
  const p: Record<string, Part> = { ...state?.p };
  let changed = false;
  // What is written after a deletion counts as later than it, also by a clock that runs behind.
  const floor = (name: string) => (state?.del && (!visible || inSet(name)) ? state.del.t + 1 : 0);
  for (const [name, h] of Object.entries(local.parts)) {
    if (visible?.[name]?.h === h) continue;
    const before = state?.p[name];
    const known = local.when?.[name];
    let t = now;
    if (known !== undefined && known <= now) {
      if (!before || known > before.t) t = known;
      else if (before.t - known < SAME_MOMENT_MS) t = before.t + 1;
    }
    p[name] = { t: Math.max(t, before ? before.t + 1 : 0, floor(name)), d: device, h };
    changed = true;
  }
  for (const [name, part] of Object.entries(visible ?? {})) {
    if (Object.hasOwn(local.parts, name)) continue;
    p[name] = { t: Math.max(now, part.t + 1), d: device };
    changed = true;
  }
  if (!changed) return state;
  return { c, i, ...(state?.del && { del: state.del }), p };
}

/**
 * The first look at data a device had before it joined, against what the others already share. What
 * differs is not a change made just now, so it is dated by `when` and, where nobody knows, 1: anything
 * with a real date wins. Nothing is a deletion yet: an item only the others have simply comes here.
 */
export function join(state: ItemState | undefined, c: string, i: string, local: Observed, now: number, device: string): ItemState {
  const mine: ItemState = { c, i, p: {} };
  const visible = state && visibleParts(state);
  for (const [name, h] of Object.entries(local.parts)) if (visible?.[name]?.h !== h) mine.p[name] = { t: Math.min(local.when?.[name] ?? 1, now), d: device, h };
  if (!state) return mine;
  const merged = mergeItem(state, mine);
  return sameState(merged, state) ? state : merged;
}

// ------------------------------------------------------------------ counters

/** The total of a counter: every device's own share. */
export function counterTotal(item: ItemState): number {
  let sum = 0;
  for (const part of Object.values(item.p)) if (part.h !== undefined) sum += Number(part.v) || 0;
  return sum;
}

/**
 * A device's own share, from the total it holds: what the others did not add. `shared`: this device
 * joins with a copy of data the others already count (a restored backup), so the same minutes are not
 * added twice; that is the same sum, since the others' shares are taken off, and it never goes below 0.
 * Without `shared`, a device that joins with data of its own adds all of it.
 */
export function ownShare(item: ItemState | undefined, device: string, total: number, joining: 'no' | 'own' | 'shared' = 'no'): number {
  if (joining === 'own') return total;
  let others = 0;
  for (const [name, part] of Object.entries(item?.p ?? {})) if (name !== device && part.h !== undefined) others += Number(part.v) || 0;
  return Math.max(0, total - others);
}

// ------------------------------------------------------------------ exposures

/** A row of the knowledge log that counts exposures: a single one, or several folded into a summary. */
export interface SeenRow {
  type: 'exposure' | 'exposures';
  at: number;
  last?: number;
  count?: number;
  sessions?: number;
}

/** One owner's exposures of one word up to `upto`, as its folding left them: they replace every row until then. */
export interface Fold {
  upto: number;
  rows: SeenRow[];
}

/** The later fold: the one that reaches further, then the one with less left to fold. */
export function laterFold(a: Fold | undefined, b: Fold | undefined): Fold | undefined {
  if (!a || !b) return a ?? b;
  const order = a.upto - b.upto || b.rows.length - a.rows.length || cmp(JSON.stringify(a.rows), JSON.stringify(b.rows));
  return order >= 0 ? a : b;
}

/** One owner's rows for a word: what its fold holds, then each exposure after it, once. */
export function visibleSeen(ats: Iterable<number>, fold?: Fold): SeenRow[] {
  const later = [...new Set(ats)].filter((at) => !fold || at > fold.upto).sort((a, b) => a - b);
  return [...(fold?.rows ?? []), ...later.map((at) => ({ type: 'exposure' as const, at }))];
}

/**
 * What of a row is left when everything up to `upto` is counted elsewhere already (this device's data and
 * another's come from the same copy): nothing, the row itself, or the share of a summary that lies after it.
 */
export function rowAfter(row: SeenRow, upto: number): SeenRow | undefined {
  if (row.at > upto) return row;
  const last = row.last ?? row.at;
  if (last <= upto) return undefined;
  const share = (last - upto) / (last - row.at);
  return { type: 'exposures', at: upto + 1, last, count: Math.max(1, Math.round((row.count ?? 1) * share)), sessions: Math.max(1, Math.round((row.sessions ?? 1) * share)) };
}

// ------------------------------------------------------------------ batches

/** One owner's exposures by language and word. */
export type SeenMap = Record<string, Record<string, number[]>>;

/** What one device wrote: changed items, and the exposures it saw. */
export interface Batch {
  items: ItemState[];
  seen: SeenMap;
}

/** The collection of folds; an item's id is `<owner>|<language>|<word>`. */
export const FOLDS = 'folds';
export const foldId = (owner: string, lang: string, key: string) => `${owner}|${lang}|${key}`;

export const itemId = (item: Pick<ItemState, 'c' | 'i'>) => `${item.c}\u0000${item.i}`;

/** Several batches of one device as one: each item once, each exposure once, and none its own folds already hold. */
export function combineBatches(owner: string, batches: readonly Batch[]): Batch {
  const items = new Map<string, ItemState>();
  const seen: Record<string, Record<string, Set<number>>> = {};
  for (const batch of batches) {
    for (const item of batch.items) {
      const id = itemId(item);
      const before = items.get(id);
      items.set(id, before ? mergeItem(before, item) : item);
    }
    for (const [lang, words] of Object.entries(batch.seen)) for (const [key, ats] of Object.entries(words)) for (const at of ats) ((seen[lang] ??= {})[key] ??= new Set()).add(at);
  }
  const out: SeenMap = {};
  for (const [lang, words] of Object.entries(seen)) {
    for (const [key, ats] of Object.entries(words)) {
      const fold = items.get(itemId({ c: FOLDS, i: foldId(owner, lang, key) }))?.p['']?.v as Fold | undefined;
      const left = [...ats].filter((at) => !fold || at > fold.upto).sort((a, b) => a - b);
      if (left.length) (out[lang] ??= {})[key] = left;
    }
  }
  return { items: [...items.values()], seen: out };
}
