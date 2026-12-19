import type { Rating } from '@mitaii/engine';
import { Button } from '@ui-sdk/react/button';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useShortcut } from '@ui-sdk/react/shortcuts';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { blankedRuns, cardStage, markedRuns, returnsThisSession, type Card, type CardStage, type CardView, type Scene } from '../../lib/cards.ts';
import { formatInterval, formatPercent, formatUntil, languageName } from '../../lib/i18n/format.ts';
import { KBD, Rich, useLocale, useT } from '../../lib/i18n/react.tsx';
import { LANGUAGES, loadSettings, send } from '../../lib/protocol.ts';
import { callReviews, type CardChanges, type SessionPlan } from '../../lib/review/messages.ts';
import type { AudioClip } from '../../lib/capture/clip.ts';
import { playClip, type ClipPlayback } from '../../lib/capture/player.ts';
import { adjustSceneAudio, audioFor } from '../../lib/capture/store.ts';
import { ClipAdjust } from './ClipAdjust.tsx';
import { localMomentUrl } from '../../lib/local-video/source.ts';
import { browser } from 'wxt/browser';
import { EditDialog } from './EditDialog.tsx';
import { Inbox } from './Inbox.tsx';
import { KeyboardHelp, type ShortcutHelp } from './KeyboardHelp.tsx';
import { SensePicker } from './SensePicker.tsx';
import { answerLabel, catchUpText, promptText, stageName } from './text.ts';
import { bilibiliMomentUrl } from '../../lib/adapters/bilibili-urls.ts';
import { sceneToShow } from '../../lib/review/leech.ts';
import { LeechActions } from './LeechActions.tsx';

const ARTICLE: Record<string, string> = { m: 'der', f: 'die', n: 'das' };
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

/**
 * A card shows a different scene each time it comes round, so the word is not tied to one picture;
 * a scene picked for a leech (SRS-13) comes first.
 */
function sceneFor(card: Card): Scene {
  return sceneToShow(card);
}

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** The video, a moment before the line starts. */
function momentUrl(scene: Scene): string {
  const seconds = Math.max(0, Math.floor(scene.source.startMs / 1000) - 1);
  // A local file (MINE-07): the player page asks for the file again, then jumps to the moment.
  if (scene.source.site === 'local') return localMomentUrl(scene.source, browser.runtime.getURL as (path: string) => string);
  // W33 (SUB-41): Netflix starts a title at a second given as `?t=`.
  if (scene.source.site === 'netflix') return `${scene.source.url.split('?')[0]}?t=${seconds}`;
  // W30 (SUB-43): Bilibili reads `t` in seconds, next to the part (`?p=`).
  if (scene.source.site === 'bilibili') return bilibiliMomentUrl(scene.source.url, seconds);
  // Other sites have no common way to start at a time; the page opens at its start.
  if (scene.source.site !== 'youtube') return scene.source.url;
  return `${scene.source.url}&t=${seconds}s`;
}

function Sentence({ scene, lang, blank }: { scene: Scene; lang: string; blank?: boolean }) {
  const t = useT();
  return (
    <p className="sentence" lang={lang}>
      {blank
        ? blankedRuns(scene.sentence, scene.marks).map((run, i) => (run.blank ? <span key={i} className="blank" aria-label={t('review.gap')}>{run.text}</span> : <span key={i}>{run.text}</span>))
        : markedRuns(scene.sentence, scene.marks).map((run, i) => (run.marked ? <mark key={i}>{run.text}</mark> : <span key={i}>{run.text}</span>))}
    </p>
  );
}

function Headword({ card, withReading }: { card: Card; withReading: boolean }) {
  return (
    <p className="headline" lang={card.lang}>
      {card.entry?.gender && <span className={`article ${card.entry.gender}`}>{ARTICLE[card.entry.gender] ?? card.entry.gender}</span>}
      <strong>{card.headword}</strong>
      {withReading && card.reading && card.reading !== card.headword && <span className="reading">{card.reading}</span>}
      {card.pos && <span className="pos muted">{card.pos}</span>}
    </p>
  );
}

