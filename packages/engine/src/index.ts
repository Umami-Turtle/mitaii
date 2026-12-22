/**
 * Typed access to mitaii's Rust engine (WebAssembly).
 *
 * Call `initEngine` once with the module's bytes or URL before anything else.
 * Pages that only need the types and the small view helpers should import
 * `@mitaii/engine/view` instead, which does not load WebAssembly.
 */
import init, * as wasm from '../pkg/mitaii_wasm.js';
import type {
  AlignOptions,
  Alignment,
  ArchiveEntry,
  ArchiveKind,
  AutoIgnore,
  CardHistory,
  Comprehension,
  Cue,
  Decay, // W35
  DecodedText,
  Entry,
  Explanation,
  KnowledgeEvent,
  KnowledgeRecord,
  KnowledgeRules,
  KnowledgeState,
  LanguageInfo,
  LookupResult,
  PackManifest,
  ParsedSubtitles,
  SearchResult, // W45 (DICT-18)
  SpeechSpan,
  SubtitleFile,
  SweepItem, // W35
  Token,
} from './view.ts';
import type { HeardCheck } from './view.ts'; // W63
import type { Compaction, EarChannels, FamilyRelative, MissedWord, TitleScores } from './view.ts'; // W54
import { needsHistory } from './view.ts';

export * from './view.ts';

let ready: Promise<unknown> | undefined;

/** Loads the WebAssembly module. Safe to call more than once. */
export function initEngine(source: string | URL | Request | Response | BufferSource | WebAssembly.Module): Promise<unknown> {
  ready ??= init({ module_or_path: source });
  return ready;
}

// ---------------------------------------------------------- crash recovery

/*
 * A crash (a Rust panic, or running out of memory) traps the WebAssembly instance and can leave
 * it broken: its stack pointer, heap and locks are wherever the panic left them. So after a trap
 * the wrapper starts a fresh instance of the same compiled module (PLAT-21). Objects that live in
 * the old instance's memory cannot move: schedulers and speech detectors are remade on their next
 * use (a detector starts over), and languages must be loaded again: their owner learns of it
 * through `onEngineReset`, and an old `Language` throws `EngineRestartedError`.
 */

/** Bumped every time a fresh instance replaces a crashed one. */
let generation = 0;

/** Every object the wrapper made in the current instance, so a restart can cut them loose. */
const live = new Set<WeakRef<object>>();
const resetListeners = new Set<() => void>();

function track<T extends object>(object: T): T {
  if (live.size >= 256) for (const ref of live) if (!ref.deref()) live.delete(ref);
  live.add(new WeakRef(object));
  return object;
}

/** Thrown by a `Language` loaded before the engine restarted: load it again. */
export class EngineRestartedError extends Error {
  constructor() {
    super('the language engine restarted after a crash; the language has to be loaded again');
    this.name = 'EngineRestartedError';
  }
}

/**
 * Calls `listener` each time the engine restarts after a crash, once the fresh instance can be
 * used (`await initEngine(...)` first to be sure). Languages loaded before are gone: forget them
 * and load them again on next use. Returns a function that removes the listener.
 */
export function onEngineReset(listener: () => void): () => void {
  resetListeners.add(listener);
  return () => resetListeners.delete(listener);
}

/** How many times the engine has restarted after a crash in this process. */
export function engineRestarts(): number {
  return generation;
}

function restartEngine(): void {
  // Detach the old instance's objects without calling into it (wasm-bindgen's own
  // `__destroy_into_raw` also unregisters their finalizers), so that neither they nor a
  // finalizer later free memory in the new instance.
  for (const ref of live) (ref.deref() as { __destroy_into_raw?: () => number } | undefined)?.__destroy_into_raw?.();
  live.clear();
  const module = wasm.__mitaiiReset();
  generation++;
  if (!module) {
    ready = undefined;
  } else {
    try {
      // Synchronous, so the very next call works. Should a host refuse to instantiate a large
      // module synchronously, the asynchronous path below takes over and `initEngine` waits for it.
      wasm.initSync({ module });
      ready = Promise.resolve();
    } catch {
      ready = init({ module_or_path: module });
    }
  }
  for (const listener of resetListeners) {
    try {
      listener();
    } catch (error) {
      console.error('[mitaii engine] reset listener failed', error);
    }
  }
}

/** Panics inside the engine on purpose, for tests of the recovery. Always throws. */
export function crashEngineForTesting(): never {
  guarded(() => wasm.crashForTesting());
  throw new Error('the engine did not crash');
}

// ------------------------------------------------------------------ scheduling

export type Rating = 'again' | 'hard' | 'good' | 'easy';
export const RATINGS: readonly Rating[] = ['again', 'hard', 'good', 'easy'];

