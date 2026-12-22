/**
 * Types for the engine's data, and the few helpers a page needs on every
 * frame or keystroke.
 *
 * This file does not load WebAssembly, so content scripts can import it
 * freely. The helpers mirror functions in the Rust engine; the test suite
 * checks that the two agree.
 */

/** One subtitle line with its timing. */
export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
  /** Start time of each word when the source provides it (YouTube auto-captions do). */
  /** W53 (ACQ-08): `conf`, how sure speech recognition was of the word (0–1), where the source says. */
  words?: { text: string; startMs: number; conf?: number }[];
  /** The style the line is drawn in, for formats that name one (ASS/SSA): tells signs and songs from dialogue. */
  style?: string;
  /** Who says the line, for formats that name one (the ASS/SSA `Name` field). */
  speaker?: string;
  /** W63 (SUB-23): what the line is when it is not speech, for styled files (ASS/SSA). */
  role?: 'sign' | 'song';
  /** W63 (SUB-23): where the file puts the line, when not at the bottom in the middle. */
  place?: CuePlace;
  /** W61 (LANG-64): readings the file gives for characters of the line, in order (ruby, or kana in brackets). */
  ruby?: { base: string; reading: string }[];
}

/** Where a line goes in the picture (W63, SUB-23). */
export interface CuePlace {
  /** Which corner, edge or middle of the text sits at the place, as on a number pad (2: bottom middle, 8: top middle). */
  an: number;
  /** The point, as shares of the picture's width and height; without one, the edge of the picture `an` names. */
  x?: number;
  y?: number;
}

// ---------------------------------------------------------- subtitle files

/** Subtitle formats the engine reads. `json3` is YouTube's caption format; `ttml` covers DFXP, IMSC and SMPTE-TT. */
export type SubtitleFormat = 'srt' | 'vtt' | 'json3' | 'ass' | 'ssa' | 'ttml' | 'sbv' | 'subviewer' | 'microdvd' | 'mpl2';

/** How a file's encoding was decided: a byte-order mark, the shape of UTF-16, valid UTF-8, or statistical detection. */
export type EncodingSource = 'bom' | 'utf16Pattern' | 'utf8' | 'detected';

export interface DecodedText {
  text: string;
  /** WHATWG encoding name, e.g. `UTF-8`, `windows-1252`, `GBK`, `Big5`, `Shift_JIS`, `UTF-16LE`. */
  encoding: string;
  source: EncodingSource;
  /** True when some bytes were invalid in that encoding and became U+FFFD. */
  hadErrors: boolean;
}

export interface ParsedSubtitles {
  format: SubtitleFormat;
  /** Sorted by start; empty lines dropped, exact duplicates merged. */
  cues: Cue[];
  /** What was skipped, merged or assumed, in words, for showing to the user. */
  notes: string[];
  /** Frames per second used for frame-timed files (MicroDVD). */
  framerate?: number;
  /** True when that framerate is a guess (23.976): the timing may be stretched. */
  framerateAssumed: boolean;
}

export interface SubtitleFile extends ParsedSubtitles {
  encoding: string;
  encodingSource: EncodingSource;
}

export type ArchiveKind = 'zip' | 'gzip' | 'tar' | 'rar' | 'sevenZip' | 'bzip2' | 'xz';

export interface ArchiveEntry {
  /** Path inside the archive; pass it to `extractArchive`. */
  name: string;
  /** Uncompressed size in bytes. */
  size: number;
  /** True for subtitle file extensions outside macOS metadata folders. */
  isSubtitle: boolean;
}

/** A stretch of time, e.g. one where someone is speaking. Whole milliseconds. */
export interface SpeechSpan {
  startMs: number;
  endMs: number;
}

/** From `fromMs` (in the unaligned track's time) until the next segment, lines move by `offsetMs` after stretching. */
export interface AlignSegment {
  fromMs: number;
  offsetMs: number;
}

/** Aligned time = time × `ratio` + the offset of the segment the line starts in. */
export interface Alignment {
  /** Sorted by `fromMs`, never empty. More than one means the cuts differ. */
  segments: AlignSegment[];
  /** Framerate correction; 1 when none was needed. */
  ratio: number;
  /** 0 to 1: how much better than chance the lines fall on the reference. Around 0.6 and up is a convincing match. */
  confidence: number;
}

