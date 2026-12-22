/**
 * Language runtime for the background service, on the Rust engine.
 *
 * A language is its dictionary pack plus, for languages written without
 * spaces, its tokeniser files. The engine reads them as they are: nothing is
 * copied into a database row by row, so a language is ready a few
 * milliseconds after its files arrive, including each time the browser
 * restarts the background service.
 *
 * Where the files come from (PLAT-17): packs bundled into the build (development builds) win;
 * otherwise packs downloaded from the release host and kept in IndexedDB (`lib/packs/`). A
 * language with neither is downloaded on first use when the extension may reach the release
 * host; until then its text is split into words without a dictionary.
 *
 * Meanings in the learner's own language (LANG-04, DICT-12) come from the pack's gloss files,
 * laid over the English entries here (see `gloss-language.ts`).
 */
import { initEngine, loadLanguage, MANIFEST_FILE, PACK_FILE, shortGloss, splitWordsIn, type Entry, type Language, type LookupResult, type PackManifest, type ReadingHint, type SearchResult, type Token } from '@mitaii/engine';
import { browser } from 'wxt/browser';
// W1b (PLAT-21): the engine restarts itself after a crash; see the reset hook below.
import { onEngineReset } from '@mitaii/engine';
import { GLOSS_SETTINGS_KEY, glossFileFor, glossTranslator, loadGlossSettings, ownLanguage, type GlossSettings } from './gloss-language.ts';
import { UPDATE_CHECK_MS } from './packs/config.ts';
import { installGlosses, installPack, installProgress, releasePackQuietly } from './packs/download.ts';
import { applyHeld, readStoredFile, storedPack, updateStoredPack } from './packs/store.ts';
import type { PackInfo } from './packs/types.ts';
import type { PackStatus } from './protocol.ts';
import { addUserWord, loadUserWords, removeUserWord } from './overlay/user-words.ts';

const url = (path: string) => (browser.runtime.getURL as (path: string) => string)(path);
const packUrl = (lang: string, file: string) => url(`/packs/${lang}/${file}`);

/** Loads the engine's WebAssembly module once. Everything else in the engine needs it first. */
export const engineReady = (): Promise<unknown> => initEngine(url('/engine.wasm'));

// ------------------------------------------------------------- pack files

/**
 * W75 (DICT-24): puts downloaded updates in use once per browser start. `storage.session` is empty exactly
 * then (and after the extension itself was updated), while the background restarts many times in between.
 */
let updatesApplied: Promise<void> | undefined;
const STARTED_KEY = 'packs:started';
function applyUpdates(): Promise<void> {
  updatesApplied ??= (async () => {
    if ((await browser.storage.session.get(STARTED_KEY))[STARTED_KEY]) return;
    await applyHeld();
    await browser.storage.session.set({ [STARTED_KEY]: true });
  })().catch(() => {});
  return updatesApplied;
}

/** A language's files, from wherever they are. */
interface PackFiles {
  source: 'bundled' | 'installed';
  manifest: PackManifest;
  /** Installed version, for installed packs. */
  version?: string;
  /** Gloss languages whose file is present. */
  glossLangs: string[];
  read(path: string): Promise<Uint8Array>;
}

async function bundledManifest(lang: string): Promise<PackManifest | undefined> {
  try {
    const res = await fetch(packUrl(lang, MANIFEST_FILE));
    return res.ok ? ((await res.json()) as PackManifest) : undefined;
  } catch {
    return undefined;
  }
}

