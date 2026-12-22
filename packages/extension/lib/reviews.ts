/**
 * Flashcard operations for the background service: mining, planning a review session, answering,
 * and looking after cards (bury, edit, meanings, inbox). The memory model is the Rust engine's
 * (FSRS); how much to show each day is planned in `review/plan.ts`.
 */
import { createScheduler, type Entry, type KnowledgeRecord, type KnowledgeState, type Rating, type Scheduler } from '@mitaii/engine';
import { browser } from 'wxt/browser';
import { buryUntil, DAY_MS, isAvailable, MATURE_DAYS, remark, type Card, type CardFlag, type CardView, type MineRequest } from './cards.ts';
import { addMined, answersSince, cardsOf, framesFor, getCard, putCards, removeScene, saveAnswer, setSuspended, undoAnswer as undoAnswerInDb, updateCard } from './cards-db.ts';
import { knowledgeFor, recordEvents, restoreKnowledge } from './db.ts';
import { engineReady, entryForWord } from './languages.ts';
import type { MineResult, MineUndo, ReviewCounts, ReviewQueue } from './protocol.ts';
import { senseIndex, withFlags } from './review/flags.ts';
import type { CardChanges, ReviewAnswer, SessionPlan } from './review/messages.ts';
import { byValue, catchUpDays, estimateSeconds, forecast, FORECAST_DAYS, freshCost, newAllowance, newCardLoad, planReviews, secondsSpent, type Step } from './review/plan.ts';
import { loadReviewSettings } from './review/settings.ts';
import { cardsChanged } from './review/changes.ts';
import { afterAnswer, handleLeech, markLeech, unpark, type LeechAction } from './review/leech.ts';
import { spreadSiblings, type SiblingCandidate } from './review/siblings.ts';
import { recentPace, simulateGood, summarize, WORKLOAD_DAYS, type Workload, type WorkloadPlan } from './review/workload.ts';
import { FLAG_ORDER } from './review/flags.ts';
import { currentDay, offsetMinutes, shownFrom, dueToday } from './review/day.ts';
import { parametersFor } from './review/parameters.ts';
import type { KindOptions } from './review/kinds.ts';
import { addToPatterns } from './review/pattern-cards.ts';
import { hasGoodVoice } from './review/starter.ts';
import { markChange, noteCardWithPick, noteChange, pickForCard } from './ai/accuracy.ts'; // W58 (AI-10)
import { askedByEar, recordEarReview } from './knowledge/listening.ts'; // W54 (KNOW-19)
import { cardDepth } from './lang-details/facts.ts'; // W57 (LANG-24, LANG-34)

const EXTRA_KEY = 'reviewExtra';
/** Senses kept on a card, for picking another one later. */
const MAX_SENSES = 8;

const schedulers = new Map<string, Scheduler>();

/**
 * The scheduler for a language: the learner's own memory curve when one was fitted and is in use
 * (SRS-02), the default one otherwise, at the learner's target retention.
 */
export async function scheduler(lang?: string): Promise<Scheduler> {
  await engineReady();
  const [{ retention }, parameters] = await Promise.all([loadReviewSettings(), lang ? parametersFor(lang) : Promise.resolve([] as number[])]);
  const key = `${retention}|${parameters.join(',')}`;
  let s = schedulers.get(key);
  if (!s) schedulers.set(key, (s = createScheduler(retention, parameters)));
  return s;
}

/** What the review page may ask of a language's cards (SRS-05, 06, 07, 18). */
function kindOptions(settings: Awaited<ReturnType<typeof loadReviewSettings>>, lang: string, voice: boolean): KindOptions {
  return { listening: settings.listening, audioCloze: settings.audioCloze, production: settings.production, typed: settings.typedLangs.includes(lang), voice, dictation: settings.dictation, guess: settings.guessFirst };
}

/** A word's state follows its card: learning until the card matures, then known. */
async function cardEvent(card: Card, at: number, mature: boolean): Promise<KnowledgeState | undefined> {
  if (!card.itemKey) return undefined;
  return (await recordEvents(card.lang, [card.itemKey], { type: 'card', at, mature }))[0]?.state;
}

const isMature = (card: Card) => (card.memory?.stability ?? 0) >= MATURE_DAYS;

