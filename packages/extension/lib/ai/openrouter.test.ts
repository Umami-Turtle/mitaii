/** OpenRouter as a named provider (AI-05, W32): attribution, model list, free models, JSON modes, rate limits. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPrompt } from './prompt.ts';
import { AiError, complete, forgetOpenrouterModels, freeModels, OPENROUTER_ATTRIBUTION, readOpenrouterModels, testProvider, type Provider } from './providers.ts';
import { DEFAULT_PROVIDERS, OPENROUTER_FREE_ROUTER, OPENROUTER_URL } from './settings.ts';
import { AI_TEXT } from './strings.ts';
import { json, stubFetch, type Call } from './testing.ts';

const KEY = 'test-openrouter-key';
const prompt = buildPrompt({ kind: 'gloss', lang: 'de', learnerLang: 'fr', glossLang: 'en', headword: 'Bank', gloss: 'bench' });
const router: Provider = { id: 'openrouter', ...DEFAULT_PROVIDERS.openrouter, apiKey: KEY };

const MODELS = {
  data: [
    { id: 'openrouter/free', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['max_tokens', 'response_format', 'structured_outputs'], context_length: 200_000 },
    { id: 'meta-llama/llama-4-scout:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['max_tokens', 'response_format', 'temperature'], context_length: 128_000 },
    { id: 'qwen/qwen3-32b:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['max_tokens', 'structured_outputs', 'response_format'], context_length: 40_000 },
    { id: 'google/gemma-3-4b:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['max_tokens', 'temperature'], context_length: 32_000 },
    // Free tokens but a price per request, and music out: not free, not a chat model.
    { id: 'google/lyria-3-pro-preview', pricing: { prompt: '0', completion: '0', request: '0.08' }, architecture: { output_modalities: ['text', 'audio'] }, supported_parameters: ['max_tokens', 'response_format'], context_length: 1_000_000 },
    // Answers with tool calls only.
    { id: 'scaledown/toolcall:free', pricing: { prompt: '0', completion: '0' }, architecture: { output_modalities: ['text'] }, supported_parameters: ['tool_choice', 'tools'], context_length: 900_000 },
    { id: 'openai/gpt-5.2', pricing: { prompt: '0.000002', completion: '0.00001' }, supported_parameters: ['structured_outputs', 'response_format'], context_length: 400_000 },
    { id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' }, supported_parameters: [] },
  ],
};
const reply = (content: string, cost?: number) =>
  json({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 4, ...(cost !== undefined && { cost }) } });

/** Answers the model list and the key lookup, and `chat` for completions. */
function service(chat: (call: Call) => Response) {
  return stubFetch((call) => {
    if (call.url.endsWith('/models')) return json(MODELS);
    if (call.url.endsWith('/key')) return call.headers.authorization === `Bearer ${KEY}` ? json({ data: { label: 'k', is_free_tier: true } }) : json({ error: { code: 401 } }, 401);
    return chat(call);
  });
}

