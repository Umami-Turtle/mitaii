/**
 * W72: the background's side of `writing.ts` and `read-page.ts`: loads what a request needs, asks through
 * the same queue, limits and spend meter as every request (`ask` in service.ts), and keeps the answers.
 *
 * Kept: recaps and easier versions with the other saved answers (store `texts`); the tutor's conversations
 * and the learner's writing as the learner's own (`threads`, `writings`), untouched by "forget saved
 * answers" and carried by backups. A page's text is kept with the page.
 */
import { wordOf } from '../knowledge/watch.ts';
import { estimateLevel } from '../library/level.ts';
import { getPage } from '../manga/store.ts';
import type { EpisodeRecord } from '../mining/episode.ts';
import { getEpisode } from '../mining/episodes-db.ts';
import { loadReviewSettings } from '../review/settings.ts';
import { cacheAll, cacheDelete, cacheGet, cachePut, easierKey, recapKey, tutorKey, writingKey } from './cache.ts';
import { resolveDepth } from './depth.ts';
import { costOf } from './pricing.ts';
import type { Prompt } from './prompt.ts';
import { pagePrompt, preparePicture, readPageAnswer, sentSize, visualTokens, type ReadPageRequest, type ReadPageResponse } from './read-page.ts';
import { ask, isReady, knownWords, learnerLanguage, MAX_TURNS, priceOf, promptTokens, ready, shared, unavailable, type Ready } from './service.ts';
import { today } from './settings.ts';
import { loadSpend } from './spend.ts';
import { AI_TEXT } from './strings.ts';
import type { AiRequest, ChatTurn, EstimateResponse } from './types.ts';
import {
  easierPrompt,
  fitLines,
  levelId,
  MAX_MESSAGE,
  MAX_PASSAGE,
  MAX_WRITING,
  RECAP_CHARS,
  readLevelled,
  readTutor,
  readWritingCheck,
  recapPrompt,
  TUTOR_CHARS,
  tutorPrompt,
  watchedLines,
  writingPrompt,
  type CheckWritingRequest,
  type CheckWritingResponse,
  type CostRequest,
  type EasierRequest,
  type EasierResponse,
  type Level,
  type OfferedWord,
  type RecapRequest,
  type RecapResponse,
  type TutorRequest,
  type TutorResponse,
  type TutorThreadRequest,
  type Writing,
  type WritingRequest,
} from './writing.ts';

/** Words offered for a journal entry or a retelling; words of an episode told to the model; due words told to the tutor. */
export const OFFERED = 5;
const LOOKED_UP = 12;
const DUE_WORDS = 8;

let learning: ((lang: string) => Promise<OfferedWord[]>) | undefined;
/** Where the words in learning come from; set by the handler (tests give their own). */
export function setLearningWords(from: ((lang: string) => Promise<OfferedWord[]>) | undefined): void {
  learning = from;
}
const wordsInLearning = (lang: string) => (learning ? learning(lang).catch(() => []) : Promise.resolve([]));

// ----- stopping -----

const running = new Map<string, AbortController>();

/** Runs `work` so that `ai:stop` with this task ends it; the same work asked for twice runs once. */
function stoppable<T>(task: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return shared(`w72:${task}`, async () => {
    const controller = new AbortController();
    running.set(task, controller);
    try {
      return await work(controller.signal);
    } finally {
      running.delete(task);
    }
  });
}

function stop(task: string): null {
  running.get(task)?.abort();
  return null;
}

// ----- the learner and the episode -----

async function levelOf(r: Ready, lang: string): Promise<Level> {
  const known = await knownWords(lang);
  const name = known ? estimateLevel(lang, known)?.level?.name : undefined;
  return { ...(known && { known }), ...(name && { name }), depth: resolveDepth(r.settings.depth, lang, known) };
}

const unique = (words: string[]) => [...new Set(words)];
/** Words looked up while watching, the latest first. */
const lookedUp = (episode: EpisodeRecord) => unique(episode.lookups.map((l) => l.key).reverse());

async function episodeOf(id: unknown): Promise<{ episode: EpisodeRecord; lines: string[] } | undefined> {
  const episode = typeof id === 'string' ? await getEpisode(id) : undefined;
  if (!episode) return undefined;
  const lines = watchedLines(episode);
  return lines.length ? { episode, lines } : undefined;
}
const notKept = () => ({ state: 'error' as const, error: AI_TEXT.noEpisode });