async function bundledFile(lang: string, path: string): Promise<Uint8Array> {
  const res = await fetch(packUrl(lang, path));
  if (!res.ok) throw new Error(`could not load ${path} for ${lang} (HTTP ${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

async function storedPackQuietly(lang: string) {
  await applyUpdates();
  try {
    return await storedPack(lang);
  } catch {
    // No IndexedDB (a private window in some browsers): only bundled packs are available.
    return undefined;
  }
}

async function packFiles(lang: string): Promise<PackFiles | undefined> {
  const bundled = await bundledManifest(lang);
  if (bundled) {
    return { source: 'bundled', manifest: bundled, glossLangs: (bundled.glosses ?? []).map((g) => g.lang), read: (path) => bundledFile(lang, path) };
  }
  const stored = await storedPackQuietly(lang);
  if (!stored) return undefined;
  const read = async (path: string) => {
    const bytes = await readStoredFile(lang, stored.version, path);
    if (!bytes) throw new Error(`the downloaded ${lang} pack is missing ${path}`);
    return bytes;
  };
  const manifest = JSON.parse(new TextDecoder().decode(await read(MANIFEST_FILE))) as PackManifest;
  return { source: 'installed', manifest, version: stored.version, glossLangs: stored.glossLangs, read };
}

/** W57 (LANG-35, LANG-55): one file of a language's pack, such as `strokes.json`; undefined when it has none. */
export async function readPackFile(lang: string, path: string): Promise<Uint8Array | undefined> {
  const files = await packFiles(lang).catch(() => undefined);
  if (!files) return undefined;
  try {
    return await files.read(path);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------- languages

interface Loaded {
  language: Language;
  files: PackFiles;
}

const languages = new Map<string, Promise<Loaded | undefined>>();
const glossLayers = new Map<string, Promise<Language | undefined>>();

function forgetGlossLayers(lang?: string): void {
  for (const key of glossLayers.keys()) if (!lang || key.startsWith(`${lang}:`)) glossLayers.delete(key);
}

/** Drops a loaded language so its files are read again on next use (after a download or removal). */
export function forgetLanguage(lang: string): void {
  languages.delete(lang);
  forgetGlossLayers(lang);
}

// W1b (PLAT-21): after an engine crash a fresh engine takes over and the languages loaded in the
// old one are gone, so forget them: each is loaded again on its next use.
onEngineReset(() => {
  languages.clear();
  glossLayers.clear();
});

/** When each language last tried a download it was not asked for, so a failure is not retried on every line. */
const autoTried = new Map<string, number>();
const AUTO_RETRY_MS = 10 * 60 * 1000;

/** Downloads a missing pack, or a newer version of an installed one, without waiting for it. */
function fetchInBackground(lang: string, update: boolean): void {
  const last = autoTried.get(lang) ?? 0;
  if (Date.now() - last < AUTO_RETRY_MS) return;
  autoTried.set(lang, Date.now());
  void (async () => {
    const settings = await glossSettings();
    const release = await releasePackQuietly(lang);
    if (!release) return;
    const stored = await storedPackQuietly(lang);
    if (update && stored) {
      await updateStoredPack(lang, (p) => ({ ...p, checkedAt: Date.now() }));
      if (stored.version === release.version || stored.held?.version === release.version) return;
    }
    const want = [settings.monolingual ? lang : '', ownLanguage(settings, lang), ...(stored?.glossLangs ?? [])].filter(Boolean);
    // W75 (DICT-24): an update waits for the browser's next start; a first download is used at once.
    await installPack(lang, want, undefined, Boolean(stored));
    if (!stored) forgetLanguage(lang);
  })().catch(() => {});
}

/** W60 (KNOW-15): told each time a language's pack is loaded, with the pack's version. */
const packListeners = new Set<(lang: string, version: string) => void>();
export function onPackLoaded(listen: (lang: string, version: string) => void): () => void {
  packListeners.add(listen);
  return () => packListeners.delete(listen);
}

/** The language, loaded on first use; undefined when it has no pack (yet). */
function language(lang: string): Promise<Loaded | undefined> {
  let loading = languages.get(lang);
  if (!loading) {
    loading = (async () => {
      const [files] = await Promise.all([packFiles(lang), engineReady()]);
      if (!files) {
        fetchInBackground(lang, false);
        return undefined;
      }
      const spec = files.manifest.tokenizer;
      const [pack, ...tokenizer] = await Promise.all([files.read(PACK_FILE), ...(spec?.files ?? []).map((f) => files.read(`${spec!.dir}/${f}`))]);
      if (files.source === 'installed') {
        const stored = await storedPackQuietly(lang);
        if (stored && Date.now() - stored.checkedAt > UPDATE_CHECK_MS) fetchInBackground(lang, true);
      }
      const language = loadLanguage(pack!, spec ? Object.fromEntries(spec.files.map((f, i) => [f, tokenizer[i]!])) : undefined);
      await applyUserWords(lang, language);
      for (const listen of packListeners) listen(lang, files.manifest.version ?? files.version ?? ''); // W60
      return { language, files };
    })();
    languages.set(lang, loading);
    // A failed load is retried on the next request instead of being remembered, and so is a
    // missing pack, which may be downloaded in the meantime.
    const current = loading;
    current.then(
      (loaded) => !loaded && languages.get(lang) === current && languages.delete(lang),
      () => languages.get(lang) === current && languages.delete(lang),
    );
  }
  return loading;
}

// ------------------------------------------------------------------ glosses

let settingsCache: Promise<GlossSettings> | undefined;

function glossSettings(): Promise<GlossSettings> {
  settingsCache ??= loadGlossSettings().catch(() => ({ lang: '', monolingual: false }));
  return settingsCache;
}

try {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && GLOSS_SETTINGS_KEY in changes) {
      settingsCache = undefined;
      glossLayers.clear();
    }
  });
} catch {
  // No storage events in this context (tests); settings are read once.
}

/** The pack of meanings in `glossLang` for a loaded language, or undefined when it is not (yet) present. */
function glossLayer(lang: string, loaded: Loaded, glossLang: string, file: string): Promise<Language | undefined> {
  const key = `${lang}:${glossLang}`;
  let layer = glossLayers.get(key);
  if (!layer) {
    layer = (async () => {
      if (!loaded.files.glossLangs.includes(glossLang)) {
        // An installed pack fetches the file the first time it is wanted.
        if (loaded.files.source === 'installed' && (await installGlosses(lang, glossLang).catch(() => false))) forgetLanguage(lang);
        return undefined;
      }
      return loadLanguage(await loaded.files.read(file));
    })();
    glossLayers.set(key, layer);
    const current = layer;
    current.then(
      (l) => !l && glossLayers.get(key) === current && glossLayers.delete(key),
      () => glossLayers.get(key) === current && glossLayers.delete(key),
    );
  }
  return layer;
}

/** The gloss layers to try for a language, best first: monolingual definitions, then the learner's language. */
async function layersFor(lang: string, loaded: Loaded): Promise<{ lang: string; layer: Language }[]> {
  const settings = await glossSettings();
  const manifest = loaded.files.manifest;
  const choices = [glossFileFor(manifest, settings), glossFileFor(manifest, { ...settings, monolingual: false })];
  const out: { lang: string; layer: Language }[] = [];
  for (const choice of choices) {
    if (!choice || out.some((o) => o.lang === choice.lang)) continue;
    const layer = await glossLayer(lang, loaded, choice.lang, choice.file).catch(() => undefined);
    if (layer) out.push({ lang: choice.lang, layer });
  }
  return out;
}

/** Senses in the best available gloss language for each id. */
function glossesById(layers: { lang: string; layer: Language }[], ids: number[]): Map<number, { lang: string; entry: Entry }> {
  const found = new Map<number, { lang: string; entry: Entry }>();
  for (const { lang, layer } of layers) {
    const missing = ids.filter((id) => !found.has(id));
    if (!missing.length) break;
    for (const entry of layer.entries(missing)) if (entry.senses.length) found.set(entry.id, { lang, entry });
  }
  return found;
}

/**
 * Lays meanings in the learner's language over entries. Entries that keep their English meanings
 * while another language was asked for are marked `glossLang: 'en'` (so views can say so) and,
 * when AI help has registered a translator, handed to it.
 */
async function withGlosses(lang: string, loaded: Loaded, entries: Entry[]): Promise<Entry[]> {
  const settings = await glossSettings();
  const own = ownLanguage(settings, lang);
  const packGloss = loaded.files.manifest.glossLang;
  const layers = await layersFor(lang, loaded);
  if (!layers.length && own === packGloss) return entries;
  const found = glossesById(
    layers,
    entries.map((e) => e.id),
  );
  const out = entries.map((e) => {
    const g = found.get(e.id);
    return g ? { ...e, senses: g.entry.senses, glossLang: g.lang } : own === packGloss ? e : { ...e, glossLang: packGloss };
  });
  const translate = glossTranslator();
  const fallbacks = out.filter((e) => e.glossLang === packGloss && own !== packGloss);
  if (!translate || !fallbacks.length) return out;
  try {
    const translated = new Map((await translate(fallbacks, own, lang)).map((e) => [e.id, e]));
    return out.map((e) => translated.get(e.id) ?? e);
  } catch {
    return out;
  }
}

/** Gives tokens their short meaning in the learner's language where a gloss file has one. */
async function tokensWithGlosses(lang: string, loaded: Loaded, tokens: Token[][]): Promise<Token[][]> {
  const layers = await layersFor(lang, loaded);
  if (!layers.length) return tokens;
  const ids = [...new Set(tokens.flatMap((line) => line.flatMap((t) => (t.entryIds?.length ? [t.entryIds[0]!] : []))))];
  const found = glossesById(layers, ids);
  if (!found.size) return tokens;
  const short = new Map<number, string>();
  for (const [id, { entry }] of found) short.set(id, shortGloss(entry));
  for (const line of tokens) {
    for (const t of line) {
      const gloss = t.entryIds?.length ? short.get(t.entryIds[0]!) : undefined;
      if (gloss) t.gloss = gloss;
    }
  }
  return tokens;
}

// ------------------------------------------------------------- W56: no pack yet (Basic)

/** Languages written without spaces between words, which the engine splits by its dictionary (LANG-08). */
const UNSPACED = new Set(['th', 'lo', 'km', 'my', 'bo']);

/**
 * W56 (LANG-08): a language written without spaces and with no pack yet is split by the browser's own
 * word breaker (`Intl.Segmenter`, the same ICU dictionaries in Chromium and Firefox): Unicode's rules alone
 * would cut Thai between every letter. With a pack, the engine splits by the pack's words instead, so every
 * piece is a word the dictionary explains (measured in docs/architecture.md §65).
 */
export function segmentUnspaced(lang: string, line: string): Token[] | undefined {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (!Segmenter) return undefined;
  const out: Token[] = [];
  for (const s of new Segmenter(lang, { granularity: 'word' }).segment(line)) {
    out.push({ text: s.segment, start: s.index, end: s.index + s.segment.length, isWord: Boolean(s.isWordLike), ...(s.isWordLike ? { itemKey: s.segment.toLowerCase() } : {}) });
  }
  return out;
}

/** Words only, for a language with no pack: its script's romanisation and normalised keys (LANG-11, LANG-15). */
function splitWithoutPack(lang: string, lines: string[]): Token[][] {
  const tokens = splitWordsIn(lang, lines);
  if (!UNSPACED.has(lang.toLowerCase().split(/[-_]/)[0]!)) return tokens;
  return lines.map((line, i) => segmentUnspaced(lang, line) ?? tokens[i]!);
}

// ------------------------------------------------------------------ public

/** Splits each line into words and attaches dictionary entries; words only, for a language with no pack. */
export async function analyzeLines(lang: string, lines: string[], readings?: ReadingHint[][]): Promise<Token[][]> {
  const loaded = await language(lang);
  if (!loaded) return splitWithoutPack(lang, lines);
  // W61 (LANG-64): readings the source gives (furigana) decide the words under them.
  const analysed = readings?.some((r) => r.length) && loaded.language.analyzeWithReadings ? loaded.language.analyzeWithReadings(lines, readings) : loaded.language.analyze(lines);
  return tokensWithGlosses(lang, loaded, analysed);
}

export async function entriesById(lang: string, ids: number[]): Promise<Entry[]> {
  const loaded = await language(lang);
  if (!loaded) return [];
  return withGlosses(lang, loaded, loaded.language.entries(ids));
}

/**
 * W75 (DICT-24): the entry a stored record (a card, a saved word list) was made from. Another version of the
 * dictionary may have given its number to another word, so the word is checked and, if need be, looked up anew.
 */
export async function entryForWord(lang: string, id: number, headword: string): Promise<Entry | undefined> {
  const isIt = (e: Entry | undefined) => e && (e.headword === headword || e.keys.includes(headword));
  const [entry] = await entriesById(lang, [id]);
  if (!entry || isIt(entry)) return entry;
  const again = (await entriesByKey(lang, [headword])).get(headword)?.find(isIt);
  // Written unlike any key of its entry (a phrase, a corrected word): the number is all there is to go by.
  return again ? (await entriesById(lang, [again.id]))[0] : entry;
}

/** W75 (PLAT-18): loads a language so that the next word is answered at once. */
export async function warmLanguage(lang: string): Promise<null> {
  const loaded = await language(lang);
  if (loaded) await layersFor(lang, loaded);
  return null;
}

/**
 * The pack's entries listed under each key, as stored (no gloss files applied); keys with none are
 * absent. For special keys such as a kanji's KANJIDIC entry (`lib/dictionaries/kanjidic.ts`).
 */
export async function entriesByKey(lang: string, keys: string[]): Promise<Map<string, Entry[]>> {
  const loaded = keys.length ? await language(lang) : undefined;
  return loaded ? loaded.language.lookup(keys) : new Map();
}

/** W60 (KNOW-15): the knowledge item of each entry; words written alike have one each. */
export async function itemKeysOf(lang: string, ids: number[]): Promise<string[]> {
  const loaded = ids.length ? await language(lang) : undefined;
  return loaded ? loaded.language.itemKeys(ids) : [];
}

/**
 * The longest text the dictionary knows from `offset` (UTF-16) on, inflections and compound parts
 * included (LANG-31), with meanings in the learner's language. Used by page lookup (DICT-14).
 */
export async function lookupAt(lang: string, text: string, offset: number): Promise<LookupResult | undefined> {
  const loaded = await language(lang);
  const found = loaded?.language.lookupAt(text, offset);
  if (!loaded || !found) return found;
  return { ...found, entries: await withGlosses(lang, loaded, found.entries) };
}

/** The pack's manifest (sources, gloss files), when the language has a pack. */
export async function packManifest(lang: string): Promise<PackManifest | undefined> {
  return (await packFiles(lang))?.manifest;
}

/** Everything known about a language's pack: where it comes from, its version, a download in progress. */
export async function packInfo(lang: string): Promise<PackInfo> {
  const files = await packFiles(lang);
  const release = await releasePackQuietly(lang);
  return {
    lang,
    source: files?.source ?? 'none',
    version: files?.version ?? files?.manifest.version,
    latest: release?.version,
    downloadSize: release?.size,
    glossLangs: files?.glossLangs ?? [],
    glossesOffered: [...new Set([...(files?.manifest.glosses ?? []).map((g) => g.lang), ...(release?.files ?? []).flatMap((f) => (f.glossLang ? [f.glossLang] : []))])].sort(), // W75 (LANG-13)
    install: installProgress(lang),
  };
}

export async function packStatus(lang: string): Promise<PackStatus> {
  const pack = await packInfo(lang);
  return { state: pack.source === 'none' ? 'none' : 'ready', pack };
}

// ------------------------------------------------------- the learner's words (LANG-50)

/** Hands the learner's own word boundaries to a freshly loaded language. */
async function applyUserWords(lang: string, language: Language): Promise<void> {
  try {
    const words = await loadUserWords(lang);
    if (words.length) language.setUserWords(words);
  } catch {
    // No storage here, or an engine without the call: the analyser's own boundaries stand.
  }
}

/**
 * The learner dragged across `start..end` (UTF-16) of `line`: that stretch becomes one word in this line,
 * and is kept together wherever it occurs from now on. Undefined when the language has no pack.
 */
export async function resplitLine(lang: string, line: string, start: number, end: number): Promise<{ word: string; tokens: Token[] } | undefined> {
  const loaded = await language(lang);
  if (!loaded) return undefined;
  const word = line.slice(start, end);
  loaded.language.setUserWords(await addUserWord(lang, word));
  const [tokens] = await tokensWithGlosses(lang, loaded, [loaded.language.resplit(line, start, end)]);
  return { word, tokens: tokens! };
}

/** Takes back a word the learner made: the analyser splits that text its own way again. */
export async function forgetUserWord(lang: string, word: string): Promise<void> {
  const words = await removeUserWord(lang, word);
  const loaded = await language(lang);
  loaded?.language.setUserWords(words);
}

// ------------------------------------------------------- W45: dictionary search (DICT-18)

/** The gloss file of the learner's own language, for meaning searches; undefined: the pack's own meanings. */
async function meaningsLayer(lang: string, loaded: Loaded): Promise<Language | undefined> {
  const settings = await glossSettings();
  const choice = glossFileFor(loaded.files.manifest, { ...settings, monolingual: false });
  return choice ? glossLayer(lang, loaded, choice.lang, choice.file).catch(() => undefined) : undefined;
}

/**
 * Searches a language's dictionary by written form, reading, romaji or pinyin, `*`/`?` pattern, or meaning
 * in the learner's own language (see crates/mitaii-core/src/search.rs). The hits' entries come with meanings
 * in the learner's language, like `entriesById`. Undefined when the language has no pack.
 */
export async function searchDictionary(lang: string, query: string, limit: number): Promise<{ result: SearchResult; entries: Entry[]; meaningsLang: string } | undefined> {
  const loaded = await language(lang);
  if (!loaded) return undefined;
  const meanings = await meaningsLayer(lang, loaded);
  const result = loaded.language.search(query, limit, meanings);
  const entries = await withGlosses(lang, loaded, loaded.language.entries(result.hits.map((h) => h.id)));
  const meaningsLang = meanings ? ownLanguage(await glossSettings(), lang) : loaded.files.manifest.glossLang;
  return { result, entries, meaningsLang };
}

/** Builds the search index of a language ahead of the first search (the dictionary page asks on opening). */
export async function prepareDictionarySearch(lang: string): Promise<boolean> {
  const loaded = await language(lang);
  if (!loaded) return false;
  loaded.language.prepareSearch(await meaningsLayer(lang, loaded));
  return true;
}
