/**
 * The learner's knowledge over time, for the progress page and the overlay (background only; it
 * needs the engine and the learner database):
 *
 * - the weekly known-word sweep (KNOW-11): words taken as known on their own, to confirm or reject;
 * - which words are fading (KNOW-22), for the overlay's faint underline;
 * - progress over time (DISC-10): words known by week, time watched by week, and recent sessions'
 *   summaries (DISC-04).
 *
 * The rules (which words are offered, how fast they fade, what an answer records) are the engine's
 * (`crates/mitaii-core/src/knowledge/{sweep,decay}.rs`); this reads and writes rows.
 */
import { decayOf, sweepAnswer, sweepCandidates, type KnowledgeRecord, type SweepItem } from '@mitaii/engine';
import { done, knowledgeFor, main, recordEvents } from '../db.ts';
import { engineReady, lookupAt } from '../languages.ts';
import { now } from './clock.ts';
import { loadHistory, loadSweepState, saveSweepState, type WatchHistory } from './history.ts';
import { KNOWLEDGE_RULES } from './rules.ts';
import { wordOf, type WatchSummary } from './watch.ts';

const DAY = 86_400_000;
/** The sweep is offered again this long after it was last done. */
export const SWEEP_EVERY_MS = 7 * DAY;
/** At most this many words in one sweep: about a minute at a key per word (**Assumed**). */
export const SWEEP_SIZE = 60;
const WEEKS = 12;

/** Every record of a language, read in one pass. */
export async function recordsOf(lang: string, keep: (r: KnowledgeRecord) => boolean = () => true): Promise<KnowledgeRecord[]> {
  const db = await main();
  const tx = db.transaction('knowledge');
  const out: KnowledgeRecord[] = [];
  const cursor = tx.objectStore('knowledge').openCursor(IDBKeyRange.bound([lang], [lang, []]));
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (!c) return;
    const r = c.value as KnowledgeRecord;
    if (keep(r)) out.push(r);
    c.continue();
  };
  await done(tx);
  return out;
}

const assumed = (r: KnowledgeRecord) => r.state === 'known' && !r.confirmed;

export interface SweepWord extends SweepItem {
  /** The word as shown ("gehen" for "gehen|verb"). */
  word: string;
  /** A short meaning from the dictionary, when one is found. */
  gloss?: string;
}

export interface Sweep {
  words: SweepWord[];
  /** All words that could be offered (more than `words` when the sweep is capped). */
  total: number;
  lastAt?: number;
  /** A week or more since the last sweep (or never), and words waiting. */
  due: boolean;
}

async function glossOf(lang: string, key: string): Promise<string | undefined> {
  const word = wordOf(key);
  // The key's second part is the part of speech or the reading: "Zeit|noun" is the noun, not the preposition "zeit".
  const kind = key.slice(word.length + 1);
  try {
    const found = await lookupAt(lang, word, 0);
    const entries = found && found.end === word.length ? found.entries : [];
    const same = entries.filter((e) => e.headword === word);
    const entry = same.find((e) => !kind || e.pos.includes(kind) || e.reading === kind) ?? same[0] ?? entries[0];
    return entry?.senses[0]?.glosses.slice(0, 3).join('; ') || undefined;
  } catch {
    return undefined;
  }
}

/** The words to offer in the weekly sweep, with a short meaning each. */
export async function sweepFor(lang: string, limit = SWEEP_SIZE): Promise<Sweep> {
  const [records, state] = await Promise.all([recordsOf(lang, assumed), loadSweepState(), engineReady()]);
  const at = now();
  const all = sweepCandidates(records, at, KNOWLEDGE_RULES, Number.MAX_SAFE_INTEGER);
  const words: SweepWord[] = [];
  for (const item of all.slice(0, limit)) {
    const word = wordOf(item.key);
    words.push({ ...item, word, gloss: await glossOf(lang, item.key) });
  }
  const due = all.length > 0 && (state.lastAt === undefined || at - state.lastAt >= SWEEP_EVERY_MS);
  return { words, total: all.length, lastAt: state.lastAt, due };
}

/** How many words wait in the sweep, and whether it is due; cheap enough for the toolbar popup. */
export async function sweepCount(lang: string): Promise<{ total: number; due: boolean; lastAt?: number }> {
  const [records, state] = await Promise.all([recordsOf(lang, assumed), loadSweepState(), engineReady()]);
  const at = now();
  const total = sweepCandidates(records, at, KNOWLEDGE_RULES, Number.MAX_SAFE_INTEGER).length;
  return { total, lastAt: state.lastAt, due: total > 0 && (state.lastAt === undefined || at - state.lastAt >= SWEEP_EVERY_MS) };
}

