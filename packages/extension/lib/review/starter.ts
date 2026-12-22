/**
 * SRS-28, finished: starter decks for absolute beginners, by level. The cards are the most common
 * words of the language's pack (frequency order) up to the chosen level's size (ONB-11's bands:
 * JLPT, HSK, CEFR), skipping words the learner knows, ignores or already has a card for; they are made
 * through the mining path, so they are ordinary cards (lib/onboarding/starter.ts).
 *
 * Sound: a starter card has no recorded line; the review page says the word with the language's
 * downloaded voice when there is one (see `voiced` in kinds.ts). Example sentences come from Tatoeba
 * (SRS-32, examples.ts), some with a recording; a word without one shows the word alone until the
 * learner meets it in a line (later scenes are added by mining as usual).
 */
import { packWords } from '../onboarding/packs.ts';
import { levelKeys } from '../onboarding/level-lists.ts';
import { LEVELS } from '../onboarding/levels.ts';
import { addStarterDeck, STARTER_SIZES, type StarterResult } from '../onboarding/starter.ts';
import { ttsStatus } from '../tts/handler.ts';

export interface StarterInfo {
  /** The language's levels, smallest first ("N5", "HSK 1", "A1"…), with their size in words. */
  levels: { name: string; words: number }[];
  sizes: readonly number[];
  /** A downloaded voice says the words of cards without recorded sound. */
  voice: boolean;
  /** The pack is installed, so a deck can be made. */
  ready: boolean;
}

/** Whether the language has a downloaded (neural) voice in use. Device voices do not count (see kinds.ts). */
export async function hasGoodVoice(lang: string): Promise<boolean> {
  try {
    const base = lang.split('-')[0];
    return (await ttsStatus()).voices.some((v) => v.lang.split('-')[0] === base && v.inUse);
  } catch {
    return false;
  }
}

export async function starterInfo(lang: string): Promise<StarterInfo> {
  const [voice, pack] = await Promise.all([hasGoodVoice(lang), packWords(lang).catch(() => undefined)]);
  return { levels: [...(LEVELS[lang]?.levels ?? [])], sizes: STARTER_SIZES, voice, ready: Boolean(pack) };
}

/** Adds up to `count` starter cards from the most common words up to `level` (all of the pack's when absent). */
export async function starterDeck(lang: string, count: number, level?: string): Promise<StarterResult> {
  const pack = await packWords(lang);
  if (!pack) throw new Error('no dictionary for this language yet');
  const size = LEVELS[lang]?.levels.find((l) => l.name === level)?.words;
  // W73 (ONB-12): the level's own words where it has a list, still the most common first.
  const listed = level ? await levelKeys(lang, level).catch(() => undefined) : undefined;
  const candidates = listed ? pack.testWords.filter((w) => listed.has(w.key)) : size ? pack.testWords.filter((w) => w.rank <= size) : pack.testWords;
  return addStarterDeck(lang, candidates, Math.max(1, Math.min(300, Math.round(count))));
}