/** What the scheduler remembers about a card between reviews. Times are epoch milliseconds. */
export interface CardMemory {
  stability: number;
  difficulty: number;
  stabilityFast: number;
  lastReview: number;
  due: number;
  reps: number;
  lapses: number;
}

export interface Outcome {
  rating: Rating;
  memory: CardMemory;
  intervalDays: number;
}

export interface Scheduler {
  /** The result of each possible answer, in the order again, hard, good, easy. */
  outcomes(card: CardMemory | undefined, now: number): Outcome[];
  review(card: CardMemory | undefined, rating: Rating, now: number): CardMemory;
  /** Estimated chance (0 to 1) of recalling the card at `now`. */
  retrievability(card: CardMemory, now: number): number;
  /** SRS-23: the coming days' reviews and new cards, simulated (see the Rust `Scheduler::simulate`). */
  simulate(plan: WorkloadPlan): WorkloadDay[];
}

/** What `Scheduler.simulate` simulates. */
export interface WorkloadPlan {
  /** Memory of every card under review; `due` says when each is next shown. */
  cards: CardMemory[];
  /** Start of the first day (epoch ms). */
  todayStart: number;
  days: number;
  /** New cards a day; fractions add up over days. */
  newPerDay?: number;
  /** New cards there are; absent for no limit. */
  newAvailable?: number;
  /** Share of first answers that are "again" (default 0.3). */
  freshAgain?: number;
  /** Seed of the simulated answers. */
  seed?: number;
}

export interface WorkloadDay {
  /** Answers to cards already introduced, extra tries after a miss included. */
  reviews: number;
  /** Cards answered for the first time. */
  fresh: number;
  /** Reviews answered "again". */
  lapses: number;
}

/**
 * @param retention target share of reviews answered correctly (0.7 to 0.99)
 * @param parameters the learner's fitted FSRS weights; empty for the defaults
 */
export function createScheduler(retention = 0.9, parameters: number[] = []): Scheduler {
  // Remade in a fresh engine after a crash: it holds only its settings.
  let inner = track(guarded(() => new wasm.SrsScheduler(new Float32Array(parameters), retention)));
  let made = generation;
  const current = () => {
    if (made !== generation) {
      inner = track(guarded(() => new wasm.SrsScheduler(new Float32Array(parameters), retention)));
      made = generation;
    }
    return inner;
  };
  const json = (card: CardMemory | undefined) => (card ? JSON.stringify(card) : undefined);
  return {
    outcomes: (card, now) => JSON.parse(guarded(() => current().outcomes(json(card), now))) as Outcome[],
    review: (card, rating, now) => JSON.parse(guarded(() => current().review(json(card), rating, now))) as CardMemory,
    retrievability: (card, now) => guarded(() => current().retrievability(JSON.stringify(card), now)),
    simulate: (plan) => JSON.parse(guarded(() => current().simulate(JSON.stringify(plan)))) as WorkloadDay[],
  };
}

/** SRS-29: the review day the learner is on (see the Rust `srs::day`). */
export interface ReviewDay {
  /** The local date it is named after, as days since 1970-01-01. */
  day: number;
  /** When it began (epoch ms). */
  start: number;
  /** When the next day begins where the learner is now. */
  end: number;
  /** The last time it was looked at. */
  seen: number;
}

/**
 * SRS-29: the review day at `now`, for a clock `offsetMinutes` ahead of UTC and a day turning over
 * at `cutoffHour`, given the day remembered from before: it never goes back when travelling west,
 * keeps its start, and a new one starts after the last moment the one before was seen.
 */
export function reviewDay(now: number, offsetMinutes: number, cutoffHour: number, last?: ReviewDay): ReviewDay {
  return JSON.parse(guarded(() => wasm.reviewDay(now, Math.round(offsetMinutes), Math.max(0, Math.min(23, Math.round(cutoffHour))), last ? JSON.stringify(last) : undefined))) as ReviewDay;
}

// -------------------------------------------------------------------- language

/**
 * Runs an engine call. A bug in the engine surfaces as a bare WebAssembly trap
 * ("unreachable"); this turns it into an error that says what happened.
 */
function guarded<T>(call: () => T): T {
  try {
    return call();
  } catch (error) {
    if (!(error instanceof WebAssembly.RuntimeError)) throw error;
    let reason = '';
    try {
      reason = wasm.takePanic();
    } catch {
      // The module is past saving; the trap's own message will have to do.
    }
    // This call is lost, but the next one runs in a fresh instance (PLAT-21).
    try {
      restartEngine();
    } catch (restartError) {
      console.error('[mitaii engine] could not restart after a crash', restartError);
    }
    throw new Error(`the language engine crashed: ${reason || error.message}`, { cause: error });
  }
}

