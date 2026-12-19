/**
 * AI help in the background: answers the `ai:*` messages from cache when it can, and otherwise
 * asks the learner's chosen provider through the queue, counting every request against the
 * daily limit.
 */
import { browser } from 'wxt/browser';
import { cacheClear, cacheCounts, cacheGet, cachePut, choiceKey, explanationKey, glossKey, type CachedChoice } from './cache.ts';
import { buildPrompt, MAX_BATCH_LINES, MAX_BATCH_WORDS, parseJson, readExplanation, readGloss, readSenses, BadAnswer, type Prompt } from './prompt.ts';
import { AiError, complete, testProvider, type Provider } from './providers.ts';
import { Queue, Skipped } from './queue.ts';
import { activeProvider, loadAiSettings, loadUsage, providerPermitted, recordUsage, settingsProblem, underLimit } from './settings.ts';
import { AI_TEXT } from './strings.ts';
import type {
  AiStatus,
  AiTestResult,
  AiUnavailable,
  ExplainRequest,
  ExplainResponse,
  LineSenses,
  SenseChoice,
  SensesRequest,
  SensesResponse,
  SenseTarget,
  SenseWord,
  TranslateGlossRequest,
  TranslateGlossResponse,
} from './types.ts';

const queue = new Queue(2, 16);

/** Work already asked for, so a second request for the same thing waits for the first. */
const inFlight = new Map<string, Promise<unknown>>();