/** W63 (ACQ-23): subtitles against the speech heard so far (`checkHeard`). */
export interface HeardCheck {
  /** Lines belong at `time × ratio + offsetMs`. */
  offsetMs: number;
  ratio: number;
  /** How far the lines around the part heard move. */
  shiftMs: number;
  /** Agreement (−1 to 1) as the lines are, at the best place, and at the best place that is a different answer. */
  now: number;
  fit: number;
  next: number;
  heardMs: number;
  speechMs: number;
  /** Lines in the part heard, once moved. */
  lines: number;
  /** Clear enough to move the lines without asking. */
  sure: boolean;
  /** Enough was heard to say that no offset fits: the lines are not what is said. */
  unrelated: boolean;
}

export interface AlignOptions {
  /** Allow different offsets in different parts (different cuts). Default true. */
  split?: boolean;
  /** Reluctance to start a new segment, on alass's scale. Default 7; higher gives fewer segments. */
  splitPenalty?: number;
  /** Try the common framerate mismatches (23.976, 24, 25, 29.97, 30 fps). Default true. */
  detectFramerate?: boolean;
}

/**
 * The stretch that moves a subtitle timed for `subtitleFps` onto a video playing at `videoFps`,
 * for `retimeCues`. A 25 fps subtitle on a 23.976 fps video: about 1.0427.
 */
export function framerateRatio(subtitleFps: number, videoFps: number): number {
  return subtitleFps / videoFps;
}

/** One dictionary entry, in the format every language pack uses. */
export interface Entry {
  id: number;
  headword: string;
  /** Kana for Japanese, numbered pinyin for Chinese, IPA where available otherwise. */
  reading?: string;
  /** Other written forms: kanji variants, Traditional characters. */
  forms?: string[];
  /** Normalised parts of speech: noun, verb, adj, adv, particle, ... */
  pos: string[];
  senses: Sense[];
  /** Written forms that find this entry. Empty for entries read from a pack, whose index holds the keys. */
  keys: string[];
  /** True for words the source marks as common. */
  common?: boolean;
  /** Frequency rank in everyday text, 1 = the most common word; absent when the frequency list lacks the word. */
  freq?: number;
  /** The language the senses are written in, when it is not the pack's `glossLang` (set by the extension's gloss-language layer). */
  glossLang?: string;
  /** Language-specific facts: gender, plural, separable prefix, auxiliary, ... */
  info?: Record<string, string | string[]>;
}

export interface Sense {
  glosses: string[];
  tags?: string[];
}

/** Pack metadata: stored inside `dictionary.pack` and copied to `dictionary.json` next to it. */
export interface PackManifest {
  lang: string;
  version: string;
  glossLang: string;
  entryCount: number;
  /** File name of the dictionary, relative to the pack folder. */
  entries: string;
  tokenizer?: { engine: 'lindera'; dir: string; files: string[] };
  sources: PackSource[];
  /** Meanings in other languages, each in a file of its own next to the pack. */
  glosses?: GlossFile[];
}

/** Where a pack's data came from, and the terms it is shared under. */
export interface PackSource {
  name: string;
  license: string;
  url: string;
  version?: string;
  licenseUrl?: string;
  /** What mitaii uses it for. */
  usedFor?: string;
  /** Credit or notice the licence asks to be shown with the data. */
  attribution?: string;
}

/**
 * A file of meanings in another language: a dictionary pack whose entry n holds the senses of the
 * main pack's entry n; entries without senses have no meaning in this language.
 */
export interface GlossFile {
  lang: string;
  file: string;
  entryCount: number;
  sources: PackSource[];
}