/** The file a language's dictionary is shipped as, and the manifest copied next to it. */
export const PACK_FILE = 'dictionary.pack';
export const MANIFEST_FILE = 'dictionary.json';

/** Lines handed to the engine per call. */
const ANALYZE_CHUNK = 256;

/** One language, ready to analyse text. */
export interface Language {
  readonly lang: string;
  readonly manifest: PackManifest;
  /** Which analyser is in use: the language's own, or `generic` when it has none or its tokeniser files were not given. */
  readonly analyzer: 'de' | 'ja' | 'zh' | 'generic';
  /** Splits each line into tokens and attaches dictionary entries. */
  analyze(lines: string[]): Token[][];
  /**
   * W57 (LANG-37): `analyze`, with the furigana the source gives deciding the reading of the words under it:
   * one list per line of `{ start, end, reading }` (UTF-16 offsets into the line, reading in kana).
   */
  analyzeWithReadings?(lines: string[], readings: ReadingHint[][]): Token[][];
  /** The entries with these ids; unknown ids are skipped. */
  entries(ids: number[]): Entry[];
  /**
   * W60 (KNOW-15): the knowledge item of each entry ("" for an unknown id). Words written alike have one each: the
   * main one the plain key ("See|noun"), the others with what tells them apart ("See|noun|f").
   */
  itemKeys(ids: number[]): string[];
  /** Entries listed under each written form; forms with no entry are absent. */
  lookup(keys: string[]): Map<string, Entry[]>;
  /** True when the dictionary lists this written form. */
  has(key: string): boolean;
  /** What the engine offers for this language with the files it was given: support tier, tokeniser, readings. */
  info(): LanguageInfo;
  /**
   * Yomitan-style lookup at a cursor: the longest text starting at UTF-16 `offset` that the dictionary knows,
   * inflected forms included, independent of how `analyze` split the line. Works on any text, such as a web
   * page's (only a window around the cursor is read). Undefined when the cursor is not on a letter or nothing
   * matches. Spaced languages start at the word under the cursor (phrases first, then the word, then its longest
   * known piece); Japanese and Chinese start at the character under the cursor.
   */
  lookupAt(text: string, offset: number): LookupResult | undefined;
  /** The tokens of `line` with the text between UTF-16 offsets `start` and `end` made one word (the learner dragged across it). */
  resplit(line: string, start: number, end: number): Token[];
  /**
   * Sets the spans the learner marked as words; `analyze` keeps each one together wherever it occurs (which also
   * splits a word the analyser joined). Replaces the previous list. Set it again after reloading the language.
   */
  setUserWords(words: string[]): void;
  /**
   * DICT-18: searches the dictionary by written form, reading, romaji (Japanese) or pinyin (Chinese), `*` and `?`
   * patterns, or meaning. Meanings are looked for in `meanings` when given (a gloss file loaded with `loadLanguage`,
   * such as the learner's own language's), else in this pack's own meanings. The first search builds an index in
   * memory (a few hundred milliseconds for the biggest pack); `prepareSearch` builds it ahead.
   */
  search(query: string, limit?: number, meanings?: Language): SearchResult;
  /** Builds what `search` needs, so the first search is quick. */
  prepareSearch(meanings?: Language): void;
  /** Releases the language's memory. The object must not be used afterwards. */
  free(): void;
}

/** The engine's own object behind each loaded language, for calls that take another language. */
const innerOf = new WeakMap<Language, () => wasm.Language>();

/**
 * Loads a language from its files. Nothing is installed or copied to a
 * database: the pack is used as it is.
 *
 * @param pack contents of `dictionary.pack`
 * @param tokenizer for packs whose manifest lists tokeniser files: each file's
 *   contents by name. Without them the language falls back to generic
 *   analysis.
 */