function entryOf(found: Entry): NonNullable<Card['entry']> {
  const out: NonNullable<Card['entry']> = { senses: found.senses.slice(0, MAX_SENSES).map((s) => s.glosses.join('; ')), gender: found.info?.gender as string | undefined };
  // W57 (LANG-24, LANG-34): governed cases per sense, and the pitch accent.
  const depth = cardDepth({ ...found, senses: found.senses.slice(0, MAX_SENSES) });
  if (depth.governs) out.governs = depth.governs;
  if (depth.accent) out.accent = depth.accent;
  return out;
}

export async function mine(request: MineRequest): Promise<MineResult> {
  const at = Date.now();
  let entry: Card['entry'];
  const extra: Partial<Card> = {};
  if (request.entryId != null) {
    const found = await entryForWord(request.lang, request.entryId, request.headword).catch(() => undefined); // W75 (DICT-24)
    if (found) {
      entry = entryOf(found);
      extra.entryId = found.id;
      if (found.common) extra.common = true;
      const rank = (found as Entry & { rank?: number }).rank;
      if (typeof rank === 'number') extra.rank = rank;
      if (request.sense != null && request.sense >= 0 && request.sense < entry.senses.length) {
        // The learner chose this meaning while mining.
        Object.assign(extra, { sense: request.sense, gloss: entry.senses[request.sense], senseConfirmed: true });
      } else {
        extra.sense = senseIndex({ gloss: request.gloss, entry });
      }
    }
  }
  // W58 (AI-10): the AI's meaning goes with a new card, so a later change of meaning can be counted.
  const aiPick = pickForCard(request.aiPick, { entryId: extra.entryId ?? request.entryId, sense: extra.senseConfirmed ? extra.sense : request.aiPick?.sense });
  if (aiPick) extra.aiPick = aiPick;
  const saved = await addMined(request, entry, at, extra);
  if (saved.outcome === 'duplicate' || !saved.sceneId) return { outcome: 'duplicate', card: saved.card };
  if (saved.outcome === 'created' && saved.card.aiPick) await noteCardWithPick(saved.card.lang, saved.card.aiPick).catch(() => {});
  const card = await reflag(saved.card);

  const undo: MineUndo = { cardId: card.id, sceneId: saved.sceneId };
  let state: KnowledgeState | undefined;
  // Only a brand-new card changes what the learner is taken to know about the word.
  if (saved.outcome === 'created' && card.itemKey) {
    undo.previous = (await knowledgeFor(request.lang, [card.itemKey])).get(card.itemKey) ?? null;
    state = await cardEvent(card, at, false);
  }
  cardsChanged(card.lang);
  // SRS-27: a line with a grammar pattern the learner made a card of joins that card, later.
  const scene = card.scenes.find((s) => s.id === saved.sceneId);
  if (scene && card.kind !== 'pattern') void addToPatterns(card.lang, scene).catch(() => []);
  return { outcome: saved.outcome, card, state, undo };
}

export async function unmine(undo: MineUndo): Promise<{ state?: KnowledgeState }> {
  const card = await getCard(undo.cardId);
  const { removedCard } = await removeScene(undo.cardId, undo.sceneId);
  if (card) cardsChanged(card.lang);
  // `previous` is set only when mining made a new card that changed the word's knowledge.
  if (!removedCard || !card?.itemKey || undo.previous === undefined) return {};
  // Taking the card back is an event the knowledge model replays (KNOW-25): the word's record is
  // rebuilt from its history without that card's events, so it is as it was before mining.
  const [record] = await recordEvents(card.lang, [card.itemKey], { type: 'cardRemoved', at: Date.now() });
  return { state: record?.state ?? 'new' };
}

/**
 * Extra cards the learner asked for today, on top of what the daily time allows. `newBase` and
 * `reviewBase` are what had been done today when the first extra was asked for, so the extra is
 * used up by doing it.
 */
interface Extra {
  day: number;
  newCards: number;
  newBase: number;
  reviews: number;
  reviewBase: number;
}

async function extras(day: number, done: { introduced: number; reviews: number }, add: { newCards?: number; reviews?: number }): Promise<{ newCards: number; reviews: number }> {
  const stored = (await browser.storage.local.get(EXTRA_KEY))[EXTRA_KEY] as Extra | undefined;
  let extra: Extra = stored?.day === day ? stored : { day, newCards: 0, newBase: done.introduced, reviews: 0, reviewBase: done.reviews };
  if (add.newCards || add.reviews) {
    extra = {
      ...extra,
      newCards: extra.newCards + (add.newCards ?? 0),
      newBase: extra.newCards ? extra.newBase : done.introduced,
      reviews: extra.reviews + (add.reviews ?? 0),
      reviewBase: extra.reviews ? extra.reviewBase : done.reviews,
    };
    await browser.storage.local.set({ [EXTRA_KEY]: extra });
  }
  return { newCards: Math.max(0, extra.newBase + extra.newCards - done.introduced), reviews: Math.max(0, extra.reviewBase + extra.reviews - done.reviews) };
}

