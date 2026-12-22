/**
 * The knowledge log in the sync (W74, DATA-11). A word's record is worked out from its events, so only the
 * events travel, and every device replays them to the same record.
 *
 * - Lookups, marks, card events and every other event are items named by what they are (`log`): the same
 *   one twice is one, and nothing replaces another.
 * - Exposures, thousands a day, travel as bare times per word, each belonging to the device that saw it.
 *   In the log a row from another device carries that device's id (`dev`); a row without is this one's.
 *   Folding old exposures into summaries (KNOW-26, lib/knowledge/compact.ts) only touches a device's own
 *   rows and is told as one `Fold` per word, which replaces what was sent of them.
 * - A browser that joins with a copy of data the others have (a restored backup) holds exposures they hold
 *   too. The last event both have marks how far the copy goes: until then the others' rows are taken and
 *   its own dropped, after it both count.
 */
import { replayEvents, type KnowledgeEvent, type KnowledgeRecord } from '@mitaii/engine';
import { done, main, result } from '../db.ts';
import { KNOWLEDGE_RULES } from '../knowledge/rules.ts';
import { engineReady } from '../languages.ts';
import { hashOf } from './format.ts';
import { FOLDS, foldId, laterFold, observe, rowAfter, visibleParts, visibleSeen, type Fold, type ItemState, type SeenMap, type SeenRow } from './merge.ts';
import { statesFor, statesOf } from './state.ts';

export const LOG = 'log';

/** A row of the `events` store. */
export type EventRow = KnowledgeEvent & { lang: string; key: string; dev?: string; source?: string };

const PLAIN = new Set(['lang', 'key', 'type', 'at', 'dev']);
/** An exposure: nothing but its time. */
const isSeen = (row: EventRow) => row.type === 'exposures' || (row.type === 'exposure' && Object.keys(row).every((k) => PLAIN.has(k)));

/** An event's name: the word, the moment, the kind, and what else it says. */
export function logId(row: EventRow): string {
  const { lang, key, type, at, dev: _dev, ...rest } = row;
  return `${lang}|${key}|${at.toString(36)}|${type}${Object.keys(rest).length ? `|${hashOf(rest)}` : ''}`;
}

const seenRow = (row: EventRow): SeenRow => {
  const { lang: _l, key: _k, dev: _d, ...rest } = row as EventRow & Record<string, unknown>;
  return rest as unknown as SeenRow;
};

const wordKey = (lang: string, key: string) => `${lang}\u0000${key}`;
const wordOf = (id: string) => ({ lang: id.slice(0, id.indexOf('\u0000')), key: id.slice(id.indexOf('\u0000') + 1) });

/** What the log says that the place does not know yet. */
export interface EventsFound {
  /** New log items and folds, with their values. */
  items: ItemState[];
  seen: SeenMap;
  /** The log was read up to this row. */
  to: number;
}

const newItem = (c: string, i: string, t: number, d: string, v: unknown): ItemState => ({ c, i, p: { '': { t, d, h: hashOf(v), v } } });

/** This device's rows of a word as a fold: they replace everything sent of it until the last of them. */
function foldOf(rows: readonly EventRow[], upto: number): Fold {
  return { upto, rows: rows.filter((r) => isSeen(r) && !r.dev && r.at <= upto).map(seenRow).sort((a, b) => a.at - b.at) };
}

async function wordRows(words: Iterable<string>): Promise<Map<string, EventRow[]>> {
  const index = (await main()).transaction('events').objectStore('events').index('item');
  const out = new Map<string, EventRow[]>();
  await Promise.all(
    [...words].map(async (id) => {
      const { lang, key } = wordOf(id);
      out.set(id, (await result(index.getAll([lang, key]))) as EventRow[]);
    }),
  );
  return out;
}

const CHUNK = 5000;

