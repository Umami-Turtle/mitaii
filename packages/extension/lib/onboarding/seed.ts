/**
 * Seeding the knowledge model from the vocabulary check (KNOW-24): words more common than the
 * learner's level become "known (assumed)", so a first session is not a wall of underlines.
 *
 * An assumed word is `state: 'known', confirmed: false` with the cause `assumedKnown`, which the
 * engine already treats as an assumption: any glance or lookup drops it to "looked up" (KNOW-12),
 * and KNOW-14's undo takes it back. Each seeded word also gets a log entry
 * `{ type: 'assumeKnown', at, source: 'onboarding:vocab-check' }`, so the history says where the
 * change came from and `explainState` can say "from your vocabulary check".
 *
 * The engine replays these as `KnowledgeEvent::AssumeKnown` (crates/mitaii-core/src/knowledge.rs), which
 * moves a new or seen, unconfirmed, card-less item to known (unconfirmed, cause `AssumedKnown`), so
 * a full `rebuildKnowledge` keeps the seeding and undo takes it back. Records written here match
 * what that event produces.
 *
 * Writing is one IndexedDB transaction for all words: thousands of words take well under a second.
 */
import { emptyRecord, type Explanation, type KnowledgeRecord } from '@mitaii/engine';
import { done, main, recordEvents } from '../db.ts';
import { engineReady } from '../languages.ts';
import type { RankedWord } from './wordlist.ts';

export const SEED_SOURCE = 'onboarding:vocab-check';
export const SEED_EVENT = 'assumeKnown';
/** ONB-11: words taken as known from a level the learner picked (JLPT, HSK, CEFR). */
export const LEVEL_SOURCE = 'onboarding:level-preset';
/** ONB-08: words of a text the learner pasted as one they read comfortably. */
export const PASTE_SOURCE = 'onboarding:pasted-text';

/** Only words the learner has no real evidence about are seeded: never met, or only seen. */
const SEEDABLE = new Set(['new', 'seen']);

export interface SeedResult {
  seeded: number;
  /** Words left as they were: already known, learning, looked up or ignored. */
  kept: number;
  at: number;
}

/** The best (lowest) rank of each item key among words up to `maxRank`. */
function keysUpTo(words: readonly RankedWord[], maxRank: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of words) {
    if (w.rank > maxRank) break;
    if (!out.has(w.key)) out.set(w.key, w.rank);
  }
  return out;
}

/**
 * Takes these item keys as known (assumed), each with its stored estimate, logged with `source` so
 * the history and the word's explanation say where it came from. Words with real evidence are kept.
 */
export async function seedKeys(lang: string, keys: ReadonlyMap<string, number>, source = SEED_SOURCE, at = Date.now()): Promise<SeedResult> {
  if (!keys.size) return { seeded: 0, kept: 0, at };
  const [db] = await Promise.all([main(), engineReady()]);
  const tx = db.transaction(['knowledge', 'events'], 'readwrite');
  const store = tx.objectStore('knowledge');
  const log = tx.objectStore('events');
  let seeded = 0;
  let kept = 0;
  for (const [key, pKnown] of keys) {
    const req = store.get([lang, key]);
    req.onsuccess = () => {
      const stored = req.result as KnowledgeRecord | undefined;
      // A word the learner marked themselves (even as new) keeps their mark.
      if (stored && (!SEEDABLE.has(stored.state) || stored.confirmed || stored.change?.cause === 'mark' || (stored.card ?? 'none') !== 'none')) {
        kept++;
        return;
      }
      const base = stored ?? emptyRecord(lang, key, at);
      const next: KnowledgeRecord = {
        ...base,
        card: base.card ?? 'none',
        state: 'known',
        confirmed: false,
        updated: at,
        pKnown: Math.round(pKnown * 100) / 100,
        change: { cause: 'assumedKnown', at, from: base.state },
      };
      store.put(next);
      log.add({ lang, key, type: SEED_EVENT, at, source });
      seeded++;
    };
  }
  await done(tx);
  return { seeded, kept, at };
}

/**
 * Takes every word up to `seedRank` as known (assumed). `pKnownAt(rank)` gives the stored
 * estimate (the check's corrected share for the word's band); the next event recomputes it.
 */
