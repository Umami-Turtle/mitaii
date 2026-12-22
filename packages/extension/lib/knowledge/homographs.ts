/**
 * W60 (KNOW-15): moves what the learner knows when a new German dictionary tells apart words that were
 * one entry before: *die Bank* (Bänke) and *die Bank* (Banken), *der See* and *die See*.
 *
 * It runs in the background the first time a pack version is loaded, once per version, and changes only
 * what the new dictionary reads differently:
 *
 * - a card whose meaning belongs to the other word goes to that word's item, with its card events
 *   (`splitItem`). Which word a card is about: the meaning on it, else the sentence it came from, when
 *   the line tells. Everything that cannot tell stays with the main word, which keeps the old key;
 * - words the older dictionary did not have (*Lehrer*, kept under *Lehrer:in*; *Fahrer*, kept as an
 *   unknown word) go to their new item, with all their history.
 *
 * Nothing is deleted: events keep their times, records are rebuilt from them, and a second run finds
 * nothing left to move.
 */
import type { Entry } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import type { Card } from '../cards.ts';
import { main, result } from '../db.ts';
import { analyzeLines, entriesById, entriesByKey, itemKeysOf, onPackLoaded } from '../languages.ts';
import { recordsOf } from './progress.ts';
import { splitItem, type SplitTarget } from './senses.ts';

/** `{[lang]: pack version}`: the last pack whose words were gone through. */
export const WORD_MOVES_KEY = 'wordMoves';

export interface WordMoves {
  /** Cards that went to another word written the same. */
  cards: number;
  /** Items that went to a word the dictionary did not have before. */
  items: number;
}

/** What the module asks of the dictionary; replaced in tests. */
export interface Dictionary {
  lookup(words: string[]): Promise<Map<string, Entry[]>>;
  itemKeys(ids: number[]): Promise<string[]>;
  /** The entries with their meanings in the learner's language, as cards may have them. */
  shown(ids: number[]): Promise<Entry[]>;
  /** The item of the word at `offset` of a sentence, when the line tells which of two words it is. */
  itemAt(sentence: string, offset: number): Promise<string | undefined>;
}

const dictionaryOf = (lang: string): Dictionary => ({
  lookup: (words) => entriesByKey(lang, words),
  itemKeys: (ids) => itemKeysOf(lang, ids),
  shown: (ids) => entriesById(lang, ids),
  async itemAt(sentence, offset) {
    const [tokens] = await analyzeLines(lang, [sentence]);
    const token = tokens?.find((t) => t.start <= offset && offset < t.end);
    return token?.homograph === 'clear' ? token.itemKey : undefined;
  },
});

const plain = (gloss: string) => gloss.toLowerCase().replace(/\s+/g, ' ').trim();

/** The meaning a card teaches: the one it names, or the entry's when it was made without one. */
function meaningOf(card: Card): string[] {
  const own = card.sense != null ? card.entry?.senses[card.sense] : card.entry?.senses[0];
  return [own, own?.split('; ')[0], card.gloss].filter((g): g is string => Boolean(g)).map(plain);
}

/** The word whose meanings include the card's; undefined when none or several do. */
export function wordOfMeaning(card: Card, words: readonly { target: SplitTarget; meanings: string[] }[]): SplitTarget | undefined {
  for (const meaning of meaningOf(card)) {
    let hits = words.filter((w) => w.meanings.includes(meaning));
    // A short gloss on the card is the beginning of the dictionary's: "bench" of "bench (which people sit on); pew".
    if (!hits.length && meaning.length >= 3) hits = words.filter((w) => w.meanings.some((m) => m.startsWith(meaning.replace(/…$/, ''))));
    if (hits.length === 1) return hits[0]!.target;
  }
  return undefined;
}

async function wordCards(lang: string): Promise<Card[]> {
  const db = await main();
  const all = await result(db.transaction('cards').objectStore('cards').getAll() as IDBRequest<Card[]>);
  return all.filter((c) => c.lang === lang && c.kind === 'word' && c.itemKey?.split('|').length === 2);
}

