import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPrompt } from './prompt.ts';
import { AiError, ANTHROPIC_VERSION, complete, testProvider, type Provider } from './providers.ts';
import { DEFAULT_PROVIDERS } from './settings.ts';
import { AI_TEXT } from './strings.ts';
import { anthropicReply, json, stubFetch } from './testing.ts';

const KEY = 'sk-ant-secret-0123456789';
const prompt = buildPrompt({ kind: 'gloss', lang: 'de', learnerLang: 'fr', glossLang: 'en', headword: 'Bank', gloss: 'bench' });
const claude: Provider = { id: 'anthropic', ...DEFAULT_PROVIDERS.anthropic, apiKey: KEY };
const openai: Provider = { id: 'openai', baseUrl: 'http://localhost:8080/v1/', apiKey: 'sk-oa', wordModel: 'qwen', explainModel: 'qwen' };
const ollama: Provider = { id: 'ollama', ...DEFAULT_PROVIDERS.ollama, wordModel: 'gemma3', explainModel: 'gemma3:12b' };

afterEach(() => vi.unstubAllGlobals());

async function failure(promise: Promise<unknown>): Promise<AiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiError);
    return error as AiError;
  }
  throw new Error('expected a failure');
}

describe('Anthropic', () => {
  it('sends a Messages API request with structured output and the browser-access header', async () => {
    const { calls } = stubFetch(() => anthropicReply({ gloss: 'banc' }, { input_tokens: 50, output_tokens: 7 }));
    const result = await complete(claude, 'claude-haiku-5-5', prompt);
    expect(result).toEqual({ text: '{"gloss":"banc"}', inputTokens: 50, outputTokens: 7 });
    const [call] = calls;
    expect(call!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call!.method).toBe('POST');
    expect(call!.headers).toMatchObject({
      'x-api-key': KEY,
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
      'content-type': 'application/json',
    });
    expect(call!.headers['anthropic-beta']).toBeUndefined();
    expect(call!.body).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: prompt.maxTokens,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: prompt.schema } },
    });
    expect(call!.body.temperature).toBeUndefined();
    expect(call!.body.fallbacks).toBeUndefined();
  });

  it('opts Sonnet into server-side refusal fallbacks', async () => {
    const { calls } = stubFetch(() => anthropicReply({ gloss: 'banc' }));
    await complete(claude, 'claude-sonnet-5-5', prompt);
    expect(calls[0]!.headers['anthropic-beta']).toBe('server-side-fallback-2026-07-01');
    expect(calls[0]!.body.fallbacks).toBe('default');
  });

  it('turns a refusal or a cut-off answer into an error instead of reading it', async () => {
    stubFetch(() => json({ stop_reason: 'refusal', content: [], usage: {} }));
    expect((await failure(complete(claude, 'claude-haiku-5-5', prompt))).kind).toBe('refused');
    stubFetch(() => json({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"glo' }], usage: {} }));
    expect((await failure(complete(claude, 'claude-haiku-5-5', prompt))).kind).toBe('truncated');
  });

  it('never puts the key or the provider’s words into an error', async () => {
    stubFetch(() => json({ type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${KEY}` } }, 401));
    const error = await failure(complete(claude, 'claude-haiku-5-5', prompt));
    expect(error.kind).toBe('auth');
    expect(error.message).toBe(AI_TEXT.authFailed);
    expect(String(error.stack)).not.toContain(KEY);
  });

  it('retries once when overloaded', async () => {
    vi.useFakeTimers();
    let n = 0;
    const { calls } = stubFetch(() => (n++ === 0 ? json({ type: 'error', error: { type: 'overloaded_error' } }, 529) : anthropicReply({ gloss: 'banc' })));
    const done = complete(claude, 'claude-haiku-5-5', prompt);
    await vi.runAllTimersAsync();
    expect((await done).text).toBe('{"gloss":"banc"}');
    expect(calls).toHaveLength(2);
    vi.useRealTimers();
  });

  it('reports an unreachable service', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    expect((await failure(complete(claude, 'claude-haiku-5-5', prompt))).message).toBe(AI_TEXT.unreachable);
  });

  it('tests the key and models by looking the models up, which costs nothing', async () => {
    const { calls } = stubFetch((call) => (call.url.endsWith('claude-sonnet-5-5') ? json({ type: 'error' }, 404) : json({ id: 'claude-haiku-5-5' })));
    const result = await testProvider(claude);
    expect(calls.map((c) => c.url)).toEqual(['https://api.anthropic.com/v1/models/claude-haiku-5-5', 'https://api.anthropic.com/v1/models/claude-sonnet-5-5']);
    expect(calls[0]!.headers['x-api-key']).toBe(KEY);
    expect(result).toEqual({ ok: false, message: AI_TEXT.testModelMissing('claude-sonnet-5-5') });
  });
});

describe('OpenAI-compatible', () => {
  const reply = (content: string) => json({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 4 } });

  it('asks for a JSON-schema answer with a bearer key', async () => {
    const { calls } = stubFetch(() => reply('{"gloss":"banc"}'));
    expect(await complete(openai, 'qwen', prompt)).toEqual({ text: '{"gloss":"banc"}', inputTokens: 30, outputTokens: 4 });
    expect(calls[0]!.url).toBe('http://localhost:8080/v1/chat/completions');
    expect(calls[0]!.headers.authorization).toBe('Bearer sk-oa');
    expect(calls[0]!.body.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'gloss_translation', schema: prompt.schema, strict: true } });
    expect(calls[0]!.body.messages[0]).toEqual({ role: 'system', content: prompt.system });
  });

  it('falls back to plain JSON mode for servers without schemas', async () => {
    const { calls } = stubFetch((call) => (call.body.response_format.type === 'json_schema' ? json({ error: 'unsupported' }, 400) : reply('{"gloss":"banc"}')));
    await complete(openai, 'qwen', prompt);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body.response_format).toEqual({ type: 'json_object' });
    expect(calls[1]!.body.messages[0].content).toContain('"required":["gloss"]');
  });

  it('sends no authorization header without a key', async () => {
    const { calls } = stubFetch(() => reply('{}'));
    await complete({ ...openai, apiKey: '' }, 'qwen', prompt);
    expect(calls[0]!.headers.authorization).toBeUndefined();
  });

  it('lists models when testing', async () => {
    stubFetch(() => json({ data: [{ id: 'qwen' }, { id: 'llama' }] }));
    expect(await testProvider(openai)).toEqual({ ok: true, message: AI_TEXT.testOkModels(2), models: ['qwen', 'llama'] });
  });
});

describe('Ollama', () => {
  it('asks /api/chat for an answer following the schema', async () => {
    const { calls } = stubFetch(() => json({ message: { role: 'assistant', content: '{"gloss":"banc"}' }, done: true, done_reason: 'stop', prompt_eval_count: 40, eval_count: 6 }));
    expect(await complete(ollama, 'gemma3', prompt)).toEqual({ text: '{"gloss":"banc"}', inputTokens: 40, outputTokens: 6 });
    expect(calls[0]!.url).toBe('http://localhost:11434/api/chat');
    expect(calls[0]!.body).toMatchObject({ model: 'gemma3', stream: false, format: prompt.schema });
    expect(calls[0]!.headers.authorization).toBeUndefined();
  });

  it('explains what to do when Ollama refuses the extension', async () => {
    stubFetch(() => new Response('', { status: 403 }));
    expect((await failure(complete(ollama, 'gemma3', prompt))).message).toBe(AI_TEXT.ollamaOrigins);
  });

  it('checks the models are installed, accepting names without “:latest”', async () => {
    stubFetch(() => json({ models: [{ name: 'gemma3:latest' }, { name: 'qwen3:8b' }] }));
    expect(await testProvider(ollama)).toEqual({ ok: false, message: AI_TEXT.testModelMissing('gemma3:12b'), models: ['gemma3:latest', 'qwen3:8b'] });
  });

  it('asks Ollama for a model with a POST, so a refused extension origin shows when testing (W26)', async () => {
    const names = { models: [{ name: 'gemma3:latest' }, { name: 'gemma3:12b' }] };
    const { calls } = stubFetch((call) => (call.url.endsWith('/api/show') ? new Response('', { status: 403 }) : json(names)));
    expect(await testProvider(ollama)).toEqual({ ok: false, message: AI_TEXT.ollamaOrigins });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET http://localhost:11434/api/tags', 'POST http://localhost:11434/api/show']);
    expect(calls[1]!.body).toEqual({ model: 'gemma3' });
    stubFetch((call) => (call.url.endsWith('/api/show') ? json({ details: { family: 'gemma3' } }) : json(names)));
    expect(await testProvider(ollama)).toEqual({ ok: true, message: AI_TEXT.testOkModels(2), models: ['gemma3:latest', 'gemma3:12b'] });
  });
});
