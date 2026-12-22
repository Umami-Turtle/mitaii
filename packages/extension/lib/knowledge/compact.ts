/**
 * Compacting the knowledge event log (KNOW-26, W54).
 *
 * Every word of every watched line is an `exposure` event (a few thousand an episode), and the
 * rules only need, per word, how many exposures fell in each viewing session and when something
 * changed. So exposures older than `COMPACT_AFTER_DAYS` are folded, per word, into `exposures`
 * summaries (`{type: 'exposures', at, last, count, sessions}`) that replay to exactly the same
 * record: the engine decides what may be folded (`compactEvents`, `knowledge/compact.rs`, where the
 * equivalence is tested on a generated year of watching). An exposure that changed the word's state
 * is never folded, so its time stays exact and an undo naming it still finds it; lookups, glances,
 * marks, cards, undos, listening and inference events stay as they are, and the review log is not
 * touched at all.
 *
 * It runs in the background on a schedule (`startKnowledgeCompaction`, at most once a week), item
 * by item in short transactions, so recording a new event never waits long. The last result is kept
 * (`knowledgeCompaction` in local storage) for Settings → Knowing words, which can also run it now.
 */
import { compactEvents, replayEvents, type KnowledgeEvent } from '@mitaii/engine';
import { browser } from 'wxt/browser';
import { done, main } from '../db.ts';
import { engineReady } from '../languages.ts';
import { KNOWLEDGE_RULES } from './rules.ts';

/** Exposures older than this are folded (**Assumed**: a month keeps recent history as it was recorded). */
export const COMPACT_AFTER_DAYS = 30;
/** The schedule runs it when the last run is this old. */
export const COMPACT_EVERY_DAYS = 7;
/** Items per transaction. */
const ITEMS_PER_BATCH = 400;
const DAY_MS = 86_400_000;

export const COMPACTION_KEY = 'knowledgeCompaction';
export const COMPACTION_ALARM = 'mitaii-knowledge-compact';

export interface CompactionResult {
  /** When it ran, and the cut-off it used. */
  at: number;
  before: number;
  /** Items looked at. */
  items: number;
  /** Rows in the log before and after. */
  eventsBefore: number;
  eventsAfter: number;
  /** Exposures folded, and the summaries that replaced them. */
  folded: number;
  summaries: number;
  /** The log's size as stored JSON, before and after (an estimate of the database's size). */
  bytesBefore: number;
  bytesAfter: number;
  ms: number;
}

type Row = KnowledgeEvent & { lang: string; key: string; /** W74: the synced browser that saw it (lib/sync/events.ts). */ dev?: string };

const size = (row: unknown) => JSON.stringify(row).length;

/**
 * Folds old exposures in the whole log (or one language's). `before`: only exposures older than
 * this are folded (default: `COMPACT_AFTER_DAYS` ago).
 */
export async function compactLog(options: { lang?: string; before?: number; now?: number } = {}): Promise<CompactionResult> {
  const started = Date.now();
  const now = options.now ?? started;
  const before = options.before ?? now - COMPACT_AFTER_DAYS * DAY_MS;
  const [db] = await Promise.all([main(), engineReady()]);
  const out: CompactionResult = { at: now, before, items: 0, eventsBefore: 0, eventsAfter: 0, folded: 0, summaries: 0, bytesBefore: 0, bytesAfter: 0, ms: 0 };
  // Item by item, a batch of items per transaction; each batch starts after the last item done.
  let after: [string, string] | undefined;
  for (;;) {
    const next = await compactBatch(db, options.lang, after, before, out);
    if (!next) break;
    after = next;
  }
  out.ms = Date.now() - started;
  return out;
}

/**
 * What may be folded of a word's rows. W74 (DATA-11): exposures that came from another synced browser are its
 * to fold, so only this one's own are; and as the engine then decides without knowing the others, the result is
 * replayed against the original and left alone when it differs.
 */
function foldRows(rows: readonly Row[], before: number): { drop: number[]; add: KnowledgeEvent[] } {
  const { lang, key } = rows[0]!;
  if (!rows.some((r) => r.dev)) return compactEvents(lang, key, rows as Row[], before, KNOWLEDGE_RULES);
  const own = rows.flatMap((r, i) => (r.dev ? [] : [i]));
  if (!own.length) return { drop: [], add: [] };
  const c = compactEvents(lang, key, own.map((i) => rows[i]!), before, KNOWLEDGE_RULES);
  const drop = c.drop.map((i) => own[i]!);
  if (!drop.length) return { drop: [], add: [] };
  const gone = new Set(drop);
  const replay = (list: KnowledgeEvent[]) => JSON.stringify(replayEvents(lang, key, [...list].sort((a, b) => a.at - b.at), KNOWLEDGE_RULES));
  return replay(rows as Row[]) === replay([...rows.filter((_, i) => !gone.has(i)), ...c.add]) ? { drop, add: c.add } : { drop: [], add: [] };
}