export function loadLanguage(pack: Uint8Array, tokenizer?: Record<string, Uint8Array>): Language {
  const builder = track(guarded(() => new wasm.LanguageBuilder(pack)));
  for (const [name, bytes] of Object.entries(tokenizer ?? {})) guarded(() => builder.addTokenizerFile(name, bytes));
  const loaded = track(guarded(() => builder.build()));
  const made = generation;
  // A language lives in the instance that loaded it; after a crash it has to be loaded again.
  const inner = () => {
    if (made !== generation) throw new EngineRestartedError();
    return loaded;
  };
  const manifest = JSON.parse(inner().manifest()) as PackManifest;
  const language: Language = {
    lang: manifest.lang,
    manifest,
    analyzer: inner().analyzer() as Language['analyzer'],
    analyze: (lines) => {
      // A whole subtitle track may arrive at once. Passing it on in pieces keeps the
      // engine's peak memory flat, and costs nothing: it remembers lookups between calls.
      const out: Token[][] = [];
      for (let at = 0; at < lines.length; at += ANALYZE_CHUNK) {
        const chunk = JSON.stringify(lines.slice(at, at + ANALYZE_CHUNK));
        out.push(...(JSON.parse(guarded(() => inner().analyze(chunk))) as Token[][]));
      }
      return out;
    },
    analyzeWithReadings: (lines, readings) => JSON.parse(guarded(() => inner().analyzeWithReadings(JSON.stringify(lines), JSON.stringify(readings)))) as Token[][], // W57
    entries: (ids) => JSON.parse(guarded(() => inner().entries(new Uint32Array(ids)))) as Entry[],
    itemKeys: (ids) => JSON.parse(guarded(() => inner().itemKeys(new Uint32Array(ids)))) as string[], // W60
    lookup: (keys) => new Map(Object.entries(JSON.parse(guarded(() => inner().lookup(JSON.stringify(keys)))) as Record<string, Entry[]>)),
    has: (key) => guarded(() => inner().has(key)),
    info: () => JSON.parse(guarded(() => inner().info())) as LanguageInfo,
    lookupAt: (text, offset) => (JSON.parse(guarded(() => inner().lookupAt(text, offset))) as LookupResult | null) ?? undefined,
    resplit: (line, start, end) => JSON.parse(guarded(() => inner().resplit(line, start, end))) as Token[],
    setUserWords: (words) => guarded(() => inner().setUserWords(JSON.stringify(words))),
    search: (query, limit = 50, meanings) => {
      const other = meanings && innerOf.get(meanings);
      return JSON.parse(guarded(() => (other ? inner().searchWith(query, limit, other()) : inner().search(query, limit)))) as SearchResult;
    },
    prepareSearch: (meanings) => {
      const other = meanings && innerOf.get(meanings);
      guarded(() => (other ? inner().prepareSearchWith(other()) : inner().prepareSearch()));
    },
    free: () => {
      if (made === generation) loaded.free();
    },
  };
  innerOf.set(language, inner);
  return language;
}

/**
 * What the engine offers for `lang` (a BCP 47 tag) before anything is loaded: support tier, tokeniser, readings.
 * The engine is the single source of truth for tiers.
 * @param hasPack a dictionary pack for the language is installed
 * @param hasTokenizer its tokeniser files are installed too (Japanese and Chinese need them)
 */
export function languageInfo(lang: string, hasPack: boolean, hasTokenizer = hasPack): LanguageInfo {
  return JSON.parse(guarded(() => wasm.languageInfo(lang, hasPack, hasTokenizer))) as LanguageInfo;
}

/** Word splitting alone, for a language that has no dictionary pack yet. */
export function splitWords(lines: string[]): Token[][] {
  return JSON.parse(guarded(() => wasm.splitWords(JSON.stringify(lines)))) as Token[][];
}

/**
 * W56: word splitting for a language that has no pack yet, with what the engine knows of the language without
 * a dictionary: normalised item keys (LANG-15) and the romanisation of its script (LANG-11). Engines before wave 11
 * split as `splitWords` does.
 */
export function splitWordsIn(lang: string, lines: string[]): Token[][] {
  const fn = (wasm as unknown as { splitWordsIn?: (lang: string, lines: string) => string }).splitWordsIn;
  if (!fn) return splitWords(lines);
  return JSON.parse(guarded(() => fn(lang, JSON.stringify(lines)))) as Token[][];
}

/** A meaning short enough for the quick popup. */
export function shortGloss(entry: Entry, maxLength = 80): string {
  return guarded(() => wasm.shortGloss(JSON.stringify(entry), maxLength));
}

// ------------------------------------------------------------------- knowledge

export function emptyRecord(lang: string, key: string, at: number): KnowledgeRecord {
  return JSON.parse(guarded(() => wasm.emptyRecord(lang, key, at))) as KnowledgeRecord;
}

/**
 * True when `event` cannot be applied to `record` alone and the item's log must be replayed with
 * it (`replayEvents`): an undo or card removal (`needsHistory`), or a lookup that may take the
 * place of a glance moments before it (a hover then a click is one look; `visitMs` in the rules).
 */
export function eventNeedsHistory(record: KnowledgeRecord | undefined, event: KnowledgeEvent, rules?: KnowledgeRules): boolean {
  if (needsHistory(event)) return true;
  if (!record || event.type !== 'lookup') return false;
  return guarded(() => wasm.eventNeedsHistory(JSON.stringify(record), JSON.stringify(event), rules && JSON.stringify(rules)));
}

