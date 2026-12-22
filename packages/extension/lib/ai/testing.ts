/** Test doubles for AI help's tests: an in-memory `browser` and a scripted `fetch`. Not used by the extension. */
import { vi } from 'vitest';

export function makeFakeBrowser() {
  const store = new Map<string, unknown>();
  const granted = new Set<string>();
  return {
    store,
    granted,
    browser: {
      storage: {
        local: {
          get: vi.fn(async (keys?: string | string[]) => {
            const list = keys === undefined ? [...store.keys()] : Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
          }),
        },
      },
      permissions: {
        contains: vi.fn(async ({ origins = [] }: { origins?: string[] }) => origins.every((o) => granted.has(o))),
        request: vi.fn(async ({ origins = [] }: { origins?: string[] }) => {
          for (const o of origins) granted.add(o);
          return true;
        }),
      },
      runtime: { sendMessage: vi.fn() },
    },
  };
}

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

/** Replace `fetch` with one that records calls and answers from `respond`. */
export function stubFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string | URL, init: RequestInit = {}) => {
    const call: Call = {
      url: String(url),
      method: init.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return respond(call);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

export const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

/** An Anthropic Messages API reply whose text is `answer` as JSON. */
export const anthropicReply = (answer: unknown, usage = { input_tokens: 100, output_tokens: 20 }) =>
  json({ type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }], usage });

// ----- W58: fakes answering by task, with errors, rate limits and costs -----

/** Which task a request body asks for: the JSON schema's name (OpenAI shape) or its properties (Anthropic shape). */
export function taskOf(body: any): 'senses' | 'explain' | 'gloss' | 'ask' | 'translate' | 'literal' | 'sentence' | 'recap' | 'easier' | 'tutor' | 'writing' | 'page' | 'unknown' {
  const name = body?.response_format?.json_schema?.name;
  if (name === 'follow_up_answer') return 'ask';
  if (name === 'line_translation') return 'translate';
  if (name === 'literal_translation') return 'literal';
  const schema = body?.output_config?.format?.schema ?? body?.response_format?.json_schema?.schema ?? body?.format;
  const props = schema?.properties ?? {};
  if ('answer' in props) return 'ask';
  // W72
  if ('reply' in props) return 'tutor';
  if ('used' in props) return 'writing';
  if ('blocks' in props) return 'page';
  if ('text' in props) return /Write a recap/.test(JSON.stringify(body)) ? 'recap' : 'easier';
  if ('wordRight' in props) return 'sentence'; // W64
  if ('gloss' in props) return 'gloss';
  if ('meaning' in props) return 'explain';
  const item = props.lines?.items?.properties ?? {};
  if ('words' in item) return 'senses';
  if ('literal' in item) return 'literal';
  if ('text' in item) return 'translate';
  return 'unknown';
}

/** The numbers of the lines a request asks about (not those marked as context). */
export function askedLines(body: any): number[] {
  const text: string = body?.messages?.find((m: any) => m.role === 'user')?.content ?? '';
  const content = typeof text === 'string' ? text : JSON.stringify(text);
  return [...content.matchAll(/Line (\d+): "(?:[^"\\]|\\.)*"(?! \(context\))/g)].map((m) => Number(m[1]));
}

export interface FakeAnthropic {
  calls: Call[];
  fetchMock: ReturnType<typeof stubFetch>['fetchMock'];
  /** Answer the next requests with this HTTP status instead (429: rate limited). */
  failNext(status: number, times?: number): void;
}

/**
 * An Anthropic Messages API stand-in that answers each task with `answers[task](body)`, counts
 * `usage` tokens per request, and can fail the next requests (rate limits, overload).
 */
export function fakeAnthropic(answers: Partial<Record<ReturnType<typeof taskOf>, (body: any) => unknown>>, usage = { input_tokens: 1000, output_tokens: 200 }): FakeAnthropic {
  let failures: number[] = [];
  const { calls, fetchMock } = stubFetch((call) => {
    const status = failures.shift();
    if (status) return json({ type: 'error', error: { type: status === 429 ? 'rate_limit_error' : 'overloaded_error', message: 'busy' } }, status);
    const task = taskOf(call.body);
    const answer = answers[task];
    if (!answer) return json({ type: 'error', error: { type: 'invalid_request_error', message: `no fake for ${task}` } }, 400);
    return anthropicReply(answer(call.body), usage);
  });
  return {
    calls,
    fetchMock,
    failNext(status, times = 1) {
      failures = [...failures, ...Array.from({ length: times }, () => status)];
    },
  };
}
