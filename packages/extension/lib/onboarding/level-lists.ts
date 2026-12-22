/**
 * W73 (ONB-12): the words of a level from the level's own list, for the levels that have a list with an open
 * licence: JLPT N5–N1 (Jonathan Waller's lists, CC BY) and HSK 3.0 (the 2021 standard, MIT). Built by
 * scripts/levels.ts into `public/levels/<lang>.json`, as knowledge item keys of our packs; read only when
 * a level is chosen. Other languages keep the frequency ranks of levels.ts.
 */
import { browser } from 'wxt/browser';

interface LevelFile {
  source: string;
  /** Each level with only the words it adds. */
  levels: { name: string; keys: string[] }[];
}

/** The languages with a file. */
export const LISTED = ['ja', 'zh'] as const;

/** The item keys up to and including a level; absent where the level has no list. */
export async function levelKeys(lang: string, name: string): Promise<Set<string> | undefined> {
  if (!(LISTED as readonly string[]).includes(lang)) return undefined;
  const response = await fetch(browser.runtime.getURL(`/levels/${lang}.json` as never));
  if (!response.ok) throw new Error(`onboarding: the word list of ${name} could not be read (${response.status})`);
  const { levels } = (await response.json()) as LevelFile;
  const at = levels.findIndex((l) => l.name === name);
  return at < 0 ? undefined : new Set(levels.slice(0, at + 1).flatMap((l) => l.keys));
}