export async function seedKnowledge(lang: string, words: readonly RankedWord[], seedRank: number, pKnownAt: (rank: number) => number, at = Date.now(), source = SEED_SOURCE): Promise<SeedResult> {
  const keys = new Map([...keysUpTo(words, seedRank)].map(([key, rank]) => [key, pKnownAt(rank)] as const));
  return seedKeys(lang, keys, source, at);
}

/**
 * Undo of one seeding (ONB-08, ONB-11): every word still assumed known from the change at `at`
 * gets KNOW-14's `undo` of that change and goes back to what its own history says. Words the
 * learner has met, looked up or marked since are no longer that change and are left alone.
 */
export async function undoSeeding(lang: string, at: number, now = Date.now()): Promise<number> {
  const db = await main();
  const tx = db.transaction('knowledge');
  const req = tx.objectStore('knowledge').getAll(IDBKeyRange.bound([lang], [lang, []]));
  await done(tx);
  const keys = (req.result as KnowledgeRecord[]).filter((r) => r.state === 'known' && !r.confirmed && r.change?.cause === 'assumedKnown' && r.change.at === at).map((r) => r.key);
  if (keys.length) await recordEvents(lang, keys, { type: 'undo', at: now, of: at });
  return keys.length;
}

/**
 * Takes back earlier seeding of words now above `seedRank` (a re-run of the check found a lower
 * level): words still assumed known from one of `seedTimes` get an `undo` of that change, the
 * same event as KNOW-14's undo, so they go back to what their own history says.
 */
export async function unseedAbove(lang: string, words: readonly RankedWord[], seedRank: number, seedTimes: readonly number[], at = Date.now()): Promise<number> {
  return unseedExcept(lang, keysUpTo(words, seedRank), seedTimes, at);
}

/** The same for a level with its own word list (ONB-12): everything seeded at `seedTimes` but `keep`. */
export async function unseedExcept(lang: string, keep: { has(key: string): boolean }, seedTimes: readonly number[], at = Date.now()): Promise<number> {
  if (!seedTimes.length) return 0;
  const times = new Set(seedTimes);
  const db = await main();
  const tx = db.transaction('knowledge');
  const req = tx.objectStore('knowledge').getAll(IDBKeyRange.bound([lang], [lang, []]));
  await done(tx);
  const byTime = new Map<number, string[]>();
  for (const r of req.result as KnowledgeRecord[]) {
    const change = r.change;
    if (r.state !== 'known' || r.confirmed || change?.cause !== 'assumedKnown' || !times.has(change.at) || keep.has(r.key)) continue;
    byTime.set(change.at, [...(byTime.get(change.at) ?? []), r.key]);
  }
  let count = 0;
  for (const [of, keys] of byTime) {
    await recordEvents(lang, keys, { type: 'undo', at, of });
    count += keys.length;
  }
  return count;
}

export const VOCAB_CHECK_TEXT = 'Taken as known from your vocabulary check. Look it up and it stops counting as known.';
/** The English reasons for the other sources (the catalogue's `seed.why.*`; a test keeps them equal). */
export const SOURCE_TEXT: Record<string, string> = {
  [SEED_SOURCE]: VOCAB_CHECK_TEXT,
  [LEVEL_SOURCE]: 'Taken as known from the level you chose. Look it up and it stops counting as known.',
  [PASTE_SOURCE]: 'Taken as known from a text you pasted. Look it up and it stops counting as known.',
};

/**
 * The explanation of a word seeded here says so (KNOW-14), instead of the engine's text for an
 * assumption from exposures ("Seen 0 times…"). Reads the word's log only for assumed-known words.
 */
export async function withSeedExplanation(lang: string, key: string, record: KnowledgeRecord | undefined, explanation: Explanation): Promise<Explanation> {
  const change = record?.change;
  if (explanation.cause !== 'assumedKnown' || !change) return explanation;
  const db = await main();
  const tx = db.transaction('events');
  const req = tx.objectStore('events').index('item').getAll([lang, key]);
  await done(tx);
  const seed = (req.result as { type?: string; at?: number; source?: string }[]).find((e) => e.type === SEED_EVENT && e.at === change.at);
  if (!seed) return explanation;
  const source = seed.source && SOURCE_TEXT[seed.source] ? seed.source : SEED_SOURCE;
  // `seedSource` lets the word popup say the reason in the interface language (lib/onboarding/reasons.ts).
  return { ...explanation, text: SOURCE_TEXT[source]!, seedSource: source } as Explanation;
}
