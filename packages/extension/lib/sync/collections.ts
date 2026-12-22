/**
 * What is synced (W74): each part of the learner's data as a collection of items the merge rules know.
 * A collection reads its items as they are now and writes the ones that changed elsewhere; it never
 * replaces the rest, so what the learner does meanwhile stays.
 *
 * Not synced: settings (each browser has its own), dictionaries, voices and models, accounts and keys, the
 * library's index and everything else that is worked out again. The knowledge log is in events.ts, pictures,
 * sounds and the texts of books in media.ts.
 */
import { browser } from 'wxt/browser';
import { ACCURACY_KEY } from '../ai/accuracy.ts';
import { cacheAll, cacheDelete, cachePut } from '../ai/cache.ts';
import { SPEND_KEY } from '../ai/spend.ts';
import type { ChatTurn } from '../ai/types.ts';
import type { Writing } from '../ai/writing.ts';
import { allBookmarks, bookmarkKey, changeBookmarks, MAX_BOOKMARKS, type LineBookmark } from '../bookmarks.ts';
import type { Card, ReviewLogEntry, Scene } from '../cards.ts';
import { done, main, result } from '../db.ts';
import { editLookups, listLookups, type LookupRecord } from '../dictionaries/history.ts';
import { HISTORY_KEY, MAX_SESSIONS } from '../knowledge/history.ts';
import { INFERENCES_KEY, MAX_INFERENCES } from '../knowledge/inference.ts';
import { KNOWING_SETTINGS_KEY } from '../knowledge/settings.ts';
import { HIDDEN_KEY } from '../library/catalog.ts';
import { GOALS_KEY } from '../library/goals.ts';
import { PLANS_KEY } from '../library/plans.ts';
import { TIME_LOG_KEY } from '../library/timelog.ts';
import { TONE_STATS_KEY } from '../library/tone-stats.ts';
import { mangaRows, writeMangaRows } from './manga-rows.ts';
import type { Note } from '../portability/notes-db.ts';
import { FEEDS_KEY, type Feed } from '../reader/feeds.ts';
import { done as readerDone, readerDb, result as readerResult } from '../reader/store.ts';
import type { ReaderMark, ReadingState } from '../reader/types.ts';
import { FIXES_KEY, type TitleFixes } from '../subtitle-memory/fixes.ts';
import { canonical, hashOf } from './format.ts';
import { SET_PREFIX } from './merge.ts';

export type Parts = Record<string, unknown>;

/** An item as it is here now. */
export interface Found {
  id: string;
  parts: Parts;
  /** When a part changed, where the data says so. */
  when?: Record<string, number>;
  /** At the first look: the latest a part can be from, better than nothing. */
  since?: Record<string, number>;
}

export interface Collection {
  name: string;
  /** Numbers that add up (minutes, counts): each device's share is kept apart. */
  counter?: true;
  /** Reading it takes long (whole pages of text): looked at about once an hour, and when asked. */
  slow?: true;
  /** History: replacing this browser's data everywhere never takes any of it back. */
  history?: true;
  /** Much of it gone at once is not believed to be the learner's doing. */
  guarded?: true;
  read(ids?: ReadonlySet<string>): Promise<Found[]>;
  /**
   * Writes items (undefined: deletes them). `seen` has each as it was read just before: one that has
   * changed since is left alone, and its id returned, to be merged again.
   */
  write(changes: ReadonlyMap<string, Parts | undefined>, seen?: ReadonlyMap<string, Found>): Promise<string[] | void>;
}

const only = <T extends { id: string }>(rows: T[], ids?: ReadonlySet<string>) => (ids ? rows.filter((r) => ids.has(r.id)) : rows);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

async function local<T>(key: string): Promise<T | undefined> {
  return (await browser.storage.local.get(key))[key] as T | undefined;
}
/** Read, change, write, with nothing awaited in between that takes time. */
async function editLocal<T>(key: string, change: (value: T | undefined) => T): Promise<void> {
  await browser.storage.local.set({ [key]: change(await local<T>(key)) });
}

/** The changes for ids that start with a letter and a colon, without it. */
function under(changes: ReadonlyMap<string, Parts | undefined>, prefix: string): Map<string, Parts | undefined> {
  return new Map([...changes].filter(([id]) => id.startsWith(prefix)).map(([id, parts]) => [id.slice(prefix.length), parts]));
}