/**
 * The record as it is after `event`. The record passed in is not changed. Throws for events that
 * cancel earlier ones (`undo`, `cardRemoved`) and for a lookup that may take a glance's place; see
 * `eventNeedsHistory`: replay the item's log with `replayEvents` instead.
 */
export function applyEvent(record: KnowledgeRecord, event: KnowledgeEvent, rules?: KnowledgeRules): KnowledgeRecord {
  return JSON.parse(guarded(() => wasm.applyEvent(JSON.stringify(record), JSON.stringify(event), rules && JSON.stringify(rules)))) as KnowledgeRecord;
}

/** Share of word tokens the learner is taken to know; ignored items do not count either way. */
export function comprehension(states: (KnowledgeState | undefined)[]): Comprehension {
  return JSON.parse(guarded(() => wasm.comprehension(JSON.stringify(states.map((s) => s ?? null))))) as Comprehension;
}

// ------------------------------------------------------------------- subtitles

/** Parses YouTube's `fmt=json3` caption format. Throws when the body is not JSON. */
export function parseYouTubeJson3(body: string): Cue[] {
  return JSON.parse(guarded(() => wasm.parseYouTubeJson3(body))) as Cue[];
}

/** Parses WebVTT or SubRip (SRT). */
export function parseVttOrSrt(body: string): Cue[] {
  return JSON.parse(guarded(() => wasm.parseVttOrSrt(body))) as Cue[];
}

/** Strips markup (VTT/SRT tags, ASS override blocks) and tidies white space. */
export function cleanText(text: string): string {
  return guarded(() => wasm.cleanText(text));
}

// -------------------------------------------------------------- subtitle files

/**
 * Decodes a subtitle file to text: byte-order mark, UTF-16 without one, UTF-8, otherwise the legacy
 * encoding detected from the bytes (Mozilla's detector).
 * @param hint the subtitle's language (`de`, `ja`, `zh-TW`, ...) or a country domain (`cn`); it decides
 *   between encodings the bytes fit equally well, e.g. GBK and Big5.
 */
export function decodeSubtitleBytes(bytes: Uint8Array, hint?: string): DecodedText {
  return JSON.parse(guarded(() => wasm.decodeSubtitleBytes(bytes, hint))) as DecodedText;
}

/**
 * Parses subtitle text in any supported format, recognised by content; the file name is only a hint.
 * Throws when the text is not a subtitle format the engine reads.
 * @param options.framerate frames per second for frame-timed files (MicroDVD); otherwise the file's own
 *   or 23.976, reported in `framerateAssumed`.
 */
export function parseSubtitles(text: string, filename?: string, options: { framerate?: number } = {}): ParsedSubtitles {
  return JSON.parse(guarded(() => wasm.parseSubtitles(text, filename, options.framerate))) as ParsedSubtitles;
}

/** `decodeSubtitleBytes` and `parseSubtitles` in one call. Throws for archives: list them first. */
export function readSubtitleFile(bytes: Uint8Array, filename?: string, options: { lang?: string; framerate?: number } = {}): SubtitleFile {
  return JSON.parse(guarded(() => wasm.readSubtitleFile(bytes, filename, options.lang, options.framerate))) as SubtitleFile;
}

/** The kind of archive the bytes are, or undefined for anything else. */
export function archiveKind(bytes: Uint8Array): ArchiveKind | undefined {
  return (guarded(() => wasm.archiveKind(bytes)) ?? undefined) as ArchiveKind | undefined;
}

/** Files in a zip, gzip or tar(.gz) archive. Throws a clear error for RAR, 7-Zip, bzip2 and xz. */
export function listArchive(bytes: Uint8Array): ArchiveEntry[] {
  return JSON.parse(guarded(() => wasm.listArchive(bytes))) as ArchiveEntry[];
}

/** One file from an archive, by the name `listArchive` gave. At most 64 MB. */
export function extractArchive(bytes: Uint8Array, name: string): Uint8Array {
  return guarded(() => wasm.extractArchive(bytes, name));
}

/** Every cue (and word) moved by `offsetMs`; positive is later. */
export function shiftCues(cues: Cue[], offsetMs: number): Cue[] {
  return JSON.parse(guarded(() => wasm.shiftCues(JSON.stringify(cues), offsetMs))) as Cue[];
}

/** Every time stretched by `ratio` around `anchorMs`: `t → anchor + (t − anchor) × ratio`. See `framerateRatio`. */
export function retimeCues(cues: Cue[], ratio: number, anchorMs = 0): Cue[] {
  return JSON.parse(guarded(() => wasm.retimeCues(JSON.stringify(cues), ratio, anchorMs))) as Cue[];
}