/** Reads the rows added to the log since `from`. */
export async function scanEvents(from: number, device: string, now: number): Promise<EventsFound> {
  const db = await main();
  const out: EventsFound = { items: [], seen: {}, to: from };
  const log = new Map<string, ItemState>();
  const folded = new Set<string>();
  for (;;) {
    const store = db.transaction('events').objectStore('events');
    const range = IDBKeyRange.lowerBound(out.to, true);
    const [rows, keys] = await Promise.all([result(store.getAll(range, CHUNK)) as Promise<EventRow[]>, result(store.getAllKeys(range, CHUNK))]);
    rows.forEach((row) => {
      if (isSeen(row)) {
        if (row.dev) return;
        if (row.type === 'exposures') folded.add(wordKey(row.lang, row.key));
        else ((out.seen[row.lang] ??= {})[row.key] ??= []).push(row.at);
      } else {
        const id = logId(row);
        log.set(id, newItem(LOG, id, row.at, device, row));
      }
    });
    if (keys.length) out.to = Number(keys.at(-1));
    if (rows.length < CHUNK) break;
  }
  const known = await statesFor(LOG, log.keys());
  for (const [id, item] of log) if (!known.has(id) || !visibleParts(known.get(id)!)) out.items.push(item);
  const summaries = await wordRows(folded);
  for (const [id, rows] of summaries) {
    const { lang, key } = wordOf(id);
    const upto = Math.max(...rows.filter((r) => r.type === 'exposures' && !r.dev).map((r) => (r as { last?: number }).last ?? r.at));
    if (Number.isFinite(upto)) out.items.push(newItem(FOLDS, foldId(device, lang, key), now, device, foldOf(rows, upto)));
  }
  return out;
}

/**
 * Words whose rows changed in place (a word split in two when a new dictionary tells them apart, KNOW-15):
 * this device's exposures of each are told anew as a fold, and log items that are gone or new as such.
 */
export async function rescanWords(words: readonly { lang: string; key: string }[], device: string, now: number): Promise<ItemState[]> {
  const out: ItemState[] = [];
  const rows = await wordRows(words.map((w) => wordKey(w.lang, w.key)));
  for (const [id, list] of rows) {
    const { lang, key } = wordOf(id);
    const here = new Map(list.filter((r) => !isSeen(r)).map((r) => [logId(r), r]));
    for (const [i, state] of await statesOf(LOG, `${lang}|${key}|`)) {
      if (here.has(i)) continue;
      const gone = observe(state, LOG, i, undefined, now, device);
      if (gone && gone !== state) out.push(gone);
    }
    const known = await statesFor(LOG, here.keys());
    for (const [i, row] of here) {
      const state = known.get(i);
      if (!state) out.push(newItem(LOG, i, row.at, device, row));
      else if (!visibleParts(state)) out.push({ ...state, p: { '': { t: Math.max(now, (state.del?.t ?? 0) + 1), d: device, h: hashOf(row), v: row } } });
    }
    const own = list.filter((r) => isSeen(r) && !r.dev);
    out.push(newItem(FOLDS, foldId(device, lang, key), now, device, foldOf(own, Math.max(now, ...own.map((r) => (r as { last?: number }).last ?? r.at)))));
  }
  return out;
}

/** What other devices' files say about the log. */
export interface EventsIn {
  /** Exposures by device. */
  seen: Map<string, SeenMap>;
  /** Log items and folds as merged with what was known. */
  items: ItemState[];
}

const BATCH = 200;

/**
 * Puts other devices' events into the log and works the records of their words out again. Doing it twice
 * changes nothing. `shared`: this device's own exposures until then are in the others' (see above).
 */
