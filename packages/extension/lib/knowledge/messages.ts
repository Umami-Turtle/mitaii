/**
 * Calls to the knowledge module's background messages (`knowledge:*`, see handler.ts), for pages
 * and content scripts. Imports only types, so it adds no WebAssembly to a content script.
 */
import type { AutoIgnore, Comprehension, Explanation, KnowledgeRecord } from '@mitaii/engine/view';
import { callModule } from '../modules/types.ts';
import type { RebuildResult } from '../knowledge-rebuild.ts';
import type { Progress, Sweep } from './progress.ts';
import type { WatchSummary } from './watch.ts';
import type { EarChannels, KnowledgeEvent, MissedWord, TitleScores } from '@mitaii/engine/view'; // W54
import type { CompactionResult } from './compact.ts'; // W54
import type { WildAnswer } from './due.ts'; // W54
import type { FamilyHint } from './family.ts'; // W54
import type { Inference } from './inference.ts'; // W54

/** Why a word is in its state, in plain words, with `undoOf` set when the change can be taken back (KNOW-14). */
export function explainWord(lang: string, key: string, autoIgnore?: AutoIgnore | null): Promise<Explanation> {
  return callModule({ type: 'knowledge:explain', lang, key, autoIgnore: autoIgnore ?? undefined });
}

/** Takes back the automatic change an explanation offered to undo (`explanation.undoOf`). */
export function undoChange(lang: string, key: string, of: number): Promise<{ record: KnowledgeRecord; explanation: Explanation }> {
  return callModule({ type: 'knowledge:undo', lang, key, of });
}

/** How much of these lines the learner understands, without names, numbers and ignored words (KNOW-18). */
export function comprehensionOf(lang: string, lines: string[]): Promise<Comprehension> {
  return callModule({ type: 'knowledge:comprehension', lang, lines });
}

/** Rebuilds every knowledge record (or one language's) from the event log (KNOW-02). */
export function rebuildKnowledgeRecords(options: { lang?: string; dryRun?: boolean } = {}): Promise<RebuildResult> {
  return callModule({ type: 'knowledge:rebuild', ...options });
}

// ------------------------------------------------------------------ W35: sweep, progress, watching


/** Of these words, those taken as known that are fading (KNOW-22), for a faint underline. */
export function fadingWords(lang: string, keys: string[]): Promise<string[]> {
  return callModule({ type: 'knowledge:fading', lang, keys });
}

/** The weekly known-word sweep's words (KNOW-11). */
export function loadSweep(lang: string, limit?: number): Promise<Sweep> {
  return callModule({ type: 'knowledge:sweep', lang, limit });
}

export function sweepCount(lang: string): Promise<{ total: number; due: boolean; lastAt?: number }> {
  return callModule({ type: 'knowledge:sweepCount', lang });
}

/** The learner's answer about one word of the sweep; null when it changed meanwhile. */
export function answerSweep(lang: string, key: string, known: boolean): Promise<KnowledgeRecord | null> {
  return callModule({ type: 'knowledge:sweepAnswer', lang, key, known });
}

export function finishSweep(): Promise<null> {
  return callModule({ type: 'knowledge:sweepDone' });
}

/** Saves a video session's summary (DISC-04). */
export function saveWatch(summary: WatchSummary): Promise<null> {
  return callModule({ type: 'knowledge:watch', summary });
}

/** Words known and time watched by week, and recent sessions (DISC-10). */
export function loadProgress(lang: string): Promise<Progress> {
  return callModule({ type: 'knowledge:progress', lang });
}

/** Opens the progress page, at a session's summary when given. */
export function openProgress(session?: string): Promise<null> {
  return callModule({ type: 'knowledge:openProgress', session });
}

// ------------------------------------------------------------------ W54: knowing words, wave 11

/** Folds old exposures in the knowledge log now (KNOW-26). */
export function compactKnowledge(options: { lang?: string; before?: number } = {}): Promise<CompactionResult> {
  return callModule({ type: 'knowledge:compact', ...options });
}

/** The last compaction's result, or null when it never ran. */
export function lastKnowledgeCompaction(): Promise<CompactionResult | null> {
  return callModule({ type: 'knowledge:compaction' });
}

/** An item's logged events, newest first. */
export function knowledgeHistory(lang: string, key: string, limit?: number): Promise<KnowledgeEvent[]> {
  return callModule({ type: 'knowledge:history', lang, key, limit });
}

/** The words of a line heard before its text was shown, or read aloud (KNOW-19). */
export function recordHeardWords(lang: string, keys: string[]): Promise<number> {
  return callModule({ type: 'knowledge:heard', lang, keys });
}

/** How well a word is read and caught by ear (KNOW-19); null for a word never met. */
export function wordChannels(lang: string, key: string): Promise<EarChannels | null> {
  return callModule({ type: 'knowledge:channels', lang, key });
}

/** Words often missed by ear, most missed first (KNOW-27). */
export function missedByEar(lang: string, limit?: number): Promise<MissedWord[]> {
  return callModule({ type: 'knowledge:missedByEar', lang, limit });
}

/** Reading and listening scores of a title's lines (LISTEN-02). */
export function titleScores(lang: string, lines: string[]): Promise<TitleScores> {
  return callModule({ type: 'knowledge:titleScores', lang, lines });
}

/** Recent sentence inferences, newest first (KNOW-08). */
export function loadInferences(lang?: string, limit?: number): Promise<Inference[]> {
  return callModule({ type: 'knowledge:inferences', lang, limit });
}

/** Takes back one inference, or every one (no id); returns how many words. */
export function withdrawInference(id?: string, lang?: string): Promise<number> {
  return callModule({ type: 'knowledge:withdrawInference', id, lang });
}

/** The relatives of a word the learner knows (KNOW-20). */
export function familyOf(lang: string, key: string, parts?: { key: string; lemma: string }[]): Promise<FamilyHint> {
  return callModule({ type: 'knowledge:family', lang, key, parts });
}

/** Of these words, those whose card is due today (SRS-15). */
export function dueWords(lang: string, keys: string[]): Promise<string[]> {
  return callModule({ type: 'knowledge:due', lang, keys });
}

/** The got-it key with these words on screen: passes the first due word's card (SRS-16). */
export function gotIt(lang: string, keys: string[]): Promise<(WildAnswer & { key: string }) | { off: true } | null> {
  return callModule({ type: 'knowledge:gotIt', lang, keys });
}