beforeEach(() => forgetOpenrouterModels());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('OpenRouter', () => {
  it('has a fixed address and starts with the free models router', () => {
    expect(DEFAULT_PROVIDERS.openrouter).toEqual({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: '', wordModel: OPENROUTER_FREE_ROUTER, explainModel: OPENROUTER_FREE_ROUTER });
    expect(OPENROUTER_URL).toBe('https://openrouter.ai/api/v1');
  });

  it('reads the model list and puts free models with structured output first', () => {
    const models = readOpenrouterModels(MODELS);
    expect(models.find((m) => m.id === 'openai/gpt-5.2')).toMatchObject({ free: false, structured: true });
    expect(models.find((m) => m.id === 'openrouter/auto')!.free).toBe(false); // "-1" marks a router, not free
    expect(models.find((m) => m.id === 'google/lyria-3-pro-preview')).toMatchObject({ free: false, chat: false });
    expect(models.find((m) => m.id === 'scaledown/toolcall:free')).toMatchObject({ free: true, chat: false });
    expect(freeModels(models).map((m) => m.id)).toEqual(['qwen/qwen3-32b:free', 'meta-llama/llama-4-scout:free', 'google/gemma-3-4b:free']);
  });

  it('sends the attribution headers and a strict schema to a model that supports it, and counts its cost', async () => {
    const { calls } = service(() => reply('{"gloss":"banc"}', 0));
    expect(await complete(router, 'qwen/qwen3-32b:free', prompt)).toEqual({ text: '{"gloss":"banc"}', inputTokens: 30, outputTokens: 4, costUsd: 0 });
    const chat = calls.find((c) => c.url === 'https://openrouter.ai/api/v1/chat/completions')!;
    expect(chat.headers).toMatchObject({ authorization: `Bearer ${KEY}`, 'http-referer': OPENROUTER_ATTRIBUTION['HTTP-Referer'], 'x-openrouter-title': 'mitaii' });
    expect(chat.body.response_format.type).toBe('json_schema');
    expect(chat.body.provider).toEqual({ require_parameters: true });
    // The model list is not sent the key.
    expect(calls.find((c) => c.url.endsWith('/models'))!.headers.authorization).toBeUndefined();
  });

  it('asks only for what the model supports: JSON mode, or the schema in the instructions', async () => {
    const { calls } = service(() => reply('{"gloss":"banc"}'));
    await complete(router, 'meta-llama/llama-4-scout:free', prompt);
    await complete(router, 'google/gemma-3-4b:free', prompt);
    await complete(router, OPENROUTER_FREE_ROUTER, prompt);
    const chats = calls.filter((c) => c.url.endsWith('/chat/completions'));
    expect(chats[0]!.body.response_format).toEqual({ type: 'json_object' });
    expect(chats[1]!.body.response_format).toBeUndefined();
    expect(chats[1]!.body.messages[0].content).toContain('"required":["gloss"]');
    // The free models router takes the schema and picks a model that keeps it.
    expect(chats[2]!.body.response_format.type).toBe('json_schema');
    expect(chats[2]!.body.provider).toEqual({ require_parameters: true });
    expect(chats.slice(0, 2).every((c) => c.body.provider === undefined)).toBe(true);
  });

  it('steps down when no endpoint takes the schema after all', async () => {
    const { calls } = service((call) => (call.body.response_format?.type === 'json_schema' ? json({ error: { code: 404, message: 'No endpoints found that support the requested parameters' } }, 404) : reply('{"gloss":"banc"}')));
    await complete(router, 'qwen/qwen3-32b:free', prompt);
    const chats = calls.filter((c) => c.url.endsWith('/chat/completions'));
    expect(chats.map((c) => c.body.response_format?.type)).toEqual(['json_schema', 'json_object']);
  });

  it('waits once on a rate limit, then says plainly what free models allow', async () => {
    vi.useFakeTimers();
    let n = 0;
    service(() => (n++ === 0 ? new Response('{}', { status: 429, headers: { 'retry-after': '2' } }) : reply('{"gloss":"banc"}')));
    const ok = complete(router, 'qwen/qwen3-32b:free', prompt);
    await vi.advanceTimersByTimeAsync(2000);
    expect((await ok).text).toBe('{"gloss":"banc"}');

    service(() => json({ error: { code: 429, message: `Rate limit exceeded for ${KEY}` } }, 429));
    const failed = complete(router, 'qwen/qwen3-32b:free', prompt).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(3000);
    const error = (await failed) as AiError;
    expect(error).toBeInstanceOf(AiError);
    expect(error.message).toBe(AI_TEXT.openrouterRateLimited);
    expect(error.message).not.toContain(KEY);
  });

  it('tests the key without spending anything and lists the free models', async () => {
    const { calls } = service(() => reply('{}'));
    const result = await testProvider(router);
    expect(result).toMatchObject({ ok: true, freeModels: ['qwen/qwen3-32b:free', 'meta-llama/llama-4-scout:free', 'google/gemma-3-4b:free'] });
    expect(calls.some((c) => c.url.endsWith('/chat/completions'))).toBe(false);
    expect(await testProvider({ ...router, apiKey: 'wrong' })).toEqual({ ok: false, message: AI_TEXT.authFailed });
    expect(await testProvider({ ...router, wordModel: 'nobody/none' })).toMatchObject({ ok: false, message: AI_TEXT.testModelMissing('nobody/none') });
  });
});
