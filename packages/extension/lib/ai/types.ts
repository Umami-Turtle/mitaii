/**
 * AI help: the messages pages and content scripts send to the background, and what comes back.
 *
 * Every message is answered through `callModule` (lib/modules/types.ts). With AI turned off (the
 * default) each one answers `{ state: 'off' }` without touching the network, so callers can send
 * them unconditionally.
 *
 * Spoiler rule: every message that carries subtitle text carries it as numbered lines
 * (`AiLine.index`, the line's position in the track in time order). The background keeps only the
 * lines at or before the line being asked about; see `lib/ai/prompt.ts`.
 */

/** One subtitle line, numbered by its position in the track (time order). */
export interface AiLine {
  index: number;
  text: string;
}

/** One dictionary sense a word could have. `entryId` and `sense` point into the dictionary. */
export interface SenseCandidate {
  entryId: number;
  /** Index into the entry's `senses`. */
  sense: number;
  /** The sense's glosses, joined ("bank; financial institution"). */
  gloss: string;
  /** Parts of speech of the entry, if known. */
  pos?: string[];
}

/** A word of a line to choose a sense for. */
export interface SenseWord {
  /** Index of the token in the line's token list (the `Token[]` the engine returned). */
  token: number;
  /** The word as written in the line. */
  text: string;
  lemma?: string;
  /** Every sense of every matching entry, in dictionary order. */
  candidates: SenseCandidate[];
}

export interface SenseTarget {
  /** `AiLine.index` of the line. */
  line: number;
  words: SenseWord[];
}

/** The model's pick for one word. Always shown labelled as AI, next to the dictionary entry. */
export interface SenseChoice {
  token: number;
  entryId: number;
  sense: number;
  /** A short meaning for this sentence, in the learner's language. */
  gloss: string;
  /** True when it came from the cache rather than a request just made. */
  cached?: boolean;
  /** W58 (AI-10): which service and model made the choice, when known. */
  provider?: ProviderId;
  model?: string;
}

export interface LineSenses {
  line: number;
  choices: SenseChoice[];
  /** Why there is nothing for this line: skipped (queue full or daily limit), or the request failed. */
  missing?: 'skipped' | 'limit' | 'error';
}

/** Why an answer has no AI content. */
export type AiUnavailable =
  /** AI help is turned off in settings (the default). */
  | { state: 'off' }
  /** Turned on but not usable yet: no key, no model, or the site permission was not granted. */
  | { state: 'unconfigured'; reason: string }
  /** The daily request limit (or, with `which: 'month'`, this month's spending limit, AI-15) is used up. */
  | { state: 'limit'; which?: 'day' | 'month' }
  /** The provider failed; `error` is written for the learner and never contains a key. */
  | { state: 'error'; error: string };

// ----- ai:senses -----

/**
 * Choose the meaning of each word for its sentence. Send it ahead of playback for the next few
 * lines (precompute) and again when a line shows: answers are cached, identical lines never cost
 * twice, and a line already being worked on is not asked twice.
 */
export interface SensesRequest {
  type: 'ai:senses';
  /** Language of the subtitles. */
  lang: string;
  /** The lines to annotate and the lines before them; later lines are dropped (spoiler rule). */
  lines: AiLine[];
  targets: SenseTarget[];
  /** Language of the candidate glosses; default 'en'. */
  glossLang?: string;
  /** Learner's language; default the `nativeLang` setting. */
  learnerLang?: string;
  /** The line is on screen now: put it ahead of precomputed lines. */
  urgent?: boolean;
  /** W58 (AI-14): part of a batch run for a whole video: bigger requests, after the line on screen. */
  batch?: boolean;
  /** W65 (AI-17): only answers kept on this device: words not asked about before are left out, nothing is sent. */
  cachedOnly?: boolean;
}
export type SensesResponse = { state: 'ok'; lines: LineSenses[] } | AiUnavailable;

// ----- ai:explain -----