/** A piece of a subtitle line: a word, or the punctuation and spaces between words. */
export interface Token {
  text: string;
  /** UTF-16 offsets into the line. */
  start: number;
  end: number;
  isWord: boolean;
  /** Dictionary form. */
  lemma?: string;
  reading?: string;
  pos?: string;
  /** Matching dictionary entries, best guess first. */
  entryIds?: number[];
  /** Short meaning for the quick popup. */
  gloss?: string;
  /** Identity of the thing the learner knows or doesn't: lemma plus reading or part of speech. */
  itemKey?: string;
  /** How the surface form breaks down: conjugation chain, compound parts. */
  parts?: TokenPart[];
  /** Index of the token this one belongs to (a separated verb prefix points at its verb). */
  partOf?: number;
  /**
   * The multi-word expression this word is part of ("auf jeden Fall", "よろしくお願いします", "不好意思").
   * Every word of the expression carries the same value; the words keep their own analysis too.
   */
  expression?: Expression;
  /**
   * Grammatical gender of a noun ("m", "f", "n", ...) from the pack's `gender` fact, for colouring nouns
   * in the line (LANG-23). The noun's own gender, also in the plural; a compound takes its last part's.
   */
  gender?: string;
  /**
   * Chinese: each character's tone as said in this line (1–4, 5 for the neutral tone), after the
   * tone-change rules: third tone before third tone, 不 and 一 (LANG-53). Absent when the reading does
   * not line up with the characters, and from engines before wave 7.
   * Thai (W62): one per syllable of `marked`: 1 high, 2 rising, 3 low, 4 falling, 5 middle.
   */
  tones?: number[];
  /** Chinese: the reading as said, when a tone change makes it differ from `reading` (你好: "ní hǎo"). */
  spoken?: string;
  /**
   * W56 (LANG-11): the word in Latin letters, for languages written in other scripts (Russian "privet", Korean
   * "hangugeo", Thai "paa-sǎa"), by the script's standard scheme or the dictionary's romanisation of the exact word.
   */
  roman?: string;
  /**
   * W62: what form of its word this is, as codes, likeliest first ("impf.sbj.1s", "gen.sg"; Korean endings joined
   * by "+"). Spanish, French, Russian, Korean, Arabic and Thai, with a pack from wave 12.
   */
  form?: string[];
  /** W62: the word with its marks: Russian stress (замо́к), Arabic vowels (كِتَاب); for Thai its syllables cut by "·". */
  marked?: string;
  /** W60 (LANG-26, LANG-39): how the word is ordinarily written, when the line writes it another way. */
  written?: Written;
  /** W60 (KNOW-15): other words are written the same: 'clear' when the line tells which is meant, else 'unsure'. */
  homograph?: 'clear' | 'unsure';
  /** W60 (DICT-22): the word of this line it forms a phrase with ("eine Entscheidung … treffen"). */
  partner?: Partner;
}

/** The ordinary writing of a word the line writes another way (W60). */
export interface Written {
  /** A spoken short form (*aufm*), the spelling before 1996 (*daß*), Swiss *ss*, or *ae* for *ä*. */
  kind:
    | 'short'
    | 'old'
    | 'swiss'
    | 'umlaut'
    /** W61, Chinese: 看看 and 看一看, 能不能, 哪儿. */
    | 'twice'
    | 'choice'
    | 'erhua'
    /** W61, Japanese: 人〻, 言ふ and 國, すっごーい, わかんねえ, だ、だめ (LANG-41). */
    | 'repeat'
    | 'oldSpelling'
    | 'drawn'
    | 'casual'
    | 'stammer';
  /** "auf dem", "dass". */
  word: string;
}

/** A verb and a noun that mean something of their own together (W60). */
export interface Partner {
  /** Index of the other word's token. */
  token: number;
  /** "eine Entscheidung treffen" */
  phrase: string;
  /** The same in one plain verb ("entscheiden"). */
  plain: string;
  gloss: string;
}

export interface TokenPart {
  text: string;
  /** What this piece contributes, e.g. "past", "causative", or a compound part's meaning. */
  label?: string;
  /** W62: what the piece does, as a code ("the", "obj.3sm", "past+formal"), for the pages to say in the learner's language. */
  form?: string;
  lemma?: string;
  /** A compound part's own knowledge item (absent for conjugation endings): colour each part by what the learner knows. */
  itemKey?: string;
  /** A compound part's dictionary entries, best guess first. */
  entryIds?: number[];
}

/** A dictionary phrase found across several words of a line. */
export interface Expression {
  /** UTF-16 offsets into the line, from the first word's start to the last word's end. */
  start: number;
  end: number;
  /** The expression as written in the line. */
  text: string;
  /** Its dictionary form. */
  lemma: string;
  reading?: string;
  /** Matching dictionary entries, best guess first. */
  entryIds: number[];
  gloss: string;
  /** The expression's own knowledge item, separate from its words'. */
  itemKey: string;
}

/** What a lookup at a cursor position found (`Language.lookupAt`). */
export interface LookupResult {
  /** UTF-16 offsets of the matched text in the text passed in. */
  start: number;
  end: number;
  /** The matched text as written. */
  text: string;
  /** Best first. */
  entries: Entry[];
  /** The dictionary form looked up, when it differs from the text ("食べる" for "食べさせられた"). */
  lemma?: string;
  /** What the inflection contributes, innermost first: "causative", "passive / potential", "past". */
  reasons?: string[];
}