/**
 * Synchronises `cues` to a reference track in any language (the stream's own track, or YouTube's
 * auto-captions): framerate, offset, and different offsets where the cut differs. Only timing is
 * compared. Sound descriptions such as "[music]" are ignored on both sides.
 */
export function alignToReference(cues: Cue[], reference: Cue[], options?: AlignOptions): Alignment {
  return JSON.parse(
    guarded(() => wasm.alignToReference(JSON.stringify(cues), JSON.stringify(reference), options && JSON.stringify(options))),
  ) as Alignment;
}

/** Synchronises `cues` to spans of detected speech (see `detectSpeech` and `createSpeechDetector`). */
export function alignToSpeech(cues: Cue[], spans: SpeechSpan[], options?: AlignOptions): Alignment {
  return JSON.parse(
    guarded(() => wasm.alignToSpeech(JSON.stringify(cues), JSON.stringify(spans), options && JSON.stringify(options))),
  ) as Alignment;
}

/** W63 (ACQ-23): how well `cues` fit the `speech` found in the stretches `heard` so far, and where they would fit. */
export function checkHeard(cues: Cue[], heard: SpeechSpan[], speech: SpeechSpan[]): HeardCheck {
  return JSON.parse(guarded(() => wasm.checkHeard(JSON.stringify(cues), JSON.stringify(heard), JSON.stringify(speech)))) as HeardCheck;
}

/** The cues moved as an alignment says; each line moves as a whole, by the segment it starts in. */
export function applyAlignment(cues: Cue[], alignment: Alignment): Cue[] {
  return JSON.parse(guarded(() => wasm.applyAlignment(JSON.stringify(cues), JSON.stringify(alignment)))) as Cue[];
}

/**
 * Spans of speech in a whole recording: mono samples in [-1, 1] at `sampleRate` Hz, from time 0.
 * The first 320 ms are not reported (the detector settles in that time).
 */
export function detectSpeech(samples: Float32Array, sampleRate: number): SpeechSpan[] {
  return JSON.parse(guarded(() => wasm.detectSpeech(samples, sampleRate))) as SpeechSpan[];
}

/** Finds speech in audio fed as it plays. */
export interface SpeechDetector {
  /** Feeds more mono samples in [-1, 1], continuing in time from the last call; returns spans completed so far. */
  push(samples: Float32Array): SpeechSpan[];
  /** Ends the audio; returns the spans still open. */
  finish(): SpeechSpan[];
  /** Starts over at `atMs` (after a seek); speech in progress is dropped. */
  reset(atMs: number): void;
  /** Releases the detector's memory. The object must not be used afterwards. */
  free(): void;
}

export function createSpeechDetector(sampleRate: number): SpeechDetector {
  // After an engine crash the detector is remade and starts over: speech in progress is lost.
  let inner = track(guarded(() => new wasm.SpeechDetector(sampleRate)));
  let made = generation;
  const current = () => {
    if (made !== generation) {
      inner = track(guarded(() => new wasm.SpeechDetector(sampleRate)));
      made = generation;
    }
    return inner;
  };
  return {
    push: (samples) => JSON.parse(guarded(() => current().push(samples))) as SpeechSpan[],
    finish: () => JSON.parse(guarded(() => current().finish())) as SpeechSpan[],
    reset: (atMs) => guarded(() => current().reset(atMs)),
    free: () => {
      if (made === generation) inner.free();
    },
  };
}

// ------------------------------------------------- knowledge: log and reasons

/**
 * Rebuilds an item's record from its whole log (KNOW-02): every event stored for it, in any order
 * (they are taken in time order). Extra fields such as `lang` and `key` are ignored, and entries
 * of a kind this engine does not know are skipped. Undefined when nothing usable was given.
 */
export function replayEvents(lang: string, key: string, events: readonly object[], rules?: KnowledgeRules): KnowledgeRecord | undefined {
  const json = guarded(() => wasm.replayEvents(lang, key, JSON.stringify(events), rules && JSON.stringify(rules)));
  return (JSON.parse(json) as KnowledgeRecord | null) ?? undefined;
}

/**
 * The `card` events an item's word cards stand for that its log lacks (DATA-02): one when a card was
 * made and one per answer, as live reviews record them; a logged card event at the same time is the
 * same answer. `log` is the item's stored entries, `cards` its word cards. In time order.
 */
export function cardHistoryEvents(log: readonly object[], cards: readonly CardHistory[]): Extract<KnowledgeEvent, { type: 'card' }>[] {
  return JSON.parse(guarded(() => wasm.cardHistoryEvents(JSON.stringify(log), JSON.stringify(cards)))) as Extract<KnowledgeEvent, { type: 'card' }>[];
}

