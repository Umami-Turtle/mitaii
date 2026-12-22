/**
 * AI help in the background: answers the `ai:*` messages from cache when it can, and otherwise
 * asks the learner's chosen provider through the queue, counting every request against the
 * daily limit.
 */
import { browser } from 'wxt/browser';
import { accuracyCsv, loadAccuracy } from './accuracy.ts';
import { cacheClear, cacheCounts, cacheGet, cachePut, choiceKey, explanationKey, glossKey, literalKey, threadKey, translationKey, type CachedChoice } from './cache.ts';
import { resolveDepth } from './depth.ts';
import { costOf, estimateTokens, priceFor, type Price } from './pricing.ts';
import {
  BATCH_LINES,
  BATCH_WORDS,
  buildPrompt,
  MAX_BATCH_LINES,
  MAX_BATCH_WORDS,
  MAX_QUESTION,
  parseJson,
  readAnswer,
  readExplanation,
  readGloss,
  readLiterals,
  readSenses,
  readTranslations,
  BadAnswer,
  TRANSLATE_BATCH_LINES,
  TRANSLATE_LINES,
  type Prompt,
} from './prompt.ts';
import { AiError, complete, openrouterModels, testProvider, type Provider } from './providers.ts';
import { Queue, Skipped } from './queue.ts';
import { activeProvider, loadAiSettings, loadUsage, providerPermitted, recordUsage, settingsProblem, underLimit } from './settings.ts';
import { MAX_SENTENCE, readSentenceCheck, sentencePrompt, type CheckSentenceRequest, type CheckSentenceResponse } from './sentence.ts'; // W64 (OUT-01)
import { visualTokens } from './read-page.ts'; // W72
import { capReached, loadSpend, recordSpend } from './spend.ts';
import { AI_TEXT } from './strings.ts';
import type {
  AiAccuracy,
  AiLine,
  AiStatus,
  AiTestResult,
  AiUnavailable,
  AskAbout,
  AskRequest,
  AskResponse,
  ChatTurn,
  Depth,
  Estimate,
  EstimateRequest,
  EstimateResponse,
  ExplainRequest,
  ExplainResponse,
  LineSenses,
  LiteralLine,
  LiteralRequest,
  LiteralResponse,
  SenseChoice,
  SensesRequest,
  SensesResponse,
  SenseTarget,
  SenseWord,
  SpendSummary,
  ThreadRequest,
  TranslateGlossRequest,
  TranslateGlossResponse,
  TranslateLinesRequest,
  TranslateLinesResponse,
} from './types.ts';

const queue = new Queue(2, 16);

/** Work already asked for, so a second request for the same thing waits for the first. */
const inFlight = new Map<string, Promise<unknown>>();

