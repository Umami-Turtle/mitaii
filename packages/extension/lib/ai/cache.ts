/**
 * AI answers kept on this device (AI-04), in an IndexedDB database of their own (`mitaii-ai`),
 * so identical requests never cost twice and clearing it never touches the learner's words.
 *
 * - `choices`: the sense chosen for a word in a sentence, per (word, sentence).
 * - `glosses`: a dictionary gloss translated into the learner's language, per (word, sense).
 * - `explanations`: "explain this line", per line text.
 * - W58: `threads`: follow-up questions and answers (AI-06), per line text and what they are about; the
 *   learner's own conversations, so "forget saved answers" leaves them and backups carry them.
 * - W58: `translations`: lines translated by the AI service (AI-07), per title and line text.
 * - W58: `literals`: literal translations and whether the official one departs (AI-08), per line text
 *   and official translation.
 *
 * - W72: `texts`: recaps (AI-13) and easier versions of passages (AI-12).
 * - W72: `writings`: the learner's journal (OUT-02) and retellings (OUT-03) with their corrections; the
 *   learner's own, so never cleared with the answers, and carried by backups like the conversations.
 *
 * Each store holds at most `LIMITS[store]` records; past that the least recently used tenth goes.
 */
import type { ChatTurn, Explanation, ProviderId } from './types.ts';
import type { LevelledText, Writing } from './writing.ts'; // W72
import { profileDb } from '../profiles/names.ts'; // W74 (DATA-12)

const DB_NAME = 'mitaii-ai';
// W58: version 2 adds threads, translations and literals.
// W72: version 3 adds texts and writings.
const DB_VERSION = 3;

export type CacheStore = 'choices' | 'glosses' | 'explanations' | 'threads' | 'translations' | 'literals' | 'texts' | 'writings';
const STORES: CacheStore[] = ['choices', 'glosses', 'explanations', 'threads', 'translations', 'literals', 'texts', 'writings'];
/** W58: the answers "forget saved answers" clears; the learner's conversations stay. */
const ANSWER_STORES: CacheStore[] = ['choices', 'glosses', 'explanations', 'translations', 'literals', 'texts'];

/** Most records per store; roughly 20 MB, 5 MB and 5 MB at typical sizes (W58: 5, 15 and 10 MB more). */
export const LIMITS: Record<CacheStore, number> = { choices: 100_000, glosses: 50_000, explanations: 5_000, threads: 5_000, translations: 100_000, literals: 50_000, texts: 5_000, writings: 20_000 };

export interface CachedChoice {
  entryId: number;
  sense: number;
  gloss: string;
  /** W58 (AI-10): who chose it, for counting corrections per service and model. */
  provider?: ProviderId;
  model?: string;
}

export interface CacheValues {
  choices: CachedChoice;
  glosses: { gloss: string };
  explanations: Explanation;
  threads: { turns: ChatTurn[] };
  translations: { text: string };
  literals: { literal: string; departs: boolean; note?: string };
  texts: LevelledText;
  writings: Writing;
}

interface CacheRecord<T> {
  key: string;
  value: T;
  usedAt: number;
}

let opening: Promise<IDBDatabase> | undefined;

function openDb(): Promise<IDBDatabase> {
  opening ??= profileDb(DB_NAME).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'key' }).createIndex('usedAt', 'usedAt');
      }
    };
    req.onsuccess = () => {
      // Another context deleting or upgrading the database: let go so it can.
      req.result.onversionchange = () => {
        req.result.close();
        opening = undefined;
      };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }));
  opening.catch(() => (opening = undefined));
  return opening;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** Records for these keys; reading one marks it as recently used. */
export async function cacheGet<S extends CacheStore>(store: S, keys: string[]): Promise<Map<string, CacheValues[S]>> {
  const found = new Map<string, CacheValues[S]>();
  if (!keys.length) return found;
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const now = Date.now();
  await Promise.all(
    [...new Set(keys)].map(async (key) => {
      const record = (await result(os.get(key))) as CacheRecord<CacheValues[S]> | undefined;
      if (!record) return;
      found.set(key, record.value);
      os.put({ ...record, usedAt: now });
    }),
  );
  await done(tx);
  return found;
}

