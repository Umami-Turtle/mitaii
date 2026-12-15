/**
 * The weekly known-word sweep (KNOW-11): the words the app took as known on its own (seen often
 * with no lookup, KNOW-10, or taken as known and fading, KNOW-22), one at a time, each confirmed or
 * rejected with one key. An answer is an ordinary knowledge event (a mark, or an undo of the
 * assumption), so it replays and shows in the word's reason like any other.
 */
import { Button } from '@ui-sdk/react/button';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n/index.ts';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { answerSweep, finishSweep, loadSweep } from '../../lib/knowledge/messages.ts';
import type { Sweep, SweepWord } from '../../lib/knowledge/progress.ts';

const times = (n: number) => (n === 2 ? t('word.why.twice') : t('word.why.times', { count: n }));

/** Why the word looks known, as the word popup says it. */
export function sweepReason(word: Pick<SweepWord, 'reason' | 'streak' | 'streakSessions' | 'exposures' | 'sessions' | 'idleDays'>): string {
  if (word.reason === 'fading') return t('progress.sweep.fading', { count: Math.max(1, Math.floor(word.idleDays / 30)) });
  // A quick look since it was taken as known restarts the quiet count: then the whole history says it.
  if (word.streak < 8) return t('progress.sweep.watched', { times: times(word.exposures), sessions: t('word.why.sessions', { count: word.sessions }) });
  return t('word.why.assumed', { times: times(word.streak), sessions: t('word.why.sessions', { count: word.streakSessions }) });
}

export function SweepSection({ lang, onAnswered }: { lang: string; onAnswered?: () => void }) {
  useT();
  const [sweep, setSweep] = useState<Sweep>();
  const [index, setIndex] = useState(0);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const busy = useRef(false);

  useEffect(() => {
    let current = true;
    setSweep(undefined);
    setIndex(0);
    loadSweep(lang).then(
      (s) => current && setSweep(s),
      (e: unknown) => current && setProblem(t('progress.error', { error: e instanceof Error ? e.message : String(e) })),
    );
    return () => {
      current = false;
    };
  }, [lang]);

  const words = sweep?.words ?? [];
  const word = words[index];
  const finished = Boolean(sweep && words.length && index >= words.length);

  const answer = useCallback(
    async (known: boolean | null) => {
      if (!word || busy.current) return;
      busy.current = true;
      try {
        if (known !== null) {
          await answerSweep(lang, word.key, known);
          setSaid(t(known ? 'progress.sweep.saidKnown' : 'progress.sweep.saidNotYet', { word: word.word }));
          onAnswered?.();
        } else setSaid('');
        setProblem('');
        const next = index + 1;
        if (next >= words.length) await finishSweep();
        setIndex(next);
      } catch (e) {
        setProblem(t('progress.sweep.failed', { error: e instanceof Error ? e.message : String(e) }));
      } finally {
        busy.current = false;
      }
    },
    [index, lang, onAnswered, word, words.length],
  );

  // One key per word, anywhere on the page, unless a text field has the focus.
  useEffect(() => {
    if (!word) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;
      const choice = { k: true, n: false, s: null }[e.key.toLowerCase()];
      if (choice === undefined) return;
      e.preventDefault();
      void answer(choice);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [answer, word]);

  return (
    <section className="sweep" aria-labelledby="sweep-title">
      <h2 id="sweep-title">{t('progress.sweep.title')}</h2>
      {!sweep && !problem && <p className="muted">{t('progress.loading')}</p>}
      {sweep && !words.length && <p className="muted">{t('progress.sweep.none')}</p>}
      {word && (
        <>
          <p className="muted">{t('progress.sweep.intro', { count: words.length })}</p>
          <Progress className="sweep-progress" value={index} max={words.length}>
            <ProgressLabel>{t('progress.sweep.position', { n: index + 1, count: words.length })}</ProgressLabel>
            <ProgressValue />
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
          </Progress>
          <div className="sweep-card" data-reason={word.reason}>
            <p className="sweep-word" lang={lang}>
              {word.word}
            </p>
            {word.gloss && <p className="sweep-gloss">{word.gloss}</p>}
            <p className="muted sweep-why">{sweepReason(word)}</p>
          </div>
          <div className="sweep-actions">
            <Button data-variant="solid" aria-keyshortcuts="K" onClick={() => void answer(true)}>
              {t('progress.sweep.know')} <kbd aria-hidden="true">K</kbd>
            </Button>
            <Button aria-keyshortcuts="N" onClick={() => void answer(false)}>
              {t('progress.sweep.notYet')} <kbd aria-hidden="true">N</kbd>
            </Button>
            <Button data-variant="ghost" aria-keyshortcuts="S" onClick={() => void answer(null)}>
              {t('progress.sweep.skip')} <kbd aria-hidden="true">S</kbd>
            </Button>
          </div>
          <p className="muted sweep-keys">
            <Rich text={t('progress.sweep.keys')} tags={KBD} />
          </p>
        </>
      )}
      {finished && (
        <p className="sweep-done">
          {t('progress.sweep.done')}
          {sweep!.total > words.length && <> {t('progress.sweep.more', { count: sweep!.total - words.length })}</>}
        </p>
      )}
      <p className="visually-hidden" aria-live="polite">
        {said}
      </p>
      {problem && (
        <p className="sweep-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