/** How a dictionary search found an entry (DICT-18, `Language.search`). */
export type SearchHow = 'word' | 'form' | 'reading' | 'romaji' | 'pinyin' | 'meaning';

/** One entry a dictionary search found. */
export interface SearchHit {
  id: number;
  how: SearchHow;
  /** The written form, reading or pinyin that matched; for a meaning, the query. */
  matched: string;
  /** What was typed matched in full (not only the start of a form, or a word inside a meaning). */
  exact: boolean;
  /** For a meaning: the sense it was found in. */
  sense?: number;
  /** The knowledge item of the entry, keyed as the analyser keys words. */
  itemKey: string;
}

/** What a dictionary search found, best first. */
export interface SearchResult {
  hits: SearchHit[];
  /** Entries found in all, before the limit. */
  total: number;
  /** The query had `*` or `?`. */
  wildcard: boolean;
}

/**
 * How well mitaii supports a language. `full`: a dedicated analyser and curated dictionary; `good`: generic
 * word splitting with a dictionary pack; `basic`: splitting at spaces or by dictionary match, no pack.
 */
export type SupportTier = 'full' | 'good' | 'basic';

/** What the engine offers for a language (`languageInfo`, `Language.info`). */
export interface LanguageInfo {
  lang: string;
  tier: SupportTier;
  analyzer: 'de' | 'ja' | 'zh' | 'generic';
  /** How lines are split into words. */
  tokenizer: 'lindera-ipadic' | 'lindera-jieba' | 'unicode-words' | 'dictionary-match';
  /** The analyser needs tokeniser files from the pack. */
  needsTokenizerFiles: boolean;
  /** Words get readings to show above them. */
  hasReadings: boolean;
  readingKind?: 'kana' | 'pinyin' | 'ipa' | 'roman';
  /** Inflected forms are traced back to their dictionary form. */
  hasLemmas: boolean;
  /** Unknown compounds are split into known parts. */
  hasCompounds: boolean;
  /** Multi-word expressions are found. */
  hasExpressions: boolean;
  /** False for languages written without spaces between words. */
  spaced: boolean;
  /** W56 (LANG-07): `rtl` for languages written right to left (absent from engines before wave 11). */
  direction?: 'ltr' | 'rtl';
  /** W56 (LANG-11): the romanisation scheme's name, or `dictionary` when only the pack's own is shown. */
  romanization?: string;
}

/**
 * A compound is likely understandable without a lookup when the learner knows every part. Parts the learner
 * ignores count as understood, but at least one part must be known. `stateOf` gives the state of an item key,
 * undefined when it has no record. False for tokens without compound parts. Mirrors the engine's
 * `likelyUnderstandable`.
 */
export function likelyUnderstandable(token: Pick<Token, 'parts'>, stateOf: (itemKey: string) => KnowledgeState | undefined): boolean {
  const keys = (token.parts ?? []).map((p) => p.itemKey).filter((k): k is string => k !== undefined);
  if (keys.length === 0) return false;
  const states = keys.map(stateOf);
  return states.some((s) => s === 'known') && states.every((s) => s === 'known' || s === 'ignored');
}

export type KnowledgeState = 'new' | 'seen' | 'lookedUp' | 'learning' | 'known' | 'ignored';

export interface KnowledgeRecord {
  lang: string;
  key: string;
  state: KnowledgeState;
  /** True when the learner (or a mature flashcard) confirmed it, false when it is only assumed. */
  confirmed: boolean;
  exposures: number;
  glances: number;
  lookups: number;
  /** Times a confirmed-known item was looked up again. */
  lapses: number;
  firstSeen: number;
  lastSeen: number;
  updated: number;
  // Added with the evidence model (KNOW-02). Records stored before it lack them until rebuilt from
  // the log (see the extension's knowledge-rebuild.ts).
  /** Viewing sessions the item was seen in. */
  sessions?: number;
  /** Exposures since it was last looked up (or marked new, or a change was undone). */
  streak?: number;
  /** Sessions those exposures fell in. */
  streakSessions?: number;
  card?: CardStatus;
  /** Estimated probability, from 0 to 1, that the learner knows it. */
  pKnown?: number;
  /** What moved it into its current state; absent while it is new. */
  change?: KnowledgeChange;
  /** Automatic changes the learner took back. */
  undone?: number;
  /** Times a line with the item in it was not caught by ear (SUB-16); absent while none. Moves nothing else. */
  listenMisses?: number;
  // W54 (KNOW-19, KNOW-08): listening evidence and inference; absent while zero.
  /** Lines with the item heard before their text was shown (listen-first) or read aloud. */
  heard?: number;
  /** Reviews asked by ear answered right, and "again". */
  earPasses?: number;
  earFails?: number;
  /** Times another word of a line it was plain in was looked up (KNOW-08), and when the last was. */
  inferred?: number;
  inferredAt?: number;
}