/** "Explain this line": grammar, idioms and nuance, using the lines before it. */
export interface ExplainRequest {
  type: 'ai:explain';
  lang: string;
  lines: AiLine[];
  /** `AiLine.index` of the line to explain. */
  line: number;
  learnerLang?: string;
  /** W44 (SUB-17): words of the line the learner picked with Shift-drag; the first note is about them. */
  phrase?: string;
}
export interface Explanation {
  /** What the line means, in one or two plain sentences. */
  meaning: string;
  /** Grammar, idioms and nuance worth knowing, each tied to the words it is about. */
  notes: { phrase: string; note: string }[];
}
export type ExplainResponse = { state: 'ok'; explanation: Explanation; cached: boolean; depth?: Depth } | AiUnavailable;

// ----- ai:translateGloss (LANG-04) -----

/**
 * Translate a dictionary gloss (usually English) into the learner's language. Shown labelled
 * "AI translation", next to the original gloss. Cached per (word, sense).
 */
export interface TranslateGlossRequest {
  type: 'ai:translateGloss';
  lang: string;
  headword: string;
  entryId: number;
  sense: number;
  gloss: string;
  /** Language of `gloss`; default 'en'. */
  glossLang?: string;
  learnerLang?: string;
}
export type TranslateGlossResponse = { state: 'ok'; gloss: string; cached: boolean } | AiUnavailable;

// ----- ai:status, ai:test, ai:clearCache -----

export interface AiStatusRequest {
  type: 'ai:status';
}
export interface AiStatus {
  enabled: boolean;
  /** W58: the learner's language (answers and translations are in it). */
  learnerLang?: string;
  /** W58 (AI-07, AI-08): line translations by machine, and literal translations. */
  lines?: { machine: boolean; machineAi: boolean; literal: LiteralMode };
  /** W58 (AI-15): what was spent this month and last, against the monthly limit. */
  spend?: SpendSummary;
  provider: ProviderId;
  /** Empty when everything needed is there; otherwise what is missing, for the learner. */
  problem?: string;
  /** Whether the content script should precompute meanings ahead of playback. */
  precompute: boolean;
  usage: AiUsage;
  /** Requests still waiting their turn. */
  queued: number;
  cache: { choices: number; explanations: number; glosses: number; translations?: number; literals?: number; threads?: number; texts?: number };
}

/** Try the saved provider settings: key, address and model names. */
export interface AiTestRequest {
  type: 'ai:test';
}
export interface AiTestResult {
  ok: boolean;
  /** For the learner; never contains the key. */
  message: string;
  /** Models the provider has, when it lists them (Ollama, OpenAI-compatible, OpenRouter). */
  models?: string[];
  /** OpenRouter: the models that cost nothing, best suited first (structured output, then context). */
  freeModels?: string[];
}

export interface AiClearCacheRequest {
  type: 'ai:clearCache';
}

// ----- W58: ai:ask, ai:thread (AI-06) -----

/** What a follow-up conversation is about: a whole line ("explain this line"), words picked in it, or one word. */
export type AskAbout = { kind: 'line' } | { kind: 'phrase'; text: string } | { kind: 'word'; word: string; gloss?: string };

/** One question and its answer. */
export interface ChatTurn {
  q: string;
  a: string;
  at: number;
  /** W72 (AI-11): the learner's message put right, when it had a mistake. */
  fix?: string;
}

/**
 * A follow-up question about a line (AI-06), asked under its explanation or under a word's AI meaning.
 * The conversation so far is kept with the line (per line text and what it is about), so it is there
 * again later; the spoiler rule holds as for `ai:explain`.
 */
export interface AskRequest {
  type: 'ai:ask';
  lang: string;
  lines: AiLine[];
  line: number;
  about?: AskAbout;
  question: string;
  learnerLang?: string;
}
export type AskResponse = { state: 'ok'; answer: string; turns: ChatTurn[]; spend?: SpendSummary } | AiUnavailable;

/** The conversation kept for a line (and what it is about); works with AI help off too. */
export interface ThreadRequest {
  type: 'ai:thread';
  lang: string;
  /** The line's text. */
  text: string;
  about?: AskAbout;
  learnerLang?: string;
}

// ----- W58: ai:translateLines (AI-07) -----

/**
 * Lines translated by the learner's AI service, when no translation track exists and the browser has
 * no translator for the pair. Always shown labelled as machine-made. Cached per title and line text.
 */