/** How far back answers are read to time them. */
const TIMING_WINDOW_MS = 30 * DAY_MS;

async function exposuresOf(lang: string, cards: Card[]): Promise<Map<string, number>> {
  const keys = cards.map((c) => c.itemKey).filter((k): k is string => Boolean(k));
  const records = await knowledgeFor(lang, keys).catch(() => new Map<string, KnowledgeRecord>());
  return new Map([...records].map(([key, r]) => [key, r.exposures + r.lookups * 2]));
}

async function session(lang: string, add: { newCards?: number; reviews?: number } = {}): Promise<SessionPlan> {
  const now = Date.now();
  // SRS-29: the learner's review day, which starts at the hour they chose and survives travel.
  const reviewDay = await currentDay(now);
  const day = reviewDay.start;
  const [settings, stored, log, s] = await Promise.all([loadReviewSettings(), cardsOf(lang), answersSince(lang, now - TIMING_WINDOW_MS), scheduler(lang)]);
  // Parked leeches whose time is up come back (SRS-13).
  const unparked = stored.flatMap((c) => unpark(c, now) ?? []);
  if (unparked.length) await putCards(unparked);
  const back = new Map(unparked.map((c) => [c.id, c]));
  const cards = back.size ? stored.map((c) => back.get(c.id) ?? c) : stored;
  const timed = log.map((e) => ({ at: e.at, ms: e.ms, first: !e.before.memory, again: e.rating === 'again' }));
  const today = timed.filter((e) => e.at >= day);
  const introducedToday = today.filter((e) => e.first).length;
  const extra = await extras(day, { introduced: introducedToday, reviews: today.length - introducedToday }, add);

  const seconds = estimateSeconds(timed);
  const spent = secondsSpent(timed, day, seconds);
  const dailySeconds = settings.minutesPerDay > 0 ? settings.minutesPerDay * 60 : Infinity;

  const available = cards.filter((c) => isAvailable(c, now));
  const reviewing = available.filter((c) => c.status === 'review' && c.memory);
  // A card from an earlier day falling due today is due from the day's start (SRS-29).
  const due = reviewing.filter((c) => dueToday(c, reviewDay, now)).map((c) => ({ id: c.id, due: Math.min(c.due, now), retrievability: s.retrievability(c.memory!, now) }));
  const plan = planReviews(due, day, dailySeconds - spent, seconds.review, extra.reviews);

  const shown = new Set(plan.shown.map((c) => c.id));
  const step: Step = (memory, at) => s.review(memory, 'good', at);
  const ahead = forecast(
    reviewing.filter((c) => !(dueToday(c, reviewDay, now) && !shown.has(c.id))).map((c) => ({ memory: c.memory!, due: c.due })),
    day,
    FORECAST_DAYS,
    step,
  );

  const fresh = available.filter((c) => c.status === 'new');
  const allowance =
    newAllowance({
      dailySeconds,
      spentToday: spent,
      reviewsToday: ahead[0] ?? 0,
      seconds,
      maxNew: settings.maxNewPerDay,
      introducedToday,
      forecast: ahead,
      perNew: newCardLoad(day, FORECAST_DAYS, step),
    }) + extra.newCards;

  // SRS-21: cards related to one shown today (or answered today) wait for another day.
  const byId = new Map(cards.map((c) => [c.id, c]));
  const answeredIds = new Set(log.filter((e) => e.at >= day).map((e) => e.cardId));
  const context: SiblingCandidate[] = [...answeredIds].flatMap((id) => {
    const card = byId.get(id);
    return card ? [{ id, card, fresh: false }] : [];
  });
  const reviewsKept = spreadSiblings(plan.shown.map((c) => ({ ...c, card: byId.get(c.id)!, fresh: false })), context);
  context.push(...reviewsKept.kept);
  const introduced: Card[] = [];
  let siblingsHeld = reviewsKept.held.length;
  if (allowance > 0) {
    for (const card of byValue(fresh, await exposuresOf(lang, fresh))) {
      if (introduced.length >= allowance) break;
      const candidate = { id: card.id, card, fresh: true };
      if (spreadSiblings([candidate], context).kept.length) {
        introduced.push(card);
        context.push(candidate);
      } else {
        siblingsHeld++;
      }
    }
  }
  const shownToday = reviewsKept.kept;

  const capacity = Number.isFinite(dailySeconds) ? Math.floor(dailySeconds / seconds.review) : Infinity;
  const days = plan.heldBack ? catchUpDays(plan.heldBack, capacity, ahead.slice(1)) : 0;
  const offset = offsetMinutes(now);
  const future = reviewing.filter((c) => !dueToday(c, reviewDay, now)).reduce((min, c) => Math.min(min, shownFrom(c, reviewDay, offset, settings.dayStartsAt)), Infinity);
  const minutes = (shownToday.length * seconds.review + introduced.length * freshCost(seconds)) / 60;

  return {
    ids: [...shownToday.map((c) => c.id), ...introduced.map((c) => c.id)],
    due: shownToday.length,
    fresh: introduced.length,
    waiting: fresh.length - introduced.length,
    total: cards.length,
    reviewedToday: today.length,
    nextDue: shownToday.length || plan.heldBack || !Number.isFinite(future) ? undefined : future,
    heldBack: plan.heldBack,
    catchUpDays: Number.isFinite(days) ? days : null,
    minutes: Math.round(minutes * 10) / 10,
    minutesPerDay: settings.minutesPerDay,
    spentMinutes: Math.round((spent / 60) * 10) / 10,
    secondsPerReview: Math.round(seconds.review * 10) / 10,
    inbox: cards.filter((c) => c.status !== 'suspended' && c.flags?.length).length,
    simpleMode: settings.simpleMode,
    siblingsHeld,
    leeches: cards.filter((c) => c.status !== 'suspended' && c.flags?.includes('leech')).length,
    kinds: kindOptions(settings, lang, await hasGoodVoice(lang)),
    dayEnds: reviewDay.end,
  };
}

