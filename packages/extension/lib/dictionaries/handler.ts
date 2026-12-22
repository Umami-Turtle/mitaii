/**
 * Background messages of the dictionaries module (`dict:*`), listed in `lib/modules/index.ts`.
 *
 * - `dict:lookup` `{lang, keys, chars?}` → `DictionaryHit[]`: the imported dictionaries, in the learner's order.
 * - `dict:chars` `{lang, chars}` → `Record<char, Entry[]>`: the bundled pack's entries for single characters; for Japanese,
 *   the character's KANJIDIC entry (`pos: ['kanji']`, see kanjidic.ts) first.
 * - `dict:lookupAt` `{lang, text, offset}` → `PageLookup | null`: the word at a position in page text.
 * - `dict:audio` `{lang, term}` → `Recording | null`: a Commons recording, when the learner allowed them (see `audio:find`).
 *
 * W45 (the dictionary page, DICT-16/17/18):
 * - `dict:search` `{lang, query, limit?}` → `DictionarySearch` (search.ts): the pack and imported dictionaries.
 * - `dict:prepare` `{lang}` → boolean: builds the search index ahead (false: no pack).
 * - `dict:historyAdd` `{lookup}` → `LookupRecord | null`: a word looked up, from a content script (history.ts).
 * - `dict:report` `{lang, id, word}` → null: opens the page that reports a mistake in an entry (W75, DICT-25).
 * - `dict:open` `{lang?, query?}` → null: opens the dictionary page, searching for `query`.
 */
import type { Entry, KnowledgeState, LookupResult, Token } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import { knowledgeFor } from '../db.ts';
import * as languages from '../languages.ts';
import { analyzeLines, entriesById, entriesByKey, prepareDictionarySearch, searchDictionary } from '../languages.ts';
import { addLookup, cleanLookup } from './history.ts';
import { prepareImported, searchImported, type DictionarySearch, type DictionarySearchHit } from './search.ts';
import { loadGlossSettings, ownLanguage } from '../gloss-language.ts';
import { kanjidicEntries } from './kanjidic.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { findRecording } from './audio.ts';
import { loadWordAudio } from './audio-settings.ts';
import { lookupImported } from './lookup.ts';
import { reportPath } from './report.ts'; // W75
import { loadDictionarySettings } from './settings.ts';
import type { DictionaryHit, Recording } from './types.ts';

/** The word under the pointer on a web page. */
export interface PageLookup {
  token: Token;
  /** UTF-16 offsets of the word in the text sent, plus any part of the same word elsewhere (a separated verb prefix). */
  ranges: [number, number][];
  state: KnowledgeState;
}

/** Languages written without spaces: a lookup starts at the character under the pointer, as in Yomitan. */
const UNSPACED = new Set(['ja', 'zh', 'yue', 'th', 'lo', 'km', 'my']);

/** Page text handed to the engine at most; the content script sends a window around the pointer. */
const MAX_TEXT = 2000;

/** The word token covering `offset`, and every token belonging to the same word. */
export function tokenAt(tokens: Token[], offset: number): { token: Token; ranges: [number, number][] } | null {
  const index = tokens.findIndex((t) => t.isWord && t.start <= offset && offset < t.end);
  if (index < 0) return null;
  const token = tokens[index]!;
  const head = token.partOf ?? index;
  const ranges = tokens.flatMap((t, i): [number, number][] => (i === head || t.partOf === head ? [[t.start, t.end]] : []));
  return { token, ranges: ranges.length ? ranges : [[token.start, token.end]] };
}

/**
 * The engine's cursor lookup (W1's `Language.lookupAt`: the longest known text from the cursor, inflections
 * included), once `lib/languages.ts` exports it as `lookupAt(lang, text, offset)`. Read through the module
 * namespace so this file builds before and after that export exists.
 */
const engineLookupAt = (): ((lang: string, text: string, offset: number) => Promise<LookupResult | undefined>) | undefined =>
  (languages as unknown as { lookupAt?: (lang: string, text: string, offset: number) => Promise<LookupResult | undefined> }).lookupAt;

/** A word token for the popup from a cursor lookup, which knows entries but not how the line splits. */
export function tokenFromLookup(result: LookupResult): Token {
  const best = result.entries[0];
  return {
    text: result.text,
    start: result.start,
    end: result.end,
    isWord: true,
    lemma: result.lemma ?? best?.headword ?? result.text,
    reading: best?.reading,
    pos: best?.pos[0],
    entryIds: result.entries.map((e) => e.id),
    gloss: best?.senses[0]?.glosses.slice(0, 2).join('; '),
    ...(result.reasons?.length ? { parts: [{ text: result.lemma ?? best?.headword ?? result.text, label: result.reasons.join(' · ') }] } : {}),
  };
}

/**
 * The word at `offset`: the analyser's word (the same split, knowledge key and separable-verb links as in
 * subtitles), or, where the analyser found no dictionary word there, the engine's longest match from the cursor.
 */