export function shared<T>(key: string, work: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const run = work().finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

export type Ready = { provider: Provider; dailyLimit: number; settings: Awaited<ReturnType<typeof loadAiSettings>> };

/** The provider to use, or why there is none. */
export async function ready(): Promise<Ready | AiUnavailable> {
  const settings = await loadAiSettings();
  if (!settings.enabled) return { state: 'off' };
  const problem = settingsProblem(settings);
  if (problem) return { state: 'unconfigured', reason: problem };
  if (!(await providerPermitted(settings))) return { state: 'unconfigured', reason: AI_TEXT.noPermission };
  return { provider: activeProvider(settings), dailyLimit: settings.dailyLimit, settings };
}

export const isReady = (r: Ready | AiUnavailable): r is Ready => 'provider' in r;

export async function learnerLanguage(given?: string): Promise<string> {
  if (given) return given;
  const { settings } = (await browser.storage.local.get('settings')) as { settings?: { nativeLang?: string } };
  return settings?.nativeLang || 'en';
}

/** W58 (AI-15): the price of a model of the active provider, or undefined when unknown. */
export async function priceOf(r: Ready, model: string): Promise<Price | undefined> {
  const listed =
    r.provider.id === 'openrouter'
      ? (await openrouterModels(r.provider).catch(() => [])).map((m) => ({ id: m.id, free: m.free, prompt: m.pricePrompt, completion: m.priceCompletion }))
      : [];
  return priceFor(r.provider.id, model, r.settings.prices, listed);
}

/** W58 (AI-15): stop at this month's spending limit. */
async function checkCap(r: Ready): Promise<void> {
  if (await capReached(r.settings.monthlyCapUsd)) throw new AiError('cap', AI_TEXT.capReached);
}

/** Ask the model, count the request, and parse the answer as JSON. */
export async function ask(r: Ready, model: string, prompt: Prompt, urgent: boolean): Promise<unknown> {
  if (!(await underLimit(r.settings))) throw new AiError('rate', AI_TEXT.limitReached);
  await checkCap(r);
  return queue.run(async () => {
    if (prompt.signal?.aborted) throw new AiError('stopped', AI_TEXT.stopped); // W72: stopped while it waited
    // Work that waited in the queue may find the month's limit reached meanwhile (W58).
    await checkCap(r);
    const completion = await complete(r.provider, model, prompt).catch(async (error: unknown) => {
      // W72: a request stopped on its way may still be charged for what was sent: counted, as estimated.
      if (error instanceof AiError && error.kind === 'stopped') {
        const sent = promptTokens(prompt) + (prompt.image ? visualTokens(prompt.image.width, prompt.image.height) : 0);
        const price = await priceOf(r, model);
        const cost = price ? costOf(price, sent, 0) : undefined;
        await recordUsage(model, sent, 0, cost);
        await recordSpend(r.provider.id, model, sent, 0, cost);
      }
      throw error;
    });
    // W58 (AI-15): the cost the provider reported, or worked out from the model's known price.
    const price = completion.costUsd === undefined ? await priceOf(r, model) : undefined;
    const cost = completion.costUsd ?? (price ? costOf(price, completion.inputTokens, completion.outputTokens) : undefined);
    await recordUsage(model, completion.inputTokens, completion.outputTokens, cost);
    await recordSpend(r.provider.id, model, completion.inputTokens, completion.outputTokens, cost);
    try {
      return parseJson(completion.text);
    } catch (error) {
      if (error instanceof BadAnswer) throw new AiError('answer', AI_TEXT.badAnswer);
      throw error;
    }
  }, urgent);
}

/** What to tell the caller about a failed request. Errors of mitaii's own are logged, without the request. */
export function unavailable(error: unknown): AiUnavailable {
  if (error instanceof AiError && error.kind === 'cap') return { state: 'limit', which: 'month' };
  if (error instanceof AiError) return error.message === AI_TEXT.limitReached ? { state: 'limit', which: 'day' } : { state: 'error', error: error.message };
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
  return {
    token: word.token,
    entryId: cached.entryId,
    sense: cached.sense,
    gloss: cached.gloss,
    ...(fromCache && { cached: true }),
    ...(cached.provider && { provider: cached.provider }),
    ...(cached.model && { model: cached.model }),
  };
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
      const value: CachedChoice = candidate ? { entryId: candidate.entryId, sense: candidate.sense, gloss: p!.gloss, provider: r.provider.id, model: r.provider.wordModel } : NO_CHOICE;
      store.push([wordKey(text, word), value]);
      const choice = toChoice(word, value, false);
      return choice ? [choice] : [];
    }),
  );
  await cachePut('choices', store);
  return out;
}