// ----- AI-13: the recap -----

async function recapTask(r: Ready, { episode, lines }: { episode: EpisodeRecord; lines: string[] }) {
  const learnerLang = await learnerLanguage();
  const level = await levelOf(r, episode.lang);
  return {
    key: recapKey(episode.lang, learnerLang, levelId(level), episode.id, lines.length),
    prompt: recapPrompt({ lang: episode.lang, learnerLang, level, title: episode.source.title, lines: fitLines(lines, RECAP_CHARS), words: lookedUp(episode).slice(0, LOOKED_UP).map(wordOf) }),
  };
}

async function recap(request: RecapRequest): Promise<RecapResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const found = await episodeOf(request.episode);
  if (!found) return request.cachedOnly ? { state: 'none' } : notKept();
  const { key, prompt } = await recapTask(r, found);
  const hit = (await cacheGet('texts', [key])).get(key);
  if (hit) return { state: 'ok', recap: hit, cached: true };
  if (request.cachedOnly) return { state: 'none' };
  try {
    return await stoppable(`recap:${request.episode}`, async (signal) => {
      const value = readLevelled(await ask(r, r.provider.explainModel, { ...prompt, signal }, true));
      await cachePut('texts', [[key, value]]);
      return { state: 'ok' as const, recap: value, cached: false };
    });
  } catch (error) {
    return unavailable(error);
  }
}

// ----- AI-12: an easier version -----

async function easier(request: EasierRequest): Promise<EasierResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const text = typeof request.text === 'string' ? request.text.trim() : '';
  if (!text || text.length > MAX_PASSAGE) throw new Error('no passage, or one too long');
  const learnerLang = await learnerLanguage();
  const level = await levelOf(r, request.lang);
  const key = easierKey(request.lang, learnerLang, levelId(level), text);
  const hit = (await cacheGet('texts', [key])).get(key);
  if (hit) return { state: 'ok', easier: hit, cached: true };
  try {
    return await stoppable(`easier:${text}`, async (signal) => {
      const value = readLevelled(await ask(r, r.provider.explainModel, { ...easierPrompt({ lang: request.lang, learnerLang, level, text }), signal }, true));
      await cachePut('texts', [[key, value]]);
      return { state: 'ok' as const, easier: value, cached: false };
    });
  } catch (error) {
    return unavailable(error);
  }
}

// ----- AI-11: the tutor -----

const isTurn = (t: unknown): t is ChatTurn => Boolean(t) && typeof (t as ChatTurn).q === 'string' && typeof (t as ChatTurn).a === 'string' && Number.isFinite((t as ChatTurn).at);

/** The conversation about an episode, there with AI help off too; `turns` replaces it. */
async function tutorThread(request: TutorThreadRequest): Promise<{ turns: ChatTurn[] }> {
  const episode = typeof request.episode === 'string' ? await getEpisode(request.episode) : undefined;
  if (!episode) return { turns: [] };
  const key = tutorKey(episode.lang, episode.id);
  if (Array.isArray(request.turns)) {
    const turns = request.turns.filter(isTurn).slice(-MAX_TURNS);
    if (turns.length) await cachePut('threads', [[key, { turns }]]);
    else await cacheDelete('threads', key);
    return { turns };
  }
  return { turns: (await cacheGet('threads', [key])).get(key)?.turns ?? [] };
}

async function tutorTask({ episode, lines }: { episode: EpisodeRecord; lines: string[] }, r: Ready, turns: ChatTurn[], message: string): Promise<Prompt> {
  const due = (await wordsInLearning(episode.lang)).slice(0, DUE_WORDS).map((w) => w.headword);
  return tutorPrompt({
    lang: episode.lang,
    learnerLang: await learnerLanguage(),
    level: await levelOf(r, episode.lang),
    title: episode.source.title,
    lines: fitLines(lines, TUTOR_CHARS),
    words: unique([...due, ...lookedUp(episode).slice(0, LOOKED_UP - due.length).map(wordOf)]),
    turns,
    message,
  });
}

