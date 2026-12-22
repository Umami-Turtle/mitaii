/**
 * W73 (DISC-12): the monthly listening check (lib/library/benchmark.ts). Shown once there are enough lines
 * the learner has heard; between two checks it is only the curve and the date of the next one. The text of a
 * line is never shown, nor which ticks were right: that would be remembered next month.
 */
import { Button } from '@ui-sdk/react/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { useEffect, useRef, useState } from 'react';
import { deviceVoices, pickVoice } from '../../lib/dictionaries/speak.ts';
import { formatDate } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { BENCH_LINES, TOO_EASY, type BenchQuestion, type BenchResult, type BenchView } from '../../lib/library/benchmark.ts';
import { library } from '../../lib/library/client.ts';
import { playAt, sayLine, stopVoice, type Playing } from '../../lib/library/drill-audio.ts';
import { roughPercent } from '../../lib/library/ui.tsx';
import { callModule } from '../../lib/modules/types.ts';
import type { TtsStatus } from '../../lib/tts/handler.ts';

/** Whether a computer voice can read a line of the language here. */
export async function canSpeak(lang: string): Promise<boolean> {
  if (pickVoice(await deviceVoices().catch(() => []), lang)) return true;
  const status = await callModule<TtsStatus>({ type: 'tts:status' }).catch(() => undefined);
  return Boolean(status?.voices.some((v) => v.lang === lang && v.installed));
}

