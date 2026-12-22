/**
 * Talking to the model providers: Anthropic's Messages API, OpenAI-compatible chat completions
 * (OpenAI, hosted services that copy its API, llama.cpp, LM Studio), OpenRouter (the same API,
 * with its own model list, attribution headers and free models' limits) and Ollama.
 *
 * Plain `fetch`, not each provider's SDK: three providers share one small code path, the
 * background script stays small, and tests stub `fetch`. Every answer is requested as JSON
 * following a schema (structured output) and is checked again by the caller.
 *
 * Errors are `AiError`s whose message is one of the fixed sentences in `strings.ts`; nothing a
 * provider sends back and nothing from the request (the key above all) goes into them.
 */
import type { Prompt } from './prompt.ts';
import { AI_TEXT } from './strings.ts';
import type { AiTestResult, ProviderId, ProviderSettings } from './types.ts';

export type Provider = ProviderSettings & { id: ProviderId };

export type AiErrorKind =
  | 'auth'
  | 'rate'
  | 'overloaded'
  | 'billing'
  | 'model'
  | 'rejected'
  | 'unreachable'
  | 'origins'
  | 'refused'
  | 'truncated'
  | 'answer'
  | 'server'
  | 'timeout'
  /** W58 (AI-15): this month's spending limit is reached. */
  | 'cap'
  /** W72: the learner pressed Stop. */
  | 'stopped';

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export interface Completion {
  /** The answer's text: JSON following the prompt's schema, not yet checked. */
  text: string;
  inputTokens: number;
  outputTokens: number;
  /** The request's cost in US dollars, when the provider says (OpenRouter: 0 for free models). */
  costUsd?: number;
}

export const ANTHROPIC_VERSION = '2026-10-21';
/** Models that take `output_config.effort`. */
const TAKES_EFFORT = /^claude-(opus|sonnet|haiku|fable|mythos)-[5-9]/;
/** Models that take server-side refusal fallbacks (`fallbacks: "default"`); Haiku has none. */
const TAKES_FALLBACKS = /^claude-(opus-5|sonnet-5-[56]|fable-5)/;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

// Free models on OpenRouter can be slow to start.
const TIMEOUT_MS: Record<ProviderId, number> = { anthropic: 60_000, openai: 60_000, ollama: 180_000, openrouter: 90_000 };

/**
 * OpenRouter's app attribution (Documented: openrouter.ai/docs/app-attribution): `HTTP-Referer`
 * names the app (its public home page; nothing about the learner) and `X-OpenRouter-Title` its name.
 */
export const OPENROUTER_ATTRIBUTION: Readonly<Record<string, string>> = {
  'HTTP-Referer': 'https://github.com/Umami-Turtle/mitaii',
  'X-OpenRouter-Title': 'mitaii',
};

const trimSlash = (url: string) => url.trim().replace(/\/+$/, '');

export function anthropicHeaders(key: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    'content-type': 'application/json',
    'x-api-key': key.trim(),
    'anthropic-version': ANTHROPIC_VERSION,
    // Anthropic answers requests from browser code only with this header; the key is the
    // learner's own, pasted into their own browser, which is the case it exists for.
    'anthropic-dangerous-direct-browser-access': 'true',
    ...extra,
  };
}

async function send(provider: Provider, url: string, init: RequestInit): Promise<Response> {
  const stop = init.signal;
  const timeout = AbortSignal.timeout(TIMEOUT_MS[provider.id]);
  try {
    return await fetch(url, { ...init, signal: stop ? AbortSignal.any([stop, timeout]) : timeout });
  } catch (error) {
    if (stop?.aborted) throw new AiError('stopped', AI_TEXT.stopped); // W72
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw new AiError('timeout', AI_TEXT.timeout);
    throw new AiError('unreachable', provider.id === 'ollama' ? AI_TEXT.ollamaUnreachable : AI_TEXT.unreachable);
  }
}

/** The learner-facing error for an HTTP status. */
export function statusError(provider: ProviderId, status: number): AiError {
  if (provider === 'ollama' && status === 403) return new AiError('origins', AI_TEXT.ollamaOrigins);
  if (provider === 'openrouter' && status === 429) return new AiError('rate', AI_TEXT.openrouterRateLimited);
  if (status === 401 || status === 403) return new AiError('auth', AI_TEXT.authFailed);
  if (status === 402) return new AiError('billing', AI_TEXT.billing);
  if (status === 404) return new AiError('model', AI_TEXT.modelMissing);
  if (status === 429) return new AiError('rate', AI_TEXT.rateLimited);
  if (status === 529 || status === 503) return new AiError('overloaded', AI_TEXT.overloaded);
  if (status >= 500) return new AiError('server', AI_TEXT.serverError);
  return new AiError('rejected', AI_TEXT.rejected);
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    throw new AiError('answer', AI_TEXT.badAnswer);
  }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// ----- the request bodies, exported for tests -----

