/**
 * Meanings translated by AI (LANG-04), as the gloss layer hands them out: the sense's glosses are
 * the translation, `aiSource` keeps the original, and its tags include `AI translation`. Kept apart
 * from `gloss-translator.ts` so the word popup reads them without pulling in the cache.
 */
import type { Sense } from '@mitaii/engine/view';

/** A sense whose glosses may be an AI translation of `aiSource`. */
export type TranslatedSense = Sense & { aiSource?: string };

/** The gloss text a sense is translated from (its original, if it was translated already). */
export function senseSource(sense: TranslatedSense): string {
  return sense.aiSource ?? sense.glosses.join('; ');
}

export function isAiTranslated(sense: Sense): sense is TranslatedSense & { aiSource: string } {
  return typeof (sense as TranslatedSense).aiSource === 'string';
}