/**
 * Records the learner's answer about one word: known (confirmed, a `mark`) or not yet (the change
 * that took it as known undone). Undefined when the word is no longer an assumption.
 */
export async function answerSweep(lang: string, key: string, known: boolean): Promise<KnowledgeRecord | undefined> {
  const [records] = await Promise.all([knowledgeFor(lang, [key]), engineReady()]);
  const record = records.get(key);
  const event = record && sweepAnswer(record, known, now());
  if (!event) return undefined;
  const [next] = await recordEvents(lang, [key], event);
  return next;
}

/** The learner went through the sweep to the end. */
export async function finishSweep(): Promise<void> {
  await saveSweepState({ lastAt: now() });
}

/** Of these words, the ones taken as known that are fading now (KNOW-22). */
export async function fadingKeys(lang: string, keys: string[]): Promise<string[]> {
  const [records] = await Promise.all([knowledgeFor(lang, keys), engineReady()]);
  const candidates = [...records.values()].filter(assumed);
  const decays = decayOf(candidates, now(), KNOWLEDGE_RULES);
  return candidates.filter((_, i) => decays[i]?.fading).map((r) => r.key);
}

/** Monday 00:00 (local time) of the week a time falls in. */
export function weekStart(at: number): number {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export interface ProgressWeek {
  /** Monday 00:00 of the week. */
  start: number;
  /** Words known at the end of the week, of those known now. */
  known: number;
  /** Time watched that week. */
  watchedMs: number;
}

export interface Progress {
  lang: string;
  now: number;
  known: number;
  /** Of the known words: confirmed by the learner (a mark, a mature card, the sweep). */
  confirmed: number;
  /** Taken as known from being seen often, still to confirm in the sweep. */
  seenOften: number;
  /** Taken as known, not met for so long they may be fading. */
  fading: number;
  watchedMs: number;
  weeks: ProgressWeek[];
  /** The latest sessions in this language, newest first. */
  sessions: WatchSummary[];
  sweep: { total: number; due: boolean; lastAt?: number };
}

/**
 * Progress in one language. Words known by week counts the words known now by when they became
 * known (the change that made them known), so a word forgotten since is not in earlier weeks
 * either; the time watched comes from the history kept per day.
 */
export async function progressOf(lang: string, sessions = 20): Promise<Progress> {
  const [known, history, sweep] = await Promise.all([recordsOf(lang, (r) => r.state === 'known'), loadHistory(), sweepCount(lang)]);
  const at = now();
  const unconfirmed = known.filter((r) => !r.confirmed);
  const decays = decayOf(unconfirmed, at, KNOWLEDGE_RULES);
  return {
    lang,
    now: at,
    known: known.length,
    confirmed: known.length - unconfirmed.length,
    seenOften: unconfirmed.filter((r) => r.change?.cause === 'seenOften').length,
    fading: decays.filter((d) => d.fading).length,
    watchedMs: Object.values(history.days[lang] ?? {}).reduce((a, b) => a + b, 0),
    weeks: weeksOf(known, history, lang, at),
    sessions: history.sessions.filter((s) => s.lang === lang).slice(0, sessions),
    sweep,
  };
}

/** The last `WEEKS` weeks, oldest first. */
export function weeksOf(known: KnowledgeRecord[], history: WatchHistory, lang: string, at: number, count = WEEKS): ProgressWeek[] {
  const thisWeek = weekStart(at);
  const starts: number[] = [];
  for (let i = count - 1; i >= 0; i--) starts.push(weekStart(thisWeek - i * 7 * DAY + DAY));
  const becameKnown = known.map((r) => r.change?.at ?? r.updated).sort((a, b) => a - b);
  const days = history.days[lang] ?? {};
  return starts.map((start, i) => {
    const end = starts[i + 1] ?? Infinity;
    let n = 0;
    while (n < becameKnown.length && becameKnown[n]! < end) n++;
    let watchedMs = 0;
    for (const [day, ms] of Object.entries(days)) {
      const [y, m, d] = day.split('-').map(Number);
      const t = new Date(y!, m! - 1, d!).getTime();
      if (t >= start && t < end) watchedMs += ms;
    }
    return { start, known: n, watchedMs };
  });
}