/** Cards about the other of two words written alike. */
async function moveCards(lang: string, dictionary: Dictionary): Promise<number> {
  const byKey = new Map<string, Card[]>();
  for (const c of await wordCards(lang)) byKey.set(c.itemKey!, [...(byKey.get(c.itemKey!) ?? []), c]);
  const found = await dictionary.lookup([...new Set([...byKey.keys()].map((k) => k.split('|')[0]!))]);
  let moved = 0;
  for (const [key, cards] of byKey) {
    const [word, pos] = key.split('|');
    const entries = (found.get(word!) ?? []).filter((e) => e.headword === word && e.pos[0] === pos).sort((a, b) => a.id - b.id);
    if (entries.length < 2) continue;
    const ids = entries.map((e) => e.id);
    const [keys, shown] = await Promise.all([dictionary.itemKeys(ids), dictionary.shown(ids)]);
    const words = entries.map((e, i) => {
      const senses = [...e.senses, ...(shown.find((s) => s.id === e.id)?.senses ?? [])];
      return { target: { key: keys[i]!, entryIds: [e.id] }, meanings: senses.flatMap((s) => [plain(s.glosses.join('; ')), plain(s.glosses[0] ?? '')]).filter(Boolean) };
    });
    const targets = words.map((w) => w.target).sort((a, b) => Number(b.key === key) - Number(a.key === key));
    if (targets[0]!.key !== key) continue;
    const chosen = new Map<string, SplitTarget>();
    for (const card of cards) {
      let target = wordOfMeaning(card, words);
      const scene = card.scenes[0];
      if (!target && scene?.marks[0]) {
        const item = await dictionary.itemAt(scene.sentence, scene.marks[0][0]).catch(() => undefined);
        target = targets.find((t) => t.key === item);
      }
      if (target) chosen.set(card.id, target);
    }
    const away = [...chosen.values()].filter((t) => t.key !== key).length;
    if (!away) continue;
    await splitItem(lang, key, targets, (card) => chosen.get(card.id));
    moved += away;
  }
  return moved;
}

/** The word an item of the older dictionary was about: "Lehrer" of "Lehrer:in|noun", an unknown word as it was written. */
export function formerWord(key: string): string | undefined {
  const inclusive = /^(\p{L}+):in\|noun$/u.exec(key);
  if (inclusive) return inclusive[1];
  return key.includes('|') || !/^\p{L}{2,}$/u.test(key) ? undefined : key;
}

/** Items of words the dictionary did not have. */
async function moveItems(lang: string, dictionary: Dictionary): Promise<number> {
  const old = new Map<string, string>();
  for (const r of await recordsOf(lang, (r) => formerWord(r.key) !== undefined)) old.set(r.key, formerWord(r.key)!);
  const found = await dictionary.lookup([...new Set(old.values())]);
  let moved = 0;
  for (const [key, word] of old) {
    const entries = (found.get(word) ?? []).filter((e) => e.headword === word && !['name', 'phrase'].includes(e.pos[0] ?? '')).sort((a, b) => a.id - b.id);
    // Two parts of speech: which one was met cannot be told.
    if (!entries.length || new Set(entries.map((e) => e.pos[0])).size > 1) continue;
    const [to] = await dictionary.itemKeys([entries[0]!.id]);
    if (!to || to === key) continue;
    await splitItem(lang, key, [{ key: to, entryIds: [entries[0]!.id] }]);
    moved++;
  }
  return moved;
}

/** Goes through one language's cards and items (see the top of the file). */
export async function moveWords(lang: string, dictionary: Dictionary = dictionaryOf(lang)): Promise<WordMoves> {
  return { cards: await moveCards(lang, dictionary), items: await moveItems(lang, dictionary) };
}

const running = new Set<string>();

/** Goes through the words once for each version of the dictionary. Undefined when that was done before. */
export async function moveWordsOnce(lang: string, version: string, dictionary?: Dictionary): Promise<WordMoves | undefined> {
  if (lang !== 'de' || running.has(lang)) return undefined;
  running.add(lang);
  try {
    const kept = ((await browser.storage.local.get(WORD_MOVES_KEY)) as Record<string, Record<string, string> | undefined>)[WORD_MOVES_KEY];
    if (kept?.[lang] === version) return undefined;
    const moves = await moveWords(lang, dictionary);
    // Only after all of it: a stop halfway runs again, and finds the rest.
    await browser.storage.local.set({ [WORD_MOVES_KEY]: { ...kept, [lang]: version } });
    return moves;
  } finally {
    running.delete(lang);
  }
}

/** Call once from the background's top level. */
export function startWordMoves(): void {
  onPackLoaded((lang, version) => {
    // After the load that told us, which it waits for.
    setTimeout(() => void moveWordsOnce(lang, version).catch((e) => console.warn('[mitaii] moving words to the new dictionary failed', e)), 0);
  });
}
