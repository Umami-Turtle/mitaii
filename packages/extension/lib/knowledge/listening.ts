/**
 * Knowing a word by ear (KNOW-19, KNOW-27, LISTEN-02; W54), in the background.
 *
 * Reading evidence (lines read, lookups, marks, cards) and listening evidence are counted apart on
 * each record. Listening evidence is:
 * - `heard`: a line heard before its text appeared (listen-first, SUB-08), or a sentence read aloud;
 * - `listenMiss`: "Didn't catch that" (SUB-16, the H key), already recorded by the overlay;
 * - `earReview`: a review asked by ear (SRS-05 audio-first, SRS-06 audio cloze, SRS-33 dictation), passed or "again".
 *
 * The state shown stays one colour; the word panel shows both kinds ("You read it well; by ear, not
 * yet."). The ear figure is a bet (`ear_estimate` in `knowledge/listening.rs`): it starts from the
 * reading estimate a fixed step lower, since a word is usually read before it is caught in fast
 * speech, and moves with the listening evidence (a miss a little, a review by ear a lot).
 */
import { earChannels, missedByEar, titleScores, type EarChannels, type KnowledgeRecord, type MissedWord, type TitleScores } from '@mitaii/engine';
import type { Card } from '../cards.ts';
import { done, knowledgeFor, main, recordEvents } from '../db.ts';
import { analyzeLines, engineReady } from '../languages.ts';
import { chooseQuestion, type KindOptions } from '../review/kinds.ts';

/** Questions asked by ear. */
const BY_EAR = new Set(['listen', 'audioCloze', 'dictation']);

/** The words of a line heard before its text was shown (or read aloud): a listening exposure each. */
export async function recordHeard(lang: string, keys: readonly string[], at = Date.now()): Promise<number> {
  const unique = [...new Set(keys.filter((k) => typeof k === 'string' && k))];
  if (!unique.length) return 0;
  return (await recordEvents(lang, unique, { type: 'heard', at })).length;
}

/**
 * Whether the card's question, before this answer, was asked by ear. Called with the card as it was
 * and the options the review page used, so the same question is chosen.
 */
export function askedByEar(card: Card, options: KindOptions): boolean {
  if (!card.itemKey || !card.scenes?.length) return false;
  try {
    return BY_EAR.has(chooseQuestion(card, options).kind);
  } catch {
    return false;
  }
}

/** A review asked by ear was answered (KNOW-19). */
export async function recordEarReview(card: Card, passed: boolean, at = Date.now()): Promise<void> {
  if (card.itemKey) await recordEvents(card.lang, [card.itemKey], { type: 'earReview', at, passed });
}

/** How well a word is read and caught by ear, for the word panel. */
export async function channelsOf(lang: string, key: string): Promise<EarChannels | null> {
  const [records] = await Promise.all([knowledgeFor(lang, [key]), engineReady()]);
  const record = records.get(key);
  return record ? earChannels(record) : null;
}

/** By-ear estimates already worked out, by the five figures they rest on: a library has thousands of words and few different figures. */
const estimates = new Map<string, number>();

/** The by-ear estimate of a record, 0–1 (LISTEN-02). The engine must be ready (`engineReady`). */
export function earEstimate(r: KnowledgeRecord): number {
  const key = `${r.pKnown}|${r.heard}|${r.listenMisses}|${r.earPasses}|${r.earFails}`;
  let ear = estimates.get(key);
  if (ear === undefined) {
    ear = earChannels(r).ear;
    if (estimates.size > 5000) estimates.clear();
    estimates.set(key, ear);
  }
  return ear;
}

/** Every record of a language with some listening miss, read in one pass. */
async function recordsWithMisses(lang: string): Promise<KnowledgeRecord[]> {
  const db = await main();
  const tx = db.transaction('knowledge');
  const out: KnowledgeRecord[] = [];
  const cursor = tx.objectStore('knowledge').openCursor(IDBKeyRange.bound([lang], [lang, []]));
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (!c) return;
    const r = c.value as KnowledgeRecord;
    if ((r.listenMisses ?? 0) + (r.earFails ?? 0) > 0) out.push(r);
    c.continue();
  };
  await done(tx);
  return out;
}

/** Words often missed by ear, most missed first (KNOW-27), for the progress page. */
export async function missedWords(lang: string, limit = 50): Promise<MissedWord[]> {
  const [records] = await Promise.all([recordsWithMisses(lang), engineReady()]);
  return missedByEar(records, limit);
}

/** Reading and listening scores of a title's lines (LISTEN-02): "you know 94 %, you catch 78 % by ear". */
export async function titleScoresOf(lang: string, lines: string[]): Promise<TitleScores> {
  const tokens = await analyzeLines(lang, lines);
  const keys = new Set<string>();
  for (const t of tokens.flat()) if (t.isWord && t.itemKey) keys.add(t.itemKey);
  return titleScores(tokens, await knowledgeFor(lang, [...keys]));
}
