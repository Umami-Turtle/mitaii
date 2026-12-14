/**
 * The learner's own word boundaries (LANG-50): stretches of text they dragged across in a Chinese or
 * Japanese line to say "this is one word". Kept per language under `storage.local` key `userWords:<lang>`,
 * newest last, and handed to the engine with `Language.setUserWords` whenever the language loads.
 */
import { browser } from 'wxt/browser';

export const USER_WORDS_PREFIX = 'userWords:';
/** Oldest words are dropped past this many, so the list stays quick to apply. */
export const MAX_USER_WORDS = 5000;

export interface WordStore {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

const local = (): WordStore => browser.storage.local as unknown as WordStore;
const keyOf = (lang: string) => `${USER_WORDS_PREFIX}${lang}`;

export async function loadUserWords(lang: string, store: WordStore = local()): Promise<string[]> {
  const value = (await store.get(keyOf(lang)))[keyOf(lang)];
  return Array.isArray(value) ? value.filter((w): w is string => typeof w === 'string' && w !== '') : [];
}

/** Adds a word (moving it to the end when it is there already) and returns the whole list. */
export async function addUserWord(lang: string, word: string, store: WordStore = local()): Promise<string[]> {
  const words = (await loadUserWords(lang, store)).filter((w) => w !== word);
  words.push(word);
  const kept = words.slice(-MAX_USER_WORDS);
  await store.set({ [keyOf(lang)]: kept });
  return kept;
}

/** Removes a word and returns the whole list. */
export async function removeUserWord(lang: string, word: string, store: WordStore = local()): Promise<string[]> {
  const words = (await loadUserWords(lang, store)).filter((w) => w !== word);
  await store.set({ [keyOf(lang)]: words });
  return words;
}