function shared<T>(key: string, work: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const run = work().finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

type Ready = { provider: Provider; dailyLimit: number; settings: Awaited<ReturnType<typeof loadAiSettings>> };

/** The provider to use, or why there is none. */
async function ready(): Promise<Ready | AiUnavailable> {
  const settings = await loadAiSettings();
  if (!settings.enabled) return { state: 'off' };
  const problem = settingsProblem(settings);
  if (problem) return { state: 'unconfigured', reason: problem };
  if (!(await providerPermitted(settings))) return { state: 'unconfigured', reason: AI_TEXT.noPermission };
  return { provider: activeProvider(settings), dailyLimit: settings.dailyLimit, settings };
}

const isReady = (r: Ready | AiUnavailable): r is Ready => 'provider' in r;

async function learnerLanguage(given?: string): Promise<string> {
  if (given) return given;
  const { settings } = (await browser.storage.local.get('settings')) as { settings?: { nativeLang?: string } };
  return settings?.nativeLang || 'en';
}

/** Ask the model, count the request, and parse the answer as JSON. */
async function ask(r: Ready, model: string, prompt: Prompt, urgent: boolean): Promise<unknown> {
  if (!(await underLimit(r.settings))) throw new AiError('rate', AI_TEXT.limitReached);
  return queue.run(async () => {
    const completion = await complete(r.provider, model, prompt);
    await recordUsage(model, completion.inputTokens, completion.outputTokens, completion.costUsd);
    try {
      return parseJson(completion.text);
    } catch (error) {
      if (error instanceof BadAnswer) throw new AiError('answer', AI_TEXT.badAnswer);
      throw error;
    }
  }, urgent);
}

/** What to tell the caller about a failed request. Errors of mitaii's own are logged, without the request. */
function unavailable(error: unknown): AiUnavailable {
  if (error instanceof AiError) return error.message === AI_TEXT.limitReached ? { state: 'limit' } : { state: 'error', error: error.message };
  if (error instanceof BadAnswer) return { state: 'error', error: AI_TEXT.badAnswer };
  console.warn('[mitaii] AI help failed:', error instanceof Error ? error.name : typeof error);
  return { state: 'error', error: AI_TEXT.internal };
}

// ----- ai:senses -----

/** A word left out by the model; cached so the line is not asked again. */
const NO_CHOICE: CachedChoice = { entryId: -1, sense: -1, gloss: '' };

/** Whether a word needs the model: several senses to choose from, or a gloss in another language. */
const needsModel = (word: SenseWord, glossLang: string, learnerLang: string) => word.candidates.length > 1 || (word.candidates.length === 1 && glossLang !== learnerLang);

function toChoice(word: SenseWord, cached: CachedChoice, fromCache: boolean): SenseChoice | undefined {
  if (cached.entryId < 0) return undefined;
  // The dictionary may have changed since: only keep a pick that is still among the candidates.
  if (!word.candidates.some((c) => c.entryId === cached.entryId && c.sense === cached.sense)) return undefined;
  return { token: word.token, entryId: cached.entryId, sense: cached.sense, gloss: cached.gloss, ...(fromCache && { cached: true }) };
}

function validTargets(request: SensesRequest, glossLang: string, learnerLang: string): { target: SenseTarget; text: string }[] {
  const texts = new Map((Array.isArray(request.lines) ? request.lines : []).map((l) => [l.index, l.text]));
  const seen = new Set<number>();
  const out: { target: SenseTarget; text: string }[] = [];
  for (const target of Array.isArray(request.targets) ? request.targets : []) {
    const text = texts.get(target.line);
    if (typeof text !== 'string' || seen.has(target.line) || !Array.isArray(target.words)) continue;
    seen.add(target.line);
    const words = target.words.filter((w) => Number.isInteger(w.token) && Array.isArray(w.candidates) && needsModel(w, glossLang, learnerLang));
    out.push({ target: { line: target.line, words }, text });
  }
  return out.sort((a, b) => a.target.line - b.target.line);
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
}

/** Lines being asked about, by (language, learner language, text, tokens). */
const lineFlights = new Map<string, Promise<SenseChoice[]>>();

/** One request for a few lines; the choices of each line, in the batch's order. Caches every word, picked or not. */
async function askSenses(
  r: Ready,
  request: SensesRequest,
  lang: string,
  learnerLang: string,
  glossLang: string,
  batch: { target: SenseTarget; text: string }[],
  wordKey: (text: string, word: SenseWord) => string,
): Promise<SenseChoice[][]> {
  const targets = batch.map((b) => b.target);
  const answer = await ask(r, r.provider.wordModel, buildPrompt({ kind: 'senses', lang, learnerLang, glossLang, lines: request.lines, targets }), Boolean(request.urgent));
  const byKey = new Map(readSenses(answer, targets).map((p) => [`${p.line}:${p.token}`, p]));
  const store: [string, CachedChoice][] = [];
  const out = batch.map(({ target, text }) =>
    target.words.flatMap((word) => {
      const p = byKey.get(`${target.line}:${word.token}`);
      const candidate = p ? word.candidates[p.choice] : undefined;
      const value: CachedChoice = candidate ? { entryId: candidate.entryId, sense: candidate.sense, gloss: p!.gloss } : NO_CHOICE;
      store.push([wordKey(text, word), value]);
      const choice = toChoice(word, value, false);
      return choice ? [choice] : [];
    }),
  );
  await cachePut('choices', store);
  return out;
}

export async function senses(request: SensesRequest): Promise<SensesResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const learnerLang = await learnerLanguage(request.learnerLang);
  const glossLang = request.glossLang || 'en';
  const lang = request.lang;
  const targets = validTargets(request, glossLang, learnerLang);
  const wordKey = (text: string, w: SenseWord) => choiceKey(lang, learnerLang, text, w.token, w.lemma || w.text);

  const cached = await cacheGet('choices', targets.flatMap(({ target, text }) => target.words.map((w) => wordKey(text, w))));
  const results = new Map<number, LineSenses>();
  const toAsk: { target: SenseTarget; text: string }[] = [];
  for (const { target, text } of targets) {
    const choices: SenseChoice[] = [];
    const missing: SenseWord[] = [];
    for (const word of target.words) {
      const hit = cached.get(wordKey(text, word));
      if (!hit) missing.push(word);
      else {
        const choice = toChoice(word, hit, true);
        if (choice) choices.push(choice);
      }
    }
    results.set(target.line, { line: target.line, choices });
    if (missing.length) toAsk.push({ target: { line: target.line, words: missing }, text });
  }

  // A line already being asked about (by an earlier precompute, or twice in this request) is
  // waited for, not asked again.
  type Item = { target: SenseTarget; text: string; done: Deferred<SenseChoice[]> };
  const waits: { line: number; promise: Promise<SenseChoice[]> }[] = [];
  const fresh: Item[] = [];
  for (const { target, text } of toAsk) {
    const key = JSON.stringify([lang, learnerLang, text.trim(), target.words.map((w) => w.token)]);
    const pending = lineFlights.get(key);
    if (pending) {
      waits.push({ line: target.line, promise: pending });
      continue;
    }
    const done = deferred<SenseChoice[]>();
    lineFlights.set(key, done.promise);
    void done.promise.then(
      () => lineFlights.delete(key),
      () => lineFlights.delete(key),
    );
    fresh.push({ target, text, done });
    waits.push({ line: target.line, promise: done.promise });
  }

  // Consecutive lines go together, up to a few lines and a few dozen words per request.
  const batches: Item[][] = [];
  for (const item of fresh) {
    const last = batches.at(-1);
    const words = (last ?? []).reduce((n, i) => n + i.target.words.length, 0);
    const fits = last && last.length < MAX_BATCH_LINES && words + item.target.words.length <= MAX_BATCH_WORDS && item.target.line - last.at(-1)!.target.line <= 2;
    if (fits) last.push(item);
    else batches.push([item]);
  }
  for (const batch of batches) {
    void askSenses(r, request, lang, learnerLang, glossLang, batch, wordKey).then(
      (out) => batch.forEach((item, i) => item.done.resolve(out[i]!)),
      (error) => batch.forEach((item) => item.done.reject(error)),
    );
  }

  const errors: AiUnavailable[] = [];
  await Promise.all(
    waits.map(async ({ line, promise }) => {
      try {
        results.get(line)!.choices.push(...(await promise));
      } catch (error) {
        const reason: LineSenses['missing'] = error instanceof Skipped ? 'skipped' : error instanceof AiError && error.message === AI_TEXT.limitReached ? 'limit' : 'error';
        if (!(error instanceof Skipped)) errors.push(unavailable(error));
        results.get(line)!.missing = reason;
      }
    }),
  );

  const lines = [...results.values()].map((l) => ({ ...l, choices: l.choices.sort((a, b) => a.token - b.token) }));
  // Nothing to show and something went wrong: say what, once, rather than per line.
  if (errors.length && lines.every((l) => !l.choices.length)) return errors[0]!;
  return { state: 'ok', lines };
}

