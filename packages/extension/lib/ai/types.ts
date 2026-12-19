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
  /** The daily request limit is used up. */
  | { state: 'limit' }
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
export type ExplainResponse = { state: 'ok'; explanation: Explanation; cached: boolean } | AiUnavailable;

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
  provider: ProviderId;
  /** Empty when everything needed is there; otherwise what is missing, for the learner. */
  problem?: string;
  /** Whether the content script should precompute meanings ahead of playback. */
  precompute: boolean;
  usage: AiUsage;
  /** Requests still waiting their turn. */
  queued: number;
  cache: { choices: number; explanations: number; glosses: number };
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

export type AiRequest = SensesRequest | ExplainRequest | TranslateGlossRequest | AiStatusRequest | AiTestRequest | AiClearCacheRequest;

export interface AiResponses {
  'ai:senses': SensesResponse;
  'ai:explain': ExplainResponse;
  'ai:translateGloss': TranslateGlossResponse;
  'ai:status': AiStatus;
  'ai:test': AiTestResult;
  'ai:clearCache': null;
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
}

/** Requests and tokens used today (local day). */
export interface AiUsage {
  day: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  /** Estimated cost in US dollars, when the model's price is known. */
  costUsd?: number;
}