export async function applyEvents(input: EventsIn, device: string, shared?: number): Promise<number> {
  const words = new Set<string>();
  const seen = new Map<string, Map<string, number[]>>(); // word → device → times
  for (const [owner, map] of input.seen) {
    if (owner === device) continue;
    for (const [lang, keys] of Object.entries(map)) {
      for (const [key, ats] of Object.entries(keys)) {
        const id = wordKey(lang, key);
        words.add(id);
        let owners = seen.get(id);
        if (!owners) seen.set(id, (owners = new Map()));
        owners.set(owner, [...(owners.get(owner) ?? []), ...ats.filter((at) => Number.isFinite(at))]);
      }
    }
  }
  const log = new Map<string, ItemState[]>();
  const folds = new Map<string, Map<string, Fold>>();
  for (const item of input.items) {
    const [a, b, ...more] = item.i.split('|');
    if (item.c === FOLDS) {
      const id = wordKey(b!, more.join('|'));
      const fold = visibleParts(item)?.['']?.v as Fold | undefined;
      if (a === device || !fold) continue;
      words.add(id);
      let owners = folds.get(id);
      if (!owners) folds.set(id, (owners = new Map()));
      owners.set(a!, laterFold(owners.get(a!), fold)!);
    } else if (item.c === LOG) {
      // `lang|key|at|type[|hash]`, and a key has bars of its own: the row says it, or the known name does.
      const row = item.p['']?.v as EventRow | undefined;
      const id = row ? wordKey(row.lang, row.key) : wordKey(a!, [b!, ...more].join('|').replace(/\|[0-9a-z]+\|[A-Za-z]+(\|[0-9a-z]+)?$/, ''));
      words.add(id);
      log.set(id, [...(log.get(id) ?? []), item]);
    }
  }
  if (shared !== undefined) {
    // Every word with exposures here: this device's own until the shared moment go.
    const cursor = (await main()).transaction('events').objectStore('events').index('item').openKeyCursor(null, 'nextunique');
    await new Promise<void>((resolve, reject) => {
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c) return resolve();
        const [lang, key] = c.key as [string, string];
        words.add(wordKey(lang, key));
        c.continue();
      };
      cursor.onerror = () => reject(cursor.error);
    });
  }
  await engineReady();
  const list = [...words];
  for (let at = 0; at < list.length; at += BATCH) {
    const batch = list.slice(at, at + BATCH);
    // The folds known from before, for exposures that come after them.
    const ids = batch.flatMap((id) => [...(seen.get(id)?.keys() ?? [])].map((owner) => foldId(owner, wordOf(id).lang, wordOf(id).key)));
    const known = await statesFor(FOLDS, ids);
    const db = await main();
    const tx = db.transaction(['events', 'knowledge'], 'readwrite');
    const store = tx.objectStore('events');
    for (const id of batch) {
      const { lang, key } = wordOf(id);
      const keysReq = store.index('item').getAllKeys([lang, key]);
      const rowsReq = store.index('item').getAll([lang, key]) as IDBRequest<EventRow[]>;
      rowsReq.onsuccess = () => {
        const kept: EventRow[] = [];
        let edited = false;
        const add = (row: EventRow) => {
          store.add(row);
          kept.push(row);
          edited = true;
        };
        const drop = (n: number) => {
          store.delete(keysReq.result[n]!);
          edited = true;
        };
        const incoming = new Map((log.get(id) ?? []).map((item) => [item.i, item]));
        const owners = new Map<string, { rows: { n: number; row: EventRow }[] }>();
        const extra: EventRow[] = [];
        rowsReq.result.forEach((row, n) => {
          if (!isSeen(row)) {
            const item = incoming.get(logId(row));
            if (item && !visibleParts(item)) return drop(n);
            if (item) incoming.delete(item.i);
            kept.push(row);
            return;
          }
          if (!row.dev) {
            const left = shared === undefined ? seenRow(row) : rowAfter(seenRow(row), shared);
            if (left && left.at === row.at) kept.push(row);
            else {
              drop(n);
              if (left) extra.push({ lang, key, ...left } as EventRow);
            }
            return;
          }
          const owner = owners.get(row.dev) ?? { rows: [] };
          owner.rows.push({ n, row });
          owners.set(row.dev, owner);
        });
        for (const item of incoming.values()) {
          const row = visibleParts(item)?.['']?.v as EventRow | undefined;
          if (row) add(row);
        }
        for (const row of extra) add(row);
        for (const owner of new Set([...owners.keys(), ...(seen.get(id)?.keys() ?? []), ...(folds.get(id)?.keys() ?? [])])) {
          const here = owners.get(owner)?.rows ?? [];
          const fold = laterFold(known.get(foldId(owner, lang, key))?.p['']?.v as Fold | undefined, folds.get(id)?.get(owner));
          if (!seen.get(id)?.has(owner) && !folds.get(id)?.has(owner)) {
            kept.push(...here.map((h) => h.row));
            continue;
          }
          const times = [...here.filter((h) => h.row.type === 'exposure').map((h) => h.row.at), ...(seen.get(id)?.get(owner) ?? [])];
          // Summaries here that no fold speaks of stay: they came with an older one.
          const wanted = visibleSeen(times, fold).concat(fold ? [] : here.filter((h) => h.row.type === 'exposures').map((h) => seenRow(h.row)));
          const missing = new Map(wanted.map((r) => [hashOf(r), r]));
          for (const h of here) {
            if (missing.delete(hashOf(seenRow(h.row)))) kept.push(h.row);
            else drop(h.n);
          }
          for (const r of missing.values()) add({ lang, key, ...r, dev: owner } as EventRow);
        }
        if (!edited) return;
        const records = tx.objectStore('knowledge');
        const record = kept.length ? replayEvents(lang, key, [...kept].sort((a, b) => a.at - b.at), KNOWLEDGE_RULES) : undefined;
        if (record) records.put(record);
        else if (!kept.length && rowsReq.result.length) records.delete([lang, key]);
      };
    }
    await done(tx);
  }
  return list.length;
}

