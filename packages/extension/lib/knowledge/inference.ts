/**
 * Sentence-level inference (KNOW-08, a bet; W54), in the background.
 *
 * When the learner looks up one word of a line, the line's other plain words (taken as known but
 * not confirmed) get an `inferred` event: a small, capped sign they were understood. The engine
 * picks them (`inferenceTargets`, `knowledge/infer.rs`): never a new word, an ignored one or the
 * word looked up, at most 8 a lookup and each at most once a day. It never moves a state; it raises
 * the estimate a little.
 *
 * Every inference is kept in a short list (`knowledgeInferences`, newest first, with each word's
 * estimate before and after), shown in Settings → Knowing words, where one or all of them can be
 * taken back (principle 8): a `withdraw` event, which the replay drops.
 */
import { inferenceTargets } from '@mitaii/engine';
import { browser } from 'wxt/browser';
import { knowledgeFor, recordEvents } from '../db.ts';
import { engineReady } from '../languages.ts';
import { loadKnowingSettings } from './settings.ts';

export const INFERENCES_KEY = 'knowledgeInferences';
/** Entries kept in the list. */
export const MAX_INFERENCES = 200;

export interface InferredWord {
  key: string;
  /** The estimate before and after. */
  from: number;
  to: number;
}

export interface Inference {
  id: string;
  lang: string;
  /** The word looked up. */
  lookedUp: string;
  at: number;
  words: InferredWord[];
  /** Taken back. */
  withdrawn?: boolean;
}

let chain: Promise<unknown> = Promise.resolve();
/** List changes one at a time, so two lookups at once both stay in it. */
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work);
  chain = next.catch(() => {});
  return next;
}

export async function loadInferences(): Promise<Inference[]> {
  const list = (await browser.storage.local.get(INFERENCES_KEY))[INFERENCES_KEY];
  return Array.isArray(list) ? (list as Inference[]) : [];
}

async function saveInferences(list: Inference[]): Promise<void> {
  await browser.storage.local.set({ [INFERENCES_KEY]: list.slice(0, MAX_INFERENCES) });
}

/**
 * `lookedUp` was looked up in a line with these item keys: the line's plain words get an
 * `inferred` event. Returns the inference, or null when nothing was inferred (or it is turned off).
 */
export async function inferFromLookup(lang: string, lookedUp: string, line: readonly string[], at = Date.now()): Promise<Inference | null> {
  const keys = [...new Set(line.filter((k) => typeof k === 'string' && k && k !== lookedUp))];
  if (!keys.length || !(await loadKnowingSettings()).sentenceInference) return null;
  const [records] = await Promise.all([knowledgeFor(lang, keys), engineReady()]);
  const targets = inferenceTargets(lookedUp, keys, records, at);
  if (!targets.length) return null;
  const after = await recordEvents(lang, targets, { type: 'inferred', at });
  const words = after.map((r) => ({ key: r.key, from: records.get(r.key)?.pKnown ?? 0, to: r.pKnown ?? 0 }));
  const inference: Inference = { id: `${at.toString(36)}-${Math.random().toString(36).slice(2, 7)}`, lang, lookedUp, at, words };
  await serial(async () => saveInferences([inference, ...(await loadInferences())]));
  return inference;
}

/** The recent inferences, newest first (one language's when given). */
export async function recentInferences(lang?: string, limit = 50): Promise<Inference[]> {
  return (await loadInferences()).filter((i) => lang === undefined || i.lang === lang).slice(0, limit);
}

/** Takes back one inference (by id), or all that are not taken back yet (`id` undefined). Returns how many words. */
export function withdrawInferences(id?: string, lang?: string): Promise<number> {
  return serial(async () => {
    const list = await loadInferences();
    let words = 0;
    const at = Date.now();
    for (const entry of list) {
      if (entry.withdrawn || (id !== undefined && entry.id !== id) || (lang !== undefined && entry.lang !== lang)) continue;
      const keys = entry.words.map((w) => w.key);
      if (keys.length) await recordEvents(entry.lang, keys, { type: 'withdraw', at, of: entry.at });
      entry.withdrawn = true;
      words += keys.length;
    }
    await saveInferences(list);
    return words;
  });
}
