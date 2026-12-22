import { browser } from 'wxt/browser';
import type { PackInfo } from './packs/types.ts';
import type { Rating, ReadingHint } from '@mitaii/engine';
import type { Alignment, Cue, Entry, KnowledgeEvent, KnowledgeRecord, KnowledgeState, Token } from '@mitaii/engine/view';
import type { Card, CardView, MineRequest } from './cards.ts';
import { DEFAULT_APPEARANCE, type Appearance } from './overlay-appearance.ts';
import type { SearchOutcome } from './sources/search.ts';
import type { SubtitleQuery, SubtitleResult } from './sources/types.ts';
import type { TitleGuess } from './title-guess.ts';

/** Messages from pages and content scripts to the background service. */
export type Request =
  /** W61 (LANG-64): `readings`: each line's furigana from the source, which decide how its words are read. */
  | { type: 'analyze'; lang: string; lines: string[]; readings?: ReadingHint[][] }
  | { type: 'entries'; lang: string; ids: number[] }
  /** W54: `line`, the item keys of the line a lookup was made in (KNOW-08 sentence inference, SRS-16). */
  | { type: 'event'; lang: string; key: string; event: KnowledgeEvent; line?: string[] }
  | { type: 'exposures'; lang: string; keys: string[] }
  /** Marks many items at once (the end-of-episode sweep). */
  | { type: 'markItems'; lang: string; keys: string[]; state: 'known' | 'ignored' | 'new' }
  /** Lines up a subtitle track with a reference track of the same video (any language). */
  | { type: 'alignSubtitles'; cues: Cue[]; reference: Cue[] }
  | { type: 'packStatus'; lang: string }
  /** Parses a caption file (YouTube's json3 format) into timed lines. */
  | { type: 'cues'; body: string }
  | { type: 'mine'; card: MineRequest }
  | { type: 'unmine'; undo: MineUndo }
  | { type: 'reviewCounts'; lang: string }
  | { type: 'reviewQueue'; lang: string; extraNew?: number }
  | { type: 'cardView'; id: string }
  | { type: 'answer'; id: string; rating: Rating }
  | { type: 'undoAnswer'; logId: number }
  | { type: 'suspendCard'; id: string; suspended: boolean }
  | { type: 'openReviews' }
  /** Reads a subtitle file from disk or a download: decodes it and parses it. */
  | { type: 'readSubtitleFile'; base64: string; name: string }
  /** Parses subtitle text in any supported format. */
  | { type: 'parseSubtitles'; text: string; name?: string }
  /** Parses the pieces of a segmented track and joins them on one clock. */
  | { type: 'parseSegments'; segments: { text: string; shiftMs: number }[] }
  /** A content script reporting the state of the video it handles; null when it is gone. */
  | { type: 'sessionUpdate'; state: SessionState | null }
  /** Opens the subtitle manager for a tab: the sender's when no tab is given. */
  | { type: 'openSubtitleManager'; tabId?: number }
  /** Brings the registered any-site scripts in line with the granted site permissions, and starts them in a tab. */
  | { type: 'syncSites'; tabId?: number }
  /** From any-site scripts: is the site of the tab they run in turned on? */
  | { type: 'siteActive' }
  /** Turn a site (or, with `everywhere`, every site) on or off. */
  | { type: 'setSite'; host?: string; on: boolean; everywhere?: boolean }
  /** Searches the online subtitle sources the learner has allowed. */
  | { type: 'searchSubtitles'; query: SubtitleQuery }
  /** Downloads one search result and reads it like a file. */
  | { type: 'downloadSubtitle'; result: SubtitleResult; season?: number; episode?: number }
  /** W46 (reader): the states of these items, without recording anything. */
  | { type: 'states'; lang: string; keys: string[] };

export interface AnalyzeResult {
  lines: Token[][];
  /** Per token: names, numbers, interjections and junk, never counted or offered as words to learn (KNOW-18). */
  classes?: (string | null)[][];
  /** State of every item that appears in `lines`; absent means never met. */
  states: Record<string, KnowledgeState>;
  /** W54 (SRS-15): item keys in `lines` whose flashcard is due today, for a small dot; absent when none or turned off. */
  due?: string[];
}

export interface PackStatus {
  /** `none`: no pack exists for this language, only word splitting is available. */
  state: 'ready' | 'none';
  /** Where the pack comes from, whether a newer one or a download exists, and its progress (lib/packs). */
  pack?: PackInfo;
}

/** Everything needed to take a mined card back. */
export interface MineUndo {
  cardId: string;
  sceneId: string;
  /** The word's knowledge record before mining; null when there was none. */
  previous?: KnowledgeRecord | null;
}