export function anthropicRequest(model: string, prompt: Prompt): { body: Record<string, unknown>; headers: Record<string, string> } {
  const body: Record<string, unknown> = {
    model,
    max_tokens: prompt.maxTokens,
    system: prompt.system,
    messages: [{ role: 'user', content: prompt.image ? [{ type: 'image', source: { type: 'base64', media_type: prompt.image.mediaType, data: prompt.image.data } }, { type: 'text', text: prompt.user }] : prompt.user }],
    output_config: {
      // Choosing among a few listed senses needs little thought.
      ...(TAKES_EFFORT.test(model) && { effort: 'low' }),
      format: { type: 'json_schema', schema: prompt.schema },
    },
  };
  const headers: Record<string, string> = {};
  if (TAKES_FALLBACKS.test(model)) {
    body.fallbacks = 'default';
    headers['anthropic-beta'] = FALLBACK_BETA;
  }
  return { body, headers };
}

/**
 * How the answer is asked for as JSON: a strict schema (structured output), JSON mode with the
 * schema in the instructions, or (models that take neither) only the instructions.
 */
export type JsonMode = 'json_schema' | 'json_object' | 'prompt';

export function openaiRequest(model: string, prompt: Prompt, mode: JsonMode = 'json_schema'): Record<string, unknown> {
  const system =
    mode === 'json_schema' ? prompt.system : `${prompt.system}\nAnswer with one JSON object following this JSON schema:\n${JSON.stringify(prompt.schema)}`;
  return {
    model,
    messages: [
      { role: 'system', content: system },
      // W72 (AI-16): the text first, then the picture (Documented: OpenRouter, image inputs).
      { role: 'user', content: prompt.image ? [{ type: 'text', text: prompt.user }, { type: 'image_url', image_url: { url: `data:${prompt.image.mediaType};base64,${prompt.image.data}` } }] : prompt.user },
    ],
    ...(mode !== 'prompt' && {
      response_format:
        mode === 'json_schema' ? { type: 'json_schema', json_schema: { name: prompt.schemaName, schema: prompt.schema, strict: true } } : { type: 'json_object' },
    }),
  };
}

export function ollamaRequest(model: string, prompt: Prompt): Record<string, unknown> {
  return {
    model,
    stream: false,
    format: prompt.schema,
    options: { temperature: 0 },
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user, ...(prompt.image && { images: [prompt.image.data] }) },
    ],
  };
}

// ----- one completion -----

export async function complete(provider: Provider, model: string, prompt: Prompt): Promise<Completion> {
  switch (provider.id) {
    case 'anthropic':
      return completeAnthropic(provider, model, prompt);
    case 'openai':
      return completeOpenai(provider, model, prompt);
    case 'ollama':
      return completeOllama(provider, model, prompt);
    case 'openrouter':
      return completeOpenrouter(provider, model, prompt);
  }
}

async function completeAnthropic(provider: Provider, model: string, prompt: Prompt, retried = false): Promise<Completion> {
  const { body, headers } = anthropicRequest(model, prompt);
  const response = await send(provider, `${trimSlash(provider.baseUrl)}/v1/messages`, {
    method: 'POST',
    headers: anthropicHeaders(provider.apiKey, headers),
    body: JSON.stringify(body),
    signal: prompt.signal,
  });
  if (!response.ok) {
    const error = statusError('anthropic', response.status);
    if (!retried && (error.kind === 'overloaded' || error.kind === 'server')) {
      await new Promise((r) => setTimeout(r, 1500));
      return completeAnthropic(provider, model, prompt, true);
    }
    throw error;
  }
  const data = await readJson(response);
  if (data.stop_reason === 'refusal') throw new AiError('refused', AI_TEXT.refused);
  // The answer does not follow the schema: it is discarded (Documented: structured outputs, 5.6 models).
  if (data.stop_reason === 'schema_enforcement_failed') throw new AiError('answer', AI_TEXT.badAnswer);
  if (data.stop_reason === 'max_tokens') throw new AiError('truncated', AI_TEXT.truncated);
  const content = Array.isArray(data.content) ? (data.content as { type?: string; text?: unknown }[]) : [];
  const text = content
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('');
  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return {
    text,
    inputTokens: num(usage.input_tokens) + num(usage.cache_read_input_tokens) + num(usage.cache_creation_input_tokens),
    outputTokens: num(usage.output_tokens),
  };
}