async function tutor(request: TutorRequest): Promise<TutorResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const message = typeof request.message === 'string' ? request.message.trim().slice(0, MAX_MESSAGE) : '';
  if (!message) return { state: 'error', error: AI_TEXT.noQuestion };
  const found = await episodeOf(request.episode);
  if (!found) return notKept();
  const key = tutorKey(found.episode.lang, found.episode.id);
  try {
    return await stoppable(`tutor:${request.episode}`, async (signal) => {
      const turns = (await cacheGet('threads', [key])).get(key)?.turns ?? [];
      const prompt = await tutorTask(found, r, turns, message);
      const next = [...turns, { q: message, ...readTutor(await ask(r, r.provider.explainModel, { ...prompt, signal }, true), message), at: Date.now() }].slice(-MAX_TURNS);
      await cachePut('threads', [[key, { turns: next }]]);
      return { state: 'ok' as const, turns: next, spend: await loadSpend(r.settings.monthlyCapUsd) };
    });
  } catch (error) {
    return unavailable(error);
  }
}

// ----- OUT-02, OUT-03: the journal and the retelling -----

/** The same number for the same text, spread evenly: the day's words are a fair draw that stays put all day. */
function draw(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The learner's day: it starts at the hour their review day does. */
export async function journalDay(now = Date.now()): Promise<string> {
  const { dayStartsAt } = await loadReviewSettings();
  const at = new Date(now);
  at.setHours(at.getHours() - dayStartsAt);
  return today(at);
}

async function writing(request: WritingRequest): Promise<Writing | null> {
  const now = Date.now();
  const day = await journalDay(now);
  if (request.episode !== undefined) {
    const episode = await getEpisode(request.episode);
    if (!episode) return null;
    const key = writingKey('retell', episode.lang, episode.id);
    const kept = (await cacheGet('writings', [key])).get(key);
    if (kept) return kept;
    const glosses = new Map((await wordsInLearning(episode.lang)).map((w) => [w.key, w.gloss]));
    const words = lookedUp(episode).slice(0, OFFERED).map((k) => ({ key: k, headword: wordOf(k), ...(glosses.get(k) && { gloss: glosses.get(k)! }) }));
    return { key, kind: 'retell', lang: episode.lang, day, at: now, text: '', words, title: episode.source.title };
  }
  const key = writingKey('journal', request.lang, day);
  const kept = (await cacheGet('writings', [key])).get(key);
  if (kept) return kept;
  // Of the words due soonest, some drawn for the day.
  const words = (await wordsInLearning(request.lang)).slice(0, OFFERED * 4);
  return { key, kind: 'journal', lang: request.lang, day, at: now, text: '', words: words.sort((a, b) => draw(day + a.key) - draw(day + b.key)).slice(0, OFFERED) };
}

async function writings(lang: string): Promise<Writing[]> {
  return (await cacheAll('writings')).map(([, w]) => w).filter((w) => w.lang === lang).sort((a, b) => b.at - a.at);
}

const cleanWriting = (w: Writing): Writing => ({ ...w, text: String(w.text ?? '').slice(0, MAX_WRITING), words: Array.isArray(w.words) ? w.words.slice(0, 20) : [] });

async function saveWriting(given: Writing): Promise<null> {
  if (typeof given?.key !== 'string' || typeof given.lang !== 'string') throw new Error('not a piece of writing');
  const next = cleanWriting(given);
  if (next.text.trim()) await cachePut('writings', [[next.key, next]]);
  else await cacheDelete('writings', next.key);
  return null;
}

async function checkWriting(request: CheckWritingRequest): Promise<CheckWritingResponse> {
  const given = cleanWriting(request.writing);
  const text = given.text.trim();
  if (!text) throw new Error('nothing to check');
  // Kept before it is sent: a failed request loses nothing.
  await saveWriting(given);
  const r = await ready();
  if (!isReady(r)) return r;
  try {
    return await stoppable(`writing:${given.key}`, async (signal) => {
      const learnerLang = await learnerLanguage();
      const prompt = writingPrompt({ kind: given.kind, lang: given.lang, learnerLang, level: await levelOf(r, given.lang), title: given.title, text, words: given.words });
      const check = readWritingCheck(await ask(r, r.provider.explainModel, { ...prompt, signal }, true), text, given.words);
      // What the learner typed on while waiting stays.
      const kept = (await cacheGet('writings', [given.key])).get(given.key);
      const count = check.right.filter((k) => !(kept ?? given).counted?.includes(k));
      const next: Writing = { ...(kept ?? given), check, counted: [...((kept ?? given).counted ?? []), ...count] };
      // (removed by the learner meanwhile: it does not come back)
      if (kept) await cachePut('writings', [[next.key, next]]);
      return { state: 'ok' as const, writing: next, count };
    });
  } catch (error) {
    return unavailable(error);
  }
}

// ----- AI-16: a page's picture -----

let picture = preparePicture;
/** For tests: Node has no canvas. */
export function setPreparePicture(prepare: typeof preparePicture): void {
  picture = prepare;
}

async function readPage(request: ReadPageRequest): Promise<ReadPageResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const page = await getPage(request.volume, request.page);
  if (!page) throw new Error('missing page');
  const model = r.provider.explainModel;
  try {
    return await stoppable(`page:${request.volume}:${request.page}`, async (signal) => {
      const image = await picture(page.blob, sentSize(r.provider.id, model, page.width, page.height));
      const answer = await ask(r, model, { ...pagePrompt({ lang: request.lang, image }), signal }, true);
      return { state: 'ok' as const, text: readPageAnswer(answer, image, page, model) };
    });
  } catch (error) {
    return unavailable(error);
  }
}

