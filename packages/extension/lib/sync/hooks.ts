/**
 * What other parts of mitaii tell the sync (W74). Small on purpose: they are called whether anything is
 * synced or not, and must never make the caller fail.
 */
import { loadMeta, saveHold, saveTouched, type Word } from './state.ts';

/** The learner's data is about to be replaced (a backup is restored): sync waits for them to choose. */
export async function dataReplaced(): Promise<void> {
  // A browser that never synced has nothing to hold; one that cannot be asked holds rather than not.
  if (typeof indexedDB === 'undefined' || !(await loadMeta())) return;
  await saveHold({ why: 'restored', at: Date.now() });
}

/** Words whose events were moved in place (lib/knowledge/senses.ts). */
export async function wordsTouched(words: Word[]): Promise<void> {
  try {
    if (await loadMeta()) await saveTouched((before) => [...before, ...words.filter((w) => !before.some((b) => b.lang === w.lang && b.key === w.key))]);
  } catch (error) {
    console.warn('[mitaii] the sync could not be told about moved words', error);
  }
}