async function completeOpenai(provider: Provider, model: string, prompt: Prompt): Promise<Completion> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (provider.apiKey.trim()) headers.authorization = `Bearer ${provider.apiKey.trim()}`;
  const url = `${trimSlash(provider.baseUrl)}/chat/completions`;
  let response = await send(provider, url, { method: 'POST', headers, body: JSON.stringify(openaiRequest(model, prompt)), signal: prompt.signal });
  // Some servers take only `json_object`; ask again that way, with the schema in the instructions.
  if (response.status === 400) response = await send(provider, url, { method: 'POST', headers, body: JSON.stringify(openaiRequest(model, prompt, 'json_object')), signal: prompt.signal });
  if (!response.ok) throw statusError('openai', response.status);
  const data = await readJson(response);
  const choice = (Array.isArray(data.choices) ? data.choices[0] : undefined) as { message?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown } | undefined;
  if (choice?.message?.refusal) throw new AiError('refused', AI_TEXT.refused);
  if (choice?.finish_reason === 'length') throw new AiError('truncated', AI_TEXT.truncated);
  if (typeof choice?.message?.content !== 'string') throw new AiError('answer', AI_TEXT.badAnswer);
  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return { text: choice.message.content, inputTokens: num(usage.prompt_tokens), outputTokens: num(usage.completion_tokens) };
}

// ----- OpenRouter -----

/** What OpenRouter's model list says about one model. */
export interface OpenrouterModel {
  id: string;
  free: boolean;
  /** Takes `response_format: json_schema` (OpenRouter's `structured_outputs`). */
  structured: boolean;
  /** Takes `response_format` at all (JSON mode). */
  jsonMode: boolean;
  contextLength: number;
  /** Answers a chat with text only, and takes a token limit (not a music or a tool-call-only model). */
  chat: boolean;
  /** W58 (AI-14, AI-15): dollars per input and output token as listed ("0.000001"). */
  pricePrompt?: string;
  priceCompletion?: string;
}

const isZero = (price: unknown) => typeof price === 'string' && price.trim() !== '' && Number(price) === 0;
const noCharge = (price: unknown) => price == null || isZero(price);
/** Text out only; a list without `architecture` is taken as text. */
const textOnly = (architecture: unknown) => {
  const out = (architecture as { output_modalities?: unknown } | undefined)?.output_modalities;
  return !Array.isArray(out) || (out.length === 1 && out[0] === 'text');
};

/** Reads OpenRouter's `GET /models` answer (Documented: its API reference). */
export function readOpenrouterModels(data: Record<string, unknown>): OpenrouterModel[] {
  const list = Array.isArray(data.data) ? (data.data as Record<string, unknown>[]) : [];
  return list
    .filter((m) => typeof m.id === 'string')
    .map((m) => {
      const pricing = (m.pricing ?? {}) as Record<string, unknown>;
      const params = Array.isArray(m.supported_parameters) ? (m.supported_parameters as unknown[]) : [];
      const id = m.id as string;
      return {
        id,
        // A `:free` variant, or a model whose prompt and completion both cost nothing ("-1" marks routers),
        // and nothing per request or per image either (Tested 2026-12-15: a music model listed with free
        // tokens charged $0.08 a request).
        free: (id.endsWith(':free') || (isZero(pricing.prompt) && isZero(pricing.completion))) && noCharge(pricing.request) && noCharge(pricing.image),
        structured: params.includes('structured_outputs'),
        jsonMode: params.includes('response_format') || params.includes('structured_outputs'),
        contextLength: num(m.context_length),
        chat: textOnly(m.architecture) && params.includes('max_tokens'),
        ...(typeof pricing.prompt === 'string' && { pricePrompt: pricing.prompt }),
        ...(typeof pricing.completion === 'string' && { priceCompletion: pricing.completion }),
      };
    });
}

/** Free models, the best suited first: structured output, then JSON mode, then the longest context. */
export function freeModels(models: OpenrouterModel[]): OpenrouterModel[] {
  const score = (m: OpenrouterModel) => (m.structured ? 2 : m.jsonMode ? 1 : 0);
  return models.filter((m) => m.free && m.chat && !m.id.startsWith('openrouter/')).sort((a, b) => score(b) - score(a) || b.contextLength - a.contextLength || a.id.localeCompare(b.id));
}

