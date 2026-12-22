/**
 * W60: background messages about German words, listed in `lib/modules/index.ts`.
 *
 * - `german:facts` `{lang, key}` → `GermanFacts`: words said with it, the English word it is like or only
 *   looks like, words it is easily confused with, their meanings in the learner's language.
 * - `german:itemKeys` `{lang, ids}` → item keys of entries, for the sense key on words written alike.
 */
import type { Entry } from '@mitaii/engine/view';
import { entriesById, entriesByKey, itemKeysOf, readPackFile } from '../languages.ts';
import type { ModuleHandler } from '../modules/types.ts';
import { factsOf, type ConfusedWord, type DepthFile, type GermanFacts } from './german-facts.ts';

/** Must match `FILE` in `crates/mitaii-pack/src/german_depth.rs`. */
export const DEPTH_FILE = 'depth.json';

/** The parsed file is kept while words are being looked up, then dropped. */
const KEEP_MS = 5 * 60 * 1000;
let kept: { file: Promise<DepthFile | undefined>; timer: ReturnType<typeof setTimeout> } | undefined;

/** Undefined with packs from before wave 12, which have no such file. */
export function depthFile(lang: string): Promise<DepthFile | undefined> {
  if (lang !== 'de') return Promise.resolve(undefined);
  const file =
    kept?.file ??
    readPackFile(lang, DEPTH_FILE)
      .then((bytes) => (bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as DepthFile) : undefined))
      .then((f) => (f?.v === 1 ? f : undefined))
      .catch(() => undefined);
  clearTimeout(kept?.timer);
  kept = { file, timer: setTimeout(() => (kept = undefined), KEEP_MS) };
  return file;
}

/** Which of these words are clear cognates of an English word (KNOW-21), for the value score. */
export async function cognatesAmong(lang: string, keys: readonly string[]): Promise<Set<string>> {
  const cognates = (await depthFile(lang))?.cognates ?? {};
  return new Set(keys.filter((k) => Object.hasOwn(cognates, k)));
}

/** The words of item keys as the dictionary has them now, with meanings in the learner's language. */
async function wordsOf(lang: string, keys: readonly string[]): Promise<Map<string, ConfusedWord>> {
  const found = await entriesByKey(lang, [...new Set(keys.map((k) => k.split('|')[0]!))]);
  const byKey = new Map<string, Entry>();
  for (const key of keys) {
    const [word, pos] = key.split('|');
    const candidates = (found.get(word!) ?? []).filter((e) => e.headword === word && e.pos[0] === pos);
    const itemKeys = await itemKeysOf(lang, candidates.map((e) => e.id));
    const entry = candidates.find((_, i) => itemKeys[i] === key);
    if (entry) byKey.set(key, entry);
  }
  const shown = new Map((await entriesById(lang, [...byKey.values()].map((e) => e.id))).map((e) => [e.id, e]));
  return new Map(
    [...byKey].map(([key, e]) => {
      const gender = e.info?.gender;
      const sense = (shown.get(e.id) ?? e).senses[0];
      return [key, { key, headword: e.headword, ...(gender && { gender: String(gender) }), gloss: sense?.glosses.slice(0, 2).join('; ') ?? '' }];
    }),
  );
}

export async function germanFacts(lang: string, key: string): Promise<GermanFacts> {
  const { groups = [], ...facts } = factsOf(await depthFile(lang), key);
  if (!groups.length) return facts;
  const words = await wordsOf(lang, [...new Set(groups.flatMap(([keys]) => keys))]);
  for (const [keys, noteEn, noteDe] of groups) {
    const others = keys.filter((k) => k !== key).flatMap((k) => words.get(k) ?? []);
    if (others.length) facts.confused.push({ words: others, noteEn, noteDe });
  }
  return facts;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export const germanHandler: ModuleHandler = (message) => {
  switch (message.type) {
    case 'german:facts':
      return germanFacts(str(message.lang), str(message.key));
    case 'german:itemKeys':
      return itemKeysOf(str(message.lang), (Array.isArray(message.ids) ? message.ids : []).filter((n): n is number => Number.isInteger(n)).slice(0, 20));
    default:
      return undefined;
  }
};
