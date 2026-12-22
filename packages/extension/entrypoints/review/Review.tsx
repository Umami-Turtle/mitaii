import type { Rating } from '@mitaii/engine';
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useShortcut } from '@ui-sdk/react/shortcuts';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { blankedRuns, markedRuns, returnsThisSession, type Card, type CardView, type Scene } from '../../lib/cards.ts';
import { formatInterval, formatPercent, formatUntil, languageName } from '../../lib/i18n/format.ts';
import { KBD, Rich, useLocale, useT } from '../../lib/i18n/react.tsx';
import { LANGUAGES, loadSettings, send } from '../../lib/protocol.ts';
import { callReviews, type CardChanges, type SessionPlan } from '../../lib/review/messages.ts';
import type { AudioClip } from '../../lib/capture/clip.ts';
import { playClip, type ClipPlayback } from '../../lib/capture/player.ts';
import { adjustSceneAudio, audioFor } from '../../lib/capture/store.ts';
import { ClipAdjust } from './ClipAdjust.tsx';
import { EditDialog } from './EditDialog.tsx';
import { Inbox } from './Inbox.tsx';
import { KeyboardHelp, type ShortcutHelp } from './KeyboardHelp.tsx';
import { SensePicker } from './SensePicker.tsx';
import { answerLabel, catchUpText, promptText, stageName } from './text.ts';
import { LeechActions } from './LeechActions.tsx';
// W50: the newer questions (SRS-05, 06, 07, 18, 27), the scene opener (READ-22) and notes (SRS-02, 22).
import { chooseQuestion, DEFAULT_KIND_OPTIONS, readScene, type ReviewKind } from '../../lib/review/kinds.ts';
import { compareTyped, type TypedResult } from '../../lib/review/typed.ts';
import { runFit } from '../../lib/review/fit-page.ts';
import type { LanguageParameters } from '../../lib/review/parameters.ts';
import { callModule } from '../../lib/modules/types.ts';
import type { BuiltInSpeech } from '../../lib/tts/handler.ts';
import { playSamples, primeAudio, stopBuiltIn } from '../../lib/tts/play.ts';
import { ContextParagraph, KindQuestion, OpenScene, openerFor, OWN_KINDS, TypedFeedback, TypedInput } from './Kinds.tsx';
import { PatternDialog } from './PatternDialog.tsx';
import { FitNote, RetireNote } from './Notes.tsx';
import { SceneClip, SceneMore, shownSentence } from '../../lib/mining/SceneMore.tsx'; // W51
// W64: dictation (SRS-33), guess first (DICT-13) and the credit of an example sentence (SRS-32).
import type { Token } from '@mitaii/engine/view';
import { DictationResult } from '../../lib/library/DictationResult.tsx';
import { compareDictation, type Dictation } from '../../lib/library/dictation.ts';
import { library } from '../../lib/library/client.ts';
import { dictationRating, heardAndMissed } from '../../lib/review/dictation.ts';
import type { Guess } from '../../lib/review/guess.ts';
import { practisedWord, sentenceWords, type PractisedWord } from '../../lib/review/sentence.ts';
import { DictationInput, GuessChoices, GuessResult, SceneCreditLine } from './Practice.tsx';
import { WriteSentence } from './WriteSentence.tsx'; // W64 (OUT-01)
import { articleFor } from '../../lib/lang-details/article.ts'; // W62
import { articleOrGender } from '../../lib/lang-details/grammar.ts'; // W62
import { CardDepth } from '../../lib/lang-details/CardDepth.tsx'; // W57 (LANG-24, LANG-34)

const RATING_INDEX: Record<Rating, number> = { again: 0, hard: 1, good: 2, easy: 3 };
const FULL_ANSWERS: { rating: Rating; key: string }[] = [
  { rating: 'again', key: '1' },
  { rating: 'hard', key: '2' },
  { rating: 'good', key: '3' },
  { rating: 'easy', key: '4' },
];
const SIMPLE: { rating: Rating; key: string }[] = [
  { rating: 'again', key: '1' },
  { rating: 'good', key: '2' },
];
/** How many extra new cards one press of "learn more" lets in. */
const MORE_NEW = 5;
/** How many held-back reviews one press of "review more" lets in. */
const MORE_REVIEWS = 20;

type Phase = 'loading' | 'card' | 'done' | 'empty' | 'error';

interface Tally {
  answers: number;
  ratings: Record<Rating, number>;
  /** Cards answered for the first time. */
  learned: number;
  /** Time spent on the cards themselves, from showing to answering. */
  thinkingMs: number;
  started: number;
}

const freshTally = (): Tally => ({ answers: 0, ratings: { again: 0, hard: 0, good: 0, easy: 0 }, learned: 0, thinkingMs: 0, started: Date.now() });

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

function Sentence({ scene, lang, blank }: { scene: Scene; lang: string; blank?: boolean }) {
  const t = useT();
  const shown = shownSentence(scene); // W51 (MINE-20): the clause around the word; the whole line is behind a tap
  return (
    <p className="sentence" lang={lang}>
      {blank
        ? blankedRuns(shown.text, shown.marks).map((run, i) => (run.blank ? <span key={i} className="blank" aria-label={t('review.gap')}>{run.text}</span> : <span key={i}>{run.text}</span>))
        : markedRuns(shown.text, shown.marks).map((run, i) => (run.marked ? <mark key={i}>{run.text}</mark> : <span key={i}>{run.text}</span>))}
    </p>
  );
}