export interface MineResult {
  /** `duplicate`: this word already has a card with this sentence, nothing was saved. */
  outcome: 'created' | 'sceneAdded' | 'duplicate';
  card: Card;
  /** The word's state after mining. */
  state?: KnowledgeState;
  undo?: MineUndo;
}

export interface ReviewCounts {
  /** Cards whose review is due now. */
  due: number;
  /** New cards that today's allowance still lets in. */
  fresh: number;
  /** New cards held back for later days. */
  waiting: number;
  total: number;
  reviewedToday: number;
  /** When the next card comes due, if none is due now. */
  nextDue?: number;
}

export interface ReviewQueue extends ReviewCounts {
  /** Card ids in the order to show them: due cards first, most at risk first, then new ones. */
  ids: string[];
}

export interface AnswerResult {
  card: Card;
  logId: number;
  /** The word's state after the answer. */
  state?: KnowledgeState;
}

export interface ParsedSubtitles {
  cues: Cue[];
  format: string;
  /** Text encoding the file was read in. */
  encoding?: string;
  /** Language guessed from the text, when it could be. */
  lang?: string;
  /** What reading skipped, merged or assumed, in words for the learner. */
  notes?: string[];
}

/** Where a subtitle track came from. */
export type SourceOrigin = 'site' | 'page' | 'network' | 'file' | 'online' | 'picture'; // picture: W31, read from the video's picture (lib/ocr)

export interface SourceInfo {
  id: string;
  label: string;
  lang?: string;
  origin: SourceOrigin;
  /** Number of lines, once loaded. */
  lines?: number;
  error?: string;
  // W34 (ACQ-13, SUB-76, ACQ-29, ACQ-21): optional, set by the session.
  /** What kind of track it is (made by people, closed captions, translated, speech recognition, on-screen text only). */
  kind?: import('./sources/track-choice.ts').TrackKind;
  /** Where the file is, when known: copies found by other routes are merged by it. */
  url?: string;
  /** Other routes the same track was found by (merged into this entry). */
  copies?: SourceOrigin[];
  /** The bilingual track this one was split from, by script. */
  partOf?: string;
  /** This track holds two languages; its parts are listed after it. */
  bilingual?: boolean;
  /** Loaded from what mitaii remembered for this title: chosen before, or fetched in advance. */
  remembered?: 'chosen' | 'prefetched';
}

export type SubtitleRole = 'subtitles' | 'translation';

/** What a content script reports about the video it handles, for the subtitle manager. */
export interface SessionState {
  title: string;
  pageUrl: string;
  sources: SourceInfo[];
  subtitles?: string;
  translation?: string;
  offsetMs: number;
  translationOffsetMs: number;
  message?: string;
  /** What the page seems to be playing, for searching subtitle sites. */
  guess?: TitleGuess;
  /** The site's own caption element is picked and hidden while ours show (SUB-63). */
  hidesSiteCaptions?: boolean;
  /** Other videos in the same frame the learner could switch to (SUB-60). */
  otherVideos?: number;
  // W34: optional, set by the session.
  /** Why each line shows the track it shows (ACQ-13). */
  choice?: Partial<Record<SubtitleRole, import('./sources/track-choice.ts').ChoiceReason>>;
  /** What this video is remembered under (ACQ-21, SUB-68). */
  memory?: import('./subtitle-memory/keys.ts').TitleIds;
  /** The video's length, for ranking search results by the file's length (ACQ-20). */
  durationMs?: number;
  /** The page's host, for settings kept per site (SUB-68). */
  host?: string;
  /** W53 (SUB-70): the learner's fixes to this title's lines, and how many no longer match the track showing. */
  fixes?: { count: number; missing: number };
  /** W53 (SUB-71): the track asked for with `session:export`, as a file. */
  exported?: { name: string; text: string };
  /** W63 (ACQ-23): comparing the lines with the sound is going on, and how far it is. */
  listening?: import('./watch/sync.ts').SyncProgress;
}

/** Commands from the subtitle manager to the content script of one frame. */
export type SessionCommand =
  | { type: 'session:state' }
  | { type: 'session:select'; role: SubtitleRole; id: string | null }
  /** W34 (ACQ-21): `result` and `query` say which online result a download is, so it is remembered for the title. */
  | { type: 'session:load'; role: SubtitleRole; label: string; origin: SourceOrigin; parsed: ParsedSubtitles; result?: SubtitleResult; query?: Pick<SubtitleQuery, 'title' | 'year' | 'season'> }
  | { type: 'session:offset'; role: SubtitleRole; ms: number }
  /** Let the learner point at the site's own captions to hide them on this site; `clear` shows them again. */
  | { type: 'session:hideSiteCaptions'; clear?: boolean }
  /** Move the subtitles to the next video in the same frame. */
  | { type: 'session:nextVideo' }
  /** W53 (SUB-71): the lines shown, fixes in and timed to this video, as an SRT or WebVTT file. */
  | { type: 'session:export'; format: 'srt' | 'vtt' }
  /** W53 (SUB-70): undo the last fix, or remove them all. */
  | { type: 'session:fixes'; action: 'undo' | 'clear' };

