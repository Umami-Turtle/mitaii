/**
 * The pack data the vocabulary check needs, read in the background: every entry with a frequency
 * rank (for test words, seeding and the starter deck) and pseudo-words checked against the
 * dictionary.
 *
 * The engine lists entries by id, not by rank, so the pack is read once: a fresh engine `Language`
 * is loaded from the pack file alone (no tokeniser, no gloss layer: English entries, and nothing
 * sent to an AI translator), all entries are scanned, and the language is freed again. That takes
 * 0.3–0.5 s for the German, Japanese and Chinese packs (**Tested** in Node with the real packs);
 * the result is kept in memory per pack version. See `wordlist.ts` for the engine call that would
 * replace the scan.
 */
import { loadLanguage, MANIFEST_FILE, PACK_FILE, type Entry, type Language, type PackManifest } from '@mitaii/engine';
import { browser } from 'wxt/browser';
import { engineReady } from '../languages.ts';
import { readStoredFile, storedPack } from '../packs/store.ts';
import { pseudoWords, type DictionaryCheck } from './pseudo.ts';
import { seededRandom } from './vocab-test.ts';
import { distinctTestWords, rankedWords, type RankedWord } from './wordlist.ts';

export interface PackWords {
  lang: string;
  version: string;
  /** Every ranked entry up to rank 10,000, most common first. */
  words: RankedWord[];
  /** One fair test word per written form (see `isTestWord`), most common first. */
  testWords: RankedWord[];
  /** Pseudo-words none of which the dictionary lists. */
  pseudo: string[];
}

/** Pseudo-words made per pack; each check draws its own from them. */
const PSEUDO_POOL = 40;
const ENTRY_CHUNK = 4000;

async function packBytes(lang: string): Promise<{ version: string; pack: Uint8Array } | undefined> {
  const url = (path: string) => (browser.runtime.getURL as (p: string) => string)(`/packs/${lang}/${path}`);
  try {
    const res = await fetch(url(MANIFEST_FILE));
    if (res.ok) {
      const manifest = (await res.json()) as PackManifest;
      const pack = await fetch(url(PACK_FILE));
      if (pack.ok) return { version: manifest.version, pack: new Uint8Array(await pack.arrayBuffer()) };
    }
  } catch {
    // Not bundled: look for a downloaded pack.
  }
  const stored = await storedPack(lang).catch(() => undefined);
  if (!stored) return undefined;
  const pack = await readStoredFile(lang, stored.version, PACK_FILE);
  return pack && { version: stored.version, pack };
}

/** All entries of a loaded language, in chunks. */
export function* allEntries(language: Language): Generator<Entry> {
  const count = language.manifest.entryCount;
  for (let at = 1; at <= count; at += ENTRY_CHUNK) {
    const ids: number[] = [];
    for (let id = at; id < Math.min(count + 1, at + ENTRY_CHUNK); id++) ids.push(id);
    yield* language.entries(ids);
  }
}

/** The pack's own lookups, as the pseudo-word filter needs them. */
export function dictionaryCheck(language: Language): DictionaryCheck {
  return {
    has: (text) => language.has(text) || language.has(text.toLowerCase()) || language.has(text[0]!.toUpperCase() + text.slice(1).toLowerCase()),
    matchAt: (text, offset) => {
      const found = language.lookupAt(text, offset);
      return found && found.start === offset ? found.end - offset : 0;
    },
  };
}

/** Languages whose ranks count written forms: Spanish "dejo" is common as "I leave", hardly as "aftertaste". */
const FORM_RANKS: ReadonlySet<string> = new Set(['es', 'fr', 'ru', 'ko', 'ar', 'th', 'it', 'pt', 'pl', 'uk', 'el', 'tr', 'he', 'fa', 'vi', 'nl', 'sv', 'hi', 'id', 'ur']);

/** W62: only the words a subtitle would show as this very word, so that no rare word stands in a common form's place. */
function ownWords(lang: string, language: Language, words: RankedWord[]): RankedWord[] {
  if (!FORM_RANKS.has(lang)) return words;
  const lines = language.analyze(words.map((w) => w.headword));
  return words.filter((w, i) => lines[i]!.some((t) => t.itemKey === w.key));
}

/** What the check needs from a loaded language (exported for tests with the real packs). */
export function packWordsOf(lang: string, version: string, language: Language, seed = 1): PackWords {
  const words = rankedWords(lang, allEntries(language));
  const testWords = ownWords(lang, language, distinctTestWords(lang, words));
  const characters = words.filter((w) => w.rank <= 3000 && [...w.headword].length === 1).map((w) => w.headword);
  const pseudo = pseudoWords(lang, dictionaryCheck(language), {
    random: seededRandom(seed),
    count: PSEUDO_POOL,
    characters,
    words: testWords.filter((w) => w.rank <= 5000).map((w) => w.headword), // W62
    avoid: new Set(testWords.map((w) => w.headword)),
  });
  return { lang, version, words, testWords, pseudo };
}

const cache = new Map<string, Promise<PackWords | undefined>>();

/** The pack's words for the check; undefined when the language has no pack here (yet). */
export function packWords(lang: string): Promise<PackWords | undefined> {
  let loading = cache.get(lang);
  if (!loading) {
    loading = (async () => {
      const [bytes] = await Promise.all([packBytes(lang), engineReady()]);
      if (!bytes) return undefined;
      const language = loadLanguage(bytes.pack);
      try {
        return packWordsOf(lang, bytes.version, language, bytes.pack.length);
      } finally {
        language.free();
      }
    })();
    cache.set(lang, loading);
    // A missing pack may be downloaded later, and a failure is worth another try.
    const current = loading;
    current.then(
      (found) => !found && cache.get(lang) === current && cache.delete(lang),
      () => cache.get(lang) === current && cache.delete(lang),
    );
  }
  return loading;
}

/** Forget cached words (a pack was updated or removed). */
export function forgetPackWords(lang?: string): void {
  if (lang) cache.delete(lang);
  else cache.clear();
}