// ----- ai:explain -----

export async function explain(request: ExplainRequest): Promise<ExplainResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const learnerLang = await learnerLanguage(request.learnerLang);
  const line = (Array.isArray(request.lines) ? request.lines : []).find((l) => l.index === request.line);
  if (!line) throw new Error('the line to explain is not among the lines given');
  // W44 (SUB-17): a picked phrase asks a different question of the same line.
  const phrase = typeof request.phrase === 'string' && request.phrase.trim() ? request.phrase.trim() : undefined;
  const key = explanationKey(request.lang, learnerLang, phrase ? `${line.text}\n\u0000${phrase}` : line.text);
  const hit = (await cacheGet('explanations', [key])).get(key);
  if (hit) return { state: 'ok', explanation: hit, cached: true };
  try {
    const explanation = await shared(`explain:${key}`, async () => {
      const prompt = buildPrompt({ kind: 'explain', lang: request.lang, learnerLang, lines: request.lines, line: request.line, phrase });
      const value = readExplanation(await ask(r, r.provider.explainModel, prompt, true));
      await cachePut('explanations', [[key, value]]);
      return value;
    });
    return { state: 'ok', explanation, cached: false };
  } catch (error) {
    return unavailable(error);
  }
}

// ----- ai:translateGloss (LANG-04) -----

export async function translateGloss(request: TranslateGlossRequest): Promise<TranslateGlossResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const learnerLang = await learnerLanguage(request.learnerLang);
  const glossLang = request.glossLang || 'en';
  if (glossLang === learnerLang) return { state: 'ok', gloss: request.gloss, cached: true };
  const key = glossKey(request.lang, learnerLang, request.entryId, request.sense, request.gloss);
  const hit = (await cacheGet('glosses', [key])).get(key);
  if (hit) return { state: 'ok', gloss: hit.gloss, cached: true };
  try {
    const gloss = await shared(`gloss:${key}`, async () => {
      const prompt = buildPrompt({ kind: 'gloss', lang: request.lang, learnerLang, glossLang, headword: request.headword, gloss: request.gloss });
      const value = readGloss(await ask(r, r.provider.wordModel, prompt, true));
      await cachePut('glosses', [[key, { gloss: value }]]);
      return value;
    });
    return { state: 'ok', gloss, cached: false };
  } catch (error) {
    return unavailable(error);
  }
}

// ----- ai:status, ai:test, ai:clearCache -----

export async function status(): Promise<AiStatus> {
  const settings = await loadAiSettings();
  const problem = settingsProblem(settings) ?? (settings.enabled && !(await providerPermitted(settings)) ? AI_TEXT.noPermission : undefined);
  return {
    enabled: settings.enabled,
    provider: settings.provider,
    ...(problem && { problem }),
    precompute: settings.precompute,
    usage: await loadUsage(),
    queued: queue.pending,
    cache: await cacheCounts(),
  };
}

export async function test(): Promise<AiTestResult> {
  const settings = await loadAiSettings();
  const problem = settingsProblem(settings);
  if (problem && problem !== AI_TEXT.noModel) return { ok: false, message: problem };
  if (!(await providerPermitted(settings))) return { ok: false, message: AI_TEXT.noPermission };
  return testProvider(activeProvider(settings));
}

export async function clearCache(): Promise<null> {
  await cacheClear();
  return null;
}