function Headword({ card, withReading }: { card: Card; withReading: boolean }) {
  return (
    <p className="headline" lang={card.lang}>
      {card.entry?.gender && <span className={`article ${card.entry.gender}`}>{articleOrGender(card.lang, card.entry.gender, card.headword)}</span>}
      <strong>{card.headword}</strong>
      {withReading && card.reading && card.reading !== card.headword && <span className="reading">{card.reading}</span>}
      {card.pos && <span className="pos muted">{card.pos}</span>}
    </p>
  );
}

/** What the card asks, before the answer is shown. */
function Question({ card, scene, stage, frame, onPlay, canPlay }: { card: Card; scene: Scene; stage: ReviewKind; frame?: string; onPlay: () => void; canPlay: boolean }) {
  useT();
  if (OWN_KINDS.has(stage)) return <KindQuestion card={card} scene={scene} kind={stage} frame={frame} onPlay={onPlay} canPlay={canPlay} />;
  return (
    <>
      <p className="prompt muted">
        <span className="stage" data-stage={stage}>
          {stageName(stage as Parameters<typeof stageName>[0])}
        </span>
        {promptText(stage as Parameters<typeof promptText>[0], !card.memory)}
      </p>
      {stage === 'recall' && (
        <p className="prompt-word" lang={card.lang}>
          {card.headword}
        </p>
      )}
      {stage === 'reading' && (
        <>
          <p className="prompt-word" lang={card.lang}>
            {card.headword}
          </p>
          <Sentence scene={scene} lang={card.lang} />
        </>
      )}
      {stage === 'produce' && (
        <>
          <p className="hint">{card.gloss ?? scene.translation}</p>
          <Sentence scene={scene} lang={card.lang} blank />
        </>
      )}
      {(stage === 'recognize' || stage === 'sentence') && <Sentence scene={scene} lang={card.lang} />}
    </>
  );
}

function Answer({ view, scene, stage, onPickSense, clip, onPlay, onAdjustClip, canPlay, voice, typed }: { view: CardView; scene: Scene; stage: ReviewKind; onPickSense: (sense: number) => void; clip?: AudioClip; onPlay: () => void; onAdjustClip?: (startMs: number, endMs: number) => Promise<AudioClip | undefined>; canPlay?: boolean; voice?: string; typed?: ReactNode }) {
  const t = useT();
  const { card, frames } = view;
  const frame = frames[scene.id];
  const hasPicker = (card.entry?.senses.length ?? 0) > 1;
  const opener = openerFor(scene);
  return (
    <section className="answer" aria-label={t('review.answerRegion')} aria-live="polite">
      {typed}
      {(stage === 'recall' || stage === 'produce' || stage === 'listen' || stage === 'audioCloze' || stage === 'production') && <Sentence scene={scene} lang={card.lang} />}
      {card.kind === 'pattern' && (
        <div className="meaning">
          <p className="gloss">{card.gloss ?? t('scheduling.pattern.noMeaning')}</p>
        </div>
      )}
      {card.kind === 'word' && (
        <div className="meaning">
          <Headword card={card} withReading />
          <CardDepth card={card} />
          {stage === 'reading' && card.reading && <p className="reading-answer" lang={card.lang}>{card.reading}</p>}
          <p className="gloss">{card.gloss ?? t('review.noGloss')}</p>
          {hasPicker && <SensePicker card={card} label={t('review.senseHere')} onPick={onPickSense} />}
        </div>
      )}
      {scene.translation ? <p className="translation">{scene.translation}</p> : card.kind === 'sentence' && <p className="translation muted">{t('review.noTranslation')}</p>}
      <ContextParagraph scene={scene} lang={card.lang} />
      <SceneMore scene={scene} lang={card.lang} /> {/* W51 (MINE-08, MINE-20) */}
      {card.notes && <p className="notes">{card.notes}</p>}
      {card.mnemonic && (
        <p className="notes mnemonic">
          <strong>{t('cards.mnemonic')}</strong>
          {t('common.separator')}
          {card.mnemonic}
        </p>
      )}
      <div className="scene">
        {scene.hasClip ? <SceneClip scene={scene} fallback={frame} /> : frame && <img src={frame} alt="" />} {/* W51 (MINE-09) */}
        <div className="scene-text">
          <span className="scene-title">{scene.source.title}</span>
          <span className="muted">
            {!readScene(scene) && clock(scene.source.startMs)}
            {card.scenes.length > 1 && `${readScene(scene) ? '' : t('common.separator')}${t('review.sceneOf', { n: card.scenes.indexOf(scene) + 1, total: card.scenes.length })}`}
          </span>
          <div className="scene-actions">
            {(clip || canPlay) && (
              <Button onClick={onPlay}>
                <span>{t('review.playLine')}</span>
                <kbd aria-hidden="true">A</kbd>
              </Button>
            )}
            {/* Cards imported from Anki have no address to go back to. */}
            {opener && <OpenScene opener={opener} />}
          </div>
          {scene.credit && <SceneCreditLine credit={scene.credit} />} {/* W64 (SRS-32) */}
          {voice && <span className="muted voice-credit">{t('scheduling.voice', { voice })}</span>}
          {clip && onAdjustClip && (
            <Collapsible className="clip-adjust-more">
              <CollapsibleTrigger data-variant="ghost">{t('clipAdjust.group')}</CollapsibleTrigger>
              <CollapsiblePanel>
                <ClipAdjust clip={clip} onAdjust={onAdjustClip} />
              </CollapsiblePanel>
            </Collapsible>
          )}
        </div>
      </div>
    </section>
  );
}