/** Whether the item has a flashcard, and how far along it is. */
export type CardStatus = 'none' | 'learning' | 'mature';

/** What moved an item into its current state. */
export type KnowledgeCause =
  | 'exposure'
  | 'glance'
  | 'lookup'
  /** Taken as known by the vocabulary check (an `assumeKnown` event). */
  | 'assumedKnown'
  /** Seen often enough with no lookup (KNOW-10, only when `KnowledgeRules.assumeKnown` is on); offered in the weekly sweep. */
  | 'seenOften'
  | 'mark'
  | 'cardAdded'
  | 'cardMatured'
  | 'cardForgotten'
  | 'cardRemoved'
  | 'undo';

export interface KnowledgeChange {
  cause: KnowledgeCause;
  at: number;
  /** The state before the change. */
  from: KnowledgeState;
}

/** The knowledge rules that are a choice; records rebuilt with other rules reinterpret the same history. */
export interface KnowledgeRules {
  /** Take an item as known (unconfirmed) after enough exposures with no lookup (KNOW-10). Default false. */
  assumeKnown?: boolean;
  /** Default 8. */
  assumeKnownExposures?: number;
  /** Default 3. */
  assumeKnownSessions?: number;
  /** A pause this long between exposures starts a new session. Default 30 minutes. */
  sessionGapMs?: number;
  /**
   * A glance (the quick popup) at an assumed-known item drops the assumption. Default false (the
   * owner's decision): hovering a known word must not bring its underline back; a full lookup still
   * drops it.
   */
  glanceDropsAssumed?: boolean;
  /**
   * A glance followed by a lookup of the same item within this time (no other look, mark, card or
   * undo between) is one look: the lookup takes the glance's place, so hovering a word and then
   * clicking it counts once. Default 60 000 (one minute); 0 counts both.
   */
  visitMs?: number;
  /**
   * Forgetting (KNOW-22): days a word taken as known with no exposure behind it keeps 90% of its
   * estimate; each session it was seen in adds half as much again. Default 90 (**Assumed**).
   */
  stabilityDays?: number;
  /** An unconfirmed known word is "fading" below this share of its estimate. Default 0.85; 0 turns it off. */
  fadeBelow?: number;
}

/** How much of an item's estimate is left at a moment (KNOW-22). */
export interface Decay {
  /** Whole days since it was last met. */
  idleDays: number;
  /** Share of the estimate left, 0 to 1. */
  retention: number;
  /** The estimate now. */
  pNow: number;
  /** Taken as known but not confirmed, and not met for so long that it may be forgotten. */
  fading: boolean;
}

/** A word offered in the weekly known-word sweep (KNOW-11). */
export interface SweepItem {
  lang: string;
  key: string;
  /** Seen often with no lookup, or taken as known and fading. */
  reason: 'seenOften' | 'fading';
  /** Exposures since it was last looked up, and the sessions they fell in. */
  streak: number;
  streakSessions: number;
  exposures: number;
  sessions: number;
  /** When it was taken as known. */
  since: number;
  /** Days since it was last met. */
  idleDays: number;
  pNow: number;
}

/** Why a word is left out of comprehension figures without the learner having ignored it (KNOW-18). */
export type AutoIgnore = 'name' | 'number' | 'interjection' | 'junk';

/** Why an item is in its state (KNOW-14). */
export interface Explanation {
  state: KnowledgeState;
  confirmed: boolean;
  cause?: KnowledgeCause;
  /** When the change happened. */
  at?: number;
  /** One or two short sentences for the learner, e.g. "Seen 9 times in 3 sessions, never looked up." */
  text: string;
  /** Set when the change was automatic and can be taken back: see `undoEvent`. */
  undoOf?: number;
  pKnown: number;
  /** Set when the word is not counted in comprehension figures. */
  autoIgnore?: AutoIgnore;
  /** With `explainStateAt`: the estimate at that moment, after forgetting (KNOW-22). */
  pNow?: number;
  /** With `explainStateAt`: taken as known, but not met for so long that it may be fading; the text says so. */
  fading?: boolean;
  /** With `fading`: whole days since it was last met. */
  idleDays?: number;
}