export async function cachePut<S extends CacheStore>(store: S, entries: [string, CacheValues[S]][]): Promise<void> {
  if (!entries.length) return;
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const now = Date.now();
  for (const [key, value] of entries) os.put({ key, value, usedAt: now } satisfies CacheRecord<CacheValues[S]>);
  await done(tx);
  await prune(store);
}

/** Drop the least recently used records once a store is over its limit. */
export async function prune(store: CacheStore, limit = LIMITS[store]): Promise<number> {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const count = await result(os.count());
  if (count <= limit) {
    await done(tx);
    return 0;
  }
  let excess = count - Math.floor(limit * 0.9);
  const removed = excess;
  await new Promise<void>((resolve, reject) => {
    const cursor = os.index('usedAt').openCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c || excess <= 0) return resolve();
      c.delete();
      excess--;
      c.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  await done(tx);
  return removed;
}

export async function cacheCounts(): Promise<Record<CacheStore, number>> {
  const db = await openDb();
  const tx = db.transaction(STORES, 'readonly');
  const counts = await Promise.all(STORES.map((s) => result(tx.objectStore(s).count())));
  await done(tx);
  return Object.fromEntries(STORES.map((s, i) => [s, counts[i]!])) as Record<CacheStore, number>;
}

/** Forget the saved answers (not the learner's conversations, W58). */
export async function cacheClear(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(ANSWER_STORES, 'readwrite');
  for (const s of ANSWER_STORES) tx.objectStore(s).clear();
  await done(tx);
}

/** W72: forget one record (a piece of writing the learner removed). */
export async function cacheDelete(store: CacheStore, key: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await done(tx);
}

/** W58: every record of a store, for backups (the conversations). */
export async function cacheAll<S extends CacheStore>(store: S): Promise<[string, CacheValues[S]][]> {
  const db = await openDb();
  const tx = db.transaction(store, 'readonly');
  const rows = (await result(tx.objectStore(store).getAll())) as CacheRecord<CacheValues[S]>[];
  await done(tx);
  return rows.map((r) => [r.key, r.value]);
}

// ----- keys -----

const key = (...parts: (string | number)[]) => JSON.stringify(parts);

/** Per (word, sentence): the same word in the same line text, whatever video it is in. */
export const choiceKey = (lang: string, learnerLang: string, sentence: string, token: number, word: string) => key(lang, learnerLang, sentence.trim(), token, word);

/** Per (word, sense): the original gloss is part of the key, so a changed dictionary asks again. */
export const glossKey = (lang: string, learnerLang: string, entryId: number, sense: number, gloss: string) => key(lang, learnerLang, entryId, sense, gloss.trim());

/** Per line text. */
export const explanationKey = (lang: string, learnerLang: string, line: string) => key(lang, learnerLang, line.trim());

/** W58 (AI-06): per line text and what the conversation is about ("line", a phrase, or a word). */
export const threadKey = (lang: string, learnerLang: string, line: string, about: string) => key('thread', lang, learnerLang, line.trim(), about);

/** W58 (AI-07): per title and line text. */
export const translationKey = (lang: string, learnerLang: string, title: string, line: string) => key('mt', lang, learnerLang, title.trim(), line.trim());

/** W58 (AI-08): per line text and the official translation shown with it. */
export const literalKey = (lang: string, learnerLang: string, line: string, official: string) => key('literal', lang, learnerLang, line.trim(), official.trim());

/** W72 (AI-13): per episode, how much of it was watched and the level it is written for. */
export const recapKey = (lang: string, learnerLang: string, level: string, episode: string, lines: number) => key('recap', lang, learnerLang, level, episode, lines);

/** W72 (AI-12): per passage and level. */
export const easierKey = (lang: string, learnerLang: string, level: string, text: string) => key('easier', lang, learnerLang, level, text.trim());

/** W72 (AI-11): the conversation about one episode; kept in `threads` with the learner's other conversations. */
export const tutorKey = (lang: string, episode: string) => key('tutor', lang, episode);

/** W72 (OUT-02, OUT-03): one journal entry a day, one retelling an episode. */
export const writingKey = (kind: Writing['kind'], lang: string, of: string) => key(kind, lang, of);