/** OpenRouter's own routers (`openrouter/free`, `openrouter/auto`): they choose a model per request. */
const isRouter = (model: string) => model.startsWith('openrouter/');

let modelCache: { at: number; models: Promise<OpenrouterModel[]> } | undefined;
const MODEL_CACHE_MS = 60 * 60_000;

/** OpenRouter's model list, fetched at most once an hour (it needs no key). */
export function openrouterModels(provider: Provider, now = Date.now()): Promise<OpenrouterModel[]> {
  if (!modelCache || now - modelCache.at > MODEL_CACHE_MS) {
    const models = (async () => {
      const response = await send(provider, `${trimSlash(provider.baseUrl)}/models`, { headers: { ...OPENROUTER_ATTRIBUTION } });
      if (!response.ok) throw statusError('openrouter', response.status);
      return readOpenrouterModels(await readJson(response));
    })();
    modelCache = { at: now, models };
    models.catch(() => (modelCache = undefined));
  }
  return modelCache.models;
}

/** For tests: forget the cached model list. */
export function forgetOpenrouterModels(): void {
  modelCache = undefined;
}

/** How to ask this model for JSON: only what it supports (its entry in the model list). */
async function jsonModeFor(provider: Provider, model: string): Promise<JsonMode> {
  // Routers too: `openrouter/free` lists structured outputs and, with `require_parameters`, picks a
  // model that keeps the schema (Tested 2026-12-15: the schema was kept 3 times in 3; JSON mode alone
  // came back empty or not JSON 2 times in 3).
  const info = (await openrouterModels(provider).catch(() => [])).find((m) => m.id === model);
  if (!info) return 'json_schema'; // unknown here: try the best, and step down on a 400
  return info.structured ? 'json_schema' : info.jsonMode ? 'json_object' : 'prompt';
}

const NEXT_MODE: Record<JsonMode, JsonMode | undefined> = { json_schema: 'json_object', json_object: 'prompt', prompt: undefined };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Seconds to wait before retrying a 429, from `Retry-After`; 3 s when absent, at most 20 s. */
export function retryDelayMs(response: Response): number {
  const header = Number(response.headers.get('retry-after'));
  return Number.isFinite(header) && header > 0 ? Math.min(header, 20) * 1000 : 3000;
}

async function completeOpenrouter(provider: Provider, model: string, prompt: Prompt): Promise<Completion> {
  const headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey.trim()}`, ...OPENROUTER_ATTRIBUTION };
  const url = `${trimSlash(provider.baseUrl)}/chat/completions`;
  let mode: JsonMode = await jsonModeFor(provider, model);
  let retried = false;
  for (;;) {
    const body = {
      ...openaiRequest(model, prompt, mode),
      // Never route a schema to an endpoint that would drop it (Documented: OpenRouter, compatibility guide).
      ...(mode === 'json_schema' && { provider: { require_parameters: true } }),
    };
    const response = await send(provider, url, { method: 'POST', headers, body: JSON.stringify(body), signal: prompt.signal });
    // Free models allow about 20 requests a minute: wait once as asked, then say so plainly.
    if (response.status === 429 && !retried) {
      retried = true;
      await sleep(retryDelayMs(response));
      continue;
    }
    // A model that does not take this way of asking for JSON answers 400; with a schema and
    // `require_parameters`, "no endpoint supports it" is a 404. Ask the next way.
    const next = NEXT_MODE[mode];
    if (next && (response.status === 400 || (response.status === 404 && mode === 'json_schema'))) {
      mode = next;
      continue;
    }
    if (!response.ok) throw statusError('openrouter', response.status);
    const data = await readJson(response);
    const choice = (Array.isArray(data.choices) ? data.choices[0] : undefined) as { message?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown } | undefined;
    if (choice?.message?.refusal) throw new AiError('refused', AI_TEXT.refused);
    if (choice?.finish_reason === 'length') throw new AiError('truncated', AI_TEXT.truncated);
    if (typeof choice?.message?.content !== 'string') throw new AiError('answer', AI_TEXT.badAnswer);
    const usage = (data.usage ?? {}) as Record<string, unknown>;
    return {
      text: choice.message.content,
      inputTokens: num(usage.prompt_tokens),
      outputTokens: num(usage.completion_tokens),
      // OpenRouter reports what the request cost (Documented: usage accounting); free models cost 0.
      ...(typeof usage.cost === 'number' && Number.isFinite(usage.cost) && { costUsd: usage.cost }),
    };
  }
}

async function completeOllama(provider: Provider, model: string, prompt: Prompt): Promise<Completion> {
  const response = await send(provider, `${trimSlash(provider.baseUrl)}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ollamaRequest(model, prompt)),
    signal: prompt.signal,
  });
  if (!response.ok) throw statusError('ollama', response.status);
  const data = await readJson(response);
  const message = data.message as { content?: unknown } | undefined;
  if (data.done_reason === 'length') throw new AiError('truncated', AI_TEXT.truncated);
  if (typeof message?.content !== 'string') throw new AiError('answer', AI_TEXT.badAnswer);
  return { text: message.content, inputTokens: num(data.prompt_eval_count), outputTokens: num(data.eval_count) };
}