export async function reviewPlan(lang: string, add?: { newCards?: number; reviews?: number }): Promise<SessionPlan> {
  return session(lang, add);
}

export async function reviewQueue(lang: string, extraNew?: number): Promise<ReviewQueue> {
  return session(lang, { newCards: extraNew });
}

export async function reviewCounts(lang: string): Promise<ReviewCounts> {
  const { ids: _ids, ...counts } = await session(lang);
  return counts;
}

/** Cards mined before the entry was kept on the card get it from the dictionary, once. */
async function withEntry(card: Card): Promise<Card> {
  if (card.entry || card.entryId == null) return card;
  const found = await entryForWord(card.lang, card.entryId, card.headword).catch(() => undefined); // W75 (DICT-24)
  if (!found) return card;
  const entry = entryOf(found);
  return updateCard(card.id, (c) => withFlags({ ...c, entry, sense: c.sense ?? senseIndex({ gloss: c.gloss, entry }) }));
}

export async function cardView(id: string): Promise<CardView> {
  const stored = await getCard(id);
  if (!stored) throw new Error('the card no longer exists');
  const card = await withEntry(stored);
  const [s, frames] = await Promise.all([scheduler(card.lang), framesFor(card)]);
  return { card, outcomes: s.outcomes(card.memory, Date.now()), frames };
}

export async function answer(id: string, rating: Rating, ms?: number, context?: { wild?: boolean }): Promise<ReviewAnswer> {
  const card = await getCard(id);
  if (!card) throw new Error('the card no longer exists');
  const now = Date.now();
  // W54 (KNOW-19): a question asked by ear (SRS-05, SRS-06) counts for listening; not one answered in the wild (SRS-16).
  const byEar = Boolean(card.itemKey) && !context?.wild && askedByEar(card, kindOptions(await loadReviewSettings(), card.lang, await hasGoodVoice(card.lang).catch(() => false)));
  // The answer belongs to the review day (SRS-29): it is remembered as seen now.
  await currentDay(now);
  const after = (await scheduler(card.lang)).review(card.memory, rating, now);
  const saved = await saveAnswer(card, rating, after, now, ms);
  // SRS-13: forgotten once too often, the card is a leech and goes to the inbox; a pinned scene
  // was shown, so the usual rotation resumes.
  const marked = markLeech(saved.card, card.memory, now);
  let next = afterAnswer(marked);
  const leech = marked !== saved.card;
  if (leech) next = { ...next, flags: FLAG_ORDER.filter((f) => f === 'leech' || next.flags?.includes(f)) };
  if (next !== saved.card) await putCards([next]);
  const state = await cardEvent(next, now, rating !== 'again' && isMature(next));
  if (byEar) await recordEarReview(next, rating !== 'again', now).catch(() => {}); // W54 (KNOW-19)
  cardsChanged(card.lang);
  return { ...saved, card: next, state, ...(leech && { leech: true }) };
}