/** A list with changed entries put in, new ones added, and deleted ones gone. */
function changed<T>(list: readonly T[], idOf: (item: T) => string, changes: ReadonlyMap<string, Parts | undefined>): T[] {
  const kept = list.filter((item) => !changes.has(idOf(item)));
  return [...kept, ...[...changes.values()].flatMap((parts) => (parts?.[''] !== undefined ? [parts[''] as T] : []))];
}

// ------------------------------------------------------------------ cards

/** What a card's answers decide, what its meaning is, and so on: changed together, so merged together. */
const MEMORY = ['due', 'memory', 'introduced', 'nudged'] as const;
const STATE = ['buriedUntil', 'parkedUntil', 'retired', 'retireIgnored', 'leech'] as const;
const MEANING = ['gloss', 'sense', 'senseConfirmed', 'entry', 'entryId', 'aiPick'] as const;
const NOTES = ['notes', 'mnemonic'] as const;
const LABELS = ['tags', 'inboxed', 'flags', 'dismissed'] as const;

function pick(from: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(names.filter((n) => from[n] !== undefined).map((n) => [n, from[n]]));
}

/** A card as parts that can change apart from each other; each scene is one. */
export function splitCard(card: Card): Found {
  const { scenes, status, ...rest } = card;
  const all = rest as unknown as Record<string, unknown>;
  const grouped = new Set<string>([...MEMORY, ...STATE, ...MEANING, ...NOTES, ...LABELS, 'anki']);
  const parts: Parts = {
    '': Object.fromEntries(Object.entries(all).filter(([k, v]) => !grouped.has(k) && v !== undefined)),
    memory: { ...pick(all, MEMORY), ...(status !== 'suspended' && status !== (card.memory ? 'review' : 'new') && { status }) },
    state: { ...pick(all, STATE), ...(status === 'suspended' && { suspended: true }) },
    meaning: pick(all, MEANING),
    notes: pick(all, NOTES),
    labels: pick(all, LABELS),
    ...(card.anki && { anki: card.anki }),
  };
  const last = Math.max(card.created, ...scenes.map((s) => s.at || 0));
  const since: Record<string, number> = { memory: card.memory?.lastReview ?? card.created };
  for (const scene of scenes) {
    parts[`${SET_PREFIX}${scene.id}`] = scene;
    since[`${SET_PREFIX}${scene.id}`] = scene.at;
  }
  for (const name of ['', 'state', 'meaning', 'notes', 'labels']) since[name] = last;
  return { id: card.id, parts, when: { memory: card.memory?.lastReview ?? card.created }, since };
}

export function joinCard(id: string, parts: Parts): Card | undefined {
  const base = obj(parts['']);
  if (!base.lang || !base.kind || !parts.memory) return undefined;
  const { status, ...memory } = obj(parts.memory);
  const { suspended, ...state } = obj(parts.state);
  const scenes = Object.entries(parts)
    .filter(([name]) => name.startsWith(SET_PREFIX))
    .map(([, scene]) => scene as Scene)
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return {
    ...(base as unknown as Card),
    ...obj(parts.meaning),
    ...obj(parts.notes),
    ...obj(parts.labels),
    ...memory,
    ...state,
    ...(parts.anki !== undefined && { anki: parts.anki as Card['anki'] }),
    id,
    scenes,
    status: suspended ? 'suspended' : ((status as Card['status'] | undefined) ?? (memory.memory ? 'review' : 'new')),
  } as Card;
}

/** Rows of one of the learner's stores, changed in one step; those that are not as they were read stay. */
async function writeRows<T>(store: string, changes: ReadonlyMap<string, Parts | undefined>, keyOf: (id: string) => IDBValidKey, make: (id: string, parts: Parts) => T | undefined, seen: ReadonlyMap<string, Found> | undefined, split: (row: T) => Found): Promise<string[]> {
  const db = await main();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const busy: string[] = [];
  for (const [id, parts] of changes) {
    const req = os.get(keyOf(id)) as IDBRequest<T | undefined>;
    req.onsuccess = () => {
      if (seen && canonical(req.result && split(req.result).parts) !== canonical(seen.get(id)?.parts)) {
        busy.push(id);
        return;
      }
      const row = parts && make(id, parts);
      if (row) os.put(row);
      else if (!parts) os.delete(keyOf(id));
    };
  }
  await done(tx);
  return busy;
}

