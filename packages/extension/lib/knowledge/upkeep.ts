/**
 * W54: what the background does for knowing words beside recording events: after a lookup, the
 * sentence inference (KNOW-08) and the in-the-wild review's fail (SRS-16); and, about once a week,
 * compacting the event log (KNOW-26).
 */
import { inferFromLookup } from './inference.ts';
import { startKnowledgeCompaction } from './compact.ts';
import { wildAnswer } from './due.ts';
import { startWordMoves } from './homographs.ts'; // W60 (KNOW-15)

/** Called as a lookup is recorded; never delays or fails the lookup itself. */
export function afterLookup(lang: string, key: string, line: string[] | undefined, at: number): void {
  if (Array.isArray(line) && line.length) void inferFromLookup(lang, key, line, at).catch((e) => console.warn('[mitaii] sentence inference failed', e));
  void wildAnswer(lang, key, false).catch(() => null);
}

/** Call once from the background's top level. */
export function startKnowledgeUpkeep(): void {
  startKnowledgeCompaction();
  startWordMoves(); // W60
}