export async function undoAnswer(logId: number): Promise<{ card: Card }> {
  const card = await undoAnswerInDb(logId);
  await cardEvent(card, Date.now(), isMature(card));
  cardsChanged(card.lang);
  return { card };
}

export async function suspendCard(id: string, suspended: boolean): Promise<{ card: Card }> {
  const card = await setSuspended(id, suspended);
  cardsChanged(card.lang);
  return { card };
}

/** Hide a card until the next review day. */
export async function buryCard(id: string): Promise<{ card: Card }> {
  // Until the next review day starts (SRS-29), wherever the learner is.
  const until = (await currentDay().catch(() => undefined))?.end ?? buryUntil(Date.now());
  const card = await updateCard(id, (c) => ({ ...c, buriedUntil: until }));
  cardsChanged(card.lang);
  return { card };
}

/** Bring back a suspended or buried card. */
export async function restoreCard(id: string): Promise<{ card: Card }> {
  const card = await updateCard(id, (c) => {
    const next: Card = { ...c, status: c.status === 'suspended' ? (c.memory ? 'review' : 'new') : c.status };
    delete next.buriedUntil;
    delete next.parkedUntil;
    // SRS-22: a retired card comes back, and is not suggested for retiring again for a while.
    if (c.retired) {
      delete next.retired;
      next.retireIgnored = Date.now();
    }
    return next;
  });
  cardsChanged(card.lang);
  return { card };
}

/** Suspended and buried cards, most recently made first. */
export async function heldCards(lang: string): Promise<Card[]> {
  const now = Date.now();
  return (await cardsOf(lang)).filter((c) => !isAvailable(c, now)).sort((a, b) => b.created - a.created);
}

/** The card with its flags recomputed against the other cards of its language, and saved. */
async function reflag(card: Card): Promise<Card> {
  const next = withFlags(card, await cardsOf(card.lang));
  if (next !== card) await putCards([next]);
  return next;
}

export async function editCard(id: string, changes: CardChanges): Promise<{ card: Card }> {
  const before = await getCard(id); // W58 (AI-10)
  const edited = await updateCard(id, (c) => {
    const next: Card = { ...c };
    if (changes.gloss !== undefined) {
      const gloss = changes.gloss.trim();
      if (gloss) next.gloss = gloss;
      else delete next.gloss;
      // A meaning the learner wrote is the one meant.
      next.senseConfirmed = true;
      if (gloss !== (c.gloss ?? '')) Object.assign(next, markChange(c, undefined, 'edit')); // W58 (AI-10)
    }
    if (changes.notes !== undefined) {
      const notes = changes.notes.trim();
      if (notes) next.notes = notes;
      else delete next.notes;
    }
    if (changes.sceneId && (changes.sentence !== undefined || changes.translation !== undefined)) {
      next.scenes = c.scenes.map((scene) => {
        if (scene.id !== changes.sceneId) return scene;
        const out = { ...scene };
        const sentence = changes.sentence?.trim();
        if (sentence && sentence !== scene.sentence) {
          out.sentence = sentence;
          out.marks = remark(scene.sentence, scene.marks, sentence);
        }
        if (changes.translation !== undefined) {
          const translation = changes.translation.trim();
          if (translation) out.translation = translation;
          else delete out.translation;
        }
        return out;
      });
    }
    return next;
  });
  void noteChange(edited.lang, before ?? {}, edited).catch(() => {}); // W58 (AI-10)
  return { card: await reflag(edited) };
}

/**
 * Make the card use another meaning of its word (MINE-23): `sense` indexes the senses stored on the
 * card. Also behind `reviews:setSense`, for the overlay's mining key to cycle meanings after saving.
 */
export async function setCardSense(id: string, sense: number, via: 'key' | 'picker' = 'picker'): Promise<{ card: Card }> {
  const card = await withEntry((await getCard(id)) ?? missing());
  const senses = card.entry?.senses ?? [];
  if (!Number.isInteger(sense) || sense < 0 || sense >= senses.length) throw new Error('that meaning is not in the dictionary entry');
  const next = await updateCard(id, (c) => ({ ...c, sense, gloss: senses[sense], senseConfirmed: true, ...markChange(c, sense, via) })); // W58 (AI-10): markChange
  await noteChange(next.lang, card, next).catch(() => {});
  return { card: await reflag(next) };
}