const cards: Collection = {
  name: 'cards',
  guarded: true,
  async read(ids) {
    const store = (await main()).transaction('cards').objectStore('cards');
    if (!ids) return ((await result(store.getAll())) as Card[]).map(splitCard);
    const found = await Promise.all([...ids].map((id) => result(store.get(id) as IDBRequest<Card | undefined>)));
    return found.flatMap((card) => (card ? [splitCard(card)] : []));
  },
  write: (changes, seen) => writeRows<Card>('cards', changes, (id) => id, joinCard, seen, splitCard),
};

/** An answer's name: the card and the moment. Two devices cannot have given the same one. */
export const reviewId = (entry: Pick<ReviewLogEntry, 'cardId' | 'at'>) => `${entry.cardId}|${entry.at.toString(36)}`;

const reviews: Collection = {
  name: 'reviews',
  history: true,
  guarded: true,
  async read(ids) {
    const rows = (await result((await main()).transaction('reviews').objectStore('reviews').getAll())) as ReviewLogEntry[];
    return only(
      rows.map((entry) => ({ id: reviewId(entry), parts: { '': entry }, when: { '': entry.at } })),
      ids,
    );
  },
  async write(changes) {
    const db = await main();
    const tx = db.transaction('reviews', 'readwrite');
    const store = tx.objectStore('reviews');
    const [rows, keys] = await Promise.all([result(store.getAll()) as Promise<ReviewLogEntry[]>, result(store.getAllKeys())]);
    const here = new Set<string>();
    rows.forEach((entry, n) => {
      const id = reviewId(entry);
      if (!changes.has(id)) return;
      here.add(id);
      const next = changes.get(id)?.[''];
      if (next === undefined) store.delete(keys[n]!);
      else store.put(next, keys[n]!);
    });
    for (const [id, parts] of changes) if (!here.has(id) && parts?.[''] !== undefined) store.add(parts['']);
    await done(tx);
  },
};

const splitNote = (note: Note): Found => ({ id: `${note.lang}|${note.key}`, parts: { '': note }, when: { '': note.updated } });

const notes: Collection = {
  name: 'notes',
  guarded: true,
  async read(ids) {
    const rows = (await result((await main()).transaction('notes').objectStore('notes').getAll())) as Note[];
    return only(rows.map(splitNote), ids);
  },
  write: (changes, seen) => writeRows<Note>('notes', changes, (id) => [id.slice(0, id.indexOf('|')), id.slice(id.indexOf('|') + 1)], (_id, parts) => parts[''] as Note, seen, splitNote),
};

// ------------------------------------------------------------------ kept in storage.local

const savedLines: Collection = {
  name: 'lines',
  guarded: true,
  async read(ids) {
    const lists = Object.values(await allBookmarks()).flat();
    return only(
      lists.map(({ cards: made, ...line }) => ({ id: line.id, parts: { '': line, ...(made && { cards: made }) }, since: { '': line.at, cards: line.at } })),
      ids,
    );
  },
  async write(changes) {
    const now = Object.values(await allBookmarks()).flat();
    const langs = new Set([...now.filter((b) => changes.has(b.id)).map((b) => b.lang), ...[...changes.values()].flatMap((p) => (p ? [(p[''] as LineBookmark).lang] : []))]);
    for (const lang of langs) {
      await changeBookmarks(bookmarkKey(lang), (list) => {
        const add = [...changes.values()].flatMap((p) => {
          const line = p?.[''] as LineBookmark | undefined;
          return line?.lang === lang ? [{ ...line, ...(p!.cards !== undefined && { cards: p!.cards as LineBookmark['cards'] }) }] : [];
        });
        return [...list.filter((b) => !changes.has(b.id)), ...add].sort((a, b) => b.at - a.at).slice(0, MAX_BOOKMARKS);
      });
    }
  },
};

