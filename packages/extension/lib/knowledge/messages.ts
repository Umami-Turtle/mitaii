/**
 * Calls to the knowledge module's background messages (`knowledge:*`, see handler.ts), for pages
 * and content scripts. Imports only types, so it adds no WebAssembly to a content script.
 */
import type { AutoIgnore, Comprehension, Explanation, KnowledgeRecord } from '@mitaii/engine/view';
import { callModule } from '../modules/types.ts';
import type { RebuildResult } from '../knowledge-rebuild.ts';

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
