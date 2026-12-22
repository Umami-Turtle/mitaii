// A local stand-in for an OpenAI-compatible service and for Ollama, for the AI checks without a real
// key, service or cost (p1.mjs `ai`). It speaks each API's request and response shapes (checked
// against the official references: OpenAI's Chat Completions and Models, Ollama's /api/chat and
// /api/tags) and records every request so the test can check what mitaii sent.
//
// OpenAI-compatible, under /v1:  GET /v1/models → { object: 'list', data: [{ id, object: 'model', … }] }
//                                POST /v1/chat/completions → { choices: [{ message: { content }, finish_reason }], usage }
// Ollama, at the root:           GET /api/tags → { models: [{ name, model, … }] }
//                                POST /api/chat → { message: { role, content }, done, done_reason, prompt_eval_count, eval_count }
//                                POST /api/show { model } → { details, capabilities, … } (404 { error } for an unknown model)
//
// Answers follow mitaii's JSON schemas (lib/ai/prompt.ts): for word senses it picks the LAST listed
// choice of each word (so the pick differs from the dictionary's first sense) with the gloss
// "stub gloss <token>"; a line's explanation starts with "STUB EXPLANATION".
import http from 'node:http';

export const STUB_KEY = 'stub-key-not-a-secret';
export const OPENAI_MODELS = ['stub-small', 'stub-large'];
export const OLLAMA_MODELS = ['stub-llama:latest', 'stub-qwen:7b'];

/** Which of mitaii's tasks a request is: from the schema's name (OpenAI), the schema's fields (Ollama) or the instructions. */
function taskOf(body) {
  const name = body.response_format?.json_schema?.name;
  if (name === 'word_senses' || name === 'line_explanation' || name === 'gloss_translation' || name === 'line_translation') return name;
  const props = body.format?.properties ?? {};
  if (props.lines) return 'word_senses';
  if (props.meaning) return 'line_explanation';
  if (props.gloss) return 'gloss_translation';
  const system = body.messages?.find((m) => m.role === 'system')?.content ?? '';
  if (/choose the dictionary sense/.test(system)) return 'word_senses';
  if (/You explain a line/.test(system)) return 'line_explanation';
  return 'gloss_translation';
}

/** The answer for a task, as the model would give it. */
function answer(task, user) {
  if (task === 'word_senses') {
    const lines = [];
    let line, word;
    for (const row of user.split('\n')) {
      const l = /^Line (\d+): .*?(\(context\))?$/.exec(row);
      if (l) { line = l[2] ? undefined : { line: Number(l[1]), words: [] }; if (line) lines.push(line); word = undefined; continue; }
      const w = /^\s+Word token=(\d+)/.exec(row);
      if (w && line) { word = { token: Number(w[1]), choice: 0, gloss: `stub gloss ${w[1]}` }; line.words.push(word); continue; }
      const c = /^\s+choice=(\d+)/.exec(row);
      if (c && word) word.choice = Number(c[1]);
    }
    return { lines };
  }
  if (task === 'line_explanation') {
    const said = /Line to explain:\n"(.*)"/.exec(user)?.[1] ?? '';
    return { meaning: `STUB EXPLANATION of “${said}”.`, notes: [{ phrase: said.split(' ').slice(0, 2).join(' '), note: 'A stub note about these words.' }] };
  }
  // W65: each line asked about (not the context lines) as "EN <line>"
  if (task === 'line_translation') return { lines: [...user.matchAll(/^Line (\d+): ("(?:[^"\\]|\\.)*")$/gm)].map((m) => ({ line: Number(m[1]), text: `EN ${JSON.parse(m[2])}` })) };
  return { gloss: 'stub translation' };
}

/**
 * Starts both stand-ins on one port. `state.ollamaOrigins = false` makes the Ollama side refuse
 * browser extensions with 403, as a real Ollama does without OLLAMA_ORIGINS.
 */
export function startAiStub(port = 8767) {
  const state = { requests: [], ollamaOrigins: true };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const url = new URL(req.url, `http://${req.headers.host}`);
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { body = { unparsed: raw.slice(0, 200) }; }
      const record = { method: req.method, path: url.pathname, origin: req.headers.origin ?? '', auth: req.headers.authorization ?? '', body, at: Date.now() };
      state.requests.push(record);
      const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
      const user = body.messages?.find((m) => m.role === 'user')?.content ?? '';

      // ---- OpenAI-compatible
      if (url.pathname.startsWith('/v1/')) {
        if (req.headers.authorization !== `Bearer ${STUB_KEY}`) return send(401, { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } });
        if (req.method === 'GET' && url.pathname === '/v1/models') return send(200, { object: 'list', data: OPENAI_MODELS.map((id) => ({ id, object: 'model', created: 1_700_000_000, owned_by: 'stub' })) });
        if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
          if (!OPENAI_MODELS.includes(body.model)) return send(404, { error: { message: `The model ${body.model} does not exist`, type: 'invalid_request_error', code: 'model_not_found' } });
          const task = (record.task = taskOf(body));
          return send(200, {
            id: `chatcmpl-stub${state.requests.length}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model,
            choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(answer(task, user)), refusal: null, annotations: [] }, logprobs: null, finish_reason: 'stop' }],
            usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
          });
        }
        return send(404, { error: { message: 'not found' } });
      }

      // ---- Ollama
      if (url.pathname.startsWith('/api/')) {
        if (!state.ollamaOrigins && /^(chrome|moz)-extension:/.test(req.headers.origin ?? '')) { res.writeHead(403); return res.end(); }
        if (req.method === 'GET' && url.pathname === '/api/tags') {
          return send(200, { models: OLLAMA_MODELS.map((name) => ({ name, model: name, modified_at: '2026-12-01T10:00:00Z', size: 4_000_000_000, digest: 'stub', details: { format: 'gguf', family: 'stub', families: ['stub'], parameter_size: '7B', quantization_level: 'Q4_K_M' } })) });
        }
        if (req.method === 'POST' && url.pathname === '/api/show') {
          const known = OLLAMA_MODELS.some((m) => m === body.model || m === `${body.model}:latest`);
          if (!known) return send(404, { error: `model '${body.model}' not found` });
          return send(200, { modelfile: '', parameters: '', template: '{{ .Prompt }}', details: { format: 'gguf', family: 'stub', families: ['stub'], parameter_size: '7B', quantization_level: 'Q4_K_M' }, capabilities: ['completion'] });
        }
        if (req.method === 'POST' && url.pathname === '/api/chat') {
          const known = OLLAMA_MODELS.some((m) => m === body.model || m === `${body.model}:latest`);
          if (!known) return send(404, { error: `model '${body.model}' not found` });
          const task = (record.task = taskOf(body));
          return send(200, {
            model: body.model, created_at: new Date().toISOString(), message: { role: 'assistant', content: JSON.stringify(answer(task, user)) },
            done: true, done_reason: 'stop', total_duration: 1_000_000, load_duration: 100_000, prompt_eval_count: 110, prompt_eval_duration: 100_000, eval_count: 25, eval_duration: 500_000,
          });
        }
        return send(404, { error: 'not found' });
      }
      send(404, { error: 'not found' });
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ state, origin: `http://127.0.0.1:${port}`, close: () => server.close() })));
}