const fixes: Collection = {
  name: 'fixes',
  async read(ids) {
    const all = obj(await local(FIXES_KEY)) as Record<string, TitleFixes>;
    return only(Object.entries(all).map(([id, f]) => ({ id, parts: { '': f }, when: { '': f.updated } })), ids);
  },
  async write(changes) {
    await editLocal<Record<string, unknown>>(FIXES_KEY, (value) => {
      const next = { ...obj(value) };
      for (const [id, parts] of changes) {
        if (parts?.[''] !== undefined) next[id] = parts[''];
        else delete next[id];
      }
      return next;
    });
  },
};

interface TimeLogStored {
  days?: Record<string, Record<string, Record<string, number>>>;
  sources?: Record<string, number>;
  manual?: { id: string; added: number }[];
}
interface WatchedStored {
  sessions?: { id: string; startedAt: number; endedAt: number }[];
  days?: Record<string, Record<string, number>>;
}

const byAdded = (a: unknown, b: unknown) => (Number(obj(a).added ?? obj(a).created) || 0) - (Number(obj(b).added ?? obj(b).created) || 0);

/** What the learner put into the library themselves, and the summaries of what they watched. */
const library: Collection = {
  name: 'library',
  async read(ids) {
    const stored = await browser.storage.local.get([TIME_LOG_KEY, GOALS_KEY, PLANS_KEY, HIDDEN_KEY, HISTORY_KEY]);
    const out: Found[] = [];
    for (const e of arr<{ id: string; added: number }>((stored[TIME_LOG_KEY] as TimeLogStored | undefined)?.manual)) out.push({ id: `m:${e.id}`, parts: { '': e }, since: { '': e.added } });
    for (const g of arr<{ id: string; created: number }>(stored[GOALS_KEY])) out.push({ id: `g:${g.id}`, parts: { '': g }, since: { '': g.created } });
    // The words of a title on the list are on the computer that read them (lib/library/backup.ts).
    for (const { words: _w, version: _v, ...p } of arr<{ id: string; added: number; words?: unknown; version?: unknown }>(stored[PLANS_KEY])) out.push({ id: `p:${p.id}`, parts: { '': p }, since: { '': p.added } });
    for (const h of arr<string>(stored[HIDDEN_KEY])) out.push({ id: `h:${h}`, parts: { '': 1 } });
    for (const s of arr<{ id: string; endedAt: number }>((stored[HISTORY_KEY] as WatchedStored | undefined)?.sessions)) out.push({ id: `w:${s.id}`, parts: { '': s }, when: { '': s.endedAt } });
    return only(out, ids);
  },
  async write(changes) {
    const idOf = (x: { id: string }) => x.id;
    const [manual, goals, plans, hidden, watched] = ['m:', 'g:', 'p:', 'h:', 'w:'].map((p) => under(changes, p)) as [Map<string, Parts | undefined>, Map<string, Parts | undefined>, Map<string, Parts | undefined>, Map<string, Parts | undefined>, Map<string, Parts | undefined>];
    if (manual.size) await editLocal<TimeLogStored>(TIME_LOG_KEY, (v) => ({ days: {}, sources: {}, ...v, manual: changed(arr<{ id: string; added: number }>(v?.manual), idOf, manual).sort(byAdded) }));
    if (goals.size) await editLocal<{ id: string }[]>(GOALS_KEY, (v) => changed(arr<{ id: string }>(v), idOf, goals).sort(byAdded));
    if (plans.size)
      await editLocal<{ id: string }[]>(PLANS_KEY, (v) => {
        const before = new Map(arr<{ id: string; words?: unknown; version?: unknown }>(v).map((p) => [p.id, p]));
        return changed(arr<{ id: string }>(v), idOf, plans)
          .map((p) => (plans.has(p.id) && before.get(p.id)?.words ? { ...p, words: before.get(p.id)!.words, version: before.get(p.id)!.version } : p))
          .sort(byAdded);
      });
    if (hidden.size) await editLocal<string[]>(HIDDEN_KEY, (v) => [...arr<string>(v).filter((h) => !hidden.has(h)), ...[...hidden].filter(([, p]) => p).map(([h]) => h)]);
    if (watched.size) await editLocal<WatchedStored>(HISTORY_KEY, (v) => ({ days: {}, ...v, sessions: changed(arr<{ id: string; startedAt: number; endedAt: number }>(v?.sessions), idOf, watched).sort((a, b) => b.startedAt - a.startedAt).slice(0, MAX_SESSIONS) }));
  },
};