export interface TranslateLinesRequest {
  type: 'ai:translateLines';
  lang: string;
  /** The lines to translate and lines before them; later lines are dropped (spoiler rule). */
  lines: AiLine[];
  /** W65 (READ-14): asked for with a button that showed what it costs, so "translate lines by machine" need not be on. */
  asked?: boolean;
  /** `AiLine.index` of the lines to translate. */
  targets: number[];
  /** The video's title: translations are kept per title. */
  title?: string;
  learnerLang?: string;
  urgent?: boolean;
  batch?: boolean;
}
export type TranslateLinesResponse = { state: 'ok'; lines: { line: number; text: string; cached?: boolean }[] } | AiUnavailable;

// ----- W58: ai:literal (AI-08) -----

/** What was said, translated closely, and whether the official translation departs from it. */
export interface LiteralLine {
  line: number;
  literal: string;
  /** The official translation changes the meaning, the tone or an image (only when one was given). */
  departs: boolean;
  /** How it departs, in a few words. */
  note?: string;
  cached?: boolean;
}
export interface LiteralRequest {
  type: 'ai:literal';
  lang: string;
  lines: AiLine[];
  /** The lines to translate literally, each with the official translation shown with it, if any. */
  targets: { line: number; official?: string }[];
  learnerLang?: string;
  urgent?: boolean;
  batch?: boolean;
}
export type LiteralResponse = { state: 'ok'; lines: LiteralLine[] } | AiUnavailable;

// ----- W58: ai:estimate (AI-14) -----

/** One request of a batch run, as it would be sent. */
export type BatchJob = SensesRequest | TranslateLinesRequest | LiteralRequest;

export interface EstimateRequest {
  type: 'ai:estimate';
  jobs: BatchJob[];
}

/** What a batch run would cost, worked out before it runs. Tokens are estimated from the prompts' text. */
export interface Estimate {
  provider: ProviderId;
  /** Models the run would use (the word model; and for literal translations also the word model). */
  model: string;
  /** Requests still needed (lines already answered are left out). */
  requests: number;
  inputTokens: number;
  outputTokens: number;
  /** Lines still to do, and lines already saved. */
  lines: number;
  cachedLines: number;
  /** Words to choose a meaning for. */
  words: number;
  /** US dollars, when the model's price is known. */
  costUsd?: number;
  /** Where the price comes from: the provider's list, its own model list, the learner, or free (local). */
  priceSource?: PriceSource;
  /** Price per million tokens used, in and out. */
  price?: { input: number; output: number };
  spend: SpendSummary;
}
export type EstimateResponse = { state: 'ok'; estimate: Estimate } | AiUnavailable;

// ----- W58: ai:spend (AI-15), ai:accuracy (AI-10) -----

export type PriceSource = 'list' | 'provider' | 'learner' | 'local';

/** Use of one model of one service in one month. */
export interface SpendRow {
  provider: ProviderId;
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Requests whose price was unknown (their tokens are counted, their cost is not). */
  unpriced: number;
}

export interface SpendSummary {
  /** "2026-12" */
  month: string;
  lastMonth: string;
  thisMonth: SpendRow[];
  last: SpendRow[];
  totalUsd: number;
  lastTotalUsd: number;
  /** The monthly limit in US dollars; 0 means none. */
  capUsd: number;
  /** Share of the limit used (0–1+), when there is one. */
  share?: number;
  /** `near` from 80 % of the limit, `over` at it: no more requests until next month. */
  level: 'ok' | 'near' | 'over';
  /** Requests this month whose cost is unknown. */
  unpriced: number;
}

export interface AiSpendRequest {
  type: 'ai:spend';
}

/** How often the AI's meaning for a word was changed by the learner, per language, service and model (AI-10). */
export interface AccuracyRow {
  lang: string;
  provider: string;
  model: string;
  /** Cards made with the AI's choice of meaning. */
  cards: number;
  /** Of those, cards whose meaning the learner changed (counted once per card). */
  changed: number;
  /** How: the meaning key before or after saving, the picker on the review page, or editing the card's meaning. */
  ways: { key: number; picker: number; edit: number };
  /** When counting started. */
  since: number;
}

