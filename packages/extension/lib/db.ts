/**
 * The learner's data for the background service, on IndexedDB.
 *
 * SQLite would need synchronous file handles, which extension service workers do not
 * have, so the extension uses IndexedDB and the desktop app will use SQLite behind the
 * same operations. Dictionaries are not stored here: the engine reads each language's
 * pack file directly (see languages.ts).
 */
import { applyEvent, emptyRecord, eventNeedsHistory, replayEvents, type KnowledgeEvent, type KnowledgeRecord } from '@mitaii/engine';
import { KNOWLEDGE_RULES } from './knowledge/rules.ts';
import { engineReady } from './languages.ts';
import { profileDb } from './profiles/names.ts'; // W74 (DATA-12)

function open(name: string, version: number, upgrade: (db: IDBDatabase, oldVersion: number) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    req.onupgradeneeded = (event) => upgrade(req.result, event.oldVersion);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });

export const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

// ---------------------------------------------------------------- learner data

let mainDb: Promise<IDBDatabase> | undefined;

/**
 * Dictionaries used to be copied into one database per language. Packs are now read
 * directly, so those copies (tens of megabytes each) are removed.
 */
export function dropLegacyDictionaries(langs: string[]): void {
  for (const lang of langs) indexedDB.deleteDatabase(`mitaii-dict-${lang}`);
}

/** The learner's database's name and current version. Upgrade tests (test/db-upgrade.test.ts) cover every earlier version. */
export const MAIN_DB = 'mitaii';
export const MAIN_VERSION = 3;

/**
 * Forget the open connection, closing it. A later `main()` opens the database again.
 * Used when another page upgrades the database, and by tests.
 */
export function closeMain(): void {
  const closing = mainDb;
  mainDb = undefined;
  void closing?.then((db) => db.close()).catch(() => {});
}

/** The learner's database. Each version only adds to the one before, so data is never rewritten on upgrade. */
export function main(): Promise<IDBDatabase> {
  mainDb ??= openMain();
  return mainDb;
}

function openMain(): Promise<IDBDatabase> {
  const opening = profileDb(MAIN_DB).then((name) => open(name, MAIN_VERSION, (d, oldVersion) => {
    if (oldVersion < 1) {
      d.createObjectStore('knowledge', { keyPath: ['lang', 'key'] });
      // Append-only history; knowledge records can be rebuilt from it.
      d.createObjectStore('events', { autoIncrement: true }).createIndex('item', ['lang', 'key']);
    }
    if (oldVersion < 2) {
      // Flashcards (see cards-db.ts). `queue` finds what is due without reading every card.
      d.createObjectStore('cards', { keyPath: 'id' }).createIndex('queue', ['lang', 'status', 'due']);
      // Video frames, kept apart so listing cards does not load images.
      d.createObjectStore('media', { keyPath: 'id' }).createIndex('card', 'cardId');
      const reviews = d.createObjectStore('reviews', { autoIncrement: true });
      reviews.createIndex('card', 'cardId');
      reviews.createIndex('at', ['lang', 'at']);
    }
    if (oldVersion < 3) {
      // The learner's own notes and tags on a word (see portability/notes-db.ts).
      const notes = d.createObjectStore('notes', { keyPath: ['lang', 'key'] });
      notes.createIndex('tags', 'tags', { multiEntry: true });
      notes.createIndex('updated', 'updated');
    }
  }));
  // A newer version opened elsewhere (an updated extension page) waits for this connection to close.
  void opening.then((db) => {
    db.onversionchange = () => {
      db.close();
      if (mainDb === opening) mainDb = undefined;
    };
  }).catch(() => {
    if (mainDb === opening) mainDb = undefined;
  });
  return opening;
}

export async function knowledgeFor(lang: string, keys: string[]): Promise<Map<string, KnowledgeRecord>> {
  const out = new Map<string, KnowledgeRecord>();
  if (!keys.length) return out;
  const db = await main();
  const tx = db.transaction('knowledge');
  const store = tx.objectStore('knowledge');
  for (const key of keys) {
    const req = store.get([lang, key]);
    req.onsuccess = () => {
      if (req.result) out.set(key, req.result as KnowledgeRecord);
    };
  }
  await done(tx);
  return out;
}

/**
 * Apply one event to each item, record it in the history, and return the new records.
 *
 * Most events update the stored record directly. An `undo` or `cardRemoved` cancels earlier
 * events, so for those the item's record is rebuilt from its whole history (KNOW-02, KNOW-25),
 * and so is a lookup that may take the place of a glance just before it (KNOW-14: a hover then a
 * click is one look); so is a record stored before the evidence model (it lacks `card`), the first
 * time it changes.
 */
export async function recordEvents(lang: string, keys: string[], event: KnowledgeEvent): Promise<KnowledgeRecord[]> {
  // The knowledge rules live in the engine, and a transaction cannot wait for it to load.
  const [db] = await Promise.all([main(), engineReady()]);
  const tx = db.transaction(['knowledge', 'events'], 'readwrite');
  const store = tx.objectStore('knowledge');
  const log = tx.objectStore('events');
  const out: KnowledgeRecord[] = [];
  const save = (key: string, next: KnowledgeRecord) => {
    store.put(next);
    log.add({ lang, key, ...event });
    out.push(next);
  };
  for (const key of new Set(keys)) {
    const req = store.get([lang, key]);
    req.onsuccess = () => {
      const stored = req.result as KnowledgeRecord | undefined;
      // A lookup moments after a glance takes the glance's place (one look per visit), which only
      // the log can show.
      if (!eventNeedsHistory(stored, event, KNOWLEDGE_RULES) && (!stored || stored.card !== undefined)) {
        save(key, applyEvent(stored ?? emptyRecord(lang, key, event.at), event, KNOWLEDGE_RULES));
        return;
      }
      const history = log.index('item').getAll([lang, key]);
      history.onsuccess = () => {
        const events = history.result as KnowledgeEvent[];
        // A record with no history (it cannot happen through this function) is kept as it is.
        const replayed = events.length ? replayEvents(lang, key, [...events, event], KNOWLEDGE_RULES) : undefined;
        save(key, replayed ?? (eventNeedsHistory(stored, event, KNOWLEDGE_RULES) ? (stored ?? emptyRecord(lang, key, event.at)) : applyEvent(stored!, event, KNOWLEDGE_RULES)));
      };
    };
  }
  await done(tx);
  return out;
}

/**
 * @deprecated Taking back a mined card is now the `cardRemoved` event (KNOW-25): call
 * `recordEvents(lang, [key], { type: 'cardRemoved', at })`. Kept for callers of the old
 * signature; `previous` is no longer needed, as the record is rebuilt from the history.
 */
export async function restoreKnowledge(lang: string, key: string, _previous: KnowledgeRecord | null, at: number): Promise<void> {
  await recordEvents(lang, [key], { type: 'cardRemoved', at });
}
