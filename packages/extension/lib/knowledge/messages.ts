/**
 * Calls to the knowledge module's background messages (`knowledge:*`, see handler.ts), for pages
 * and content scripts. Imports only types, so it adds no WebAssembly to a content script.
 */
import type { AutoIgnore, Comprehension, Explanation, KnowledgeRecord } from '@mitaii/engine/view';
import { callModule } from '../modules/types.ts';
import type { RebuildResult } from '../knowledge-rebuild.ts';
import type { Progress, Sweep } from './progress.ts';
import type { WatchSummary } from './watch.ts';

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
