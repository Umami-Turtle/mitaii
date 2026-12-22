/**
 * W57: background messages of the language-depth module, listed in `lib/modules/index.ts`.
 *
 * - `depth:character` `{lang, char}` → `CharacterInfo`: a character's stroke order (the pack's `strokes.json`),
 *   parts, readings and meanings, the known words written with it, and common words with it not known yet
 *   (LANG-35, LANG-55).
 * - `depth:charsKnown` `{lang, chars}` → `Record<char, number>`: how many known words use each character.
 * - `depth:knownChars` `{lang}` → `KnownCharsSummary`: the characters of the words the learner knows (LANG-36).
 * - `depth:learnability` `{lang, words}` → `Record<word, Learnability>`: how much of each word's writing is
 *   known already (LANG-36), for word lists and card value.
 * - `depth:openCharacter` `{lang, char}` → null: opens the character page.
 */
import type { Entry, KnowledgeRecord } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import { characterEntries } from '../dictionaries/handler.ts';
import { isKanjiEntry, kanjiFacts } from '../dictionaries/kanjidic.ts';
import { recordsOf } from '../knowledge/progress.ts';
import { readPackFile, searchDictionary } from '../languages.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import {
  countsAsKnown,
  hanOf,
  knownCharacters,
  knownCharsSummary,
  learnability,
  readingAndMeaning,
  readingOfKey,
  strokesOf,
  wordOfKey,
  type CharacterInfo,
  type KnownCharsSummary,
  type Learnability,
  type StrokeFile,
} from './characters.ts';

/** The pack file with stroke order. Must match `FILE` in `crates/mitaii-pack/src/strokes.rs`. */
export const STROKES_FILE = 'strokes.json';

/** Parsed stroke files are kept a short while: a few pages opened in a row read the file once. */
const KEEP_MS = 2 * 60 * 1000;
const strokeFiles = new Map<string, { at: number; file: Promise<StrokeFile | undefined> }>();

function strokeFile(lang: string): Promise<StrokeFile | undefined> {
  const kept = strokeFiles.get(lang);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.file;
  const file = readPackFile(lang, STROKES_FILE)
    .then((bytes) => (bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as StrokeFile) : undefined))
    .catch(() => undefined);
  strokeFiles.set(lang, { at: Date.now(), file });
  setTimeout(() => {
    if (strokeFiles.get(lang)?.file === file) strokeFiles.delete(lang);
  }, KEEP_MS);
  return file;
}

async function knownRecords(lang: string): Promise<KnowledgeRecord[]> {
  return recordsOf(lang, countsAsKnown).catch(() => []);
}

/** The known-character map, kept a minute: every panel opened asks for it. */
const knownCache = new Map<string, { at: number; map: Promise<Map<string, string[]>> }>();
function knownMap(lang: string): Promise<Map<string, string[]>> {
  const kept = knownCache.get(lang);
  if (kept && Date.now() - kept.at < 60_000) return kept.map;
  const map = knownRecords(lang).then(knownCharacters);
  knownCache.set(lang, { at: Date.now(), map });
  return map;
}

/** How many known words use each character (LANG-36), for the word panel. */
export async function charsKnown(lang: string, chars: string[]): Promise<Record<string, number>> {
  const known = await knownMap(lang);
  return Object.fromEntries(chars.slice(0, 20).map((c) => [c, known.get(c)?.length ?? 0]));
}

const OTHER_WORDS = 8;

/** What the dictionary says of a character: KANJIDIC's facts, and its entry as a word. */
function characterFacts(found: readonly Entry[]): Pick<CharacterInfo, 'kanji' | 'word'> {
  const kanji = found.find(isKanjiEntry);
  // A Chinese character with several readings: a surname (Wǔ) or "variant of" is not what tells it from its look-alikes.
  const words = found.filter((e) => !isKanjiEntry(e));
  const word = words.find((e) => !/^\p{Lu}/u.test(e.reading ?? '') && !/^(?:old )?variant of/.test(e.senses[0]?.glosses[0] ?? '')) ?? words[0];
  return {
    ...(kanji && { kanji: kanjiFacts(kanji, kanji.glossLang) }),
    ...(word && { word: { reading: word.reading, meanings: word.senses.slice(0, 3).flatMap((s) => s.glosses.slice(0, 2)) } }),
  };
}