export type KnowledgeEvent =
  /** The item was on screen while the learner was watching or reading. */
  | { type: 'exposure'; at: number }
  /** The quick popup stayed open long enough to be read. */
  | { type: 'glance'; at: number }
  /** The learner opened the full entry. */
  | { type: 'lookup'; at: number }
  /** The learner set the state by hand. */
  | { type: 'mark'; at: number; state: 'known' | 'ignored' | 'new' }
  /** A flashcard for the item was created or reviewed; `mature` once it is well learnt. */
  | { type: 'card'; at: number; mature: boolean }
  /** The learner took back the automatic change made at `of` (an `Explanation`'s `undoOf`). */
  | { type: 'undo'; at: number; of: number }
  /** The item's flashcard was deleted; a card that never matured is taken back entirely. */
  | { type: 'cardRemoved'; at: number }
  /** The vocabulary check took the item as known (unconfirmed); new or seen items with no card only. */
  | { type: 'assumeKnown'; at: number }
  /** A line with the item in it was not caught by ear ("Didn't catch that", SUB-16); only counted. */
  | { type: 'listenMiss'; at: number }
  // W54
  /** Exposures folded by compaction (KNOW-26): `count` exposures over `sessions` sessions from `at` to `last`. */
  | { type: 'exposures'; at: number; last: number; count: number; sessions?: number }
  /** The item was in a line heard before its text was shown, or read aloud (KNOW-19). */
  | { type: 'heard'; at: number }
  /** A review asked by ear was answered (KNOW-19). */
  | { type: 'earReview'; at: number; passed: boolean }
  /** Another word of a line it was plain in was looked up (KNOW-08): a small sign it was understood. */
  | { type: 'inferred'; at: number }
  /** Takes back the evidence event at `of` (an inference, a listening exposure) and nothing else. */
  | { type: 'withdraw'; at: number; of: number };

/** W54 (KNOW-19): how well a word is read and caught by ear. */
export type KnowLevel = 'well' | 'some' | 'notYet';

export interface EarChannels {
  reading: number;
  ear: number;
  readingLevel: KnowLevel;
  earLevel: KnowLevel;
  /** The ear figure rests on listening evidence of the word's own. */
  measured: boolean;
  heard: number;
  misses: number;
  earPasses: number;
  earFails: number;
}

/** W54 (KNOW-27): a word often missed by ear. */
export interface MissedWord {
  key: string;
  state: KnowledgeState;
  misses: number;
  earFails: number;
  heard: number;
  earPasses: number;
  /** Share of the times it was met that it was missed by ear. */
  missRate: number;
  ear: number;
  lastSeen: number;
}

/** W54 (LISTEN-02): a title's reading and listening scores. */
export interface TitleScores {
  reading: Comprehension;
  ear: { caught: number; total: number; ratio: number };
}

/** W54 (KNOW-20): a word the family hint may name. */
export interface FamilyRelative {
  key: string;
  lemma: string;
  link: 'part' | 'lemma' | 'derived';
}

/** W54 (KNOW-26): what compacting one item's log does to it. */
export interface Compaction {
  /** Positions, in the entries given, to delete. */
  drop: number[];
  /** Summaries to append. */
  add: KnowledgeEvent[];
}

/** One answer to a flashcard, as the knowledge model needs it. */
export interface CardReview {
  at: number;
  rating: 'again' | 'hard' | 'good' | 'easy';
  /** The card's stability, in days, after the answer. */
  stability: number;
}

/** A word card and its answers (DATA-02): `card` events for the word when it was made and per answer. */
export interface CardHistory {
  lang: string;
  /** The word's item key. */
  key: string;
  /** When the card was made. */
  created: number;
  reviews: CardReview[];
}

export interface Comprehension {
  known: number;
  total: number;
  ratio: number;
  /** Words left out: ignored by the learner, or names, numbers, interjections and junk. */
  excluded: number;
}

/** How long a popup must stay open before it counts as a glance. */
export const GLANCE_MS = 400;

