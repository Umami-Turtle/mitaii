/**
 * Talking to the model providers: Anthropic's Messages API, OpenAI-compatible chat completions
 * (OpenAI, hosted services that copy its API, llama.cpp, LM Studio) and Ollama.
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
  | 'timeout';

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
}

export const ANTHROPIC_VERSION = '2026-10-21';
/** Models that take `output_config.effort`. */
const TAKES_EFFORT = /^claude-(opus|sonnet|haiku|fable|mythos)-[5-9]/;
/** Models that take server-side refusal fallbacks (`fallbacks: "default"`); Haiku has none. */
const TAKES_FALLBACKS = /^claude-(opus-5|sonnet-5-5|fable-5)/;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

const TIMEOUT_MS: Record<ProviderId, number> = { anthropic: 60_000, openai: 60_000, ollama: 180_000 };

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
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS[provider.id]) });
  } catch (error) {
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw new AiError('timeout', AI_TEXT.timeout);
    throw new AiError('unreachable', provider.id === 'ollama' ? AI_TEXT.ollamaUnreachable : AI_TEXT.unreachable);
  }
}

/** The learner-facing error for an HTTP status. */
export function statusError(provider: ProviderId, status: number): AiError {
  if (provider === 'ollama' && status === 403) return new AiError('origins', AI_TEXT.ollamaOrigins);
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
    messages: [{ role: 'user', content: prompt.user }],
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

export function openaiRequest(model: string, prompt: Prompt, mode: 'json_schema' | 'json_object' = 'json_schema'): Record<string, unknown> {
  const system =
    mode === 'json_schema' ? prompt.system : `${prompt.system}\nAnswer with one JSON object following this JSON schema:\n${JSON.stringify(prompt.schema)}`;
  return {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt.user },
    ],
    response_format:
      mode === 'json_schema' ? { type: 'json_schema', json_schema: { name: prompt.schemaName, schema: prompt.schema, strict: true } } : { type: 'json_object' },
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
      { role: 'user', content: prompt.user },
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
  }
}

async function completeAnthropic(provider: Provider, model: string, prompt: Prompt, retried = false): Promise<Completion> {
  const { body, headers } = anthropicRequest(model, prompt);
  const response = await send(provider, `${trimSlash(provider.baseUrl)}/v1/messages`, {
    method: 'POST',
    headers: anthropicHeaders(provider.apiKey, headers),
    body: JSON.stringify(body),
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
  let response = await send(provider, url, { method: 'POST', headers, body: JSON.stringify(openaiRequest(model, prompt)) });
  // Some servers take only `json_object`; ask again that way, with the schema in the instructions.
  if (response.status === 400) response = await send(provider, url, { method: 'POST', headers, body: JSON.stringify(openaiRequest(model, prompt, 'json_object')) });
  if (!response.ok) throw statusError('openai', response.status);
  const data = await readJson(response);
  const choice = (Array.isArray(data.choices) ? data.choices[0] : undefined) as { message?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown } | undefined;
  if (choice?.message?.refusal) throw new AiError('refused', AI_TEXT.refused);
  if (choice?.finish_reason === 'length') throw new AiError('truncated', AI_TEXT.truncated);
  if (typeof choice?.message?.content !== 'string') throw new AiError('answer', AI_TEXT.badAnswer);
  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return { text: choice.message.content, inputTokens: num(usage.prompt_tokens), outputTokens: num(usage.completion_tokens) };
}

async function completeOllama(provider: Provider, model: string, prompt: Prompt): Promise<Completion> {
  const response = await send(provider, `${trimSlash(provider.baseUrl)}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ollamaRequest(model, prompt)),
  });
  if (!response.ok) throw statusError('ollama', response.status);
  const data = await readJson(response);
  const message = data.message as { content?: unknown } | undefined;
  if (data.done_reason === 'length') throw new AiError('truncated', AI_TEXT.truncated);
  if (typeof message?.content !== 'string') throw new AiError('answer', AI_TEXT.badAnswer);
  return { text: message.content, inputTokens: num(data.prompt_eval_count), outputTokens: num(data.eval_count) };
}

// ----- test connection -----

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