/**
 * Why an item is in its state, in plain words, and the undo for an automatic change (KNOW-14).
 * @param record the item's record; undefined when it has none
 * @param autoIgnore the word's class from `classifyTokens`, to mention that it is not counted
 */
export function explainState(record: KnowledgeRecord | undefined, autoIgnore?: AutoIgnore | null): Explanation {
  return JSON.parse(
    guarded(() => wasm.explainState(record && JSON.stringify(record), autoIgnore ?? undefined)),
  ) as Explanation;
}

// W35 (KNOW-11, KNOW-22): forgetting and the weekly sweep.

/**
 * `explainState` at a moment (KNOW-22): also gives `pNow`, the estimate after forgetting, and says
 * when a word only taken as known has not been met for so long that it may be fading (`fading`,
 * `idleDays`). The learner's own marks are never said to fade.
 */
export function explainStateAt(record: KnowledgeRecord | undefined, autoIgnore: AutoIgnore | null | undefined, now: number, rules?: KnowledgeRules): Explanation {
  return JSON.parse(
    guarded(() => wasm.explainStateAt(record && JSON.stringify(record), autoIgnore ?? undefined, now, rules && JSON.stringify(rules))),
  ) as Explanation;
}

/** How much of each record's estimate is left at `now` (KNOW-22), one `Decay` per record. */
export function decayOf(records: readonly KnowledgeRecord[], now: number, rules?: KnowledgeRules): Decay[] {
  if (!records.length) return [];
  return JSON.parse(guarded(() => wasm.decayOf(JSON.stringify(records), now, rules && JSON.stringify(rules)))) as Decay[];
}

/**
 * The words to offer in the weekly known-word sweep (KNOW-11), at most `limit`: words seen often
 * with no lookup (most recently taken as known first), then words taken as known that are fading.
 * Confirmed words never come back. Pass only known, unconfirmed records to keep the call small.
 */
export function sweepCandidates(records: readonly KnowledgeRecord[], now: number, rules?: KnowledgeRules, limit = 50): SweepItem[] {
  if (!records.length) return [];
  return JSON.parse(guarded(() => wasm.sweepCandidates(JSON.stringify(records), now, rules && JSON.stringify(rules), limit))) as SweepItem[];
}

/**
 * The event recording a sweep answer (KNOW-11): `known` confirms the word (a `mark`), otherwise the
 * change that took it as known is undone (an `undo`). Undefined when the record is no longer an
 * assumption.
 */
export function sweepAnswer(record: KnowledgeRecord, known: boolean, at: number): KnowledgeEvent | undefined {
  return (JSON.parse(guarded(() => wasm.sweepAnswer(JSON.stringify(record), known, at))) as KnowledgeEvent | null) ?? undefined;
}

/** Names, numbers, interjections and junk in analysed lines (KNOW-18): a class or null for each token. */
export function classifyTokens(lines: Token[][]): (AutoIgnore | null)[][] {
  return JSON.parse(guarded(() => wasm.classifyTokens(JSON.stringify(lines)))) as (AutoIgnore | null)[][];
}

/**
 * How much of these analysed lines the learner understands (KNOW-18): the share of word
 * occurrences that are known, leaving out ignored words and, unless the learner marked them,
 * names, numbers, interjections and junk.
 * @param records the learner's records by item key (as `knowledgeFor` returns them); missing keys have none
 */
export function linesComprehension(lines: Token[][], records: ReadonlyMap<string, KnowledgeRecord> | Readonly<Record<string, KnowledgeRecord>>): Comprehension {
  const byKey = records instanceof Map ? Object.fromEntries(records) : records;
  return JSON.parse(guarded(() => wasm.linesComprehension(JSON.stringify(lines), JSON.stringify(byKey)))) as Comprehension;
}

// ------------------------------------------- W34: subtitle cleanup, bilingual files

/** What `cleanupCues` removes (SUB-72); every option off leaves the text alone. */
export interface CleanupOptions {
  /** Notes in brackets for the hard of hearing: `[door slams]`, `(laughs)`, `（拍手）`. */
  hearingImpaired?: boolean;
  /** A speaker's name in capitals at the start of a line: `JOHN: Hello`. */
  speakers?: boolean;
  /** Music symbols (♪ ♫ ♬ ♩); the lyrics stay. */
  music?: boolean;
}

/** Cues with the chosen kinds of text removed; cues with nothing spoken left are dropped. The input is not changed. */
export function cleanupCues(cues: Cue[], options: CleanupOptions): Cue[] {
  return JSON.parse(guarded(() => wasm.cleanupCues(JSON.stringify(cues), JSON.stringify(options)))) as Cue[];
}