/** Index of the cue showing at `timeMs`, or -1. Cues must be sorted by start time. */
export function findCueIndex(cues: Cue[], timeMs: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cues[mid]!;
    if (timeMs < c.startMs) hi = mid - 1;
    else if (timeMs >= c.endMs) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** True for lines that describe sound instead of speech, e.g. "[Musik]" or "♪". */
export function isNonSpeech(text: string): boolean {
  const t = text.trim();
  return /^[\[(（［【].*[\])）］】]$/.test(t) || /^[♪♫\s]+$/.test(t);
}

const MARKS: Record<string, string[]> = {
  a: ['ā', 'á', 'ǎ', 'à'], e: ['ē', 'é', 'ě', 'è'], i: ['ī', 'í', 'ǐ', 'ì'],
  o: ['ō', 'ó', 'ǒ', 'ò'], u: ['ū', 'ú', 'ǔ', 'ù'], ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ'],
};

/** Convert numbered pinyin ("shang4 ban1", "lu:4") to tone marks ("shàng bān", "lǜ"). */
export function pinyinMarks(numbered: string): string {
  return numbered
    .split(/\s+/)
    .map((syllable) => {
      const m = /^([a-zA-Zü:]+)([1-5])$/.exec(syllable);
      if (!m) return syllable;
      const body = m[1]!.replace(/u:/g, 'ü').replace(/v/g, 'ü');
      const tone = Number(m[2]);
      if (tone === 5) return body;
      const lower = body.toLowerCase();
      // Mark goes on a or e if present, on the o of "ou", otherwise on the last vowel.
      let at = lower.search(/[ae]/);
      if (at < 0) at = lower.indexOf('ou');
      if (at < 0) for (let i = lower.length - 1; i >= 0; i--) if ('iouü'.includes(lower[i]!)) { at = i; break; }
      if (at < 0) return body;
      const marked = MARKS[lower[at]!]![tone - 1]!;
      const ch = body[at] === lower[at] ? marked : marked.toUpperCase();
      return body.slice(0, at) + ch + body.slice(at + 1);
    })
    .join(' ');
}

/**
 * True for knowledge events that cancel earlier ones (`undo`, `cardRemoved`): they cannot be
 * applied to a record alone, only by replaying the item's whole log with them. A lookup can also
 * need the log, when it may take a glance's place: ask `eventNeedsHistory` with the record.
 */
export function needsHistory(event: KnowledgeEvent): boolean {
  return event.type === 'undo' || event.type === 'cardRemoved' || event.type === 'withdraw';
}

/** The event that takes back the change an explanation describes, or undefined when it cannot be undone. */
export function undoEvent(explanation: Pick<Explanation, 'undoOf'>, at = Date.now()): KnowledgeEvent | undefined {
  return explanation.undoOf === undefined ? undefined : { type: 'undo', at, of: explanation.undoOf };
}

// ------------------------------------------------------------------- zhuyin

const ZHUYIN_INITIALS: [string, string][] = [
  ['zh', 'ㄓ'], ['ch', 'ㄔ'], ['sh', 'ㄕ'], ['b', 'ㄅ'], ['p', 'ㄆ'], ['m', 'ㄇ'], ['f', 'ㄈ'], ['d', 'ㄉ'], ['t', 'ㄊ'],
  ['n', 'ㄋ'], ['l', 'ㄌ'], ['g', 'ㄍ'], ['k', 'ㄎ'], ['h', 'ㄏ'], ['j', 'ㄐ'], ['q', 'ㄑ'], ['x', 'ㄒ'], ['r', 'ㄖ'],
  ['z', 'ㄗ'], ['c', 'ㄘ'], ['s', 'ㄙ'],
];
const ZHUYIN_FINALS: Record<string, string> = {
  a: 'ㄚ', o: 'ㄛ', e: 'ㄜ', ai: 'ㄞ', ei: 'ㄟ', ao: 'ㄠ', ou: 'ㄡ', an: 'ㄢ', en: 'ㄣ', ang: 'ㄤ', eng: 'ㄥ', ong: 'ㄨㄥ',
  er: 'ㄦ', i: 'ㄧ', ia: 'ㄧㄚ', io: 'ㄧㄛ', ie: 'ㄧㄝ', iao: 'ㄧㄠ', iu: 'ㄧㄡ', ian: 'ㄧㄢ', in: 'ㄧㄣ', iang: 'ㄧㄤ',
  ing: 'ㄧㄥ', iong: 'ㄩㄥ', u: 'ㄨ', ua: 'ㄨㄚ', uo: 'ㄨㄛ', uai: 'ㄨㄞ', ui: 'ㄨㄟ', uan: 'ㄨㄢ', un: 'ㄨㄣ', uang: 'ㄨㄤ',
  v: 'ㄩ', ve: 'ㄩㄝ', van: 'ㄩㄢ', vn: 'ㄩㄣ',
};
const ZHUYIN_STANDALONE: Record<string, string> = {
  a: 'ㄚ', o: 'ㄛ', e: 'ㄜ', ai: 'ㄞ', ei: 'ㄟ', ao: 'ㄠ', ou: 'ㄡ', an: 'ㄢ', en: 'ㄣ', ang: 'ㄤ', eng: 'ㄥ', er: 'ㄦ',
  yi: 'ㄧ', ya: 'ㄧㄚ', yo: 'ㄧㄛ', ye: 'ㄧㄝ', yai: 'ㄧㄞ', yao: 'ㄧㄠ', you: 'ㄧㄡ', yan: 'ㄧㄢ', yin: 'ㄧㄣ', yang: 'ㄧㄤ',
  ying: 'ㄧㄥ', yong: 'ㄩㄥ', yu: 'ㄩ', yue: 'ㄩㄝ', yuan: 'ㄩㄢ', yun: 'ㄩㄣ', wu: 'ㄨ', wa: 'ㄨㄚ', wo: 'ㄨㄛ', wai: 'ㄨㄞ',
  wei: 'ㄨㄟ', wan: 'ㄨㄢ', wen: 'ㄨㄣ', wang: 'ㄨㄤ', weng: 'ㄨㄥ',
};
const TONE_MARKED: Record<string, [string, number]> = {};
for (const [plain, row] of Object.entries(MARKS)) row.forEach((m, i) => (TONE_MARKED[m] = [plain, i + 1]));

/** Letters and tone of a syllable written numbered or with marks; unmarked means the neutral tone. */
function lettersAndTone(syllable: string): [string, number] {
  const numbered = /^(.*)([1-5])$/u.exec(syllable);
  if (numbered) return [numbered[1]!, Number(numbered[2])];
  let tone = 5;
  let letters = '';
  for (const c of syllable) {
    const hit = TONE_MARKED[c.toLowerCase()];
    if (hit) {
      tone = hit[1];
      letters += hit[0];
    } else letters += c;
  }
  return [letters, tone];
}

function syllableZhuyin(syllable: string): string | undefined {
  const [raw, tone] = lettersAndTone(syllable);
  const letters = raw.toLowerCase().replace(/u:/g, 'v').replace(/ü/g, 'v');
  if (!/^[a-z]+$/.test(letters)) return undefined;
  let body: string;
  if (letters === 'r') body = 'ㄦ';
  else if (ZHUYIN_STANDALONE[letters] !== undefined) body = ZHUYIN_STANDALONE[letters]!;
  else {
    const initial = ZHUYIN_INITIALS.find(([i]) => letters.startsWith(i));
    if (!initial) return undefined;
    let rest = letters.slice(initial[0].length);
    if ('jqx'.includes(initial[0]) && rest.startsWith('u')) rest = 'v' + rest.slice(1);
    let final: string | undefined;
    if (rest === 'i' && ['zh', 'ch', 'sh', 'r', 'z', 'c', 's'].includes(initial[0])) final = '';
    else final = ZHUYIN_FINALS[rest];
    if (final === undefined) return undefined;
    body = initial[1] + final;
  }
  if (tone === 2) return body + 'ˊ';
  if (tone === 3) return body + 'ˇ';
  if (tone === 4) return body + 'ˋ';
  if (tone === 5 && letters !== 'r') return '˙' + body;
  return body;
}

/**
 * Pinyin, numbered ("zhong1 guo2") or with tone marks ("zhōng guó") as tokens carry it, to zhuyin
 * ("ㄓㄨㄥ ㄍㄨㄛˊ"). Syllables that are not pinyin are kept. Mirrors the engine's `pinyinToZhuyin`.
 */
export function pinyinToZhuyin(pinyin: string): string {
  return pinyin
    .split(/\s+/u)
    .filter((s) => s !== '')
    .map((s) => syllableZhuyin(s) ?? s)
    .join(' ');
}

/** The tone of each syllable (1 to 4, 5 neutral, 0 for what is not pinyin), for colouring pinyin by tone. */
export function pinyinTones(pinyin: string): number[] {
  return pinyin
    .split(/\s+/u)
    .filter((s) => s !== '')
    .map((s) => (syllableZhuyin(s) === undefined ? 0 : lettersAndTone(s)[1]));
}