/** Consecutive lines in groups of at most `maxLines` lines and `maxWords` words, with gaps of at most 2 lines. */
export function groupLines<T extends { target: SenseTarget }>(items: T[], maxLines: number, maxWords: number): T[][] {
  const batches: T[][] = [];
  for (const item of items) {
    const last = batches.at(-1);
    const words = (last ?? []).reduce((n, i) => n + i.target.words.length, 0);
    const fits = last && last.length < maxLines && words + item.target.words.length <= maxWords && item.target.line - last.at(-1)!.target.line <= 2;
    if (fits) last.push(item);
    else batches.push([item]);
  }
  return batches;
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
    if (missing.length && !request.cachedOnly) toAsk.push({ target: { line: target.line, words: missing }, text });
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

  // Consecutive lines go together, up to a few lines and a few dozen words per request (W58: twice
  // that in a batch run for a whole video).
  const batches = groupLines(fresh, request.batch ? BATCH_LINES : MAX_BATCH_LINES, request.batch ? BATCH_WORDS : MAX_BATCH_WORDS);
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

// ----- W58 (AI-09): depth -----

/** Known words of a language, from the knowledge model; set by the handler (tests leave it unset). */
let knownWordCounter: ((lang: string) => Promise<number>) | undefined;
const knownCache = new Map<string, { at: number; count: Promise<number | undefined> }>();
const KNOWN_TTL_MS = 10 * 60_000;

export function setKnownWordCounter(count: ((lang: string) => Promise<number>) | undefined): void {
  knownWordCounter = count;
  knownCache.clear();
}

/** About how many words of `lang` the learner knows (read at most every ten minutes); undefined when unknown. */
export function knownWords(lang: string, now = Date.now()): Promise<number | undefined> {
  if (!knownWordCounter) return Promise.resolve(undefined);
  const hit = knownCache.get(lang);
  if (hit && now - hit.at < KNOWN_TTL_MS) return hit.count;
  // No known words recorded yet says nothing about the learner: the usual explanations then.
  const count = knownWordCounter(lang).then((n) => (n > 0 ? n : undefined)).catch(() => undefined);
  knownCache.set(lang, { at: now, count });
  return count;
}

async function depthOf(r: Ready, lang: string): Promise<{ depth: Depth; inTarget: boolean }> {
  const known = r.settings.depth === 'auto' ? await knownWords(lang) : undefined;
  return { depth: resolveDepth(r.settings.depth, lang, known), inTarget: r.settings.explainInTarget };
}

/** The explanation's cache key; the standard depth in the learner's language keeps the key it always had. */
function explainCacheKey(lang: string, learnerLang: string, text: string, phrase: string | undefined, depth: Depth, inTarget: boolean): string {
  const base = phrase ? `${text}\n\u0000${phrase}` : text;
  return explanationKey(lang, learnerLang, depth === 'standard' && !inTarget ? base : `${base}\n\u0000${depth}${inTarget ? ':target' : ''}`);
}

export async function explain(request: ExplainRequest): Promise<ExplainResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const learnerLang = await learnerLanguage(request.learnerLang);
  const line = (Array.isArray(request.lines) ? request.lines : []).find((l) => l.index === request.line);
  if (!line) throw new Error('the line to explain is not among the lines given');
  // W44 (SUB-17): a picked phrase asks a different question of the same line.
  const phrase = typeof request.phrase === 'string' && request.phrase.trim() ? request.phrase.trim() : undefined;
  // W58 (AI-09): written for the learner's level, and in the language they chose.
  const { depth, inTarget } = await depthOf(r, request.lang);
  const key = explainCacheKey(request.lang, learnerLang, line.text, phrase, depth, inTarget);
  const hit = (await cacheGet('explanations', [key])).get(key);
  if (hit) return { state: 'ok', explanation: hit, cached: true, depth };
  try {
    const explanation = await shared(`explain:${key}`, async () => {
      const prompt = buildPrompt({ kind: 'explain', lang: request.lang, learnerLang, lines: request.lines, line: request.line, phrase, depth, inTarget });
      const value = readExplanation(await ask(r, r.provider.explainModel, prompt, true));
      await cachePut('explanations', [[key, value]]);
      return value;
    });
    return { state: 'ok', explanation, cached: false, depth };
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

// ----- W64 (OUT-01): a sentence the learner wrote, corrected -----

export async function checkSentence(request: CheckSentenceRequest): Promise<CheckSentenceResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const sentence = typeof request.sentence === 'string' ? request.sentence.trim().slice(0, MAX_SENTENCE) : '';
  if (!sentence || typeof request.word !== 'string') throw new Error('no sentence to check');
  const learnerLang = await learnerLanguage(request.learnerLang);
  try {
    return await shared(`sentence:${request.lang}|${learnerLang}|${request.word}|${sentence}`, async () => {
      const prompt = sentencePrompt({ lang: request.lang, learnerLang, word: request.word, meaning: request.meaning, sentence });
      return { state: 'ok' as const, ...readSentenceCheck(await ask(r, r.provider.explainModel, prompt, true), sentence) };
    });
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
    // W58
    learnerLang: await learnerLanguage(),
    lines: { machine: settings.lineTranslation, machineAi: settings.lineTranslationAi, literal: settings.literal },
    spend: await loadSpend(settings.monthlyCapUsd),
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

// ----- W58 (AI-06): follow-up questions -----

/** At most this many questions and answers are kept per conversation. */
export const MAX_TURNS = 20;

function aboutKey(about: AskAbout | undefined): string {
  if (about?.kind === 'word' && typeof about.word === 'string') return `word:${about.word.trim()}`;
  if (about?.kind === 'phrase' && typeof about.text === 'string') return `phrase:${about.text.trim()}`;
  return 'line';
}

/** The conversation kept for a line; there with AI help off too, since it is the learner's own. */
export async function thread(request: ThreadRequest): Promise<{ turns: ChatTurn[] }> {
  if (typeof request.text !== 'string' || !request.text.trim()) return { turns: [] };
  const learnerLang = await learnerLanguage(request.learnerLang);
  const key = threadKey(request.lang, learnerLang, request.text, aboutKey(request.about));
  return { turns: (await cacheGet('threads', [key])).get(key)?.turns ?? [] };
}

export async function followUp(request: AskRequest): Promise<AskResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const question = typeof request.question === 'string' ? request.question.trim().slice(0, MAX_QUESTION) : '';
  if (!question) return { state: 'error', error: AI_TEXT.noQuestion };
  const learnerLang = await learnerLanguage(request.learnerLang);
  const line = (Array.isArray(request.lines) ? request.lines : []).find((l) => l.index === request.line);
  if (!line) throw new Error('the line asked about is not among the lines given');
  const { depth, inTarget } = await depthOf(r, request.lang);
  const key = threadKey(request.lang, learnerLang, line.text, aboutKey(request.about));
  try {
    return await shared(`ask:${key}`, async () => {
      const turns = (await cacheGet('threads', [key])).get(key)?.turns ?? [];
      // The explanation shown above the conversation, when it is about the line or a phrase of it.
      const phrase = request.about?.kind === 'phrase' ? request.about.text : undefined;
      const explained = request.about?.kind === 'word' ? undefined : explainCacheKey(request.lang, learnerLang, line.text, phrase, depth, inTarget);
      const explanation = explained ? (await cacheGet('explanations', [explained])).get(explained) : undefined;
      const prompt = buildPrompt({ kind: 'ask', lang: request.lang, learnerLang, lines: request.lines, line: request.line, about: request.about, explanation, turns, question, depth, inTarget });
      const answer = readAnswer(await ask(r, r.provider.explainModel, prompt, true));
      const next = [...turns, { q: question, a: answer, at: Date.now() }].slice(-MAX_TURNS);
      await cachePut('threads', [[key, { turns: next }]]);
      return { state: 'ok' as const, answer, turns: next, spend: await loadSpend(r.settings.monthlyCapUsd) };
    });
  } catch (error) {
    return unavailable(error);
  }
}

// ----- W58 (AI-07): lines translated by the AI service -----

/** The numbered texts of the lines given, and the targets among them in order, each once. */
function linesAndTargets(lines: AiLine[] | undefined, targets: number[]): { texts: Map<number, string>; asked: number[] } {
  const texts = new Map((Array.isArray(lines) ? lines : []).filter((l) => Number.isInteger(l.index) && typeof l.text === 'string').map((l) => [l.index, l.text]));
  const asked = [...new Set((Array.isArray(targets) ? targets : []).filter((i) => Number.isInteger(i) && texts.get(i)?.trim()))].sort((a, b) => a - b);
  return { texts, asked };
}

/** Consecutive runs of at most `size` lines (gaps of at most 2). */
function runs(indexes: number[], size: number): number[][] {
  const out: number[][] = [];
  for (const i of indexes) {
    const last = out.at(-1);
    if (last && last.length < size && i - last.at(-1)! <= 2) last.push(i);
    else out.push([i]);
  }
  return out;
}

export async function translateLines(request: TranslateLinesRequest): Promise<TranslateLinesResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  if (!r.settings.lineTranslationAi && !request.asked) return { state: 'off' };
  const learnerLang = await learnerLanguage(request.learnerLang);
  if (learnerLang === request.lang) return { state: 'ok', lines: [] };
  const { texts, asked } = linesAndTargets(request.lines, request.targets);
  const title = typeof request.title === 'string' ? request.title.trim().slice(0, 300) : '';
  const keyOf = (i: number) => translationKey(request.lang, learnerLang, title, texts.get(i)!);
  const cached = await cacheGet('translations', asked.map(keyOf));
  const out: { line: number; text: string; cached?: boolean }[] = [];
  const todo: number[] = [];
  // W58: a line said again (same text) is asked once and answered for both.
  const repeats: number[] = [];
  const first = new Set<string>();
  for (const i of asked) {
    const hit = cached.get(keyOf(i));
    if (hit) out.push({ line: i, text: hit.text, cached: true });
    else if (first.has(keyOf(i))) repeats.push(i);
    else (first.add(keyOf(i)), todo.push(i));
  }
  const errors: AiUnavailable[] = [];
  await Promise.all(
    runs(todo, request.batch ? TRANSLATE_BATCH_LINES : TRANSLATE_LINES).map(async (run) => {
      try {
        const got = await shared(`mt:${run.map(keyOf).join('|')}`, async () => {
          const prompt = buildPrompt({ kind: 'translate', lang: request.lang, learnerLang, lines: request.lines, targets: run });
          const lines = readTranslations(await ask(r, r.provider.wordModel, prompt, Boolean(request.urgent)), run);
          await cachePut(
            'translations',
            lines.map((l) => [keyOf(l.line), { text: l.text }]),
          );
          return lines;
        });
        out.push(...got);
      } catch (error) {
        if (!(error instanceof Skipped)) errors.push(unavailable(error));
      }
    }),
  );
  out.push(...sameAs(repeats, out, keyOf));
  if (errors.length && !out.length) return errors[0]!;
  return { state: 'ok', lines: out.sort((a, b) => a.line - b.line) };
}

/** Answers for lines repeating an answered line's text. */
function sameAs<T extends { line: number }>(repeats: number[], out: T[], keyOf: (i: number) => string): T[] {
  if (!repeats.length) return [];
  const byKey = new Map(out.map((l) => [keyOf(l.line), l]));
  return repeats.flatMap((i) => {
    const got = byKey.get(keyOf(i));
    return got ? [{ ...got, line: i }] : [];
  });
}

// ----- W58 (AI-08): literal translations -----

export async function literal(request: LiteralRequest): Promise<LiteralResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  if (r.settings.literal === 'off') return { state: 'off' };
  const learnerLang = await learnerLanguage(request.learnerLang);
  const official = new Map((Array.isArray(request.targets) ? request.targets : []).map((t) => [t.line, typeof t.official === 'string' ? t.official.slice(0, 600) : '']));
  const { texts, asked } = linesAndTargets(request.lines, [...official.keys()]);
  const keyOf = (i: number) => literalKey(request.lang, learnerLang, texts.get(i)!, official.get(i) ?? '');
  const cached = await cacheGet('literals', asked.map(keyOf));
  const out: LiteralLine[] = [];
  const todo: number[] = [];
  const repeats: number[] = [];
  const first = new Set<string>();
  for (const i of asked) {
    const hit = cached.get(keyOf(i));
    if (hit) out.push({ line: i, ...hit, cached: true });
    else if (first.has(keyOf(i))) repeats.push(i);
    else (first.add(keyOf(i)), todo.push(i));
  }
  const errors: AiUnavailable[] = [];
  await Promise.all(
    runs(todo, request.batch ? TRANSLATE_BATCH_LINES : TRANSLATE_LINES).map(async (run) => {
      try {
        const targets = run.map((line) => ({ line, ...(official.get(line) && { official: official.get(line) }) }));
        const got = await shared(`literal:${run.map(keyOf).join('|')}`, async () => {
          const prompt = buildPrompt({ kind: 'literal', lang: request.lang, learnerLang, lines: request.lines, targets });
          const lines = readLiterals(await ask(r, r.provider.wordModel, prompt, Boolean(request.urgent)), targets);
          await cachePut(
            'literals',
            lines.map(({ line, ...value }) => [keyOf(line), value]),
          );
          return lines;
        });
        out.push(...got);
      } catch (error) {
        if (!(error instanceof Skipped)) errors.push(unavailable(error));
      }
    }),
  );
  out.push(...sameAs(repeats, out, keyOf));
  if (errors.length && !out.length) return errors[0]!;
  return { state: 'ok', lines: out.sort((a, b) => a.line - b.line) };
}