export interface Responses {
  analyze: AnalyzeResult;
  entries: Entry[];
  event: KnowledgeRecord;
  exposures: Record<string, KnowledgeState>;
  markItems: Record<string, KnowledgeState>;
  alignSubtitles: { alignment: Alignment; cues: Cue[] };
  packStatus: PackStatus;
  cues: Cue[];
  mine: MineResult;
  unmine: { state?: KnowledgeState };
  reviewCounts: ReviewCounts;
  reviewQueue: ReviewQueue;
  cardView: CardView;
  answer: AnswerResult;
  undoAnswer: { card: Card };
  suspendCard: { card: Card };
  openReviews: null;
  readSubtitleFile: ParsedSubtitles;
  parseSubtitles: ParsedSubtitles;
  parseSegments: ParsedSubtitles;
  sessionUpdate: null;
  openSubtitleManager: null;
  syncSites: { origins: string[] };
  siteActive: boolean;
  setSite: null;
  searchSubtitles: SearchOutcome;
  downloadSubtitle: ParsedSubtitles & { name: string };
  states: Record<string, KnowledgeState>; // W46
}

export interface Settings {
  enabled: boolean;
  /** Language being learned (BCP 47 primary tag). */
  targetLang: string;
  /** The learner's own language, used for meanings and the translation line. */
  nativeLang: string;
  showTranslation: boolean;
  /** Share of reviews the learner wants to get right; higher means more reviews. */
  retention: number;
  /** New cards introduced per day. */
  newPerDay: number;
  appearance: Appearance;
}

// WXT_DEFAULT_TARGET lets a test build start in another language: Firefox's
// automation protocol cannot open extension pages to change the setting.
export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  targetLang: import.meta.env.WXT_DEFAULT_TARGET || 'de',
  nativeLang: 'en',
  showTranslation: true,
  retention: 0.9,
  newPerDay: 10,
  appearance: DEFAULT_APPEARANCE,
};

export const LANGUAGES: { code: string; name: string }[] = [
  { code: 'de', name: 'German' },
  { code: 'ja', name: 'Japanese' },
  { code: 'zh', name: 'Chinese' },
  // W56 (LANG-03): languages with a pack built from Wiktionary ("Good" once downloaded) or none yet ("Basic").
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'it', name: 'Italian' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'ru', name: 'Russian' },
  { code: 'uk', name: 'Ukrainian' },
  { code: 'pl', name: 'Polish' },
  { code: 'el', name: 'Greek' },
  { code: 'tr', name: 'Turkish' },
  { code: 'ar', name: 'Arabic' },
  { code: 'he', name: 'Hebrew' },
  { code: 'fa', name: 'Persian' },
  { code: 'ko', name: 'Korean' },
  { code: 'th', name: 'Thai' },
  { code: 'vi', name: 'Vietnamese' },
  { code: 'nl', name: 'Dutch' },
  { code: 'sv', name: 'Swedish' },
  { code: 'hi', name: 'Hindi' },
  { code: 'id', name: 'Indonesian' },
  { code: 'ur', name: 'Urdu' },
  // W75 (LANG-57, LANG-62): packs of their own, small ones for the last four.
  { code: 'yue', name: 'Cantonese' },
  { code: 'lo', name: 'Lao' },
  { code: 'km', name: 'Khmer' },
  { code: 'my', name: 'Burmese' },
  { code: 'bo', name: 'Tibetan' },
];

export async function send<T extends Request>(request: T): Promise<Responses[T['type']]> {
  const reply = (await browser.runtime.sendMessage(request)) as { ok: true; value: Responses[T['type']] } | { ok: false; error: string };
  if (!reply?.ok) throw new Error(reply?.error ?? 'no reply from the background service');
  return reply.value;
}

async function storedSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get('settings');
  const saved = stored.settings as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...saved, appearance: { ...DEFAULT_APPEARANCE, ...saved?.appearance } };
}

/** The settings, with the second subtitle line's language as the learned language has it (W75, LANG-13: Japanese through German). */
export async function loadSettings(): Promise<Settings> {
  const settings = await storedSettings();
  const through = ((await browser.storage.local.get('glossLanguage')).glossLanguage as { through?: Record<string, string> } | undefined)?.through?.[settings.targetLang];
  return through ? { ...settings, nativeLang: through } : settings;
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await storedSettings()), ...patch };
  await browser.storage.local.set({ settings: next });
  return next;
}