// ----- test connection -----

/** OpenRouter: the key (its `/key` lookup costs nothing), the model names, and which models are free. */
async function testOpenrouter(provider: Provider, models: string[]): Promise<AiTestResult> {
  const key = await send(provider, `${trimSlash(provider.baseUrl)}/key`, { headers: { authorization: `Bearer ${provider.apiKey.trim()}`, ...OPENROUTER_ATTRIBUTION } });
  if (!key.ok) throw statusError('openrouter', key.status);
  forgetOpenrouterModels();
  const listed = await openrouterModels(provider);
  const names = listed.map((m) => m.id);
  const free = freeModels(listed).map((m) => m.id);
  const missing = models.find((m) => !isRouter(m) && !names.includes(m));
  if (missing) return { ok: false, message: AI_TEXT.testModelMissing(missing), models: names, freeModels: free };
  return { ok: true, message: AI_TEXT.testOkModels(names.length), models: names, freeModels: free };
}

const modelListed = (names: string[], model: string) => names.some((n) => n === model || n === `${model}:latest` || n.replace(/:latest$/, '') === model);

/** Check the key, address and model names without spending tokens where the provider allows it. */
export async function testProvider(provider: Provider): Promise<AiTestResult> {
  const models = [...new Set([provider.wordModel.trim(), provider.explainModel.trim()].filter(Boolean))];
  try {
    if (provider.id === 'anthropic') {
      // Looking a model up is free and checks the key and the name at once.
      for (const model of models) {
        const response = await send(provider, `${trimSlash(provider.baseUrl)}/v1/models/${encodeURIComponent(model)}`, { headers: anthropicHeaders(provider.apiKey) });
        if (response.status === 404) return { ok: false, message: AI_TEXT.testModelMissing(model) };
        if (!response.ok) throw statusError('anthropic', response.status);
      }
      return { ok: true, message: AI_TEXT.testOk };
    }
    if (provider.id === 'openrouter') return await testOpenrouter(provider, models);
    const listUrl = provider.id === 'ollama' ? `${trimSlash(provider.baseUrl)}/api/tags` : `${trimSlash(provider.baseUrl)}/models`;
    const headers: Record<string, string> = {};
    if (provider.id === 'openai' && provider.apiKey.trim()) headers.authorization = `Bearer ${provider.apiKey.trim()}`;
    const response = await send(provider, listUrl, { headers });
    if (!response.ok) throw statusError(provider.id, response.status);
    const data = await readJson(response);
    const list = (provider.id === 'ollama' ? data.models : data.data) as { name?: unknown; id?: unknown }[] | undefined;
    const names = (Array.isArray(list) ? list : []).map((m) => (provider.id === 'ollama' ? m.name : m.id)).filter((n): n is string => typeof n === 'string');
    const missing = names.length ? models.find((m) => !modelListed(names, m)) : undefined;
    if (missing) return { ok: false, message: AI_TEXT.testModelMissing(missing), models: names };
    if (provider.id === 'ollama' && models[0]) {
      // Browsers send an extension's Origin on a POST but not on the GET above, and Ollama refuses
      // extension origins unless OLLAMA_ORIGINS allows them: without this the test would pass and
      // every real request fail (W26, in Chromium). /api/show loads no model.
      const shown = await send(provider, `${trimSlash(provider.baseUrl)}/api/show`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: models[0] }) });
      if (shown.status === 403) throw statusError('ollama', 403);
    }
    return { ok: true, message: names.length ? AI_TEXT.testOkModels(names.length) : AI_TEXT.testOk, models: names };
  } catch (error) {
    if (error instanceof AiError) return { ok: false, message: error.message };
    throw error;
  }
}