/** One batch; returns the last item done, or undefined at the end of the log. */
async function compactBatch(db: IDBDatabase, lang: string | undefined, after: [string, string] | undefined, before: number, out: CompactionResult): Promise<[string, string] | undefined> {
  const tx = db.transaction('events', 'readwrite');
  const log = tx.objectStore('events');
  const upper: [string, unknown[]] | undefined = lang === undefined ? undefined : [lang, []];
  const range =
    after && upper ? IDBKeyRange.bound(after, upper, true) : after ? IDBKeyRange.lowerBound(after, true) : lang !== undefined ? IDBKeyRange.bound([lang], upper) : undefined;
  let items = 0;
  let last: [string, string] | undefined;
  let reachedEnd = false;
  // Summaries are added once the walk is over, so the walk never meets them.
  const adds: Row[] = [];
  let group: { rows: Row[]; ids: IDBValidKey[] } = { rows: [], ids: [] };

  const flush = () => {
    const first = group.rows[0];
    if (!first) return;
    items++;
    out.items++;
    out.eventsBefore += group.rows.length;
    let bytes = 0;
    for (const r of group.rows) bytes += size(r);
    out.bytesBefore += bytes;
    let c: { drop: number[]; add: KnowledgeEvent[] } = { drop: [], add: [] };
    try {
      c = foldRows(group.rows, before);
    } catch (error) {
      // An item the engine cannot read is left as it is.
      console.warn('[mitaii] compaction skipped an item', first.lang, first.key, error);
    }
    for (const i of c.drop) {
      const id = group.ids[i];
      if (id === undefined) continue;
      log.delete(id);
      bytes -= size(group.rows[i]);
    }
    for (const event of c.add) {
      const row = { lang: first.lang, key: first.key, ...event } as Row;
      adds.push(row);
      bytes += size(row);
    }
    out.bytesAfter += bytes;
    out.folded += c.drop.length;
    out.summaries += c.add.length;
    out.eventsAfter += group.rows.length - c.drop.length + c.add.length;
    last = [first.lang, first.key];
    group = { rows: [], ids: [] };
  };

  const cursor = log.index('item').openCursor(range);
  cursor.onsuccess = () => {
    const c = cursor.result;
    const row = c?.value as Row | undefined;
    const first = group.rows[0];
    if (!c || !row || (first && (first.lang !== row.lang || first.key !== row.key))) {
      flush();
      if (!c || items >= ITEMS_PER_BATCH) {
        reachedEnd = !c;
        for (const add of adds) log.add(add);
        return;
      }
    }
    group.rows.push(row!);
    group.ids.push(c.primaryKey);
    c.continue();
  };
  await done(tx);
  return reachedEnd ? undefined : last;
}

let running: Promise<CompactionResult> | undefined;

/** Compacts now (never two at once) and keeps the result for the settings page. */
export function runCompaction(options: { lang?: string; before?: number } = {}): Promise<CompactionResult> {
  running ??= compactLog(options)
    .then(async (result) => {
      await browser.storage.local.set({ [COMPACTION_KEY]: result });
      return result;
    })
    .finally(() => (running = undefined));
  return running;
}

export async function lastCompaction(): Promise<CompactionResult | null> {
  return ((await browser.storage.local.get(COMPACTION_KEY))[COMPACTION_KEY] as CompactionResult | undefined) ?? null;
}

/** Compacts when the last run is `COMPACT_EVERY_DAYS` old (or there was none). */
export async function compactIfDue(now = Date.now()): Promise<CompactionResult | undefined> {
  const last = await lastCompaction();
  if (last && now - last.at < COMPACT_EVERY_DAYS * DAY_MS) return undefined;
  return runCompaction();
}

/** Call once from the background's top level: checks every few hours (an alarm survives the service worker stopping). */
export function startKnowledgeCompaction(): void {
  const check = () =>
    void compactIfDue()
      .then((r) => r && r.folded && console.info('[mitaii] knowledge log compacted', r))
      .catch((error) => console.warn('[mitaii] compacting the knowledge log failed; it is tried again later', error));
  const alarms = (browser as { alarms?: typeof browser.alarms }).alarms;
  if (!alarms) {
    setTimeout(check, 10 * 60_000);
    return;
  }
  alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === COMPACTION_ALARM) check();
  });
  void alarms.get(COMPACTION_ALARM).then((existing) => {
    if (!existing) void alarms.create(COMPACTION_ALARM, { delayInMinutes: 10, periodInMinutes: 6 * 60 });
  });
}