export type Script = 'latin' | 'cyrillic' | 'greek' | 'cjk' | 'hangul' | 'arabic' | 'hebrew' | 'thai' | 'devanagari';

/** One language of a bilingual file. */
export interface ScriptPart {
  script: Script;
  /** Set when the script tells the language (`zh`, `ja`, `ko`…); otherwise guess it from the text. */
  lang?: string;
  cues: Cue[];
}

export interface BilingualSplit {
  /** The language with more lines first. */
  parts: [ScriptPart, ScriptPart];
  /** Share of the second language's lines shown together with the first's, 0–1. */
  pairedShare: number;
}

/** A bilingual file (Chinese above English, or two cues at once) split by script (ACQ-29); null for a file in one language. */
export function splitBilingual(cues: Cue[]): BilingualSplit | null {
  return JSON.parse(guarded(() => wasm.splitBilingual(JSON.stringify(cues)))) as BilingualSplit | null;
}

// ------------------------------------------- W53: line normalisation (SUB-73)

/** Which line normalisation rules to apply (SUB-73); all off leaves the cues alone. */
export interface NormaliseOptions {
  /** Join a line broken mid-sentence with the cue after it (a comma, a lower-case start or paired ellipses say so). */
  joinBroken?: boolean;
  /** Split cues too long to read at a sentence or clause boundary, timed by length (or the words' own times). */
  splitLong?: boolean;
  /** Tidy spaces between Japanese or Chinese phrases (one wide space; none in a file spaced word by word). */
  cjkSpaces?: boolean;
}

/** Cues with the chosen normalisation rules applied (SUB-73). The input is not changed. */
export function normaliseCues(cues: Cue[], options: NormaliseOptions): Cue[] {
  return JSON.parse(guarded(() => wasm.normaliseCues(JSON.stringify(cues), JSON.stringify(options)))) as Cue[];
}

// ------------------------------------------------- W54: knowing words, wave 11

/**
 * Compaction of one item's log (KNOW-26): which of its stored entries (in recorded order) to delete,
 * and the summaries to append instead. Exposures before `before` only; nothing else is touched.
 */
export function compactEvents(lang: string, key: string, events: readonly object[], before: number, rules?: KnowledgeRules): Compaction {
  return JSON.parse(guarded(() => wasm.compactEvents(lang, key, JSON.stringify(events), rules && JSON.stringify(rules), before))) as Compaction;
}

/** How well a word is read and caught by ear (KNOW-19). */
export function earChannels(record: KnowledgeRecord): EarChannels {
  return JSON.parse(guarded(() => wasm.earChannels(JSON.stringify(record)))) as EarChannels;
}

/** Words often missed by ear, most missed first (KNOW-27). */
export function missedByEar(records: readonly KnowledgeRecord[], limit = 50): MissedWord[] {
  return JSON.parse(guarded(() => wasm.missedByEar(JSON.stringify(records), limit))) as MissedWord[];
}

/** Reading and listening scores of analysed lines (LISTEN-02). */
export function titleScores(lines: Token[][], records: ReadonlyMap<string, KnowledgeRecord> | Readonly<Record<string, KnowledgeRecord>>): TitleScores {
  const byKey = records instanceof Map ? Object.fromEntries(records) : records;
  return JSON.parse(guarded(() => wasm.titleScores(JSON.stringify(lines), JSON.stringify(byKey)))) as TitleScores;
}

/** The keys of a line that get an `inferred` event when `lookedUp` is looked up (KNOW-08). */
export function inferenceTargets(lookedUp: string, line: readonly string[], records: ReadonlyMap<string, KnowledgeRecord>, at: number): string[] {
  return JSON.parse(guarded(() => wasm.inferenceTargets(lookedUp, JSON.stringify(line), JSON.stringify(Object.fromEntries(records)), at))) as string[];
}

/** The words a word's family hint may name, by rule (KNOW-20); compound parts are the caller's. */
export function familyRelatives(lang: string, key: string): FamilyRelative[] {
  return JSON.parse(guarded(() => wasm.familyRelatives(lang, key))) as FamilyRelative[];
}

/** A word's estimate lifted by its relatives', never to known (KNOW-20). */
export function familyEstimate(own: number, relatives: readonly number[]): number {
  return guarded(() => wasm.familyEstimate(own, JSON.stringify(relatives)));
}

// ------------------------------------------- W57: Japanese, Chinese and German in depth

/** A reading the source gives over part of a line (furigana), in UTF-16 offsets of the line (LANG-37). */
export interface ReadingHint {
  start: number;
  end: number;
  reading: string;
}