const knowing: Collection = {
  name: 'knowing',
  async read(ids) {
    const stored = await browser.storage.local.get([KNOWING_SETTINGS_KEY, INFERENCES_KEY]);
    const out: Found[] = arr<{ id: string; at: number }>(stored[INFERENCES_KEY]).map((i) => ({ id: `i:${i.id}`, parts: { '': i }, since: { '': i.at } }));
    if (stored[KNOWING_SETTINGS_KEY]) out.push({ id: 'settings', parts: { '': stored[KNOWING_SETTINGS_KEY] } });
    return only(out, ids);
  },
  async write(changes) {
    const inferences = under(changes, 'i:');
    if (inferences.size) await editLocal<{ id: string; at: number }[]>(INFERENCES_KEY, (v) => changed(arr<{ id: string; at: number }>(v), (i) => i.id, inferences).sort((a, b) => b.at - a.at).slice(0, MAX_INFERENCES));
    const settings = changes.get('settings')?.[''];
    if (settings !== undefined) await browser.storage.local.set({ [KNOWING_SETTINGS_KEY]: settings });
  },
};

const ai: Collection = {
  name: 'ai',
  async read(ids) {
    const [threads, writings] = await Promise.all([cacheAll('threads'), cacheAll('writings')]);
    return only<Found>(
      [
        ...threads.map(([key, t]) => ({ id: `t:${key}`, parts: { '': t }, when: { '': Math.max(0, ...arr<ChatTurn>(t?.turns).map((x) => x.at || 0)) } })),
        ...writings.map(([key, w]) => ({ id: `w:${key}`, parts: { '': w }, since: { '': w.at } })),
      ],
      ids,
    );
  },
  async write(changes) {
    for (const [prefix, store] of [['t:', 'threads'], ['w:', 'writings']] as const) {
      const rows = under(changes, prefix);
      const put = [...rows].flatMap(([key, p]) => (p?.[''] !== undefined ? [[key, p['']]] : []));
      if (put.length) await cachePut(store, put as [string, { turns: ChatTurn[] } & Writing][]);
      for (const [key, p] of rows) if (!p) await cacheDelete(store, key);
    }
  },
};

const lookupId = (r: LookupRecord) => `${r.lang}|${r.at.toString(36)}|${hashOf([r.word, r.sentence])}`;

const lookups: Collection = {
  name: 'lookups',
  history: true,
  async read(ids) {
    return only((await listLookups()).map(({ id: _id, ...r }) => ({ id: lookupId(r), parts: { '': r }, when: { '': r.at } })), ids);
  },
  async write(changes) {
    const here = new Map((await listLookups()).map((r) => [lookupId(r), r.id!]));
    const remove = [...changes].flatMap(([id, p]) => (!p && here.has(id) ? [here.get(id)!] : []));
    const add = [...changes].flatMap(([id, p]) => (p?.[''] !== undefined && !here.has(id) ? [p[''] as LookupRecord] : []));
    await editLookups(add, remove);
  },
};

const feeds: Collection = {
  name: 'feeds',
  async read(ids) {
    // The articles are fetched again where they are read.
    return only(arr<Feed>(await local(FEEDS_KEY)).map((f) => ({ id: f.url, parts: { '': { url: f.url, title: f.title, lang: f.lang, added: f.added } }, since: { '': f.added } })), ids);
  },
  async write(changes) {
    await editLocal<Feed[]>(FEEDS_KEY, (value) => {
      const list = arr<Feed>(value);
      const next = list.filter((f) => changes.get(f.url) !== undefined || !changes.has(f.url)).map((f) => ({ ...f, ...(changes.get(f.url)?.[''] as Partial<Feed> | undefined) }));
      for (const [url, p] of changes) if (p?.[''] !== undefined && !list.some((f) => f.url === url)) next.push({ ...(p[''] as Feed), articles: [] });
      return next;
    });
  },
};

// ------------------------------------------------------------------ reading

