/**
 * Calls to onboarding's background messages (`onboarding:*`, see handler.ts) from pages.
 * Imports only types, so it adds no WebAssembly or database code to a page.
 */
import { callModule } from '../modules/types.ts';
import type { VideoComprehension } from './comprehension.ts';
import type { PastePreview, PrepareResult, SeedOutcome } from './handler.ts';
import type { StarterResult } from './starter.ts';
import type { LanguageSupport } from './tiers.ts';

export type { LanguageSupport, PastePreview, PrepareResult, SeedOutcome, StarterResult, VideoComprehension };

export function prepareCheck(lang: string, seed?: number): Promise<PrepareResult> {
  return callModule({ type: 'onboarding:prepare', lang, seed });
}

export function seedFromCheck(lang: string, seedRank: number, bands: number[]): Promise<SeedOutcome> {
  return callModule({ type: 'onboarding:seed', lang, seedRank, bands });
}

export function addStarter(lang: string, count: number): Promise<StarterResult> {
  return callModule({ type: 'onboarding:starter', lang, count });
}

export function comprehensionOfVideo(lang: string, lines: string[], since: number): Promise<VideoComprehension> {
  return callModule({ type: 'onboarding:videoComprehension', lang, lines, since });
}

/** Each language's support tier now, and once its dictionary is downloaded (LANG-02). */
export function supportTiers(langs: string[]): Promise<LanguageSupport[]> {
  return callModule({ type: 'onboarding:tiers', langs });
}

/** ONB-11: take the words up to a level as known. */
export function seedFromLevel(lang: string, level: string): Promise<SeedOutcome> {
  return callModule({ type: 'onboarding:level', lang, level });
}

/** ONB-08: the words of a pasted text, for the preview. */
export function previewPasted(lang: string, text: string): Promise<PastePreview> {
  return callModule({ type: 'onboarding:pastePreview', lang, text });
}

/** ONB-08: take the previewed words as known. */
export function seedFromPaste(lang: string, keys: string[]): Promise<SeedOutcome> {
  return callModule({ type: 'onboarding:seedKeys', lang, keys });
}

/** Take back one seeding (a level or a pasted text) by its time. */
export function undoSeed(lang: string, at: number): Promise<{ undone: number }> {
  return callModule({ type: 'onboarding:undoSeed', lang, at });
}