export async function characterInfo(lang: string, char: string): Promise<CharacterInfo> {
  const [c] = hanOf(char);
  const info: CharacterInfo = { char: c ?? char, lang, pack: false, alike: [], knownWords: [], otherWords: [] };
  if (!c) return info;
  const [file, entries, known] = await Promise.all([strokeFile(lang), characterEntries(lang, [c]).catch(() => ({}) as Record<string, Entry[]>), knownRecords(lang)]);
  const found = entries[c] ?? [];
  info.pack = Boolean(file) || found.length > 0;
  info.strokes = strokesOf(file, c);
  Object.assign(info, characterFacts(found));
  const alike = file?.chars[c]?.l ?? [];
  if (alike.length) {
    const entriesOf = await characterEntries(lang, alike).catch(() => ({}) as Record<string, Entry[]>);
    info.alike = alike.map((a) => ({ char: a, ...readingAndMeaning(characterFacts(entriesOf[a] ?? [])) }));
  }
  const knownKeys = new Set<string>();
  for (const r of known) {
    if (!wordOfKey(r.key).includes(c)) continue;
    knownKeys.add(r.key);
    info.knownWords.push({ key: r.key, word: wordOfKey(r.key), reading: lang === 'ja' ? readingOfKey(r.key) : undefined });
  }
  // Common words with the character the learner does not know yet: the dictionary search, by frequency.
  const search = await searchDictionary(lang, `*${c}*`, 40).catch(() => undefined);
  if (search) {
    const byId = new Map(search.entries.map((e) => [e.id, e]));
    for (const hit of search.result.hits) {
      const e = byId.get(hit.id);
      if (!e || e.headword === c || knownKeys.has(hit.itemKey) || !e.headword.includes(c) || isKanjiEntry(e)) continue;
      // CC-CEDICT writes names and titles with a capital (大学 Dà xué, the Great Learning): the common word comes later.
      if (lang === 'zh' && /^\p{Lu}/u.test(e.reading ?? '')) continue;
      if (info.otherWords.some((w) => w.word === e.headword)) continue;
      info.otherWords.push({ word: e.headword, reading: e.reading, gloss: e.senses[0]?.glosses.slice(0, 2).join('; ') ?? '' });
      if (info.otherWords.length >= OTHER_WORDS) break;
    }
  }
  return info;
}

export async function knownChars(lang: string): Promise<KnownCharsSummary> {
  return knownCharsSummary(lang, knownCharacters(await knownRecords(lang)));
}

export async function learnabilityOf(lang: string, words: string[]): Promise<Record<string, Learnability>> {
  const known = knownCharacters(await knownRecords(lang));
  return Object.fromEntries(words.slice(0, 2000).map((w) => [w, learnability(w, known)]));
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The character page's address. */
export const characterPageUrl = (lang: string, char: string) => `/character.html?${new URLSearchParams({ lang, c: char })}`;

export const depthHandler: ModuleHandler = (message: ModuleMessage) => {
  switch (message.type) {
    case 'depth:character':
      return characterInfo(str(message.lang), str(message.char));
    case 'depth:charsKnown':
      return charsKnown(str(message.lang), strings(message.chars));
    case 'depth:knownChars':
      return knownChars(str(message.lang));
    case 'depth:learnability':
      return learnabilityOf(str(message.lang), strings(message.words));
    case 'depth:openCharacter':
      return browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)(characterPageUrl(str(message.lang), str(message.char).slice(0, 4))) }).then(() => null);
    default:
      return undefined;
  }
};