const PLACE = ['position'] as const;
const PROGRESS = ['read', 'readChars', 'readWords', 'marked', 'markedWords', 'known'] as const;

function splitReading(state: ReadingState): Found {
  const all = state as unknown as Record<string, unknown>;
  const parts: Parts = { progress: pick(all, PROGRESS) };
  if (state.position) parts.place = pick(all, PLACE);
  if (state.look) parts.look = state.look;
  if (state.readingMs) parts.time = state.readingMs;
  const when: Record<string, number> = {};
  for (const mark of state.marks ?? []) {
    parts[`${SET_PREFIX}${mark.id}`] = mark;
    when[`${SET_PREFIX}${mark.id}`] = mark.updated ?? mark.created;
  }
  return { id: state.id, parts, when };
}

/** Where the learner is in each text, what they read and marked (the texts themselves: media.ts). */
const reading: Collection = {
  name: 'reading',
  guarded: true,
  async read(ids) {
    const store = (await readerDb()).transaction('reading').objectStore('reading');
    const rows = (await readerResult(store.getAll())) as ReadingState[];
    // Opening a text for a moment writes an empty state: nothing to tell.
    return only(rows.filter((r) => r.position || r.marks?.length || r.readChars || r.look || r.readingMs).map(splitReading), ids);
  },
  async write(changes) {
    const tx = (await readerDb()).transaction('reading', 'readwrite');
    const store = tx.objectStore('reading');
    for (const [id, parts] of changes) {
      if (!parts) {
        store.delete(id);
        continue;
      }
      const marks = Object.entries(parts)
        .filter(([n]) => n.startsWith(SET_PREFIX))
        .map(([, m]) => m as ReaderMark)
        .sort((a, b) => a.chapter - b.chapter || a.block - b.block || a.start - b.start || a.created - b.created);
      store.put({ read: {}, readChars: 0, marked: {}, markedWords: 0, ...obj(parts.progress), ...obj(parts.place), ...(parts.look !== undefined && { look: parts.look }), ...(parts.time !== undefined && { readingMs: parts.time }), ...(marks.length && { marks }), id });
    }
    await readerDone(tx);
  },
};

const manga: Collection = { name: 'manga', slow: true, guarded: true, read: async (ids) => only(await mangaRows(), ids), write: (changes) => writeMangaRows(changes) };

// ------------------------------------------------------------------ counters

type Cells = Map<string, number>;
const SEP = '\u0000';

interface SpendStored {
  months?: Record<string, Record<string, Record<string, unknown>>>;
}
interface AccuracyStored {
  rows?: Record<string, Record<string, unknown> & { ways?: Record<string, number> }>;
}
const SPEND_FIELDS = ['requests', 'inputTokens', 'outputTokens', 'costUsd', 'unpriced'] as const;

/** Every number that only grows by adding, by name. */
async function cells(): Promise<Cells> {
  const stored = await browser.storage.local.get([TIME_LOG_KEY, HISTORY_KEY, SPEND_KEY, ACCURACY_KEY, TONE_STATS_KEY]);
  const out: Cells = new Map();
  const put = (path: string[], value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) out.set(path.join(SEP), value);
  };
  const log = stored[TIME_LOG_KEY] as TimeLogStored | undefined;
  for (const [lang, days] of Object.entries(log?.days ?? {})) for (const [day, kinds] of Object.entries(days)) for (const [kind, ms] of Object.entries(kinds)) put(['day', lang, day, kind], ms);
  for (const [source, ms] of Object.entries(log?.sources ?? {})) put(['source', source], ms);
  for (const [lang, days] of Object.entries((stored[HISTORY_KEY] as WatchedStored | undefined)?.days ?? {})) for (const [day, ms] of Object.entries(days)) put(['watch', lang, day], ms);
  for (const [month, rows] of Object.entries((stored[SPEND_KEY] as SpendStored | undefined)?.months ?? {})) for (const [row, r] of Object.entries(rows)) for (const f of SPEND_FIELDS) put(['spend', month, row.replace(SEP, '\n'), f], r[f]);
  for (const [row, r] of Object.entries((stored[ACCURACY_KEY] as AccuracyStored | undefined)?.rows ?? {})) {
    for (const f of ['cards', 'changed']) put(['pick', row.replaceAll(SEP, '\n'), f], r[f]);
    for (const [way, n] of Object.entries(r.ways ?? {})) put(['pick', row.replaceAll(SEP, '\n'), `ways.${way}`], n);
  }
  for (const [lang, patterns] of Object.entries(obj(stored[TONE_STATS_KEY]))) for (const [pattern, [right, wrong]] of Object.entries(patterns as Record<string, [number, number]>)) {
    put(['tone', lang, pattern, 'right'], right);
    put(['tone', lang, pattern, 'wrong'], wrong);
  }
  return out;
}