/** Events of the log that happen at a moment of the learner's; imports and word lists may give two browsers the same ones. */
const MOMENTS = new Set(['lookup', 'glance']);

/**
 * How far this device's log is a copy of the others': the last moment both have of a word seen or looked
 * up, or undefined when they share none. Two devices never see the same word in the same millisecond, so
 * one shared moment means one was copied from the other.
 */
export async function sharedUntil(seen: ReadonlyMap<string, SeenMap>, items: readonly ItemState[], device: string): Promise<number | undefined> {
  const log = new Set(items.flatMap((i) => (i.c === LOG && visibleParts(i) ? [i.i] : [])));
  const theirs = new Set<string>();
  for (const [owner, map] of seen) if (owner !== device) for (const [lang, words] of Object.entries(map)) for (const [key, ats] of Object.entries(words)) for (const at of ats) theirs.add(`${wordKey(lang, key)}\u0000${at}`);
  for (const item of items) {
    if (item.c !== FOLDS) continue;
    const i = item.i;
    const fold = item.p['']?.v as Fold | undefined;
    const [owner, lang, ...key] = i.split('|');
    if (owner !== device) for (const r of fold?.rows ?? []) theirs.add(`${wordKey(lang!, key.join('|'))}\u0000${r.at}${r.last ?? ''}`);
  }
  let last: number | undefined;
  const db = await main();
  let from: IDBValidKey | undefined;
  for (;;) {
    const store = db.transaction('events').objectStore('events');
    const range = from === undefined ? undefined : IDBKeyRange.lowerBound(from, true);
    const [rows, keys] = await Promise.all([result(store.getAll(range, CHUNK)) as Promise<EventRow[]>, result(store.getAllKeys(range, CHUNK))]);
    for (const row of rows) {
      if (row.dev) continue;
      const both = isSeen(row) ? theirs.has(`${wordKey(row.lang, row.key)}\u0000${row.at}${(row as { last?: number }).last ?? ''}`) : MOMENTS.has(row.type) && log.has(logId(row));
      if (both) last = Math.max(last ?? 0, (row as { last?: number }).last ?? row.at);
    }
    if (rows.length < CHUNK) return last;
    from = keys.at(-1);
  }
}

/** This device's exposures until `shared` told as gone: another device that has the same rows keeps them. */
export async function yieldUntil(shared: number, device: string, now: number): Promise<ItemState[]> {
  const words = new Set<string>();
  const db = await main();
  let from: IDBValidKey | undefined;
  for (;;) {
    const store = db.transaction('events').objectStore('events');
    const range = from === undefined ? undefined : IDBKeyRange.lowerBound(from, true);
    const [rows, keys] = await Promise.all([result(store.getAll(range, CHUNK)) as Promise<EventRow[]>, result(store.getAllKeys(range, CHUNK))]);
    for (const row of rows) if (isSeen(row) && !row.dev && row.at <= shared) words.add(wordKey(row.lang, row.key));
    if (rows.length < CHUNK) break;
    from = keys.at(-1);
  }
  const out: ItemState[] = [];
  for (const [id, rows] of await wordRows(words)) {
    const { lang, key } = wordOf(id);
    const left = rows.filter((r) => isSeen(r) && !r.dev).flatMap((r) => rowAfter(seenRow(r), shared) ?? []);
    const upto = Math.max(shared, ...left.filter((r) => r.type === 'exposures').map((r) => r.last ?? r.at));
    out.push(newItem(FOLDS, foldId(device, lang, key), now, device, { upto, rows: left.filter((r) => r.at <= upto) } satisfies Fold));
  }
  return out;
}

export type { KnowledgeRecord };