// ----- W58 (AI-14): the cost of a batch run, before it runs -----

/** Tokens a request's instructions and schema take on top of its text (structured output adds a little). */
const REQUEST_OVERHEAD = 300;
export const promptTokens = (p: Prompt) => estimateTokens(p.system) + estimateTokens(p.user) + estimateTokens(JSON.stringify(p.schema)) + REQUEST_OVERHEAD;

export async function estimate(request: EstimateRequest): Promise<EstimateResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const learnerLang = await learnerLanguage();
  const out = { requests: 0, inputTokens: 0, outputTokens: 0, lines: 0, cachedLines: 0, words: 0 };
  // A line said again (same text) is asked once and answered for every time it is said.
  const seen = new Set<string>();
  const once = (key: string) => !seen.has(key) && Boolean(seen.add(key));
  for (const job of (Array.isArray(request.jobs) ? request.jobs : []).slice(0, 5000)) {
    if (job.type === 'ai:senses') {
      const glossLang = job.glossLang || 'en';
      const lang = job.lang;
      const targets = validTargets(job, glossLang, learnerLang);
      const wordKey = (text: string, w: SenseWord) => choiceKey(lang, learnerLang, text, w.token, w.lemma || w.text);
      const cached = await cacheGet('choices', targets.flatMap(({ target, text }) => target.words.map((w) => wordKey(text, w))));
      const missing = targets
        .map(({ target, text }) => ({ target: { line: target.line, words: target.words.filter((w) => !cached.has(wordKey(text, w))) }, text }))
        .filter((t) => t.target.words.length && once(JSON.stringify(['senses', lang, t.text.trim(), t.target.words.map((w) => w.token)])));
      out.cachedLines += targets.length - missing.length;
      for (const group of groupLines(missing, BATCH_LINES, BATCH_WORDS)) {
        const prompt = buildPrompt({ kind: 'senses', lang, learnerLang, glossLang, lines: job.lines, targets: group.map((g) => g.target) });
        const words = group.reduce((n, g) => n + g.target.words.length, 0);
        out.requests++;
        out.inputTokens += promptTokens(prompt);
        out.outputTokens += 20 + 18 * words;
        out.lines += group.length;
        out.words += words;
      }
    } else if (job.type === 'ai:translateLines' || job.type === 'ai:literal') {
      const isLiteral = job.type === 'ai:literal';
      if (isLiteral ? r.settings.literal === 'off' : !r.settings.lineTranslationAi && !(job.type === 'ai:translateLines' && job.asked)) continue;
      const official = new Map(isLiteral ? job.targets.map((t) => [t.line, t.official ?? '']) : []);
      const { texts, asked } = linesAndTargets(job.lines, isLiteral ? job.targets.map((t) => t.line) : job.targets);
      const title = !isLiteral && typeof job.title === 'string' ? job.title.trim().slice(0, 300) : '';
      const keys = asked.map((i) => (isLiteral ? literalKey(job.lang, learnerLang, texts.get(i)!, official.get(i) ?? '') : translationKey(job.lang, learnerLang, title, texts.get(i)!)));
      const cached = await cacheGet(isLiteral ? 'literals' : 'translations', keys);
      const todo = asked.filter((_, n) => !cached.has(keys[n]!) && once(keys[n]!));
      out.cachedLines += asked.length - todo.length;
      for (const run of runs(todo, TRANSLATE_BATCH_LINES)) {
        const prompt = isLiteral
          ? buildPrompt({ kind: 'literal', lang: job.lang, learnerLang, lines: job.lines, targets: run.map((line) => ({ line, official: official.get(line) })) })
          : buildPrompt({ kind: 'translate', lang: job.lang, learnerLang, lines: job.lines, targets: run });
        const said = run.reduce((n, i) => n + estimateTokens(texts.get(i)!), 0);
        out.requests++;
        out.inputTokens += promptTokens(prompt);
        out.outputTokens += Math.ceil(said * (isLiteral ? 1.6 : 1.4)) + run.length * (isLiteral ? 30 : 12);
        out.lines += run.length;
      }
    }
  }
  const model = r.provider.wordModel;
  const price = await priceOf(r, model);
  const estimate: Estimate = {
    provider: r.provider.id,
    model,
    ...out,
    ...(price && { costUsd: costOf(price, out.inputTokens, out.outputTokens), priceSource: price.source, price: { input: price.input, output: price.output } }),
    spend: await loadSpend(r.settings.monthlyCapUsd),
  };
  return { state: 'ok', estimate };
}

// ----- W58 (AI-15, AI-10) -----

export async function spend(): Promise<SpendSummary> {
  return loadSpend((await loadAiSettings()).monthlyCapUsd);
}

export async function accuracy(): Promise<AiAccuracy> {
  const rows = await loadAccuracy();
  return { rows, csv: accuracyCsv(rows) };
}