export interface AiAccuracyRequest {
  type: 'ai:accuracy';
}
export interface AiAccuracy {
  rows: AccuracyRow[];
  /** The same as a CSV file, for saving. */
  csv: string;
}

/** The AI's pick kept on a card made with it, so a later change of meaning can be counted (AI-10). */
export interface AiPick {
  entryId: number;
  sense: number;
  provider?: ProviderId;
  model?: string;
  /** Set once the learner changed the meaning: how. */
  changed?: 'key' | 'picker' | 'edit';
}

import type { ReadPageRequest, ReadPageResponse } from './read-page.ts'; // W72 (AI-16)
import type { CheckSentenceRequest, CheckSentenceResponse } from './sentence.ts'; // W64 (OUT-01)
import type { WritingAiRequest, WritingAiResponses } from './writing.ts'; // W72 (AI-11, 12, 13, OUT-02, 03)

export type AiRequest =
  | SensesRequest
  | ExplainRequest
  | TranslateGlossRequest
  | AiStatusRequest
  | AiTestRequest
  | AiClearCacheRequest
  | AskRequest
  | ThreadRequest
  | TranslateLinesRequest
  | LiteralRequest
  | EstimateRequest
  | AiSpendRequest
  | AiAccuracyRequest
  | CheckSentenceRequest // W64 (OUT-01)
  | WritingAiRequest
  | ReadPageRequest; // W72

export interface AiResponses extends WritingAiResponses {
  'ai:senses': SensesResponse;
  'ai:explain': ExplainResponse;
  'ai:translateGloss': TranslateGlossResponse;
  'ai:status': AiStatus;
  'ai:test': AiTestResult;
  'ai:clearCache': null;
  'ai:ask': AskResponse;
  'ai:thread': { turns: ChatTurn[] };
  'ai:translateLines': TranslateLinesResponse;
  'ai:literal': LiteralResponse;
  'ai:estimate': EstimateResponse;
  'ai:spend': SpendSummary;
  'ai:accuracy': AiAccuracy;
  'ai:checkSentence': CheckSentenceResponse;
  'ai:readPage': ReadPageResponse; // W72 (AI-16)
}

// ----- settings -----

export type ProviderId = 'anthropic' | 'openai' | 'ollama' | 'openrouter';

export interface ProviderSettings {
  /** Base address of the API. Fixed for Anthropic. */
  baseUrl: string;
  /** Pasted by the learner; kept in `storage.local` and sent only to this provider. */
  apiKey: string;
  /** Model for per-word work (many small requests). */
  wordModel: string;
  /** Model for "explain this line" (few, longer answers). */
  explainModel: string;
}

export interface AiSettings {
  /** Off by default: the app is fully usable without AI. */
  enabled: boolean;
  provider: ProviderId;
  providers: Record<ProviderId, ProviderSettings>;
  /** Choose meanings for upcoming lines before they show. */
  precompute: boolean;
  /** Most requests a day; 0 means no limit. */
  dailyLimit: number;
  /** W58 (AI-15): most US dollars a calendar month; 0 means no limit. Requests stop at it. */
  monthlyCapUsd: number;
  /** W58 (AI-09): how explanations are written; `auto` follows the learner's known words. */
  depth: DepthSetting;
  /** W58 (AI-09): explanations and answers in the language being learned rather than the learner's own. */
  explainInTarget: boolean;
  /** W58 (AI-07): translate lines by machine when the video has no translation track. */
  lineTranslation: boolean;
  /** W58 (AI-07): when the browser has no translator for the pair, ask the AI service (needs AI help on). */
  lineTranslationAi: boolean;
  /** W58 (AI-08): literal translations from the AI service: off, only a marker where the official one departs, or always shown. */
  literal: LiteralMode;
  /** W58 (AI-15): prices the learner entered, per model, in US dollars per million tokens. */
  prices: Record<string, { input: number; output: number }>;
}

/** W58 (AI-09) */
export type DepthSetting = 'auto' | Depth;
export type Depth = 'plain' | 'standard' | 'terse';
/** W58 (AI-08) */
export type LiteralMode = 'off' | 'flags' | 'always';

/** Requests and tokens used today (local day). */
export interface AiUsage {
  day: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  /** Estimated cost in US dollars, when the model's price is known. */
  costUsd?: number;
}