export async function lookupAt(lang: string, text: string, offset: number): Promise<PageLookup | null> {
  if (!text || offset < 0 || offset >= text.length || text.length > MAX_TEXT) return null;
  const [tokens] = await analyzeLines(lang, [text]);
  const found = tokenAt(tokens ?? [], offset);
  if (found?.token.entryIds?.length) {
    const key = found.token.itemKey;
    const state = key ? ((await knowledgeFor(lang, [key])).get(key)?.state ?? 'new') : 'new';
    return { ...found, state };
  }
  const fallback = engineLookupAt();
  // Where words are spaced, look up from the start of the word under the pointer, not from the letter it is on.
  const word = (tokens ?? []).find((t) => t.isWord && t.start <= offset && offset < t.end);
  const from = word && !UNSPACED.has(lang) ? word.start : offset;
  const result = fallback ? await fallback(lang, text, from).catch(() => undefined) : undefined;
  if (!result?.entries.length) return null;
  return { token: tokenFromLookup(result), ranges: [[result.start, result.end]], state: 'new' };
}

/** Bundled entries for each character, for the kanji / hanzi breakdown. */
export async function characterEntries(lang: string, chars: string[]): Promise<Record<string, Entry[]>> {
  const list = [...new Set(chars)].slice(0, 12);
  if (!list.length) return {};
  // Each character as a line of its own: the analyser looks it up as a word.
  const lines = await analyzeLines(lang, list);
  const ids = lines.map((tokens) => tokens.find((t) => t.isWord && t.text.length === 1)?.entryIds?.slice(0, 2) ?? []);
  const [entries, kanji] = await Promise.all([
    entriesById(lang, [...new Set(ids.flat())]),
    // DICT-04: a kanji's KANJIDIC entry comes first, in the learner's language where KANJIDIC has it.
    loadGlossSettings().then((settings) => kanjidicEntries(lang, list, entriesByKey, ownLanguage(settings, lang))).catch(() => ({}) as Record<string, Entry>),
  ]);
  const byId = new Map(entries.map((e) => [e.id, e]));
  return Object.fromEntries(list.map((c, i) => [c, [kanji[c], ...ids[i]!.map((id) => byId.get(id))].filter((e): e is Entry => Boolean(e))]));
}

/** The older single-recording answer (`dict:audio`); the word panel now uses `audio:find` (audio-handler.ts). */
async function audio(lang: string, term: string): Promise<Recording | null> {
  if (!(await loadWordAudio()).online) return null;
  return findRecording(lang, term);
}

/** W45 (DICT-18): the pack and imported dictionaries searched, each hit with the learner's state. */
export async function searchDictionaries(lang: string, query: string, limit: number): Promise<DictionarySearch> {
  const started = performance.now();
  const found = await searchDictionary(lang, query, limit);
  let hits: DictionarySearchHit[] = [];
  if (found) {
    const keys = [...new Set(found.result.hits.map((h) => h.itemKey).filter(Boolean))];
    const records = await knowledgeFor(lang, keys);
    const byId = new Map(found.entries.map((e) => [e.id, e]));
    hits = found.result.hits.flatMap((h) => {
      const entry = byId.get(h.id);
      return entry ? [{ ...h, entry, state: records.get(h.itemKey)?.state ?? 'new' }] : [];
    });
  }
  const ms = performance.now() - started;
  // Kana the engine read the romaji as, so imported dictionaries find it too.
  const kana = [...new Set((found?.result.hits ?? []).filter((h) => h.how === 'romaji').map((h) => h.matched))].slice(0, 3);
  const imported = await searchImported(lang, query, await loadDictionarySettings(), kana).catch(() => []);
  return {
    query,
    ...(found ? {} : { noPack: true }),
    hits,
    total: found?.result.total ?? 0,
    wildcard: found?.result.wildcard ?? /[*?]/.test(query),
    meaningsLang: found?.meaningsLang,
    imported,
    ms: Math.round(ms * 10) / 10,
  };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export const dictionariesHandler: ModuleHandler = (message: ModuleMessage) => {
  switch (message.type) {
    case 'dict:lookup':
      return loadDictionarySettings().then((settings): Promise<DictionaryHit[]> => lookupImported({ lang: str(message.lang), keys: strings(message.keys), chars: strings(message.chars) }, settings));
    case 'dict:chars':
      return characterEntries(str(message.lang), strings(message.chars));
    case 'dict:lookupAt':
      return lookupAt(str(message.lang), str(message.text), Number(message.offset));
    case 'dict:audio':
      return audio(str(message.lang), str(message.term));
    case 'dict:search': {
      const limit = typeof message.limit === 'number' ? Math.min(500, Math.max(1, Math.floor(message.limit))) : 50;
      return searchDictionaries(str(message.lang), str(message.query).slice(0, 200), limit);
    }
    case 'dict:prepare':
      // (the imported ones beside it: the page does not wait for them)
      void loadDictionarySettings().then((s) => prepareImported(str(message.lang), s)).catch(() => {});
      return prepareDictionarySearch(str(message.lang));
    case 'dict:historyAdd': {
      const lookup = cleanLookup(message.lookup);
      return lookup ? addLookup(lookup) : Promise.resolve(null);
    }
    case 'dict:report':
      return browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)(reportPath(str(message.lang), Number(message.id) || 0, str(message.word))) }).then(() => null);
    case 'dict:open': {
      const params = new URLSearchParams();
      if (str(message.lang)) params.set('lang', str(message.lang));
      if (str(message.query)) params.set('q', str(message.query).slice(0, 200));
      const search = params.size ? `?${params}` : '';
      return browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)(`/dictionary.html${search}`) }).then(() => null);
    }
    default:
      return undefined;
  }
};