function Summary({ tally }: { tally: Tally }) {
  const t = useT();
  const remembered = tally.answers ? (tally.answers - tally.ratings.again) / tally.answers : 0;
  const perCard = tally.answers ? Math.round(tally.thinkingMs / tally.answers / 1000) : 0;
  return (
    <>
      <dl className="summary">
        <div>
          <dt>{t('review.summary.answers')}</dt>
          <dd>{tally.answers}</dd>
        </div>
        <div>
          <dt>{t('review.summary.remembered')}</dt>
          <dd>{formatPercent(remembered)}</dd>
        </div>
        <div>
          <dt>{t('review.summary.newWords')}</dt>
          <dd>{tally.learned}</dd>
        </div>
        <div>
          <dt>{t('review.summary.time')}</dt>
          <dd>{clock(Date.now() - tally.started)}</dd>
        </div>
      </dl>
      <p className="muted breakdown">
        {t('review.summary.breakdown', tally.ratings)}
        {perCard > 0 && `${t('common.separator')}${t('review.summary.perCard', { n: perCard })}`}
      </p>
    </>
  );
}

export function Review() {
  const t = useT();
  const locale = useLocale();
  const [lang, setLang] = useState<string>();
  const [tab, setTab] = useState<'review' | 'inbox'>('review');
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [view, setView] = useState<CardView>();
  const [revealed, setRevealed] = useState(false);
  const [plan, setPlan] = useState<SessionPlan>();
  const [inboxCount, setInboxCount] = useState(0);
  const [progress, setProgress] = useState({ done: 0, total: 0, fresh: 0 });
  const [tally, setTally] = useState<Tally>(freshTally);
  const [canUndo, setCanUndo] = useState(false);
  /** Answers given since `plan` was read, which already counts the ones before. */
  const [sincePlan, setSincePlan] = useState(0);
  const [editing, setEditing] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  /** A card the last answer made a leech (SRS-13): what to do about it is offered above the next card. */
  const [leech, setLeech] = useState<Card>();
  /** The sound saved with each of the shown card's scenes (MINE-03), by scene id. */
  const [clips, setClips] = useState<Record<string, AudioClip>>({});
  const playing = useRef<ClipPlayback>(undefined);
  /** W50 (SRS-18): what was typed, and how it compares, once checked. */
  const [typedText, setTypedText] = useState('');
  const [typedResult, setTypedResult] = useState<TypedResult>();
  /** W50: the downloaded voice reading a book or manga line (SRS-05, 06), by scene id. */
  const [voiceName, setVoiceName] = useState<string>();
  /** W50 (SRS-02): the note after the monthly fit of the learner's memory curve. */
  const [fitNote, setFitNote] = useState<LanguageParameters>();
  /** W50 (SRS-22): cards the learner might retire, offered after the session. */
  const [retireCount, setRetireCount] = useState(0);
  /** W50 (SRS-27): the pattern dialog, opened with the text selected in the line. */
  const [patternFrom, setPatternFrom] = useState<{ text: string; start: number }>();
  const [patternOpen, setPatternOpen] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  /** W64 (SRS-33): the line's words, read while it is heard, and how the typed line compares. */
  const [lineTokens, setLineTokens] = useState<Token[]>();
  const [dictation, setDictation] = useState<Dictation>();
  const recorded = useRef(new Set<string>());
  /** W64 (DICT-13): the meanings to choose from for the shown card, and the one chosen. */
  const [guess, setGuess] = useState<Guess>();
  const [picked, setPicked] = useState<number>();

  /** W64 (OUT-01): words answered in this session, by card, with their last answer. */
  const practised = useRef(new Map<string, PractisedWord>());

  const queue = useRef<string[]>([]);
  /** Cards answered "again", waiting to come back before the session ends. */
  const later = useRef<{ id: string; due: number }[]>([]);
  const history = useRef<{ logId: number; id: string; rating: Rating; first: boolean; ms: number }[]>([]);
  /** Cards new to the learner in this session, until their first answer. */
  const unseen = useRef(new Set<string>());
  const total = useRef(0);
  const answers = useRef(0);
  const shownAt = useRef(0);
  const busy = useRef(false);

  const fail = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
    setPhase('error');
  }, []);

  const showNext = useCallback(async (language: string) => {
    let id = queue.current.shift();
    if (!id && later.current.length) {
      later.current.sort((a, b) => a.due - b.due);
      id = later.current.shift()!.id;
    }
    setCanUndo(history.current.length > 0);
    const left = queue.current.length + later.current.length + (id ? 1 : 0);
    setProgress({ done: total.current - left, total: total.current, fresh: [id, ...queue.current].filter((x) => x && unseen.current.has(x)).length });
    if (!id) {
      setView(undefined);
      const counts = await callReviews({ type: 'reviews:queue', lang: language });
      setPlan(counts);
      setSincePlan(0);
      setInboxCount(counts.inbox);
      setPhase(answers.current ? 'done' : 'empty');
      void callReviews({ type: 'reviews:retireSuggestions', lang: language }).then(
        (list) => setRetireCount(Array.isArray(list) ? list.length : 0),
        () => setRetireCount(0),
      );
      return;
    }
    setView(await send({ type: 'cardView', id }));
    setRevealed(false);
    setTypedText('');
    setTypedResult(undefined);
    setStatusNote('');
    setDictation(undefined);
    setGuess(undefined);
    setPicked(undefined);
    shownAt.current = Date.now();
    setPhase('card');
  }, []);

  const start = useCallback(
    async (language: string, extra: { extraNew?: number; extraReviews?: number } = {}) => {
      setPhase('loading');
      try {
        const session = await callReviews({ type: 'reviews:queue', lang: language, ...extra });
        queue.current = [...session.ids];
        later.current = [];
        history.current = [];
        unseen.current = new Set(session.ids.slice(session.due));
        total.current = session.ids.length;
        if (!extra.extraNew && !extra.extraReviews) {
          answers.current = 0;
          practised.current.clear();
          setTally(freshTally());
        }
        setPlan(session);
        setSincePlan(0);
        setInboxCount(session.inbox);
        await showNext(language);
      } catch (e) {
        fail(e);
      }
    },
    [fail, showNext],
  );

  useEffect(() => {
    void loadSettings().then((s) => setLang(s.targetLang));
  }, []);
  useEffect(() => {
    if (lang) void start(lang);
  }, [lang, start]);
  // W50 (SRS-02): a fit made since the last visit is told about once; a month after the last one
  // (with enough reviews) the page fits again in a worker, without holding up the session.
  useEffect(() => {
    if (!lang) return;
    let gone = false;
    setFitNote(undefined);
    void (async () => {
      const input = await callReviews({ type: 'reviews:fitInput', lang, withHistories: false, quick: true });
      if (gone) return;
      if (input.entry?.unseen) setFitNote(input.entry);
      if (!input.wants || typeof Worker === 'undefined') return;
      const run = await runFit(lang, true);
      if (!gone && run?.outcome === 'fitted' && run.entry?.unseen) setFitNote(run.entry);
    })().catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [lang]);

  const left = progress.total - progress.done;
  useEffect(() => {
    document.title = phase === 'card' && left ? t('review.documentTitleLeft', { n: left }) : t('review.documentTitle');
  }, [phase, left, locale]);

  const question = useMemo(() => view && chooseQuestion(view.card, plan?.kinds ?? DEFAULT_KIND_OPTIONS), [view, plan?.kinds]);
  const scene = question?.scene;
  const stage = question?.kind;
  const dictating = stage === 'dictation';
  const typing = Boolean(question?.typed) || dictating;
  const clip = scene && clips[scene.id];
  const voiced = Boolean(question?.voiced && view);
  /** The scene's line read by the downloaded voice, when it has no recording (book, manga, starter). */
  const speak = useCallback(async () => {
    if (!view || !scene) return;
    primeAudio();
    const word = view.card.kind === 'word' && scene.source.id.startsWith('starter:') && scene.sentence === view.card.headword; // W64: a starter card with an example is read as a line
    const speech = await callModule<BuiltInSpeech | null>({ type: 'tts:speak', lang: view.card.lang, text: word ? view.card.headword : scene.sentence, ...(word && view.card.reading ? { reading: view.card.reading } : {}) }).catch(() => null);
    if (!speech) return;
    setVoiceName(speech.voice);
    await playSamples(speech.audio, speech.sampleRate).catch(() => undefined);
  }, [view, scene]);
  const play = useCallback(() => {
    playing.current?.stop();
    stopBuiltIn();
    if (clip) playing.current = playClip(clip);
    else if (voiced) void speak();
  }, [clip, voiced, speak]);
  /** Saves a moved play range; the new clip then plays (the effect below follows `clip`). */
  const adjustClip = useCallback(
    async (startMs: number, endMs: number) => {
      if (!scene) return undefined;
      const next = await adjustSceneAudio(scene.id, startMs, endMs);
      if (next) setClips((c) => ({ ...c, [scene.id]: next }));
      return next;
    },
    [scene],
  );
  useEffect(() => {
    setClips({});
    setVoiceName(undefined);
    playing.current?.stop();
    stopBuiltIn();
    if (view) audioFor(view.card).then(setClips, () => setClips({}));
  }, [view]);
  // The line is heard with the answer, as it was said in the video. A listening question or a gap
  // to hear (SRS-05, 06) plays it with the question instead, once its sound is there.
  const byEar = stage === 'listen' || stage === 'audioCloze' || dictating;
  const heardFirst = useRef<string>(undefined);
  useEffect(() => {
    if (!byEar || revealed || !view || !scene) return;
    const key = `${view.card.id}:${scene.id}:${view.card.memory?.reps ?? 0}`;
    if (heardFirst.current === key || (!clip && !voiced)) return;
    heardFirst.current = key;
    play();
  }, [byEar, revealed, view, scene, clip, voiced, play]);
  useEffect(() => {
    if (revealed && !byEar) play();
  }, [revealed, play, byEar]);
  useEffect(
    () => () => {
      playing.current?.stop();
      stopBuiltIn();
    },
    [],
  );
  // W64 (SRS-33): the words of the line to compare with, ready by the time it is typed.
  useEffect(() => {
    setLineTokens(undefined);
    if (!dictating || !view || !scene) return;
    let gone = false;
    void send({ type: 'analyze', lang: view.card.lang, lines: [scene.sentence] }).then(
      (r) => !gone && setLineTokens(r.lines[0] ?? []),
      () => !gone && setLineTokens([]),
    );
    return () => {
      gone = true;
    };
  }, [dictating, view, scene]);
  // W64 (DICT-13): questions about a word's meaning get choices, unless the learner was quicker.
  const guessing = Boolean(plan?.kinds?.guess) && view?.card.kind === 'word' && (stage === 'recognize' || stage === 'recall') && Boolean(view.card.gloss);
  useEffect(() => {
    if (!guessing || !view) return;
    let gone = false;
    const { lang: language, itemKey, headword, pos, gloss } = view.card;
    void callReviews({ type: 'reviews:guess', lang: language, key: itemKey, headword, pos, gloss: gloss! }).then(
      (g) => !gone && g && setGuess(g),
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [guessing, view]);
  const simple = plan?.simpleMode ?? false;
  const answerButtons = simple ? SIMPLE : FULL_ANSWERS;
  const studying = tab === 'review' && phase === 'card' && !editing && !helpOpen && !patternOpen;

  /** Run one action at a time; a key held down must not answer twice. */
  const guarded = (action: () => Promise<void>) => async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      await action();
    } catch (e) {
      fail(e);
    } finally {
      busy.current = false;
    }
  };

  const answer = (rating: Rating) =>
    guarded(async () => {
      if (!view || !revealed || !lang) return;
      const ms = Date.now() - shownAt.current;
      const result = await callReviews({ type: 'reviews:answer', id: view.card.id, rating, ms });
      setLeech(result.leech ? result.card : undefined);
      if (dictation) {
        // The line's other words count by ear once, also when the answer is undone and given again.
        const once = `${view.card.id}|${view.card.memory?.reps ?? 0}`;
        const { caught, missed } = heardAndMissed(view.card, dictation);
        if (!recorded.current.has(once) && caught.length + missed.length) void library.drillResult(view.card.lang, caught, missed).catch(() => undefined);
        recorded.current.add(once);
      }
      const said = practisedWord(view.card, rating);
      practised.current.delete(view.card.id);
      if (said) practised.current.set(view.card.id, said);
      const first = !view.card.memory;
      history.current.push({ logId: result.logId, id: view.card.id, rating, first, ms });
      unseen.current.delete(view.card.id);
      if (returnsThisSession(result.card.due, Date.now())) later.current.push({ id: view.card.id, due: result.card.due });
      answers.current++;
      setSincePlan((n) => n + 1);
      setTally((t) => ({ ...t, answers: t.answers + 1, ratings: { ...t.ratings, [rating]: t.ratings[rating] + 1 }, learned: t.learned + (first ? 1 : 0), thinkingMs: t.thinkingMs + ms }));
      await showNext(lang);
    })();

  const undo = guarded(async () => {
    const last = history.current.at(-1);
    if (!last || !lang) return;
    await send({ type: 'undoAnswer', logId: last.logId });
    history.current.pop();
    practised.current.delete(last.id);
    later.current = later.current.filter((l) => l.id !== last.id);
    if (view && view.card.id !== last.id) queue.current.unshift(view.card.id);
    queue.current.unshift(last.id);
    if (last.first) unseen.current.add(last.id);
    answers.current--;
    setSincePlan((n) => n - 1);
    setTally((t) => ({ ...t, answers: t.answers - 1, ratings: { ...t.ratings, [last.rating]: t.ratings[last.rating] - 1 }, learned: t.learned - (last.first ? 1 : 0), thinkingMs: t.thinkingMs - last.ms }));
    await showNext(lang);
  });

  /** Take the shown card out of this session (suspend or bury). */
  const setAside = (action: (id: string) => Promise<unknown>) =>
    guarded(async () => {
      if (!view || !lang) return;
      await action(view.card.id);
      unseen.current.delete(view.card.id);
      total.current--;
      await showNext(lang);
    });
  const suspend = setAside((id) => send({ type: 'suspendCard', id, suspended: true }));
  const bury = setAside((id) => callReviews({ type: 'reviews:bury', id }));

  const pickSense = (sense: number) =>
    void guarded(async () => {
      if (!view) return;
      const { card } = await callReviews({ type: 'reviews:setSense', id: view.card.id, sense });
      setView({ ...view, card });
    })();

  const saveEdit = async (changes: CardChanges) => {
    if (!view) return;
    const { card } = await callReviews({ type: 'reviews:edit', id: view.card.id, changes });
    setView({ ...view, card });
  };

  const reveal = () => phase === 'card' && setRevealed(true);
  /** SRS-18: the typed answer is checked as the answer is shown; the rating it suggests can be changed. */
  const checkTyped = () => {
    if (!view || phase !== 'card' || revealed) return;
    const card = view.card;
    if (dictating) {
      if (!lineTokens || !scene) return;
      setDictation(compareDictation(typedText, scene.sentence, card.lang, lineTokens));
      setRevealed(true);
      return;
    }
    setTypedResult(compareTyped(typedText, { lang: card.lang, headword: card.headword, reading: card.reading, readingOnly: stage === 'reading', article: articleFor(card.lang, card.entry?.gender, card.headword) }));
    setRevealed(true);
  };
  const suggested: Rating | undefined = dictation && view && scene ? dictationRating(view.card, scene, dictation) : guess && picked !== undefined ? (picked === guess.answer ? 'good' : 'again') : typedResult?.rating;
  const proposed: Rating | undefined = simple && suggested === 'hard' ? 'good' : suggested;
  /** DICT-13: one choice, then the answer. */
  const choose = (i: number) => {
    if (!guess || revealed || phase !== 'card' || i >= guess.options.length) return;
    setPicked(i);
    setRevealed(true);
  };
  const choosing = studying && !revealed && Boolean(guess);
  /** SRS-27: the pattern dialog starts from the text selected in the line, if any. */
  const openPattern = () => {
    const selected = window.getSelection()?.toString().trim() ?? '';
    const start = selected && scene ? scene.sentence.indexOf(selected) : -1;
    setPatternFrom(selected && start >= 0 ? { text: selected, start } : undefined);
    setPatternOpen(true);
  };
  /** The leech was parked: it leaves this session too. */
  const leechChanged = (card: Card) => {
    if (card.status !== 'suspended') return;
    const before = queue.current.length + later.current.length;
    queue.current = queue.current.filter((id) => id !== card.id);
    later.current = later.current.filter((l) => l.id !== card.id);
    total.current -= before - queue.current.length - later.current.length;
  };
  // UX-03: when the button just pressed goes away (Show answer, an answer), focus moves to the
  // next main action, so a screen reader keeps its place; Space and Enter do there what they do
  // anywhere. Focus elsewhere (the tabs, the footer) is left alone.
  useEffect(() => {
    if (phase !== 'card') return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest('article.card')) return;
    // A typed answer (SRS-18) keeps the typing field; after checking, the suggested answer has focus.
    if (!revealed && typing) return;
    const target = revealed ? `article.card .answers [data-rating="${proposed ?? 'good'}"]` : 'article.card .reveal';
    document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
  }, [phase, revealed, view, typing, proposed, guess]);
  // A footer button that kept focus would be pressed again by the next Space.
  const thenBlur = (action: () => Promise<void> | void) => () => {
    (document.activeElement as HTMLElement | null)?.blur();
    void action();
  };
  /** W64: behind "More" below the card. */
  const moreActions = [
    ...(phase === 'card'
      ? [
          ...(revealed && view && view.card.kind !== 'pattern' ? [{ value: 'pattern', label: t('scheduling.pattern.make'), key: '', run: openPattern }] : []),
          { value: 'bury', label: t('review.bury'), key: 'B', run: thenBlur(bury) },
          { value: 'suspend', label: t('review.suspend'), key: '', run: thenBlur(suspend) },
        ]
      : []),
    { value: 'shortcuts', label: t('review.shortcuts'), key: '?', run: () => setHelpOpen(true) },
  ];

  const label = (rating: Rating) => answerLabel(rating, simple);
  const help: ShortcutHelp[] = [
    { keys: 'space enter', description: t('review.key.reveal', { answer: label('good') }) },
    ...answerButtons.map((a) => ({ keys: a.key, description: t('review.key.answer', { answer: label(a.rating) }) })),
    { keys: 'z', description: t('review.key.undo') },
    { keys: 'a', description: t('review.key.play') },
    { keys: 'r', description: t('review.key.replay') },
    { keys: 'e', description: t('review.key.edit') },
    { keys: 'b', description: t('review.key.bury') },
    { keys: '?', description: t('review.key.help') },
  ];

  const when = () => studying;
  // Space and Enter do the usual thing: show the answer, then the "remembered" answer.
  useShortcut('space enter', () => (revealed ? answer(proposed ?? 'good') : typing ? checkTyped() : reveal()), { description: help[0]!.description, when });
  useShortcut('1', () => (choosing ? choose(0) : answer('again')), { description: label('again'), when });
  useShortcut('2', () => (choosing ? choose(1) : answer(simple ? 'good' : 'hard')), { description: label(simple ? 'good' : 'hard'), when });
  useShortcut('3', () => (choosing ? choose(2) : answer('good')), { description: label('good'), when: () => studying && (!simple || choosing) });
  useShortcut('4', () => (choosing ? choose(3) : answer('easy')), { description: label('easy'), when: () => studying && (!simple || choosing) });
  useShortcut('z', () => void undo(), { description: t('review.key.undo'), when: () => tab === 'review' && !editing && !helpOpen });
  useShortcut('a', () => (revealed || byEar) && play(), { description: t('review.key.play'), when });
  useShortcut(
    'r',
    () => {
      const opener = revealed && scene ? openerFor(scene) : undefined;
      if (opener) window.open(opener.url, '_blank', 'noreferrer');
    },
    { description: t('review.replayMoment'), when },
  );
  useShortcut('e', () => setEditing(true), { description: t('review.key.edit'), when });
  useShortcut('b', () => void bury(), { description: t('review.key.bury'), when });
  useShortcut('?', () => setHelpOpen(true), { description: t('review.key.openHelp'), when: () => tab === 'review' && !editing });

  const more = plan ? Math.min(MORE_NEW, plan.waiting) : 0;
  const moreReviews = plan ? Math.min(MORE_REVIEWS, plan.heldBack) : 0;
  const reviewsLeft = left - progress.fresh;
  const waitingNote = plan && plan.waiting > 0 && ` ${t('review.waitingNew', { count: plan.waiting })}`;
  const siblingsNote = plan && (plan.siblingsHeld ?? 0) > 0 && ` ${t('cards.siblingsHeld', { count: plan.siblingsHeld! })}`;

  return (
    <div className="review">
      <header>
        <h1>{t('review.heading')}</h1>
        {lang && (
          <Select value={lang} onValueChange={(value) => value && setLang(value)}>
            <SelectTrigger aria-label={t('common.language')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  {languageName(l.code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button className="to-cards" data-variant="ghost" render={<a href="cards.html" />}>
          {t('cards.openBrowser')}
        </Button>
        <Button className="to-settings" data-variant="ghost" render={<a href="options.html#review" />}>
          {t('review.settings')}
        </Button>
        {tab === 'review' && phase === 'card' && (
          <Progress className="progress" value={progress.done} max={Math.max(1, progress.total)} aria-label={t('review.progressLabel')} getValueLabel={() => t('review.progressValue', { done: progress.done, total: progress.total })}>
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
            <span className="muted">{t('review.left', { n: left })}</span>
          </Progress>
        )}
      </header>

      <Tabs className="views" value={tab} onValueChange={(v) => v && setTab(v as 'review' | 'inbox')}>
        <TabsList aria-label={t('review.views')}>
          <TabsTab value="review">{t('review.tab.review')}</TabsTab>
          <TabsTab value="inbox">
            {t('review.tab.inbox')}
            {inboxCount > 0 && <span className="count"> {inboxCount}</span>}
          </TabsTab>
        </TabsList>

        <TabsPanel value="review">
          <main>
            {plan && plan.heldBack > 0 && (phase === 'card' || phase === 'done' || phase === 'empty') && (
              <p className="note catch-up" role="status">
                {catchUpText(plan.catchUpDays, plan.heldBack)}
              </p>
            )}

            {leech && (phase === 'card' || phase === 'done' || phase === 'empty') && (
              <div className="note leech-note">
                <LeechActions key={leech.id} card={leech} onChanged={leechChanged} heading />
                <Button data-variant="ghost" onClick={() => setLeech(undefined)}>
                  {t('common.close')}
                </Button>
              </div>
            )}

            {fitNote && lang && phase !== 'loading' && <FitNote lang={lang} entry={fitNote} onClose={() => setFitNote(undefined)} />}

            {phase === 'loading' && <p className="muted">{t('common.loading')}</p>}

            {phase === 'error' && (
              <section className="state" role="alert">
                <h2>{t('common.somethingWrong')}</h2>
                <p className="muted">{error}</p>
                <Button onClick={() => lang && void start(lang)}>{t('common.tryAgain')}</Button>
              </section>
            )}

            {phase === 'card' && view && scene && stage && (
              <article className="card" data-kind={view.card.kind} data-stage={stage}>
                <p className="session-detail muted">
                  {[progress.fresh > 0 && t('review.newCards', { count: progress.fresh }), reviewsLeft > 0 && t('review.reviewsCount', { count: reviewsLeft }), plan && plan.minutes >= 1 && progress.done === 0 && t('review.aboutMinutes', { n: Math.round(plan.minutes) })].filter(Boolean).join(t('common.separator'))}
                </p>
                <Question card={view.card} scene={scene} stage={stage} frame={view.frames[scene.id]} onPlay={play} canPlay={Boolean(clip) || voiced} />

                {!revealed ? (
                  dictating ? (
                    <DictationInput lang={view.card.lang} value={typedText} onChange={setTypedText} onSubmit={checkTyped} ready={Boolean(lineTokens)} />
                  ) : guess ? (
                    <GuessChoices guess={guess} onChoose={choose} onSkip={reveal} />
                  ) : typing ? (
                    <TypedInput lang={view.card.lang} reading={stage === 'reading'} value={typedText} onChange={setTypedText} onSubmit={checkTyped} />
                  ) : (
                    <div className="actions">
                      <Button data-variant="solid" className="reveal" onClick={reveal}>
                        <span>{t('review.showAnswer')}</span>
                        <kbd aria-hidden="true">{t('review.spaceKey')}</kbd>
                      </Button>
                    </div>
                  )
                ) : (
                  <>
                    <Answer
                      view={view}
                      scene={scene}
                      stage={stage}
                      onPickSense={pickSense}
                      clip={clip}
                      onPlay={play}
                      onAdjustClip={adjustClip}
                      canPlay={voiced}
                      voice={voiced ? voiceName : undefined}
                      typed={
                        dictation && proposed ? (
                          <DictationResult line={scene.sentence} result={dictation} lang={view.card.lang}>
                            <p className="muted typed-proposal">{t('scheduling.typed.proposed', { answer: label(proposed) })}</p>
                          </DictationResult>
                        ) : guess && picked !== undefined ? (
                          <GuessResult guess={guess} picked={picked} />
                        ) : typedResult && proposed && <TypedFeedback result={typedResult} typed={typedText} lang={view.card.lang} proposed={label(proposed)} />
                      }
                    />
                    {statusNote && (
                      <p className="note" role="status">
                        {statusNote}
                      </p>
                    )}
                    <div className="actions answers" role="group" aria-label={t('review.howWell')} data-simple={simple || undefined}>
                      {answerButtons.map((a) => (
                        <Button key={a.rating} data-variant={a.rating === (proposed ?? 'good') ? 'solid' : undefined} data-rating={a.rating} data-proposed={a.rating === proposed || undefined} aria-keyshortcuts={a.key} onClick={() => answer(a.rating)}>
                          <span className="answer-label">{label(a.rating)}</span>
                          <span className="answer-interval">{formatInterval(view.outcomes[RATING_INDEX[a.rating]]!.intervalDays)}</span>
                          <kbd aria-hidden="true">{a.key}</kbd>
                        </Button>
                      ))}
                    </div>
                  </>
                )}
              </article>
            )}

            {phase === 'empty' && plan && (
              <section className="state">
                {plan.total === 0 ? (
                  <>
                    <h2>{t('review.noCardsTitle')}</h2>
                    <p className="muted">
                      <Rich text={t('review.noCardsBody')} tags={KBD} />
                    </p>
                  </>
                ) : (
                  <>
                    <h2>{t('review.caughtUp')}</h2>
                    <p className="muted">
                      {plan.nextDue ? t('review.nextReview', { when: formatUntil(plan.nextDue, Date.now()) }) : plan.heldBack ? t('review.enoughToday') : t('review.nothingDue')}
                      {waitingNote}
                      {siblingsNote}
                    </p>
                  </>
                )}
              </section>
            )}

            {phase === 'done' && plan && (
              <section className="state" aria-label={t('review.summaryLabel')}>
                <h2>{t('review.doneTitle')}</h2>
                <Summary tally={tally} />
                <p className="muted">
                  {plan.nextDue ? t('review.nextReview', { when: formatUntil(plan.nextDue, Date.now()) }) : plan.heldBack ? t('review.enoughToday') : t('review.nothingElseDue')}
                  {waitingNote}
                  {siblingsNote}
                </p>
              </section>
            )}

            {phase === 'done' && <WriteSentence words={sentenceWords(practised.current.values())} />}

            {(phase === 'empty' || phase === 'done') && retireCount > 0 && <RetireNote count={retireCount} />}

            {(phase === 'empty' || phase === 'done') && (more > 0 || moreReviews > 0) && (
              <div className="actions">
                {moreReviews > 0 && <Button onClick={() => lang && void start(lang, { extraReviews: moreReviews })}>{t('review.moreReviews', { count: moreReviews })}</Button>}
                {more > 0 && <Button onClick={() => lang && void start(lang, { extraNew: more })}>{t('review.moreNew', { count: more })}</Button>}
              </div>
            )}
          </main>
        </TabsPanel>

        <TabsPanel value="inbox">{lang && tab === 'inbox' && <Inbox lang={lang} onCount={setInboxCount} />}</TabsPanel>
      </Tabs>

      {tab === 'review' && (
        <footer>
          <Button disabled={!canUndo} focusableWhenDisabled onClick={thenBlur(undo)}>
            <span>{t('review.undo')}</span>
            <kbd aria-hidden="true">Z</kbd>
          </Button>
          {phase === 'card' && (
            <Button onClick={thenBlur(() => setEditing(true))}>
              <span>{t('review.editCard')}</span>
              <kbd aria-hidden="true">E</kbd>
            </Button>
          )}
          {/* W64: what is seldom wanted is one step away; the keys work without it. */}
          <Menu onAction={(value) => void moreActions.find((m) => m.value === value)?.run()}>
            <MenuTrigger data-variant="ghost">{t('practice.entry.more')}</MenuTrigger>
            <MenuContent align="start">
              {moreActions.map((m) => (
                <MenuItem key={m.value} value={m.value}>
                  <span>{m.label}</span>
                  {m.key && <kbd aria-hidden="true">{m.key}</kbd>}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
          {plan && <span className="muted today">{t('review.answeredToday', { count: plan.reviewedToday + sincePlan })}</span>}
        </footer>
      )}

      {view && scene && <EditDialog card={view.card} scene={scene} open={editing} onOpenChange={setEditing} onSave={saveEdit} />}
      {view && scene && <PatternDialog key={`${view.card.id}:${scene.id}`} card={view.card} scene={scene} open={patternOpen} onOpenChange={setPatternOpen} initial={patternFrom} onMade={setStatusNote} />}
      <KeyboardHelp open={helpOpen} onOpenChange={setHelpOpen} shortcuts={help} />
    </div>
  );
}