// ----- what it costs, before it is asked -----

/** Tokens of the answer (thinking included), about; for a page with the text of a full comic page (**Assumed**). */
const OUT_TOKENS = { recap: 900, tutor: 400, page: 2000 };

async function cost({ of }: CostRequest): Promise<EstimateResponse> {
  const r = await ready();
  if (!isReady(r)) return r;
  const model = r.provider.explainModel;
  let input = 0;
  let output = 0;
  let lines = 0;
  if (of.type === 'ai:readPage') {
    const page = await getPage(of.volume, of.page);
    if (!page) throw new Error('missing page');
    const image = { mediaType: 'image/jpeg' as const, data: '', ...sentSize(r.provider.id, model, page.width, page.height) };
    input = promptTokens(pagePrompt({ lang: of.lang, image })) + visualTokens(image.width, image.height);
    output = OUT_TOKENS.page;
  } else {
    const found = await episodeOf(of.episode);
    if (!found) return notKept();
    lines = found.lines.length;
    if (of.type === 'ai:tutor') {
      const { turns } = await tutorThread({ type: 'ai:tutorThread', episode: of.episode });
      input = promptTokens(await tutorTask(found, r, turns, of.message));
      output = OUT_TOKENS.tutor;
    } else {
      const { key, prompt } = await recapTask(r, found);
      if (!(await cacheGet('texts', [key])).has(key)) {
        input = promptTokens(prompt);
        output = OUT_TOKENS.recap;
      }
    }
  }
  const price = await priceOf(r, model);
  return {
    state: 'ok',
    estimate: {
      provider: r.provider.id,
      model,
      requests: input ? 1 : 0,
      inputTokens: input,
      outputTokens: output,
      lines,
      cachedLines: 0,
      words: 0,
      ...(price && { costUsd: costOf(price, input, output), priceSource: price.source, price: { input: price.input, output: price.output } }),
      spend: await loadSpend(r.settings.monthlyCapUsd),
    },
  };
}

/** The `ai:*` messages of `writing.ts` and `read-page.ts`; undefined for any other. */
export function handleWriting(request: AiRequest): Promise<unknown> | undefined {
  switch (request.type) {
    case 'ai:recap':
      return recap(request);
    case 'ai:easier':
      return easier(request);
    case 'ai:tutor':
      return tutor(request);
    case 'ai:tutorThread':
      return tutorThread(request);
    case 'ai:writing':
      return writing(request);
    case 'ai:writings':
      return writings(request.lang);
    case 'ai:saveWriting':
      return saveWriting(request.writing);
    case 'ai:checkWriting':
      return checkWriting(request);
    case 'ai:readPage':
      return readPage(request);
    case 'ai:cost':
      return cost(request);
    case 'ai:stop':
      return Promise.resolve(stop(request.task));
    default:
      return undefined;
  }
}