function missing(): never {
  throw new Error('the card no longer exists');
}

/** Cards that may need a look, newest first. Flags are brought up to date on the way. */
export async function inbox(lang: string): Promise<Card[]> {
  const cards = await cardsOf(lang);
  const changed: Card[] = [];
  const current = cards.map((card) => {
    const next = withFlags(card, cards);
    if (next !== card) changed.push(next);
    return next;
  });
  await putCards(changed);
  return current.filter((c) => c.status !== 'suspended' && c.flags?.length).sort((a, b) => b.created - a.created);
}

/** The learner looked and the card is fine: these flags are not raised again. */
export async function dismissFlags(id: string, flags: CardFlag[]): Promise<{ card: Card }> {
  const next = await updateCard(id, (c) => {
    const out: Card = { ...c };
    // Put in the inbox by hand, or a leech: saying "fine" ends it, and it can come again later.
    if (flags.includes('marked')) delete out.inboxed;
    if (flags.includes('leech') && c.leech && !c.leech.handled) out.leech = { ...c.leech, handled: 'keep' };
    const lasting = flags.filter((f) => f !== 'marked' && f !== 'leech');
    if (lasting.length) out.dismissed = [...new Set([...(c.dismissed ?? []), ...lasting])];
    return out;
  });
  return { card: await reflag(next) };
}

/** SRS-13: what the learner chose to do about a leech. */
export async function leechAction(id: string, action: LeechAction, mnemonic?: string): Promise<{ card: Card }> {
  const next = await updateCard(id, (c) => handleLeech(c, action, Date.now(), mnemonic));
  cardsChanged(next.lang);
  return { card: await reflag(next) };
}

/**
 * SRS-23: the next month's reviews and minutes, simulated with the learner's answer times, at
 * `newPerDay` new cards a day (by default the pace of the last two weeks).
 */
export async function workload(lang: string, newPerDay?: number): Promise<Workload> {
  const now = Date.now();
  const day = (await currentDay(now)).start;
  const [settings, cards, log, s] = await Promise.all([loadReviewSettings(), cardsOf(lang), answersSince(lang, now - TIMING_WINDOW_MS), scheduler(lang)]);
  const seconds = estimateSeconds(log.map((e) => ({ at: e.at, ms: e.ms, first: !e.before.memory, again: e.rating === 'again' })));
  const pace = recentPace(log.filter((e) => !e.before.memory).map((e) => e.at), day);
  const reviewing = cards.filter((c) => c.status === 'review' && c.memory);
  const waiting = cards.filter((c) => c.status === 'new').length;
  const perDay = Math.max(0, Math.min(500, newPerDay ?? pace));
  const plan: WorkloadPlan = {
    cards: reviewing.map((c) => ({ ...c.memory!, due: Math.max(c.due, c.buriedUntil ?? 0) })),
    todayStart: day,
    days: WORKLOAD_DAYS,
    newPerDay: perDay,
    freshAgain: seconds.freshAgain,
    seed: 1,
  };
  const days = typeof s.simulate === 'function' ? s.simulate(plan) : simulateGood(plan, (m, at) => s.review(m, 'good', at));
  // Today's answers already given are not in the simulation: it starts from what is still due.
  return {
    ...summarize(days, day, seconds),
    newPerDay: perDay,
    pace,
    waiting,
    reviewing: reviewing.length,
    secondsPerReview: Math.round(seconds.review * 10) / 10,
    secondsPerNew: Math.round(seconds.fresh * 10) / 10,
    minutesPerDay: settings.minutesPerDay,
  };
}

/** Bring the review page to the front, opening it if needed. */
export async function openReviews(): Promise<null> {
  const url = browser.runtime.getURL('/review.html');
  const [open] = await browser.tabs.query({ url }).catch(() => []);
  if (open?.id != null) {
    await browser.tabs.update(open.id, { active: true });
    if (open.windowId != null && browser.windows?.update) await browser.windows.update(open.windowId, { focused: true }).catch(() => {});
  } else {
    await browser.tabs.create({ url });
  }
  return null;
}

/** W74 (ONB-10): a card was answered in Anki; its answers are in the history already (lib/anki-connect/two-way.ts). */
export async function answeredInAnki(card: Card, last: { at: number; rating: Rating }): Promise<void> {
  await cardEvent(card, last.at, last.rating !== 'again' && isMature(card));
}