const counts: Collection = {
  name: 'counts',
  counter: true,
  async read(ids) {
    return only([...(await cells())].map(([id, n]) => ({ id, parts: { '': n } })), ids);
  },
  async write(changes) {
    const of = (kind: string) => [...changes].filter(([id]) => id.startsWith(`${kind}${SEP}`)).map(([id, p]) => ({ path: id.split(SEP).slice(1), n: Number(p?.['']) || 0 }));
    const [day, source, watch, spend, picks, tone] = ['day', 'source', 'watch', 'spend', 'pick', 'tone'].map(of) as [ReturnType<typeof of>, ReturnType<typeof of>, ReturnType<typeof of>, ReturnType<typeof of>, ReturnType<typeof of>, ReturnType<typeof of>];
    if (day.length || source.length)
      await editLocal<TimeLogStored>(TIME_LOG_KEY, (v) => {
        const log = { ...v, days: { ...v?.days }, sources: { ...v?.sources }, manual: v?.manual ?? [] };
        for (const { path: [lang, d, kind], n } of day) log.days[lang!] = { ...log.days[lang!], [d!]: { ...log.days[lang!]?.[d!], [kind!]: n } };
        for (const { path: [s], n } of source) log.sources[s!] = n;
        return log;
      });
    if (watch.length)
      await editLocal<WatchedStored>(HISTORY_KEY, (v) => {
        const h = { sessions: [], ...v, days: { ...v?.days } };
        for (const { path: [lang, d], n } of watch) h.days[lang!] = { ...h.days[lang!], [d!]: n };
        return h;
      });
    if (spend.length)
      await editLocal<SpendStored>(SPEND_KEY, (v) => {
        const months = { ...v?.months };
        for (const { path: [month, name, field], n } of spend) {
          const row = name!.replace('\n', SEP);
          const [provider, model] = name!.split('\n');
          months[month!] = { ...months[month!], [row]: { provider, model, requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, unpriced: 0, ...months[month!]?.[row], [field!]: n } };
        }
        return { ...v, months };
      });
    if (picks.length)
      await editLocal<AccuracyStored>(ACCURACY_KEY, (v) => {
        const rows = { ...v?.rows };
        for (const { path: [name, field], n } of picks) {
          const key = name!.replaceAll('\n', SEP);
          const [lang, provider, model] = name!.split('\n');
          const row = { lang, provider, model, cards: 0, changed: 0, since: Date.now(), ...rows[key], ways: { key: 0, picker: 0, edit: 0, ...rows[key]?.ways } as Record<string, number> };
          if (field!.startsWith('ways.')) row.ways[field!.slice(5)] = n;
          else (row as Record<string, unknown>)[field!] = n;
          rows[key] = row;
        }
        return { ...v, rows };
      });
    if (tone.length)
      await editLocal<Record<string, Record<string, [number, number]>>>(TONE_STATS_KEY, (v) => {
        const stats = { ...v };
        for (const { path: [lang, pattern, which], n } of tone) {
          const [right, wrong] = stats[lang!]?.[pattern!] ?? [0, 0];
          stats[lang!] = { ...stats[lang!], [pattern!]: which === 'right' ? [n, wrong] : [right, n] };
        }
        return stats;
      });
  },
};

/** In the order they are written on another device: cards before what hangs on them. */
export const COLLECTIONS: readonly Collection[] = [cards, reviews, notes, savedLines, fixes, library, knowing, ai, lookups, feeds, reading, counts, manga];
export const collection = (name: string): Collection | undefined => COLLECTIONS.find((c) => c.name === name);