/** Bars of one figure, a bar per check. */
function Curve({ results, value, label }: { results: BenchResult[]; value: (r: BenchResult) => number; label: string }) {
  const t = useT();
  return (
    <figure className="bars bench-bars">
      <figcaption>{label}</figcaption>
      <ol className="bars-list">
        {results.slice(-12).map((r) => {
          const text = t('bench.curve.point', { date: formatDate(r.at, { month: 'short', day: 'numeric' }), percent: roughPercent(value(r)) });
          return (
            <li key={r.at} aria-label={text} title={text}>
              <span className="bar" style={{ height: `${Math.round(value(r) * 100)}%` }} />
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

function Check({ lang, set, questions, onDone, onStop }: { lang: string; set: number; questions: BenchQuestion[]; onDone: (result: BenchResult | null) => void; onStop: () => void }) {
  const t = useT();
  const [at, setAt] = useState(0);
  const [ticked, setTicked] = useState<number[]>([]);
  const [replayed, setReplayed] = useState(false);
  const [problem, setProblem] = useState('');
  const all = useRef<number[][]>([]);
  const playing = useRef<Playing | undefined>(undefined);
  const busy = useRef(false);
  const question = questions[at]!;

  const play = () => {
    playing.current?.stop();
    stopVoice();
    if (question.clip) playing.current = playAt(question.clip);
    else void sayLine(lang, question.text).then((voice) => voice || setProblem(t('bench.noSound')), () => setProblem(t('bench.noSound')));
  };
  useEffect(() => {
    play();
    return () => {
      playing.current?.stop();
      stopVoice();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);

  const toggle = (i: number) => setTicked((now) => (now.includes(i) ? now.filter((x) => x !== i) : [...now, i]));
  const again = () => {
    if (replayed) return;
    setReplayed(true);
    play();
  };
  const next = async () => {
    if (busy.current) return;
    all.current = [...all.current, ticked];
    if (at + 1 < questions.length) {
      setTicked([]);
      setReplayed(false);
      setProblem('');
      setAt(at + 1);
      return;
    }
    busy.current = true;
    try {
      onDone(await library.benchDone(lang, set, all.current));
    } catch (e) {
      all.current = all.current.slice(0, -1);
      setProblem(t('bench.failed', { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      busy.current = false;
    }
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const on = e.target as HTMLElement | null;
    if (on?.closest('input:not([type="checkbox"]), textarea, [contenteditable="true"]')) return;
    const n = Number(e.key);
    if (n >= 1 && n <= question.options.length) toggle(n - 1);
    else if (e.key.toLowerCase() === 'r') again();
    // On a button Enter presses that button.
    else if (e.key === 'Enter' && !on?.closest('button, a, [role="button"]')) void next();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="bench-check" data-line={at + 1}>
      <p className="muted" role="status">
        {t('bench.position', { n: at + 1, count: questions.length })}
      </p>
      <div role="group" aria-label={t('bench.question')} className="bench-options">
        <p>{t('bench.question')}</p>
        {question.options.map((o, i) => (
          <label key={`${at}-${o}`} className="bench-option">
            <Checkbox checked={ticked.includes(i)} onCheckedChange={() => toggle(i)} aria-keyshortcuts={String(i + 1)}>
              <CheckboxIndicator />
            </Checkbox>
            <kbd aria-hidden="true">{i + 1}</kbd> <span>{o}</span>
          </label>
        ))}
      </div>
      {problem && <p role="alert">{problem}</p>}
      <div className="sweep-actions">
        <Button data-variant="solid" aria-keyshortcuts="Enter" onClick={() => void next()}>
          {at + 1 < questions.length ? t('bench.next') : t('bench.finish')} <kbd aria-hidden="true">↵</kbd>
        </Button>
        <Button aria-keyshortcuts="R" onClick={again} disabled={replayed} focusableWhenDisabled>
          {t('bench.again')} <kbd aria-hidden="true">R</kbd>
        </Button>
        <Button data-variant="ghost" onClick={onStop}>
          {t('bench.stop')}
        </Button>
      </div>
    </div>
  );
}

export function ListeningCheck({ lang }: { lang: string }) {
  const t = useT();
  const [view, setView] = useState<BenchView>();
  const [voice, setVoice] = useState(false);
  const [running, setRunning] = useState<{ set: number; questions: BenchQuestion[] }>();
  const [starting, setStarting] = useState(false);
  const [said, setSaid] = useState('');
  const load = async () => {
    const speaks = await canSpeak(lang);
    setVoice(speaks);
    setView(await library.bench(lang, speaks));
  };
  useEffect(() => {
    setRunning(undefined);
    void load().catch(() => setView(undefined));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);
  if (!view || (!view.enough && !view.results.length)) return null;

  const start = async (fresh = false) => {
    setSaid('');
    setStarting(true);
    try {
      const got = await library.benchStart(lang, voice, fresh);
      if (got) setRunning(got);
      else setSaid(t('bench.noLines'));
    } catch (e) {
      setSaid(t('bench.failed', { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setStarting(false);
    }
  };
  const last = view.results.at(-1);
  return (
    <section className="bench" aria-labelledby="bench-title">
      <h2 id="bench-title">{t('bench.title')}</h2>
      {running ? (
        <Check
          key={running.set}
          lang={lang}
          {...running}
          onStop={() => {
            setRunning(undefined);
            setSaid(t('bench.stopped'));
            void load().catch(() => {});
          }}
          onDone={(result) => {
            setSaid(result ? '' : t('bench.changed'));
            // The result first: the last one must not show for a moment as if it were this one's.
            void load()
              .catch(() => {})
              .finally(() => setRunning(undefined));
          }}
        />
      ) : (
        <>
          {last ? (
            <p className="bench-last">
              {t('bench.result', { percent: roughPercent(last.score) })} <span className="muted">{t('bench.known', { percent: roughPercent(last.known) })}</span>
            </p>
          ) : (
            <p className="muted">{t('bench.intro', { count: BENCH_LINES })}</p>
          )}
          {view.results.length > 1 && (
            <div className="chart-row">
              <Curve results={view.results} value={(r) => r.score} label={t('bench.curve.score')} />
              <Curve results={view.results} value={(r) => r.known} label={t('bench.curve.known')} />
            </div>
          )}
          {last && last.score >= TOO_EASY && <p>{t('bench.easy')}</p>}
          {view.due ? (
            <p className="muted">{t('bench.due', { date: formatDate(view.due, { dateStyle: 'long' }) })}</p>
          ) : (
            <p>
              <Button data-variant="solid" onClick={() => void start()} disabled={starting} focusableWhenDisabled>
                {starting ? t('bench.starting') : t('bench.start')}
              </Button>
            </p>
          )}
          <Collapsible>
            <CollapsibleTrigger data-variant="ghost">{t('bench.how')}</CollapsibleTrigger>
            <CollapsiblePanel>
              <p className="muted">
                {t('bench.explain')} {voice && t('bench.voices')} {view.earlier > 0 && `${t('bench.earlier', { count: view.earlier })}.`}
              </p>
              {last && (
                <p>
                  <Button onClick={() => void start(true)} disabled={starting} focusableWhenDisabled>
                    {t('bench.fresh')}
                  </Button>{' '}
                  <span className="muted">{t('bench.freshHint')}</span>
                </p>
              )}
            </CollapsiblePanel>
          </Collapsible>
        </>
      )}
      <p role="status" className="time-status">
        {said}
      </p>
    </section>
  );
}