/** What the card asks, before the answer is shown. */
function Question({ card, scene, stage }: { card: Card; scene: Scene; stage: CardStage }) {
  useT();
  return (
    <>
      <p className="prompt muted">
        <span className="stage" data-stage={stage}>
          {stageName(stage)}
        </span>
        {promptText(stage, !card.memory)}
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

function Answer({ view, scene, stage, onPickSense, clip, onPlay, onAdjustClip }: { view: CardView; scene: Scene; stage: CardStage; onPickSense: (sense: number) => void; clip?: AudioClip; onPlay: () => void; onAdjustClip?: (startMs: number, endMs: number) => Promise<AudioClip | undefined> }) {
  const t = useT();
  const { card, frames } = view;
  const frame = frames[scene.id];
  const hasPicker = (card.entry?.senses.length ?? 0) > 1;
  return (
    <section className="answer" aria-label={t('review.answerRegion')} aria-live="polite">
      {(stage === 'recall' || stage === 'produce') && <Sentence scene={scene} lang={card.lang} />}
      {card.kind === 'word' && (
        <div className="meaning">
          <Headword card={card} withReading />
          {stage === 'reading' && card.reading && <p className="reading-answer" lang={card.lang}>{card.reading}</p>}
          <p className="gloss">{card.gloss ?? t('review.noGloss')}</p>
          {hasPicker && <SensePicker card={card} label={t('review.senseHere')} onPick={onPickSense} />}
        </div>
      )}
      {scene.translation ? <p className="translation">{scene.translation}</p> : card.kind === 'sentence' && <p className="translation muted">{t('review.noTranslation')}</p>}
      {card.notes && <p className="notes">{card.notes}</p>}
      {card.mnemonic && (
        <p className="notes mnemonic">
          <strong>{t('cards.mnemonic')}</strong>
          {t('common.separator')}
          {card.mnemonic}
        </p>
      )}
      <div className="scene">
        {frame && <img src={frame} alt="" />}
        <div className="scene-text">
          <span className="scene-title">{scene.source.title}</span>
          <span className="muted">
            {clock(scene.source.startMs)}
            {card.scenes.length > 1 && `${t('common.separator')}${t('review.sceneOf', { n: card.scenes.indexOf(scene) + 1, total: card.scenes.length })}`}
          </span>
          <div className="scene-actions">
            {clip && (
              <Button onClick={onPlay}>
                <span>{t('review.playLine')}</span>
                <kbd aria-hidden="true">A</kbd>
              </Button>
            )}
            {/* Cards imported from Anki have no address to go back to. */}
            {(scene.source.url || scene.source.site === 'local') && (
              <Button render={<a href={momentUrl(scene)} target="_blank" rel="noreferrer" />}>
                <span>{t('review.replayMoment')}</span>
                <kbd aria-hidden="true">R</kbd>
              </Button>
            )}
          </div>
          {clip && onAdjustClip && <ClipAdjust clip={clip} onAdjust={onAdjustClip} />}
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
      return;
    }
    setView(await send({ type: 'cardView', id }));
    setRevealed(false);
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

  const left = progress.total - progress.done;
  useEffect(() => {
    document.title = phase === 'card' && left ? t('review.documentTitleLeft', { n: left }) : t('review.documentTitle');
  }, [phase, left, locale]);

  const scene = view && sceneFor(view.card);
  const stage = view && cardStage(view.card);
  const clip = scene && clips[scene.id];
  const play = useCallback(() => {
    playing.current?.stop();
    if (clip) playing.current = playClip(clip);
  }, [clip]);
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
    playing.current?.stop();
    if (view) audioFor(view.card).then(setClips, () => setClips({}));
  }, [view]);
  // The line is heard with the answer, as it was said in the video.
  useEffect(() => {
    if (revealed) play();
  }, [revealed, play]);
  useEffect(() => () => playing.current?.stop(), []);
  const simple = plan?.simpleMode ?? false;
  const answerButtons = simple ? SIMPLE : FULL_ANSWERS;
  const studying = tab === 'review' && phase === 'card' && !editing && !helpOpen;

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
    document.querySelector<HTMLElement>(revealed ? 'article.card .answers [data-rating="good"]' : 'article.card .reveal')?.focus({ preventScroll: true });
  }, [phase, revealed, view]);
  // A footer button that kept focus would be pressed again by the next Space.
  const thenBlur = (action: () => Promise<void> | void) => () => {
    (document.activeElement as HTMLElement | null)?.blur();
    void action();
  };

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
  useShortcut('space enter', () => (revealed ? answer('good') : reveal()), { description: help[0]!.description, when });
  useShortcut('1', () => answer('again'), { description: label('again'), when });
  useShortcut('2', () => answer(simple ? 'good' : 'hard'), { description: label(simple ? 'good' : 'hard'), when });
  useShortcut('3', () => answer('good'), { description: label('good'), when: () => studying && !simple });
  useShortcut('4', () => answer('easy'), { description: label('easy'), when: () => studying && !simple });
  useShortcut('z', () => void undo(), { description: t('review.key.undo'), when: () => tab === 'review' && !editing && !helpOpen });
  useShortcut('a', () => revealed && play(), { description: t('review.key.play'), when });
  useShortcut('r', () => revealed && (scene?.source.url || scene?.source.site === 'local') && window.open(momentUrl(scene!), '_blank', 'noreferrer'), { description: t('review.replayMoment'), when });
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
                <Question card={view.card} scene={scene} stage={stage} />

                {!revealed ? (
                  <div className="actions">
                    <Button data-variant="solid" className="reveal" onClick={reveal}>
                      <span>{t('review.showAnswer')}</span>
                      <kbd aria-hidden="true">{t('review.spaceKey')}</kbd>
                    </Button>
                  </div>
                ) : (
                  <>
                    <Answer view={view} scene={scene} stage={stage} onPickSense={pickSense} clip={clip} onPlay={play} onAdjustClip={adjustClip} />
                    <div className="actions answers" role="group" aria-label={t('review.howWell')} data-simple={simple || undefined}>
                      {answerButtons.map((a) => (
                        <Button key={a.rating} data-variant={a.rating === 'good' ? 'solid' : undefined} data-rating={a.rating} aria-keyshortcuts={a.key} onClick={() => answer(a.rating)}>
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
            <>
              <Button onClick={thenBlur(() => setEditing(true))}>
                <span>{t('review.editCard')}</span>
                <kbd aria-hidden="true">E</kbd>
              </Button>
              <Button onClick={thenBlur(bury)}>
                <span>{t('review.bury')}</span>
                <kbd aria-hidden="true">B</kbd>
              </Button>
              <Button onClick={thenBlur(suspend)}>{t('review.suspend')}</Button>
            </>
          )}
          <Button data-variant="ghost" onClick={() => setHelpOpen(true)}>
            <span>{t('review.shortcuts')}</span>
            <kbd aria-hidden="true">?</kbd>
          </Button>
          {plan && <span className="muted today">{t('review.answeredToday', { count: plan.reviewedToday + sincePlan })}</span>}
        </footer>
      )}

      {view && scene && <EditDialog card={view.card} scene={scene} open={editing} onOpenChange={setEditing} onSave={saveEdit} />}
      <KeyboardHelp open={helpOpen} onOpenChange={setHelpOpen} shortcuts={help} />
    </div>
  );
}
